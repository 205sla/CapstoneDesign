#include "GPTLiveVoiceComponent.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLiveVoiceStatusTest, "GPTLive.Native.VoiceStatus",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGPTLiveVoiceStatusTest::RunTest(const FString& Parameters)
{
    // Exercise the actual native handler without a key, microphone or API call.
    auto* Voice = NewObject<UGPTLiveVoiceComponent>();
    const auto Status = [Voice](const TCHAR* State)
    {
        Voice->HandleMessage(FString::Printf(TEXT("{\"type\":\"status\",\"unreal\":\"connected\",\"live\":{\"state\":\"%s\"}}"), State));
    };
    Voice->LiveState = TEXT("closed");
    Voice->bStartRequested = true; Voice->bAwaitingStartStatus = true;
    for (const TCHAR* State : { TEXT("closed"), TEXT("error"), TEXT("disconnected") })
    {
        Status(State);
        TestTrue(TEXT("Old terminal status cannot cancel a new start"), Voice->bStartRequested);
        TestTrue(TEXT("Still awaiting the relay's start acknowledgment"), Voice->bAwaitingStartStatus);
    }
    Status(TEXT("connecting")); Status(TEXT("connected"));
    TestFalse(TEXT("Connecting acknowledges the new start"), Voice->bAwaitingStartStatus);
    TestTrue(TEXT("The connected voice session remains owned"), Voice->bStartRequested);
    TestTrue(TEXT("Stop/mute controls can remain available"), Voice->LiveState == TEXT("connected"));
    Status(TEXT("disconnected"));
    TestFalse(TEXT("A current session disconnect still releases ownership"), Voice->bStartRequested);

    Voice->bStartRequested = true; Voice->bAwaitingStartStatus = true;
    Voice->HandleMessage(TEXT("{\"type\":\"error\",\"code\":\"missing_api_key\"}"));
    TestFalse(TEXT("An immediate start validation error is not ignored"), Voice->bStartRequested);
    TestFalse(TEXT("Failed start clears the wait"), Voice->bAwaitingStartStatus);
    Voice->bStartRequested = true; Voice->bAwaitingStartStatus = true;
    Status(TEXT("connecting")); Status(TEXT("error"));
    TestFalse(TEXT("A new session startup failure still releases ownership"), Voice->bStartRequested);
    return true;
}
#endif
