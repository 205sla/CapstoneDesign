#include "GPTLiveVoiceComponent.h"
#include "Dom/JsonObject.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Sound/SoundWaveProcedural.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLivePlaybackTest, "GPTLive.Native.PlaybackJitter",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGPTLivePlaybackTest::RunTest(const FString& Parameters)
{
    // Actual message handler and procedural FIFO; no remote voice service.
    auto* Interrupted = NewObject<UGPTLiveVoiceComponent>();
    Interrupted->BackgroundLease.Acquire();
    Interrupted->bStartRequested = true;
    Interrupted->LiveState = TEXT("connected");
    Interrupted->VoiceWave = NewObject<USoundWaveProcedural>(Interrupted);
    TArray<uint8> Burst; Burst.Init(0, 48000 * 6);
    Interrupted->VoiceWave->QueueAudio(Burst.GetData(), Burst.Num());
    Interrupted->HandleMessage(TEXT("{\"type\":\"audio.output\",\"audio\":\"AAA=\"}"));
    TestTrue(TEXT("Six-second generated burst preserves session"), Interrupted->bStartRequested);
    TestTrue(TEXT("Six-second generated burst preserves audio"), Interrupted->VoiceWave && Interrupted->VoiceWave->GetAvailableAudioByteCount() > 48000 * 5);
    Interrupted->HandleMessage(TEXT("{\"type\":\"audio.clear\",\"reason\":\"user_speech\"}"));
    TestNull(TEXT("Barge-in clears procedural playback"), Interrupted->VoiceWave.Get());
    TestTrue(TEXT("Barge-in retains session ownership"), Interrupted->bStartRequested);
    TestEqual(TEXT("Barge-in retains connection"), Interrupted->LiveState, FString(TEXT("connected")));
    TestTrue(TEXT("Barge-in retains background policy"), FGPTLiveBackgroundLease::IsActive());
    Interrupted->VoiceWave = NewObject<USoundWaveProcedural>(Interrupted);
    Burst.SetNumZeroed(48000 * 61);
    Interrupted->VoiceWave->QueueAudio(Burst.GetData(), Burst.Num());
    Interrupted->HandleMessage(TEXT("{\"type\":\"audio.output\",\"audio\":\"AAA=\"}"));
    TestNull(TEXT("Pathological backlog releases memory"), Interrupted->VoiceWave.Get());
    TestTrue(TEXT("Backlog recovery retains session"), Interrupted->bStartRequested);
    TestTrue(TEXT("Backlog retains background policy"), FGPTLiveBackgroundLease::IsActive());
    Interrupted->StopPlayback();
    TestFalse(TEXT("Session end releases background policy"), FGPTLiveBackgroundLease::IsActive());
    FString Source;
    if (!TestTrue(TEXT("Recorded timing fixture exists"), FFileHelper::LoadFileToString(Source,
        *FPaths::Combine(FPaths::ProjectDir(), TEXT("LiveDemo/test/fixtures/native-playback-jitter.json"))))) return false;
    TSharedPtr<FJsonObject> Fixture;
    if (!TestTrue(TEXT("Timing fixture is JSON"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Source), Fixture))) return false;
    auto Packets = Fixture->GetArrayField(TEXT("packets"));
    // Replay actual network arrival times into the real UE procedural FIFO.
    // Rendering is a deterministic pull clock, not a physical-device hearing test.
    double LastReserveWaitMs = 0;
    double LastMaxQueueMs = 0;
    const auto Replay = [&](bool bPrefill, bool bQuietRefills = false, bool bAdaptive = true, bool bMatchClock = false)
    {
        auto* Voice = NewObject<UGPTLiveVoiceComponent>();
        Voice->VoiceWave = NewObject<USoundWaveProcedural>(Voice);
        Voice->VoiceWave->SetSampleRate(24000); Voice->VoiceWave->NumChannels = 1;
        Voice->FirstPlaybackPacketAt = 0;
        int32 Packet = 0, EmptyPulls = 0;
        int64 Received = 0, Consumed = 0;
        TArray<uint8> Expected;
        double NextRender = 0, LastPacketMs = 0, ReserveWaitMs = 0, MaxQueueMs = 0;
        bool bStarted = false;
        const double EndMs = Packets.Last()->AsArray()[0]->AsNumber() + 10000;
        for (double NowMs = 0; NowMs < EndMs; NowMs += 0.5)
        {
            while (Packet < Packets.Num() && Packets[Packet]->AsArray()[0]->AsNumber() <= NowMs)
            {
                const auto Fields = Packets[Packet++]->AsArray();
                if (Packet > 1) Voice->MaxPlaybackGapMs = FMath::Max(Voice->MaxPlaybackGapMs, Fields[0]->AsNumber() - LastPacketMs);
                LastPacketMs = Fields[0]->AsNumber();
                const int32 Bytes = static_cast<int32>(Fields[1]->AsNumber());
                const bool bVoiced = Fields.Num() < 3 || Fields[2]->AsNumber() > 128;
                TArray<uint8> PCM; PCM.Init(bVoiced ? 37 : 0, Bytes); Expected.Append(PCM);
                Voice->VoiceWave->QueueAudio(PCM.GetData(), PCM.Num()); Received += Bytes;
                Voice->PlaybackClock.Observe(NowMs / 1000, Bytes);
                Voice->PlayedBytes = Received;
                if (bVoiced) Voice->LastVoicedByte = Received;
            }
            if (bQuietRefills && Voice->PlaybackNeedsReserve())
            { Voice->LastReserveByte = Voice->PlayedBytes; bStarted = Voice->bPlaybackStarted = false; Voice->bPlaybackPaused = bAdaptive; Voice->FirstPlaybackPacketAt = NowMs / 1000; }
            if (!bStarted && Received > 0 && (!bPrefill || Voice->PlaybackReady(NowMs / 1000)))
            {
                if (Consumed > 0) ReserveWaitMs += NowMs - Voice->FirstPlaybackPacketAt * 1000;
                bStarted = Voice->bPlaybackStarted = true; Voice->bPlaybackPaused = false; NextRender = NowMs;
            }
            const int32 Queued = Voice->VoiceWave->GetAvailableAudioByteCount();
            MaxQueueMs = FMath::Max(MaxQueueMs, Queued / 48.0);
            const double Rate = bMatchClock ? Voice->PlaybackClock.Update(NowMs / 1000, Queued, bStarted) : 1.0;
            if (bStarted && NowMs >= NextRender)
            {
                uint8 PCM[4096];
                const int32 Available = Voice->VoiceWave->GetAvailableAudioByteCount();
                const int32 Bytes = Voice->VoiceWave->GeneratePCMData(PCM, 1024);
                if (Available == 0) EmptyPulls++;
                else
                {
                    if (Consumed + Bytes > Expected.Num() || FMemory::Memcmp(PCM, Expected.GetData() + Consumed, Bytes) != 0)
                        AddError(TEXT("PCM was dropped, reordered or changed"));
                    Consumed += Bytes;
                }
                NextRender += Bytes / (48.0 * Rate);
            }
            if (Packet == Packets.Num() && Consumed == Received) break;
        }
        TestEqual(TEXT("All received PCM consumed exactly once"), Consumed, Received);
        Voice->StopPlayback();
        TestFalse(TEXT("Stop clears playback ownership"), Voice->bPlaybackStarted);
        TestTrue(TEXT("Stop releases the FIFO"), Voice->VoiceWave == nullptr);
        LastReserveWaitMs = ReserveWaitMs;
        LastMaxQueueMs = MaxQueueMs;
        return EmptyPulls;
    };
    const int32 WithoutReserve = Replay(false), WithReserve = Replay(true);
    AddInfo(FString::Printf(TEXT("Same real Live timing: immediate=%d empty pulls, 500ms reserve=%d"), WithoutReserve, WithReserve));
    TestTrue(TEXT("Previous immediate playback reproduces starvation"), WithoutReserve > 0);
    TestEqual(TEXT("Reserve absorbs recorded jitter"), WithReserve, 0);

    if (!TestTrue(TEXT("Second timing fixture exists"), FFileHelper::LoadFileToString(Source,
        *FPaths::Combine(FPaths::ProjectDir(), TEXT("LiveDemo/test/fixtures/native-playback-jitter-busy.json"))))) return false;
    if (!TestTrue(TEXT("Second fixture is JSON"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Source), Fixture))) return false;
    Packets = Fixture->GetArrayField(TEXT("packets"));
    const int32 BusyImmediate = Replay(false), BusyBuffered = Replay(true);
    AddInfo(FString::Printf(TEXT("Second real Live timing: immediate=%d empty pulls, 500ms reserve=%d"), BusyImmediate, BusyBuffered));
    TestTrue(TEXT("Second run also reproduces the original starvation"), BusyImmediate > 0);
    TestEqual(TEXT("Reserve also covers the busier repeat run"), BusyBuffered, 0);

    if (!TestTrue(TEXT("Full conversation timing fixture exists"), FFileHelper::LoadFileToString(Source,
        *FPaths::Combine(FPaths::ProjectDir(), TEXT("LiveDemo/test/fixtures/native-playback-conversation.json"))))) return false;
    if (!TestTrue(TEXT("Conversation fixture is JSON"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Source), Fixture))) return false;
    Packets = Fixture->GetArrayField(TEXT("packets"));
    const int32 StartupOnly = Replay(true), QuietRefills = Replay(true, true);
    const double AdaptiveWait = LastReserveWaitMs;
    const int32 FixedRefills = Replay(true, true, false);
    const double FixedWait = LastReserveWaitMs;
    AddInfo(FString::Printf(TEXT("Full real Live timing: startup-only=%d empty pulls, quiet refills=%d"), StartupOnly, QuietRefills));
    TestTrue(TEXT("Long conversation reproduces cumulative drift with startup-only buffering"), StartupOnly > 0);
    TestEqual(TEXT("Quiet intervals restore the reserve before the next spoken word"), QuietRefills, 0);
    TestEqual(TEXT("Fixed refill control also preserves PCM"), FixedRefills, 0);
    TestTrue(TEXT("Measured-jitter refill reduces total extra pause on the recorded conversation"), AdaptiveWait < FixedWait);
    AddInfo(FString::Printf(TEXT("Total refill wait: fixed=%.1fms adaptive=%.1fms"), FixedWait, AdaptiveWait));

    const int32 ConversationClock = Replay(true, true, true, true);
    TestEqual(TEXT("Matching the supply clock also preserves the recorded conversation"), ConversationClock, 0);
    AddInfo(FString::Printf(TEXT("Recorded conversation with clock matching: empty=%d max_queue=%.1fms refill_wait=%.1fms"),
        ConversationClock, LastMaxQueueMs, LastReserveWaitMs));

    if (!TestTrue(TEXT("Human cumulative timing envelope exists"), FFileHelper::LoadFileToString(Source,
        *FPaths::Combine(FPaths::ProjectDir(), TEXT("LiveDemo/test/fixtures/native-playback-human-envelope.json"))))) return false;
    if (!TestTrue(TEXT("Human envelope fixture is JSON"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Source), Fixture))) return false;
    // The human run did not record individual packet arrivals or PCM. This
    // conservatively fills the measured byte/time envelope with voiced PCM;
    // it is NOT an exact replay of that recording's 13 empty callbacks.
    Packets = Fixture->GetArrayField(TEXT("packets"));
    const int32 HumanFixed = Replay(true, true), HumanClock = Replay(true, true, true, true);
    AddInfo(FString::Printf(TEXT("Human measured-envelope reconstruction (continuous speech): fixed=%d clock=%d max_queue=%.1fms"),
        HumanFixed, HumanClock, LastMaxQueueMs));
    TestTrue(TEXT("Human supply deficit exhausts the previous quiet-only reserve during speech"), HumanFixed > 0);
    TestEqual(TEXT("Clock matching prevents starvation on the human supply envelope"), HumanClock, 0);
    TestTrue(TEXT("Clock matching keeps latency bounded without accumulating seconds of PCM"), LastMaxQueueMs < 1500);

    // A held long syllable cannot rely on future silence to restore the reserve.
    // Include ordinary jitter, then an abrupt change in the sender's clock.
    Packets.Reset();
    double Arrival = 0;
    for (int32 I = 0; I < 1800; ++I)
    {
        auto P = MakeShared<FJsonValueArray>(TArray<TSharedPtr<FJsonValue>>{
            MakeShared<FJsonValueNumber>(Arrival), MakeShared<FJsonValueNumber>(4800), MakeShared<FJsonValueNumber>(10000)});
        Packets.Add(P);
        const double Clock = I < 300 ? 1.0 : I < 1200 ? 0.94 : 1.0;
        Arrival += 100.0 / Clock + (I % 20 == 0 ? 100 : I % 20 == 1 ? -100 : 0);
    }
    const int32 DriftFixed = Replay(true, true), DriftClock = Replay(true, true, true, true);
    AddInfo(FString::Printf(TEXT("Three-minute continuous speech with clock step: fixed=%d clock=%d max_queue=%.1fms"),
        DriftFixed, DriftClock, LastMaxQueueMs));
    TestTrue(TEXT("A startup reserve is insufficient for persistent clock drift"), DriftFixed > 0);
    TestEqual(TEXT("Supply clock changes do not interrupt sustained speech"), DriftClock, 0);
    TestTrue(TEXT("Return to normal supply does not build an unbounded backlog"), LastMaxQueueMs < 1500);

    FGPTLivePlaybackClock Clock;
    Clock.Observe(0, 4800);
    double Before = Clock.Update(0, 24000, true);
    for (int32 I = 1; I <= 1000; ++I)
    {
        const double Now = I * 0.01;
        if (I % 10 == 0) Clock.Observe(Now, 4800);
        const double Rate = Clock.Update(Now, I < 500 ? 0 : 48000, true);
        TestTrue(TEXT("Clock correction stays within its documented speed limits"), Rate >= 0.90 && Rate <= 1.04);
        TestTrue(TEXT("Clock correction cannot jump between packets"), FMath::Abs(Rate - Before) <= 0.000301);
        Before = Rate;
    }

    auto* Short = NewObject<UGPTLiveVoiceComponent>();
    Short->VoiceWave = NewObject<USoundWaveProcedural>(Short);
    Short->FirstPlaybackPacketAt = 1;
    TArray<uint8> Tail; Tail.Init(37, 4800); Short->VoiceWave->QueueAudio(Tail.GetData(), Tail.Num());
    TestFalse(TEXT("First 100ms packet waits for a reserve"), Short->PlaybackReady(1.1));
    TestTrue(TEXT("Short response drains without an audio-done event"), Short->PlaybackReady(1.5));
    Short->bPlaybackPaused = true; Short->MaxPlaybackGapMs = 251.2;
    TestTrue(TEXT("Quiet reserve tracks observed jitter plus margin"), FMath::IsNearlyEqual(Short->PlaybackReserveMs(), 351.2));
    TestFalse(TEXT("Measured jitter reserve still waits for enough PCM"), Short->PlaybackReady(1.3));
    TestTrue(TEXT("Quiet tail no longer waits a fixed half second"), Short->PlaybackReady(1.352));
    Short->bPlaybackStarted = true; Short->PlayedBytes = 24000; Short->LastVoicedByte = 0;
    // ResetAudio is consumed on the audio thread; use an independent FIFO here.
    Short->VoiceWave = NewObject<USoundWaveProcedural>(Short);
    Tail.SetNumZeroed(2400); Short->VoiceWave->QueueAudio(Tail.GetData(), Tail.Num());
    TestTrue(TEXT("Quiet interval can refill once"), Short->PlaybackNeedsReserve());
    Short->LastReserveByte = Short->PlayedBytes;
    TestFalse(TEXT("Same residual PCM cannot repeatedly refill"), Short->PlaybackNeedsReserve());
    Short->PlayedBytes += 480;
    TestTrue(TEXT("New PCM permits a new quiet refill"), Short->PlaybackNeedsReserve());
    Short->StopPlayback();
    return true;
}
#endif
