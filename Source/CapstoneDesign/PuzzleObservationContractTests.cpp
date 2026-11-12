#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationMetadata.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleAgentMemoryComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/TargetPoint.h"
#include "Engine/World.h"
#include "Engine/EngineBaseTypes.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/Character.h"
#include "GameFramework/WorldSettings.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleObservationContractTest, "Capstone.CausalDiscovery.ObservationContract",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FPuzzleObservationContractTest::RunTest(const FString& Parameters)
{
    TGuardValue<uint64> RestoreFrame(GFrameCounter, GFrameCounter);
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("isolated world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>();
    Observer->bWriteOutputFiles = false;
    auto* Volume = World->SpawnActor<APuzzleContextVolume>();
    auto* Platform = World->SpawnActor<AStaticMeshActor>();
    Platform->Tags = { TEXT("Observation.Kind.Platform"), TEXT("Observation.Color.Green"), TEXT("Observation.Use.None") };
    auto* Hazard = World->SpawnActor<AStaticMeshActor>();
    Hazard->Tags = { TEXT("Observation.Kind.Hazard"), TEXT("Observation.Color.Red"), TEXT("Observation.Use.None") };
    Volume->ExpectedObservedActors = { Platform, Hazard };
    TestTrue(TEXT("Platform and hazard pass the actual volume checklist"), Volume->GetObservationSetupIssues().IsEmpty());
    TestEqual(TEXT("Moving platform has distinct public kind, not a pressure plate"), PuzzleObservationMetadata::Read(*Platform).Kind, FString(TEXT("platform")));
    TestEqual(TEXT("Hazard public kind"), PuzzleObservationMetadata::Read(*Hazard).Kind, FString(TEXT("hazard")));
    Hazard->Tags.Add(TEXT("Observation.Kind.Lever"));
    TestTrue(TEXT("New kind does not hide conflicting kinds"), PuzzleObservationMetadata::Read(*Hazard).Issues.Contains(TEXT("conflicting_kinds")));
    Hazard->Tags.Remove(TEXT("Observation.Kind.Lever"));
    Hazard->Tags.Add(TEXT("Observation.Kind.Unsupported"));
    TestTrue(TEXT("Unknown kinds still fail validation"), PuzzleObservationMetadata::Read(*Hazard).Issues.Contains(TEXT("invalid_kind")));
    Hazard->Tags.Remove(TEXT("Observation.Kind.Unsupported"));
    auto* OutsidePlatform = World->SpawnActor<AStaticMeshActor>(FVector(3000, 0, 0), FRotator::ZeroRotator);
    OutsidePlatform->Tags = Platform->Tags;
    auto* Lever = World->SpawnActor<AStaticMeshActor>();
    Lever->GetStaticMeshComponent()->SetMobility(EComponentMobility::Movable);
    Lever->Tags = { TEXT("Observation.Kind.Lever"), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.AI"),
        TEXT("PrivateEffect.OpensDoor"), TEXT("Observation.Effect.HiddenAnswer") };
    auto Meta = PuzzleObservationMetadata::Read(*Lever);
    TestEqual(TEXT("Explicit color"), Meta.Color, FString(TEXT("yellow")));
    TestEqual(TEXT("Explicit user"), Meta.InteractionActor, FString(TEXT("ai")));
    TestTrue(TEXT("Unknown public vocabulary is reported"), Meta.Issues.Contains(TEXT("unsupported_observation_tag")));
    Lever->Tags.Remove(TEXT("Observation.Effect.HiddenAnswer"));
    Lever->Tags.Add(TEXT("Observation.Use.Player"));
    Meta = PuzzleObservationMetadata::Read(*Lever);
    TestEqual(TEXT("Conflicting permission is unknown, not both"), Meta.InteractionActor, FString(TEXT("unknown")));
    TestFalse(TEXT("Conflict invalidates metadata"), Meta.Issues.IsEmpty());
    Lever->Tags.Remove(TEXT("Observation.Use.Player"));
    auto* Device = NewObject<UPuzzleDeviceComponent>(Lever, TEXT("Device"));
    Lever->AddInstanceComponent(Device); Device->RegisterComponent();
    auto* Probe = World->SpawnActor<ATargetPoint>();
    Probe->Tags.Add(TEXT("Observation.NavTarget"));
    Probe->Tags.Add(TEXT("Observation.Kind.Waypoint"));
    auto* NavOnly = World->SpawnActor<ATargetPoint>(); NavOnly->Tags.Add(TEXT("Observation.NavTarget"));
    auto* Background = World->SpawnActor<AStaticMeshActor>();
    auto* UntaggedDevice = World->SpawnActor<AStaticMeshActor>();
    auto* UntaggedComponent = NewObject<UPuzzleDeviceComponent>(UntaggedDevice);
    UntaggedDevice->AddInstanceComponent(UntaggedComponent); UntaggedComponent->RegisterComponent();
    auto* Pawn = World->SpawnActor<ACharacter>();
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(Pawn);
    Memory->bWriteFiles = false;
    Pawn->AddInstanceComponent(Memory); Memory->RegisterComponent();
    // No navigation system is constructed in this isolated world.
    World->InitializeActorsForPlay(FURL());
    World->GetWorldSettings()->NotifyBeginPlay();
    TestTrue(TEXT("Manual first sample"), Observer->StartRecording());
    Memory->RefreshObservation();
    for (AActor* Excluded : { static_cast<AActor*>(NavOnly), static_cast<AActor*>(Background), static_cast<AActor*>(UntaggedDevice) })
    {
        TestFalse(TEXT("No Kind tag: geometry, NavTarget and device components cannot opt in"),
            Observer->Entities.Contains(PuzzleObservationPolicy::AutomaticId(*Excluded, TEXT("entity-"))));
        TestFalse(TEXT("Excluded objects are not disclosed to agent"), Memory->CanCurrentlyObserve(Excluded));
    }
    Background->Tags.Add(TEXT("observation.kind.bridge")); Observer->SampleNow();
    TestTrue(TEXT("Runtime Kind addition enables observation case-insensitively"), Memory->CanCurrentlyObserve(Background));
    Background->Tags.Add(TEXT("IgnoreCausalDiscovery")); Observer->SampleNow();
    TestFalse(TEXT("Explicit exclusion overrides Kind tag"), Memory->CanCurrentlyObserve(Background));
    for (auto* Actor : { Platform, Hazard })
    {
        const FString Id = PuzzleObservationPolicy::AutomaticId(*Actor, TEXT("entity-"));
        if (TestTrue(TEXT("Tagged mechanism collected in current volume"), Observer->Entities.Contains(Id)))
        {
            const auto Json = Observer->StateObject(Observer->Entities[Id]);
            TestTrue(TEXT("New public metadata is valid in exported JSON"), Json->GetObjectField(TEXT("public_metadata"))->GetBoolField(TEXT("valid")));
            TestEqual(TEXT("Kind alone grants no interaction action"), Json->GetArrayField(TEXT("available_actions")).Num(), 0);
        }
        const auto View = Memory->GetView();
        const auto Current = View->GetObjectField(TEXT("entities"));
        if (TestTrue(TEXT("Tagged mechanism reaches agent observation"), Current->HasField(Id)))
        {
            TestTrue(TEXT("Tagged environmental object retained for AI"), Current->GetObjectField(Id)->GetBoolField(TEXT("ai_relevant")));
            TestEqual(TEXT("Environmental object is not an interactable"), Current->GetObjectField(Id)->GetStringField(TEXT("model_kind")), FString(TEXT("observed_object")));
        }
    }
    TestFalse(TEXT("New kind does not disclose a platform outside the volume"), Memory->CanCurrentlyObserve(OutsidePlatform));
    const FString Key = PuzzleObservationPolicy::AutomaticId(*Lever, TEXT("entity-"));
    TestTrue(TEXT("No truth tags exported"), !Observer->GetCurrentStateJson().Contains(TEXT("OpensDoor")) &&
        !Observer->GetCurrentStateJson().Contains(TEXT("HiddenAnswer")));
    TestTrue(TEXT("Tagged probe without gameplay component is collected"),
        Observer->Entities.Contains(PuzzleObservationPolicy::AutomaticId(*Probe, TEXT("entity-"))));
    TestTrue(TEXT("Pawn collected"), Observer->Entities.Contains(PuzzleObservationPolicy::AutomaticId(*Pawn, TEXT("entity-"))));
    if (TestTrue(TEXT("Navigation sample exists"), Observer->Navigation.IsValid()))
    {
        const auto& Queries = Observer->Navigation->GetArrayField(TEXT("queries"));
        TestEqual(TEXT("One pawn to one explicit probe"), Queries.Num(), 1);
        if (Queries.Num() == 1)
            TestEqual(TEXT("No navigation data is unknown, not unreachable"),
                Queries[0]->AsObject()->GetStringField(TEXT("status")), FString(TEXT("unknown")));
    }
    const int32 Before = Observer->Revision;
    Lever->Tags.Remove(TEXT("Observation.Color.Yellow")); Lever->Tags.Add(TEXT("Observation.Color.Brown"));
    Lever->SetActorScale3D(FVector(2)); Lever->SetActorEnableCollision(false);
    Observer->SampleNow();
    TestTrue(TEXT("Metadata/geometry change advances revision"), Observer->Revision > Before);
    TestTrue(TEXT("Color change replayable as full upsert"), Observer->TestEvents.Last()->GetArrayField(TEXT("updated_entities")).Num() > 0);
    TestEqual(TEXT("Actor collision state captured"), Observer->Entities[Key].Snapshot.State.FindRef(TEXT("actor.collision_enabled")), FString(TEXT("false")));
    TestTrue(TEXT("Scale captured"), Observer->Entities[Key].Snapshot.State.Contains(TEXT("actor.scale")));
    TestTrue(TEXT("Bounds captured"), Observer->Entities[Key].Snapshot.State.Contains(
        TEXT("component.") + Lever->GetStaticMeshComponent()->GetName() + TEXT(".bounds_extent")));
    TestTrue(TEXT("Interaction still succeeds"), Device->Interact(Pawn));
    TestEqual(TEXT("Device reports outcome and clears pending attempt"), Observer->PendingActions.Num(), 0);
    TestFalse(TEXT("Invalid actor is rejected"), Device->Interact(nullptr));
    TestEqual(TEXT("Rejected interaction does not remain pending"), Observer->PendingActions.Num(), 0);
    int32 Accepted = 0, Rejected = 0;
    for (const auto& Event : Observer->TestEvents)
    {
        if (Event->GetStringField(TEXT("type")) != TEXT("action_result")) continue;
        if (Event->GetStringField(TEXT("outcome")) == TEXT("accepted")) ++Accepted; else ++Rejected;
    }
    TestEqual(TEXT("Accepted outcome"), Accepted, 1); TestEqual(TEXT("Rejected outcome"), Rejected, 1);
    const FString Attempt = Observer->RecordAction(Lever, TEXT("Probe"), Pawn);
    TestTrue(TEXT("Explicit action result"), Observer->RecordActionResult(Attempt, true, TEXT("test")));
    TestFalse(TEXT("Duplicate outcome rejected"), Observer->RecordActionResult(Attempt, false));
    TestFalse(TEXT("Unknown outcome rejected"), Observer->RecordActionResult(TEXT("other-session:1"), true));
    TestTrue(TEXT("Explicit stage start"), Observer->RecordStageEvent(TEXT("stage_01"), false));
    TestTrue(TEXT("Explicit stage complete"), Observer->RecordStageEvent(TEXT("stage_01"), true));
    TestFalse(TEXT("Empty stage rejected"), Observer->RecordStageEvent(NAME_None, true));
    Lever->Tags.Add(TEXT("Observation.Color.Red")); Observer->SampleNow();
    TestFalse(TEXT("Conflict represented in snapshot"), Observer->Entities[Key].Metadata->GetBoolField(TEXT("valid")));
    Observer->StopRecording();
    World->EndPlay(EEndPlayReason::Quit);
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
