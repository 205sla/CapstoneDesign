#include "GPTLiveVoiceComponent.h"
#include "Misc/AutomationTest.h"
#include "Misc/App.h"
#include "Misc/ConfigCacheIni.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLiveVoiceStatusTest, "GPTLive.Native.VoiceStatus",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGPTLiveVoiceStatusTest::RunTest(const FString& Parameters)
{
    // Exercise the actual native handler without a key, microphone or API call.
    auto* Voice = NewObject<UGPTLiveVoiceComponent>();
    TestTrue(TEXT("Fresh Play permits start-stage setup"), Voice->CanConfigureBeforeVoice());
    const auto Status = [Voice](const TCHAR* State)
    {
        Voice->HandleMessage(FString::Printf(TEXT("{\"type\":\"status\",\"unreal\":\"connected\",\"live\":{\"state\":\"%s\"}}"), State));
    };
    Voice->LiveState = TEXT("closed");
    Voice->bStartRequested = true; Voice->bAwaitingStartStatus = true;
    const float OriginalVolume = FApp::GetUnfocusedVolumeMultiplier();
    FString OriginalConfig;
    const bool bHadConfig = GConfig->GetString(TEXT("Audio"), TEXT("UnfocusedVolumeMultiplier"), OriginalConfig, GEngineIni);
    Voice->BackgroundLease.Acquire(); Voice->BackgroundLease.Acquire();
    FGPTLiveBackgroundLease OtherSession;
    OtherSession.Acquire();
    TestEqual(TEXT("Background audio allowed while voice owns a lease"), FApp::GetUnfocusedVolumeMultiplier(), 1.f);
    FString DuringConfig;
    TestEqual(TEXT("Audio config presence unchanged during voice"), GConfig->GetString(TEXT("Audio"), TEXT("UnfocusedVolumeMultiplier"), DuringConfig, GEngineIni), bHadConfig);
    TestEqual(TEXT("Audio config value unchanged during voice"), DuringConfig, OriginalConfig);
    for (const TCHAR* State : { TEXT("closed"), TEXT("error"), TEXT("disconnected") })
    {
        Status(State);
        TestTrue(TEXT("Old terminal status cannot cancel a new start"), Voice->bStartRequested);
        TestTrue(TEXT("Still awaiting the relay's start acknowledgment"), Voice->bAwaitingStartStatus);
    }
    Status(TEXT("connecting"));
    TestFalse(TEXT("Connecting locks start-stage setup"), Voice->CanConfigureBeforeVoice());
    Status(TEXT("connected"));
    TestFalse(TEXT("Connecting acknowledges the new start"), Voice->bAwaitingStartStatus);
    TestTrue(TEXT("The connected voice session remains owned"), Voice->bStartRequested);
    TestTrue(TEXT("Stop/mute controls can remain available"), Voice->LiveState == TEXT("connected"));
    Status(TEXT("disconnected"));
    TestFalse(TEXT("Disconnect cannot unlock setup in the same Play session"), Voice->CanConfigureBeforeVoice());
    TestFalse(TEXT("A current session disconnect still releases ownership"), Voice->bStartRequested);
    TestTrue(TEXT("Other PIE session keeps policy active"), FGPTLiveBackgroundLease::IsActive());
    OtherSession.Release(); OtherSession.Release();
    TestFalse(TEXT("Last session releases the policy exactly once"), FGPTLiveBackgroundLease::IsActive());
    TestEqual(TEXT("Original background volume restored"), FApp::GetUnfocusedVolumeMultiplier(), OriginalVolume);

    Voice->bStartRequested = true; Voice->bAwaitingStartStatus = true;
    Voice->BackgroundLease.Acquire();
    Voice->HandleMessage(TEXT("{\"type\":\"error\",\"code\":\"missing_api_key\"}"));
    TestFalse(TEXT("Immediate validation error releases background lease"), FGPTLiveBackgroundLease::IsActive());
    TestFalse(TEXT("An immediate start validation error is not ignored"), Voice->bStartRequested);
    TestFalse(TEXT("Failed start clears the wait"), Voice->bAwaitingStartStatus);
    Voice->bStartRequested = true; Voice->bAwaitingStartStatus = true;
    Voice->BackgroundLease.Acquire();
    Status(TEXT("connecting")); Status(TEXT("error"));
    TestFalse(TEXT("A new session startup failure still releases ownership"), Voice->bStartRequested);
    TestFalse(TEXT("Current terminal error releases background lease"), FGPTLiveBackgroundLease::IsActive());
    TestFalse(TEXT("Startup failure cannot unlock an already started session"), Voice->CanConfigureBeforeVoice());
    TestTrue(TEXT("A new Play component unlocks setup"), NewObject<UGPTLiveVoiceComponent>()->CanConfigureBeforeVoice());
    Voice->BackgroundLease.Acquire();
    Voice->HandleMessage(TEXT("{\"type\":\"status\",\"game\":{\"mode\":\"unreal\",\"model_connection\":{\"label\":\"연결 안 됨 · AI 서버를 켜세요\",\"tone\":\"bad\",\"model\":\"fixture\"}}}"));
    TestEqual(TEXT("Model failure is distinct from the relay connection"), Voice->ActionModelTone, FString(TEXT("bad")));
    TestTrue(TEXT("Native panel explains the missing action server"), Voice->ActionModelStatus.Contains(TEXT("AI 서버를 켜세요")));
    Voice->HandleMessage(TEXT("{\"type\":\"status\",\"game\":{\"mode\":\"unreal\",\"model_connection\":{\"label\":\"연결됨 · 모델 준비됨\",\"tone\":\"good\",\"model\":\"fixture\"}}}"));
    TestEqual(TEXT("Ready model appears in green"), Voice->ActionModelTone, FString(TEXT("good")));
    TestEqual(TEXT("The configured model is available as a tooltip"), Voice->ActionModelName, FString(TEXT("fixture")));
    Voice->HandleMessage(TEXT("{\"type\":\"status\",\"game\":{\"mode\":\"unreal\"}}"));
    TestEqual(TEXT("An old server cannot leave a stale green model status"), Voice->ActionModelTone, FString(TEXT("pending")));
    Voice->HandleMessage(TEXT("{\"type\":\"status\",\"live\":{\"state\":\"connected\",\"command_transcription\":\"gpt_live_transcribe\"}}"));
    TestTrue(TEXT("Panel exposes authoritative online transcription"), Voice->StatusText().Contains(TEXT("온라인 한국어 확정 전사")));
    Status(TEXT("connected"));
    TestTrue(TEXT("Missing transcription status cannot retain a ready indicator"), Voice->StatusText().Contains(TEXT("전사 준비 안 됨")));
    Voice->bEnabled = false;
    Voice->ConditionalBeginDestroy();
    TestFalse(TEXT("Object destruction releases even without BeginPlay/UI"), FGPTLiveBackgroundLease::IsActive());
    TestEqual(TEXT("All terminal paths preserve saved volume"), FApp::GetUnfocusedVolumeMultiplier(), OriginalVolume);
    return true;
}
#endif
