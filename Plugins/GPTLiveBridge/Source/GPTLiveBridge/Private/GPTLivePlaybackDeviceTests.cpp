#include "GPTLiveVoiceComponent.h"
#include "Components/AudioComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "Misc/AutomationTest.h"
#include "Misc/Base64.h"
#include "Misc/App.h"
#include "Sound/SoundWaveProcedural.h"
#include "UObject/StrongObjectPtr.h"

#if WITH_DEV_AUTOMATION_TESTS
// Explicit separate test: requires an actual initialized mixer, not -nosound.
// It sends only locally generated PCM to a muted source. No microphone/API.
class FGPTLivePlaybackDeviceCommand : public IAutomationLatentCommand
{
public:
    explicit FGPTLivePlaybackDeviceCommand(FAutomationTestBase* InTest) : Test(InTest) {}
    virtual bool Update() override
    {
        const double Now = FPlatformTime::Seconds();
        if (!Voice.IsValid())
        {
            if (!GEngine || !GEngine->GetMainAudioDeviceRaw())
            { Test->AddError(TEXT("PlaybackDeviceClock requires an active audio device; omit -nosound.")); return true; }
            for (const FWorldContext& Context : GEngine->GetWorldContexts())
                if (Context.World()) { World = Context.World(); break; }
            if (!World) { Test->AddError(TEXT("No test world for audio component.")); return true; }
            bPreviousAudioAllowed = World->bAllowAudioPlayback;
            World->bAllowAudioPlayback = true;
            Owner = World->SpawnActor<AActor>();
            if (!Owner) { World->bAllowAudioPlayback = bPreviousAudioAllowed; Test->AddError(TEXT("Could not create test audio owner.")); return true; }
            Voice.Reset(NewObject<UGPTLiveVoiceComponent>(Owner));
            Voice->bStartRequested = true; Voice->LiveState = TEXT("connected"); Voice->OutputVolume = 0;
            Voice->BackgroundLease.Acquire();
            TArray<uint8> PCM; PCM.SetNumUninitialized(4800);
            int16* Samples = reinterpret_cast<int16*>(PCM.GetData());
            for (int32 I = 0; I < 2400; ++I) Samples[I] = static_cast<int16>(3000 * FMath::Sin(2 * PI * 220 * I / 24000.0));
            Packet = TEXT("{\"type\":\"audio.output\",\"audio\":\"") + FBase64::Encode(PCM) + TEXT("\"}");
            StartedAt = NextPacketAt = Now;
        }
        // 100ms of continuous audio arrives every ~106ms, as in the human
        // supply deficit. Keep real scheduling jitter instead of a fake clock.
        while (Packets < 400 && Now >= NextPacketAt)
        {
            Voice->HandleMessage(Packet);
            Voice->VoiceWave->VirtualizationMode = EVirtualizationMode::PlayWhenSilent;
            NextPacketAt += 0.1 / 0.94;
            Packets++;
            if (Packets == 300)
            {
                Test->AddInfo(FString::Printf(TEXT("Continuous-supply stage: empty_callbacks=%d min_pitch=%.4f max_queue=%.1fms"),
                    Voice->LastLoggedEmptyCallbacks, MinimumPitch, MaxQueueMs));
                Test->TestEqual(TEXT("The real audio callback did not starve during continuous supply"), Voice->LastLoggedEmptyCallbacks, 0);
                NextPacketAt += 1.2; // Then exercise the separate outage recovery path.
            }
        }
        Voice->TickPlayback(Now);
        if (Now - StartedAt > 1) MinimumAppVolume = FMath::Min(MinimumAppVolume, FApp::GetVolumeMultiplier());
        if (Voice->VoicePlayer) MinimumPitch = FMath::Min(MinimumPitch, static_cast<double>(Voice->VoicePlayer->PitchMultiplier));
        if (Voice->VoiceWave) MaxQueueMs = FMath::Max(MaxQueueMs, Voice->VoiceWave->GetAvailableAudioByteCount() / 48.0);
        if (Packets < 400 && Now - StartedAt < 55) return false;
        const int64 Remaining = Voice->VoiceWave ? Voice->VoiceWave->GetAvailableAudioByteCount() : 0;
        const int64 Consumed = Voice->PlayedBytes - Remaining;
        Test->AddInfo(FString::Printf(TEXT("Real muted audio-device clock: packets=%d consumed_bytes=%lld empty_callbacks=%d min_pitch=%.4f max_queue=%.1fms"),
            Packets, Consumed, Voice->LastLoggedEmptyCallbacks, MinimumPitch, MaxQueueMs));
        Test->TestEqual(TEXT("All real-time source packets were delivered"), Packets, 400);
        Test->TestTrue(TEXT("The real mixer consumed the muted source"), Consumed > 48000 * 35);
        Test->TestTrue(TEXT("Pitch correction reached the real audio component"), MinimumPitch < 0.98 && MinimumPitch >= 0.8999);
        Test->TestEqual(TEXT("One long simulated outage causes one refill, not repeated chopped words"), Voice->PlaybackStarvationReserves, 1);
        Test->TestTrue(TEXT("Playback resumed after the artificial outage"), Voice->bPlaybackStarted && !Voice->bPlaybackPaused);
        Test->TestTrue(TEXT("The real device queue stayed below 1.5 seconds"), MaxQueueMs < 1500);
        Test->TestTrue(TEXT("Editor tick does not mute the active voice session in background"), MinimumAppVolume > 0.99f);
        Voice->StopPlayback(); Voice.Reset(); Owner->Destroy();
        Test->TestFalse(TEXT("Playback stop releases background policy"), FGPTLiveBackgroundLease::IsActive());
        World->bAllowAudioPlayback = bPreviousAudioAllowed;
        return true;
    }
private:
    FAutomationTestBase* Test;
    UWorld* World = nullptr;
    AActor* Owner = nullptr;
    TStrongObjectPtr<UGPTLiveVoiceComponent> Voice;
    bool bPreviousAudioAllowed = false;
    FString Packet;
    double StartedAt = 0, NextPacketAt = 0, MinimumPitch = 1, MaxQueueMs = 0;
    int32 Packets = 0;
    float MinimumAppVolume = 1.f;
};

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLivePlaybackDeviceTest, "GPTLive.PlaybackDeviceClock",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FGPTLivePlaybackDeviceTest::RunTest(const FString& Parameters)
{
    ADD_LATENT_AUTOMATION_COMMAND(FGPTLivePlaybackDeviceCommand(this));
    return true;
}
#endif
