#include "CausalExperimentRunner.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "Misc/AutomationTest.h"
#include "PuzzleContextVolume.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FCausalExperimentTest, "Capstone.CausalDiscovery.ControlledExperiments",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FCausalExperimentTest::RunTest(const FString& Parameters)
{
    // Synchronous test worlds still need distinct simulated frames for timer dispatch.
    TGuardValue<uint64> RestoreFrameCounter(GFrameCounter, GFrameCounter);
    const auto TickWorld = [](UWorld* World)
    {
        ++GFrameCounter;
        World->Tick(LEVELTICK_All, 0.06f);
    };
    const auto Parse = [this](ACausalExperimentRunner* Runner)
    {
        TSharedPtr<FJsonObject> Root;
        TestTrue(TEXT("Experiment JSON parses"), FJsonSerializer::Deserialize(
            TJsonReaderFactory<>::Create(Runner->GetExperimentJson()), Root));
        return Root;
    };
    // Native test adapters perform synthetic state changes; this is NOT a user's BP/map integration test.
    const auto RunFixture = [&](const FString& Rule, bool bBadReadback, bool bBrokenReset, bool bUnexpected)
    {
        UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
        if (!TestNotNull(TEXT("Test world"), World)) return;
        GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
        APuzzleContextVolume* Volume = World->SpawnActor<APuzzleContextVolume>();
        Volume->AutoIncludeClasses.Add(AStaticMeshActor::StaticClass());
        AStaticMeshActor* A = World->SpawnActor<AStaticMeshActor>();
        AStaticMeshActor* B = World->SpawnActor<AStaticMeshActor>();
        AStaticMeshActor* Target = World->SpawnActor<AStaticMeshActor>();
        ACausalExperimentRunner* Runner = World->SpawnActor<ACausalExperimentRunner>();
        Runner->bWriteOutputFiles = false;
        Runner->ObservationVolume = Volume;
        FCausalExperimentInput Input;
        Input.Actor = A; Input.StateProperty = TEXT("bHidden"); Runner->Inputs.Add(Input);
        Input.Actor = B; Runner->Inputs.Add(Input);
        Runner->Repetitions = 2;
        Runner->ResetSettleSeconds = 0.05f; Runner->ObservationSeconds = 0.05f;
        Runner->TestReset = [=]()
        {
            A->SetActorHiddenInGame(false); B->SetActorHiddenInGame(false);
            if (!bBrokenReset) Target->SetActorHiddenInGame(false);
            return true;
        };
        Runner->TestApply = [=](int32 Mask)
        {
            const bool bA = (Mask & 1) != 0, bB = (Mask & 2) != 0;
            if (!bBadReadback) { A->SetActorHiddenInGame(bA); B->SetActorHiddenInGame(bB); }
            const bool bEffect = Rule == TEXT("input_A") ? bA : Rule == TEXT("input_B") ? bB
                : Rule == TEXT("AND") ? bA && bB : Rule == TEXT("OR") ? bA || bB
                : Rule == TEXT("XOR") ? bA != bB : true;
            Target->SetActorHiddenInGame(bEffect);
            if (bUnexpected) World->GetSubsystem<UCausalDiscoverySubsystem>()->BeginIntervention(A, TEXT("Enter"), 1.0f);
            return true;
        };
        TestTrue(TEXT("Controlled session starts"), Runner->StartExperiment());
        ACausalExperimentRunner* Other = World->SpawnActor<ACausalExperimentRunner>();
        Other->bWriteOutputFiles = false;
        TestFalse(TEXT("Concurrent runner rejected"), Other->StartExperiment());
        for (int32 Tick = 0; Tick < 150 && Runner->IsRunning(); ++Tick)
        {
            TickWorld(World);
            // Independent drift in control AND action windows should not look action-specific.
            if (Rule == TEXT("always") && Runner->Phase == ECausalExperimentPhase::Observing)
                Target->SetActorHiddenInGame(true);
        }
        const auto Root = Parse(Runner);
        if (Root)
        {
            TestTrue(TEXT("Before/after evidence retained"), Root->GetArrayField(TEXT("trials")).Num() > 0
                && Root->GetArrayField(TEXT("trials"))[0]->AsObject()->HasField(TEXT("before_state"))
                && Root->GetArrayField(TEXT("trials"))[0]->AsObject()->HasField(TEXT("after_state")));
            TestFalse(TEXT("No confidence pretending to be causal probability"), Root->HasField(TEXT("confidence")));
            const auto& Effects = Root->GetArrayField(TEXT("discovered_boolean_effects"));
            if (bBrokenReset)
            {
                TestEqual(TEXT("Bad reset stops session"), Runner->Phase, ECausalExperimentPhase::Failed);
                TestEqual(TEXT("Baseline failure reported"), Runner->LastError, FString(TEXT("reset_baseline_mismatch")));
            }
            else if (bBadReadback || bUnexpected)
            {
                TestFalse(TEXT("Invalid actions cannot satisfy coverage"), Root->GetBoolField(TEXT("all_conditions_repeated")));
                TestEqual(TEXT("Invalid transitions cannot propose effects"), Effects.Num(), 0);
                TestEqual(TEXT("All requested attempts retained"), Runner->Records.Num(), 8);
                TestFalse(TEXT("Intervention rejected from analysis"), Runner->Records[1].bValid);
            }
            else
            {
                TestEqual(TEXT("Session completed"), Runner->Phase, ECausalExperimentPhase::Completed);
                TestEqual(TEXT("Two repeats x four conditions"), Runner->Records.Num(), 8);
                TestTrue(TEXT("Complete repeated coverage"), Root->GetBoolField(TEXT("all_conditions_repeated")));
                TestTrue(TEXT("Effect discovered without naming target"), Effects.Num() > 0);
                for (const auto& EffectValue : Effects)
                {
                    const auto Effect = EffectValue->AsObject();
                    TestEqual(TEXT("Target discovered"), Effect->GetStringField(TEXT("target_id")), Target->GetName());
                    const auto& Remaining = Effect->GetArrayField(TEXT("remaining_candidates"));
                    if (Rule == TEXT("XOR"))
                    {
                        TestEqual(TEXT("Unsupported rule not forced into AND/OR"), Remaining.Num(), 0);
                        TestEqual(TEXT("Model mismatch explicit"), Effect->GetStringField(TEXT("assessment")), FString(TEXT("model_mismatch")));
                    }
                    else
                    {
                        TestEqual(TEXT("Exactly one consistent hypothesis"), Remaining.Num(), 1);
                        if (Remaining.Num() == 1) TestEqual(TEXT("Rule matches synthetic fixture"), Remaining[0]->AsString(), Rule);
                        if (Rule == TEXT("always")) TestEqual(TEXT("Control drift not causal"), Effect->GetStringField(TEXT("assessment")), FString(TEXT("not_action_specific")));
                    }
                    for (const auto& Hypothesis : Effect->GetArrayField(TEXT("hypotheses")))
                    {
                        const auto H = Hypothesis->AsObject();
                        TestEqual(TEXT("All eight evidence IDs assigned"), H->GetArrayField(TEXT("consistent_trial_ids")).Num()
                            + H->GetArrayField(TEXT("contradicting_trial_ids")).Num(), 8);
                    }
                }
            }
        }
        TestFalse(TEXT("Observer lock released"), World->GetSubsystem<UCausalDiscoverySubsystem>()->IsControlledExperimentRunning());
        Runner->CancelExperiment();
        GEngine->DestroyWorldContext(World);
        World->DestroyWorld(false);
    };

    for (const FString& Rule : { TEXT("input_A"), TEXT("input_B"), TEXT("AND"), TEXT("OR"), TEXT("XOR"), TEXT("always") })
        RunFixture(Rule, false, false, false);
    RunFixture(TEXT("OR"), true, false, false);
    RunFixture(TEXT("OR"), false, true, false);
    RunFixture(TEXT("OR"), false, false, true);

    // Cancellation, validation, incomplete coverage, and restart with isolated session IDs.
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("Validation world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Volume = World->SpawnActor<APuzzleContextVolume>();
    Volume->AutoIncludeClasses.Add(AStaticMeshActor::StaticClass());
    auto* A = World->SpawnActor<AStaticMeshActor>();
    auto* Target = World->SpawnActor<AStaticMeshActor>();
    auto* Runner = World->SpawnActor<ACausalExperimentRunner>();
    Runner->bWriteOutputFiles = false;
    Runner->ObservationVolume = Volume;
    FCausalExperimentInput Input; Input.Actor = A; Input.StateProperty = TEXT("MissingBool");
    Runner->Inputs.Add(Input);
    TestFalse(TEXT("Unknown input bool rejected"), Runner->StartExperiment());
    Runner->Inputs[0].StateProperty = TEXT("bHidden");
    TestFalse(TEXT("Default reset adapter fails rather than guessing"), Runner->StartExperiment());
    TestEqual(TEXT("Missing adapter visible"), Runner->Phase, ECausalExperimentPhase::Failed);
    Runner->TestReset = [=]() { A->SetActorHiddenInGame(false); Target->SetActorHiddenInGame(false); return true; };
    Runner->TestApply = [=](int32 Mask) { A->SetActorHiddenInGame(true); Target->SetActorHiddenInGame(true); return true; };
    Runner->Repetitions = 2;
    Runner->ResetSettleSeconds = 0.05f; Runner->ObservationSeconds = 0.05f;
    TestTrue(TEXT("Single-input session starts"), Runner->StartExperiment());
    const FString FirstId = Runner->SessionId;
    for (int32 Tick = 0; Tick < 50 && Runner->Records.Num() < 2; ++Tick) TickWorld(World);
    Runner->CancelExperiment();
    TestEqual(TEXT("Cancellation phase retained"), Runner->Phase, ECausalExperimentPhase::Cancelled);
    auto Partial = Parse(Runner);
    if (Partial)
    {
        TestFalse(TEXT("Incomplete repeat coverage is not supported"), Partial->GetBoolField(TEXT("all_conditions_repeated")));
        const auto& Effects = Partial->GetArrayField(TEXT("discovered_boolean_effects"));
        TestTrue(TEXT("Partial evidence still recorded"), Effects.Num() > 0);
        if (Effects.Num()) TestEqual(TEXT("Partial effect not promoted"), Effects[0]->AsObject()->GetStringField(TEXT("assessment")), FString(TEXT("insufficient_coverage")));
    }
    TestTrue(TEXT("Restart allowed"), Runner->StartExperiment());
    TestNotEqual(TEXT("Unique session IDs prevent overwrite"), Runner->SessionId, FirstId);
    TestEqual(TEXT("Restart clears earlier records"), Runner->Records.Num(), 0);
    Runner->CancelExperiment();
    for (int32 Tick = 0; Tick < 5; ++Tick) TickWorld(World);
    TestEqual(TEXT("Cancelled timer cannot restart experiment"), Runner->Phase, ECausalExperimentPhase::Cancelled);
    TestFalse(TEXT("Cancellation releases lock"), World->GetSubsystem<UCausalDiscoverySubsystem>()->IsControlledExperimentRunning());
    GEngine->DestroyWorldContext(World);
    World->DestroyWorld(false);
    return true;
}
#endif
