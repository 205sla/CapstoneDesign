#include "GPTLiveGameComponent.h"
#include "Dom/JsonObject.h"
#include "Misc/AutomationTest.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLiveGameContractTest, "GPTLive.Native.GameResultContract",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FGPTLiveGameContractTest::RunTest(const FString& Parameters)
{
    auto* Component = NewObject<UGPTLiveGameComponent>();
    auto Command = MakeShared<FJsonObject>();
    Command->SetNumberField(TEXT("schema_version"), 1); Command->SetNumberField(TEXT("task_epoch"), 1);
    for (const TCHAR* Key : { TEXT("session_id"), TEXT("map_instance_id"), TEXT("task_id"), TEXT("operation_id") })
        Command->SetStringField(Key, TEXT("test"));
    auto Action = MakeShared<FJsonObject>(); Action->SetStringField(TEXT("action"), TEXT("wait"));
    Command->SetObjectField(TEXT("action"), Action);
    UGPTLiveGameComponent::FOperation Operation; Operation.Command = Command;
    Component->Operations.Add(TEXT("test"), Operation);
    const auto Report = [&](const FString& Json, const FString& Error = TEXT(""))
    { return Component->ReportGameAction(TEXT("test"), TEXT("completed"), TEXT(""), Json, Error); };
    const FString Valid = TEXT("{\"confirmed\":true,\"detail\":\"done\"}");
    TestFalse(TEXT("Missing detail rejected"), Report(TEXT("{\"confirmed\":true}")));
    TestFalse(TEXT("Empty detail rejected"), Report(TEXT("{\"confirmed\":true,\"detail\":\"\"}")));
    TestFalse(TEXT("Numeric detail rejected"), Report(TEXT("{\"confirmed\":true,\"detail\":42}")));
    TestFalse(TEXT("Unknown result key rejected"), Report(TEXT("{\"confirmed\":true,\"detail\":\"done\",\"extra\":true}")));
    TestFalse(TEXT("Flag string rejected"), Report(TEXT("{\"confirmed\":true,\"detail\":\"done\",\"arrived\":\"true\"}")));
    TestFalse(TEXT("Error with spaces rejected"), Report(Valid, TEXT("nav failed")));
    FString Long; for (int I = 0; I < 401; ++I) Long += TEXT("가");
    auto Result = MakeShared<FJsonObject>(); Result->SetBoolField(TEXT("confirmed"), true); Result->SetStringField(TEXT("detail"), Long);
    FString Json; FJsonSerializer::Serialize(Result, TJsonWriterFactory<>::Create(&Json));
    TestFalse(TEXT("Long detail rejected"), Report(Json));
    TestFalse(TEXT("Rejected reports leave operation recoverable"), Component->Operations[TEXT("test")].bTerminal);
    TestEqual(TEXT("Rejected reports consume no event sequence"), Component->Operations[TEXT("test")].Sequence, 0);
    FString Emoji; for (int I = 0; I < 400; ++I) Emoji += TEXT("\U0001F600");
    Result->SetStringField(TEXT("detail"), Emoji); Json.Reset();
    FJsonSerializer::Serialize(Result, TJsonWriterFactory<>::Create(&Json));
    TestTrue(TEXT("400 Unicode code points accepted"), Report(Json));
    TestTrue(TEXT("Valid report commits terminal state"), Component->Operations[TEXT("test")].bTerminal);
    TestFalse(TEXT("Terminal replay rejected"), Report(Valid));
    Action->SetStringField(TEXT("action"),TEXT("hold_plate"));
    auto Args=MakeShared<FJsonObject>(); Args->SetStringField(TEXT("until"),TEXT("cancelled")); Action->SetObjectField(TEXT("arguments"),Args);
    Component->Operations.Add(TEXT("test"),Operation);
    TestFalse(TEXT("Persistent hold cannot complete on passage"),Report(TEXT("{\"confirmed\":true,\"detail\":\"passage\",\"player_passed\":true,\"held_until_passage\":true}")));
    TestFalse(TEXT("Stop alone is not physical release"),Component->ReportGameAction(TEXT("test"),TEXT("cancelled"),TEXT(""),TEXT("{\"confirmed\":true,\"detail\":\"stopped\",\"stopped\":true,\"released\":false}"),TEXT("")));
    TestTrue(TEXT("Real contact may remain running"),Component->ReportGameAction(TEXT("test"),TEXT("running"),TEXT("holding"),TEXT("{\"confirmed\":true,\"detail\":\"contact\",\"plate_held\":true}"),TEXT("")));
    TestTrue(TEXT("Confirmed physical release cancels hold"),Component->ReportGameAction(TEXT("test"),TEXT("cancelled"),TEXT(""),TEXT("{\"confirmed\":true,\"detail\":\"released\",\"stopped\":true,\"released\":true}"),TEXT("")));
    return true;
}
#endif
