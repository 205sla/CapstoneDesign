#include "GPTLiveVoiceComponent.h"
#include "Misc/AutomationTest.h"
#include "Widgets/Input/SEditableTextBox.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLiveTypedVoiceTest, "GPTLive.Native.TypedVoice",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FGPTLiveTypedVoiceTest::RunTest(const FString& Parameters)
{
    auto* Voice = NewObject<UGPTLiveVoiceComponent>();
    Voice->bTypedVoice = true; Voice->bStartRequested = true; Voice->LiveState = TEXT("connected");
    Voice->TypedPendingId = TEXT("current"); Voice->TypedSubmittedText = TEXT("이쪽은 내가 맡을게.");
    Voice->TypedInput = SNew(SEditableTextBox).Text(FText::FromString(Voice->TypedSubmittedText));
    Voice->HandleMessage(TEXT("{\"type\":\"tts.status\",\"state\":\"idle\",\"utterance_id\":\"old\"}"));
    TestEqual(TEXT("Old utterance cannot finish the current one"),Voice->TypedPendingId,FString(TEXT("current")));
    Voice->HandleMessage(TEXT("{\"type\":\"tts.status\",\"state\":\"synthesizing\",\"utterance_id\":\"current\"}"));
    TestTrue(TEXT("Accepted input clears only its submitted draft"),Voice->TypedInput->GetText().IsEmpty());
    Voice->HandleMessage(TEXT("{\"type\":\"tts.status\",\"state\":\"error\",\"utterance_id\":\"current\",\"code\":\"tts_synthesis_failed\"}"));
    TestEqual(TEXT("Failed synthesis restores draft for explicit retry"),Voice->TypedInput->GetText().ToString(),Voice->TypedSubmittedText);
    TestTrue(TEXT("Failure permits a new request"),Voice->TypedPendingId.IsEmpty());
    Voice->TypedPendingId=TEXT("next");Voice->TypedInput->SetText(FText::FromString(TEXT("수정한 새 문장")));
    Voice->HandleMessage(TEXT("{\"type\":\"tts.status\",\"state\":\"synthesizing\",\"utterance_id\":\"next\"}"));
    TestEqual(TEXT("Acknowledgment preserves a newer draft"),Voice->TypedInput->GetText().ToString(),FString(TEXT("수정한 새 문장")));
    Voice->HandleMessage(TEXT("{\"type\":\"tts.status\",\"state\":\"idle\",\"utterance_id\":\"next\",\"sent_bytes\":960}"));
    TestEqual(TEXT("Typed audio count reflects transmitted PCM"),Voice->CapturedBytes,static_cast<int64>(960));
    TestTrue(TEXT("Status identifies TTS with mic off"),Voice->StatusText().Contains(TEXT("TTS · 마이크 OFF")));
    TestFalse(TEXT("TTS status path did not open hardware"),Voice->Capture.IsValid());
    Voice->TypedPendingId=TEXT("pending");
    Voice->HandleMessage(TEXT("{\"type\":\"status\",\"typed_voice_supported\":true,\"live\":{\"state\":\"disconnected\"}}"));
    TestTrue(TEXT("Disconnect releases pending input"),Voice->TypedPendingId.IsEmpty());
    TestTrue(TEXT("Current relay advertises TTS"),Voice->bTypedVoiceSupported);
    Voice->HandleMessage(TEXT("{\"type\":\"status\"}"));
    TestFalse(TEXT("Old relay cannot retain a stale capability"),Voice->bTypedVoiceSupported);
    Voice->bEnabled=false;Voice->ConditionalBeginDestroy();
    return true;
}
#endif
