#include "TVHeadComponent.h"
#include "Misc/AutomationTest.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Engine/World.h"
#include "Engine/Engine.h"
#include "GameFramework/Actor.h"
#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTVHeadLifecycleTest,"TVHead.Presentation.Lifecycle",EAutomationTestFlags::EditorContext|EAutomationTestFlags::EngineFilter)
bool FTVHeadLifecycleTest::RunTest(const FString& Parameters)
{
    UWorld* World=UWorld::CreateWorld(EWorldType::Game,false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Actor=World->SpawnActor<AActor>();
    auto* TV=NewObject<UTVHeadComponent>(Actor);Actor->AddInstanceComponent(TV);TV->RegisterComponent();
    auto Send=[&](const TCHAR* Json){TSharedPtr<FJsonObject> O;FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(FString(Json)),O);TV->Message(O);};
    Send(TEXT("{\"type\":\"speech.stream\",\"stream_id\":\"session-1\"}"));
    Send(TEXT("{\"type\":\"expression.result\",\"stream_id\":\"session-1\",\"utterance_id\":\"u1\",\"revision\":1,\"expression_id\":\"happy\",\"confidence\":0.9,\"intensity\":1}"));
    TV->Envelopes.Add({TEXT("u1"),0,480,.8f});TV->Playback(240,false);TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("No smile before audio playback"),TV->CurrentExpression,FString(TEXT("neutral")));
    TV->Playback(240,true);TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("Matching playing utterance selects smile"),TV->CurrentExpression,FString(TEXT("happy")));
    TestTrue(TEXT("Mouth follows played PCM envelope"),TV->MouthOpen>0);
    Send(TEXT("{\"type\":\"expression.result\",\"stream_id\":\"old-session\",\"utterance_id\":\"u1\",\"revision\":2,\"expression_id\":\"apologetic\",\"confidence\":0.9,\"intensity\":1}"));
    TestEqual(TEXT("Old session ignored"),TV->Faces[TEXT("u1")].Name,FString(TEXT("happy")));
    Send(TEXT("{\"type\":\"expression.result\",\"stream_id\":\"session-1\",\"utterance_id\":\"u1\",\"revision\":0,\"expression_id\":\"concerned\",\"confidence\":0.9,\"intensity\":1}"));
    TestEqual(TEXT("Old revision ignored"),TV->Faces[TEXT("u1")].Revision,1);
    Send(TEXT("{\"type\":\"speech.cancel\",\"stream_id\":\"session-1\",\"utterance_id\":\"u1\"}"));TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("Cancellation beats minimum display hold"),TV->CurrentExpression,FString(TEXT("neutral")));
    Send(TEXT("{\"type\":\"expression.result\",\"stream_id\":\"session-1\",\"utterance_id\":\"u1\",\"revision\":3,\"expression_id\":\"happy\",\"confidence\":0.9,\"intensity\":1}"));
    TestFalse(TEXT("Cancelled response cannot return"),TV->Faces.Contains(TEXT("u1")));
    Send(TEXT("{\"type\":\"expression.result\",\"stream_id\":\"session-1\",\"utterance_id\":\"u2\",\"revision\":1,\"expression_id\":\"happy\",\"confidence\":0.9,\"intensity\":1}"));
    TV->Envelopes.Add({TEXT("u2"),480,960,.8f});TV->Playback(720,true);TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("Next utterance plays normally"),TV->CurrentExpression,FString(TEXT("happy")));
    Send(TEXT("{\"type\":\"expression.status\",\"stream_id\":\"session-1\",\"code\":\"expression_timeout\"}"));
    TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("Analysis failure clears previous emotion"),TV->CurrentExpression,FString(TEXT("neutral")));
    TestTrue(TEXT("Analysis failure does not stop local mouth animation"),TV->MouthOpen>0);
    Send(TEXT("{\"type\":\"expression.user_start\",\"stream_id\":\"session-1\",\"utterance_id\":\"h1\"}"));
    Send(TEXT("{\"type\":\"expression.result\",\"source\":\"user\",\"stream_id\":\"session-1\",\"utterance_id\":\"h1\",\"revision\":1,\"expression_id\":\"concerned\",\"confidence\":0.9,\"intensity\":1}"));
    TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("AI audio wins even with no AI classification"),TV->CurrentExpression,FString(TEXT("neutral")));
    TestEqual(TEXT("Actual playback owns expression priority"),TV->CurrentExpressionSource,FString(TEXT("ai")));
    TV->Playback(960,false);TV->TickComponent(1,LEVELTICK_All,nullptr);
    TestEqual(TEXT("Human reaction when AI is silent"),TV->CurrentExpression,FString(TEXT("concerned")));
    TestEqual(TEXT("Listening cannot animate mouth"),TV->MouthOpen,0.f);
    Send(TEXT("{\"type\":\"expression.result\",\"stream_id\":\"session-1\",\"utterance_id\":\"u2\",\"revision\":2,\"expression_id\":\"happy\",\"confidence\":0.9,\"intensity\":1}"));
    Send(TEXT("{\"type\":\"expression.status\",\"source\":\"user\",\"stream_id\":\"session-1\",\"code\":\"expression_timeout\"}"));
    TestTrue(TEXT("Listener failure leaves AI face intact"),TV->Faces.Contains(TEXT("u2")));
    TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("Heard AI face holds after playback"),TV->CurrentExpression,FString(TEXT("happy")));
    TV->LastAudibleAt-=2;TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("AI hold expires"),TV->CurrentExpression,FString(TEXT("neutral")));
    Send(TEXT("{\"type\":\"expression.result\",\"source\":\"user\",\"stream_id\":\"session-1\",\"utterance_id\":\"h1\",\"revision\":2,\"expression_id\":\"happy\",\"confidence\":0.9,\"intensity\":1}"));
    Send(TEXT("{\"type\":\"expression.user_revision\",\"stream_id\":\"session-1\",\"utterance_id\":\"h1\",\"revision\":3,\"final\":true}"));
    TV->TickComponent(.02f,LEVELTICK_All,nullptr);
    TestEqual(TEXT("Final correction immediately revokes provisional emotion"),TV->CurrentExpression,FString(TEXT("neutral")));
    Send(TEXT("{\"type\":\"expression.result\",\"source\":\"user\",\"stream_id\":\"session-1\",\"utterance_id\":\"h1\",\"revision\":2,\"expression_id\":\"happy\",\"confidence\":0.9,\"intensity\":1}"));
    TestTrue(TEXT("Late partial cannot restore emotion"),TV->ListenerFace.Name.IsEmpty());
    Send(TEXT("{\"type\":\"expression.user_start\",\"stream_id\":\"session-1\",\"utterance_id\":\"h2\"}"));
    Send(TEXT("{\"type\":\"expression.result\",\"source\":\"user\",\"stream_id\":\"session-1\",\"utterance_id\":\"h1\",\"revision\":4,\"expression_id\":\"happy\",\"confidence\":0.9,\"intensity\":1}"));
    TestTrue(TEXT("Old human turn cannot replace newer listener"),TV->ListenerFace.Name.IsEmpty());
    TV->ResetSpeech();TestTrue(TEXT("Disconnect clears all identity and envelopes"),TV->StreamId.IsEmpty()&&TV->Envelopes.IsEmpty());
    TestTrue(TEXT("Disconnect also clears listener and holds"),TV->ListenerId.IsEmpty()&&TV->LastAIId.IsEmpty());
    GEngine->DestroyWorldContext(World);World->DestroyWorld(false);
    return true;
}
#endif
