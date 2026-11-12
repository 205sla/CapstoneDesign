#include "CausalDiscoverySubsystem.h"
#include "Camera/PlayerCameraManager.h"
#include "Engine/StaticMeshActor.h"
#include "Components/StaticMeshComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Misc/AutomationTest.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FCausalDiscoveryJsonTest, "Capstone.CausalDiscovery.JsonEvidence",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FCausalDiscoveryJsonTest::RunTest(const FString& Parameters)
{
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("Isolated test world"), World)) return false;
    UCausalDiscoverySubsystem* Recorder = World->GetSubsystem<UCausalDiscoverySubsystem>();
    if (!TestNotNull(TEXT("World recorder"), Recorder)) { World->DestroyWorld(false); return false; }
    Recorder->bWriteOutputFiles = false; // Never overwrite the user's Saved/AI evidence.
    World->SpawnActor<APuzzleContextVolume>()->AutoIncludeClasses.Add(AStaticMeshActor::StaticClass());
    AStaticMeshActor* Source = World->SpawnActor<AStaticMeshActor>();
    AStaticMeshActor* Target = World->SpawnActor<AStaticMeshActor>();
    Target->GetStaticMeshComponent()->SetMobility(EComponentMobility::Movable);
    APlayerController* Controller = World->SpawnActor<APlayerController>();
    APlayerCameraManager* Camera = World->SpawnActor<APlayerCameraManager>();

    // The per-pass reflection cache stores field selection, never live actor/component values.
    auto* CaptureDevice = NewObject<UPuzzleDeviceComponent>(Source);
    Source->AddInstanceComponent(CaptureDevice); CaptureDevice->RegisterComponent();
    UCausalDiscoverySubsystem::FPropertySelectionCache PropertyCache;
    const auto Plain = Recorder->CaptureActor(*Source, true);
    const auto Cached = Recorder->CaptureActor(*Source, true, &PropertyCache);
    TestTrue(TEXT("Cached property selection preserves automatic state"), Plain.State.OrderIndependentCompareEqual(Cached.State));
    CaptureDevice->bDeviceActive = true;
    const auto Changed = Recorder->CaptureActor(*Source, true, &PropertyCache);
    const auto ChangedPlain = Recorder->CaptureActor(*Source, true);
    TestTrue(TEXT("Reused property selection reads fresh component values"), Changed.State.OrderIndependentCompareEqual(ChangedPlain.State));
    TestFalse(TEXT("Property cache does not freeze device state"), Cached.State.OrderIndependentCompareEqual(Changed.State));
    CaptureDevice->bDeviceActive = false;

    TestTrue(TEXT("Control starts without performing an action"), Recorder->BeginControlObservation(Source, TEXT("Enter"), 1.0f));
    TestFalse(TEXT("Controller excluded"), Recorder->BeforeSnapshot.Contains(Recorder->StableActorId(*Controller)));
    TestFalse(TEXT("Camera manager excluded"), Recorder->BeforeSnapshot.Contains(Recorder->StableActorId(*Camera)));
    TestTrue(TEXT("Source state captured"), Recorder->BeforeSnapshot.Contains(Recorder->StableActorId(*Source)));
    const FString FirstContext = Recorder->ActiveContextKey;
    // Advance only the test clock used by completion validation, without running gameplay.
    const auto Finish = [&]() { Recorder->ActiveStartedGameSeconds -= 1.0; return Recorder->CompleteActiveIntervention(); };
    TestTrue(TEXT("Control completes"), Finish());
    TestEqual(TEXT("Control does not invent causal edges"), Recorder->EvidenceByKey.Num(), 0);

    // A no-change intervention precedes the first discovery; it must count in the denominator.
    Recorder->BeginIntervention(Source, TEXT("Enter"), 1.0f);
    TestEqual(TEXT("Control/intervention share matched context"), Recorder->ActiveContextKey, FirstContext);
    Finish();
    Recorder->BeginIntervention(Source, TEXT("Enter"), 1.0f);
    Target->SetActorHiddenInGame(true);
    Finish();
    TSharedPtr<FJsonObject> Graph;
    TestTrue(TEXT("Graph JSON parses"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Recorder->GetCausalGraphJson()), Graph));
    const auto& Edges = Graph->GetArrayField(TEXT("edges"));
    TestTrue(TEXT("Hidden state yields a candidate"), Edges.Num() > 0);
    for (const auto& EdgeValue : Edges)
    {
        const auto Edge = EdgeValue->AsObject();
        TestEqual(TEXT("Prior no-change trial counted"), Edge->GetObjectField(TEXT("evidence"))->GetIntegerField(TEXT("interventions")), 2);
        TestEqual(TEXT("Observed rate 1/2"), Edge->GetNumberField(TEXT("observed_change_rate")), 0.5);
        TestEqual(TEXT("Matched control counted"), Edge->GetObjectField(TEXT("evidence"))->GetIntegerField(TEXT("controls")), 1);
        TestEqual(TEXT("Control had no effect"), Edge->GetNumberField(TEXT("control_change_rate")), 0.0);
        TestFalse(TEXT("No misleading confidence field"), Edge->HasField(TEXT("confidence")));
        TestEqual(TEXT("Evidence points to discovery trial"),
            Edge->GetObjectField(TEXT("evidence"))->GetArrayField(TEXT("observed_change_ids"))[0]->AsString(), FString(TEXT("exp-0003")));
    }

    Recorder->BeginIntervention(Source, TEXT("Enter"), 1.0f);
    TestNotEqual(TEXT("Different start state separated"), Recorder->ActiveContextKey, FirstContext);
    TestFalse(TEXT("Concurrent action rejected"), Recorder->BeginIntervention(Source, TEXT("Leave"), 1.0f));
    Finish();
    TestFalse(TEXT("Concurrent action invalidates active evidence"), Recorder->Trials.Last().bValid);
    Recorder->BeginIntervention(Source, TEXT("Enter"), 1.0f);
    Recorder->CompleteActiveIntervention();
    TestFalse(TEXT("Early completion not pooled with full window"), Recorder->Trials.Last().bValid);

    Target->SetActorHiddenInGame(false);
    Recorder->BeginIntervention(Source, TEXT("Enter"), 2.0f);
    TestNotEqual(TEXT("Different window separated"), Recorder->ActiveContextKey, FirstContext);
    Recorder->CancelActiveIntervention();
    Recorder->BeginIntervention(Source, TEXT("Enter"), 1.0f);
    Target->SetActorLocation(FVector(2000, 0, 0));
    Finish();
    TestTrue(TEXT("Target leaving volume still observed"), Recorder->Trials.Last().Changes.ContainsByPredicate(
        [](const auto& Change) { return Change.Property == TEXT("actor.location"); }));

    using FSnapshot = UCausalDiscoverySubsystem::FActorSnapshot;
    FSnapshot A; A.Id = TEXT("fixture");
    A.State.Add(TEXT("actor.location"), TEXT("0,0,0"));
    A.State.Add(TEXT("actor.rotation"), TEXT("0,179.5,0"));
    A.State.Add(TEXT("property.Float"), TEXT("1.0"));
    A.FloatingProperties.Add(TEXT("property.Float"));
    FSnapshot B = A;
    B.State[TEXT("actor.location")] = TEXT("0.5,0,0");
    B.State[TEXT("actor.rotation")] = TEXT("0,-179.5,0");
    B.State[TEXT("property.Float")] = TEXT("1.005");
    TMap<FString, FSnapshot> Before, After;
    Before.Add(A.Id, A); After.Add(B.Id, B);
    TestEqual(TEXT("Translation jitter/angle wrap/float jitter ignored"), Recorder->DiffSnapshots(Before, After).Num(), 0);
    B.State[TEXT("actor.location")] = TEXT("150,0,0"); After[B.Id] = B;
    TestEqual(TEXT("Door-sized movement retained"), Recorder->DiffSnapshots(Before, After).Num(), 1);

    TSharedPtr<FJsonObject> Log;
    TestTrue(TEXT("Observation log parses"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Recorder->GetInterventionLogJson()), Log));
    TestTrue(TEXT("Before state preserved in record"), Log->GetArrayField(TEXT("interventions"))[0]->AsObject()->HasField(TEXT("before_state")));
    World->DestroyWorld(false);
    return true;
}
#endif
