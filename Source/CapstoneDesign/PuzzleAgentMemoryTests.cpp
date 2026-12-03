#include "PuzzleAgentMemoryComponent.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "Components/BoxComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Engine/StaticMeshActor.h"
#include "GameFramework/Character.h"
#include "Dom/JsonObject.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleAgentMemoryTest, "Capstone.CausalDiscovery.AgentVolumeMemory",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleAgentMemoryTest::RunTest(const FString& Parameters)
{
    // Isolated world: no BeginPlay, network, model calls, navigation moves or disk writes.
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>(); Observer->bWriteOutputFiles = false;
    auto* RoomA = World->SpawnActor<APuzzleContextVolume>(); RoomA->PuzzleId = TEXT("room_a");
    auto* RoomB = World->SpawnActor<APuzzleContextVolume>(); RoomB->PuzzleId = TEXT("room_b");
    RoomB->SetActorLocation(FVector(2000, 0, 0));
    auto* Pawn = World->SpawnActor<ACharacter>();
    Observer->StartRecording();
    TestTrue(TEXT("No companion is valid empty observation"), Observer->bSampleValid);
    TestEqual(TEXT("No companion never falls back to all rooms"), Observer->Entities.Num(), 0);
    TestEqual(TEXT("No companion does not reveal level layout"), Observer->Layout.Num(), 0);
    Observer->StopRecording();
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(Pawn); Memory->bWriteFiles = false;
    Pawn->AddInstanceComponent(Memory); Memory->RegisterComponent(); Memory->InitializeObservation();
    auto* LeverA = World->SpawnActor<AStaticMeshActor>(); LeverA->SetActorLocation(FVector(100, 0, 0));
    auto* LeverB = World->SpawnActor<AStaticMeshActor>(); LeverB->SetActorLocation(FVector(2100, 0, 0));
    LeverA->Tags = { TEXT("Observation.Kind.Lever"), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.Both") };
    LeverB->Tags = LeverA->Tags;
    auto* DeviceA = NewObject<UPuzzleDeviceComponent>(LeverA);
    LeverA->AddInstanceComponent(DeviceA); DeviceA->RegisterComponent();
    auto* DeviceB = NewObject<UPuzzleDeviceComponent>(LeverB);
    LeverB->AddInstanceComponent(DeviceB); DeviceB->RegisterComponent();
    const FString A = PuzzleObservationPolicy::AutomaticId(*LeverA, TEXT("entity-"));
    const FString B = PuzzleObservationPolicy::AutomaticId(*LeverB, TEXT("entity-"));
    // Global recorder's explicit inclusions cannot grant remote knowledge to an AI.
    RoomA->AdditionalActors.Add(LeverB); RoomB->AdditionalActors.Add(Pawn);
    RoomA->ExpectedObservedActors.Add(LeverB);
    RoomA->DeclaredNextPuzzleIds.Add(RoomB->PuzzleId);
    TestTrue(TEXT("Checklist catches outside origin even if globally included"), RoomA->GetObservationSetupIssues().ContainsByPredicate(
        [](const FString& Issue) { return Issue.Contains(TEXT("actor_origin_outside_volume")); }));
    Observer->StartRecording();
    TestTrue(TEXT("Memory receives structured state without full-level JSON serialization"), Observer->bCurrentStateJsonDirty);
    const auto SourceSnapshot = Observer->GetCurrentStateSnapshot();
    TestFalse(TEXT("Agent enrichment does not mutate recorder entities"),
        SourceSnapshot->GetObjectField(TEXT("entities"))->GetObjectField(A)->HasField(TEXT("ai_relevant")));
    TestTrue(TEXT("A disclosed"), Memory->CanCurrentlyObserve(LeverA));
    TestFalse(TEXT("B not disclosed by AdditionalActors"), Memory->CanCurrentlyObserve(LeverB));
    TestFalse(TEXT("No B in current JSON or history before entry"), Memory->GetAgentStateJson().Contains(B));
    TestFalse(TEXT("Recorder never captures future room through explicit references"), Observer->Entities.Contains(B));
    TestEqual(TEXT("Recorder layout contains entered room only"), Observer->Layout.Num(), 1);
    TestFalse(TEXT("Future room layout is not exported"), Observer->GetCurrentStateJson().Contains(TEXT("room_b")));
    DeviceA->Interact(Pawn);
    TestTrue(TEXT("Witnessed action retained"), Memory->GetAgentStateJson().Contains(TEXT("action_result")));
    Pawn->SetActorLocation(FVector(1000, 0, 0));
    TestFalse(TEXT("Execution gate closes before next sample"), Memory->CanCurrentlyObserve(LeverA));
    Memory->RefreshObservation();
    auto View = Memory->GetView();
    TestTrue(TEXT("Between rooms is not an observation error"), Observer->bSampleValid);
    TestEqual(TEXT("Recorder stops collection after exit"), Observer->Entities.Num(), 0);
    TestEqual(TEXT("No live entities outside"), View->GetObjectField(TEXT("entities"))->Values.Num(), 0);
    TestTrue(TEXT("A's last seen active state remembered"), View->GetObjectField(TEXT("remembered_entities"))->GetObjectField(A)->GetBoolField(TEXT("device_active")));
    const int32 Sequence = static_cast<int32>(View->GetNumberField(TEXT("experience_sequence")));
    DeviceA->Interact(Pawn); DeviceB->Interact(Pawn);
    TestTrue(TEXT("Unobserved interactions are not recorder failures"), Observer->LastError.IsEmpty());
    Memory->RefreshObservation(); View = Memory->GetView();
    TestEqual(TEXT("Unwitnessed actions create no experience"), static_cast<int32>(View->GetNumberField(TEXT("experience_sequence"))), Sequence);
    TestTrue(TEXT("Hidden A change cannot update its memory"), View->GetObjectField(TEXT("remembered_entities"))->GetObjectField(A)->GetBoolField(TEXT("device_active")));
    TestFalse(TEXT("Remembered visibility never leaks into global snapshot"),
        SourceSnapshot->GetObjectField(TEXT("entities"))->GetObjectField(A)->HasField(TEXT("visibility")));
    TestFalse(TEXT("B never visited remains unknown"), Memory->GetAgentStateJson().Contains(B));
    Pawn->SetActorLocation(FVector(2000, 0, 0)); Memory->RefreshObservation();
    TestTrue(TEXT("Entry B reveals B"), Memory->CanCurrentlyObserve(LeverB));
    TestFalse(TEXT("Old room no longer collected"), Observer->Entities.Contains(A));
    TestTrue(TEXT("New room collected on actual entry"), Observer->Entities.Contains(B));
    TestFalse(TEXT("A remains memory"), Memory->CanCurrentlyObserve(LeverA));
    TestTrue(TEXT("B current baseline is active"), Memory->GetView()->GetObjectField(TEXT("entities"))->GetObjectField(B)->GetBoolField(TEXT("device_active")));
    for (int32 I = 0; I < 150; ++I)
    {
        LeverB->SetActorLocation(FVector(I % 2 ? 2100 : 2200, 0, 0)); Memory->RefreshObservation();
    }
    const auto Related = Memory->GetModelContext()->GetArrayField(TEXT("related_episodes"));
    TestEqual(TEXT("First-room witnessed action retrieved beyond recent 128"), Related.Num(), 1);
    if (!Related.IsEmpty()) TestTrue(TEXT("Retrieved experience is about the old lever"), Related[0]->AsObject()->GetStringField(TEXT("detail")).Contains(A));
    Pawn->SetActorLocation(FVector(0, 0, 0)); Memory->RefreshObservation();
    TestFalse(TEXT("Reentry refreshes A to current inactive state"), Memory->GetView()->GetObjectField(TEXT("entities"))->GetObjectField(A)->GetBoolField(TEXT("device_active")));
    bool bFreshBaseline = false;
    for (const auto& Value : Memory->GetView()->GetArrayField(TEXT("recent_experiences")))
    {
        const auto Event = Value->AsObject(), Data = Event->GetObjectField(TEXT("data"));
        FString Id; Data->TryGetStringField(TEXT("entity_id"), Id);
        const int32 Number = FCString::Atoi(*Event->GetStringField(TEXT("event_id")).RightChop(11));
        if (Id == A && Number > Sequence && Event->GetStringField(TEXT("type")) == TEXT("entity_observed"))
            bFreshBaseline = !Data->HasField(TEXT("before"));
    }
    TestTrue(TEXT("Reentry is a fresh baseline without invented absent deltas"), bFreshBaseline);
    // A second companion may observe another room, but cannot share its knowledge implicitly.
    FActorSpawnParameters OtherSpawn; OtherSpawn.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
    auto* OtherPawn = World->SpawnActor<ACharacter>(FVector(2000, 200, 0), FRotator::ZeroRotator, OtherSpawn);
    auto* OtherMemory = NewObject<UPuzzleAgentMemoryComponent>(OtherPawn); OtherMemory->bWriteFiles = false;
    OtherPawn->AddInstanceComponent(OtherMemory); OtherMemory->RegisterComponent(); OtherMemory->InitializeObservation();
    Observer->SampleNow();
    TestTrue(TEXT("Recorder collects union of occupied companion rooms"), Observer->Entities.Contains(A) && Observer->Entities.Contains(B));
    TestTrue(TEXT("Second companion observes its room"), OtherMemory->CanCurrentlyObserve(LeverB));
    TestFalse(TEXT("Second companion cannot observe first room"), OtherMemory->CanCurrentlyObserve(LeverA));
    TestFalse(TEXT("First companion does not inherit second room live access"), Memory->CanCurrentlyObserve(LeverB));
    OtherPawn->Destroy(); Observer->SampleNow();
    TestFalse(TEXT("Removing last observer stops room collection"), Observer->Entities.Contains(B));
    // Overlap explicitly discloses the union of physically occupied volumes.
    RoomB->Bounds->SetBoxExtent(FVector(2300, 500, 300)); Memory->RefreshObservation();
    TestTrue(TEXT("Overlapping scopes disclose B"), Memory->CanCurrentlyObserve(LeverB));
    TestEqual(TEXT("Both actual scopes active"), Memory->GetView()->GetArrayField(TEXT("active_scope_ids")).Num(), 2);
    // A wide disclosure box must not activate itself: entering the smaller
    // observer region is required, including between observation samples.
    RoomB->bUseSeparateObserverBounds = true;
    RoomB->ObserverBounds->SetRelativeLocation(FVector::ZeroVector);
    RoomB->ObserverBounds->SetBoxExtent(FVector(500, 500, 300));
    TestFalse(TEXT("Observer outside entry box closes live access immediately"), Memory->CanCurrentlyObserve(LeverB));
    Memory->RefreshObservation();
    TestFalse(TEXT("Wide object box alone does not disclose B"), Memory->CanCurrentlyObserve(LeverB));
    TestEqual(TEXT("Only entered observation scope remains active"), Memory->GetView()->GetArrayField(TEXT("active_scope_ids")).Num(), 1);
    Pawn->SetActorLocation(FVector(2000, 0, 0)); Memory->RefreshObservation();
    TestTrue(TEXT("Entering observer box discloses B"), Memory->CanCurrentlyObserve(LeverB));
    Pawn->SetActorLocation(FVector(0, 0, 0));
    TestFalse(TEXT("Leaving observer box revokes B before sample"), Memory->CanCurrentlyObserve(LeverB));
    Memory->RefreshObservation();
    TestTrue(TEXT("B stays a last-seen memory after leaving"), Memory->GetView()->GetObjectField(TEXT("remembered_entities"))->HasField(B));
    const int32 EpisodesBeforeTagRemoval = Memory->GetView()->GetArrayField(TEXT("action_episodes")).Num();
    LeverA->Tags.Remove(TEXT("Observation.Kind.Lever"));
    TestFalse(TEXT("Kind removal revokes live access before next sample"), Memory->CanCurrentlyObserve(LeverA));
    Memory->RefreshObservation();
    TestFalse(TEXT("Untagged lever stops being collected despite its device"), Observer->Entities.Contains(A));
    TestTrue(TEXT("Kind removal preserves last-seen memory"), Memory->GetView()->GetObjectField(TEXT("remembered_entities"))->HasField(A));
    TestEqual(TEXT("Kind removal does not erase learned experience"), Memory->GetView()->GetArrayField(TEXT("action_episodes")).Num(), EpisodesBeforeTagRemoval);
    LeverA->Tags.Add(TEXT("Observation.Kind.Lever")); Memory->RefreshObservation();
    TestTrue(TEXT("Restoring Kind tag resumes fresh observation"), Memory->CanCurrentlyObserve(LeverA));
    const int32 BeforeRelocation = Memory->GetRespawnEpoch();
    Pawn->SetActorLocation(Pawn->GetActorLocation() + FVector(100, 0, 0)); Memory->RefreshObservation();
    TestEqual(TEXT("Ordinary walking does not revoke physical plans"), Memory->GetRespawnEpoch(), BeforeRelocation);
    Pawn->SetActorLocation(Pawn->GetActorLocation() + FVector(3000, 0, 0)); Memory->RefreshObservation();
    TestEqual(TEXT("Unannounced BP relocation revokes physical plans"), Memory->GetRespawnEpoch(), BeforeRelocation + 1);
    Memory->RecordStageRespawn();
    Pawn->SetActorLocation(Pawn->GetActorLocation() - FVector(3000, 0, 0)); Memory->RefreshObservation();
    TestEqual(TEXT("An explicit stage return is not counted twice"), Memory->GetRespawnEpoch(), BeforeRelocation + 2);
    TestFalse(TEXT("Stage return never authorizes exchange continuity"), Memory->GetModelContext()->HasField(TEXT("position_exchange_epoch")));
    Memory->RecordPhysicalRelocation(TEXT("runtime_position_exchange"), FVector::ZeroVector, Pawn->GetActorLocation());
    TestEqual(TEXT("Only the current intentional exchange is identified"), int32(Memory->GetModelContext()->GetNumberField(TEXT("position_exchange_epoch"))), Memory->GetRespawnEpoch());
    Memory->RecordPhysicalRelocation(TEXT("hazard_contact_relocation"), FVector::ZeroVector, Pawn->GetActorLocation());
    TestFalse(TEXT("Hazard relocation invalidates the exchange marker"), Memory->GetModelContext()->HasField(TEXT("position_exchange_epoch")));
    Observer->StopRecording();
    TestFalse(TEXT("Stopped sample unusable"), Memory->GetView()->GetBoolField(TEXT("sample_valid")));
    TestEqual(TEXT("Stopped snapshot has no current entities"), Memory->GetView()->GetObjectField(TEXT("entities"))->Values.Num(), 0);
    TestTrue(TEXT("Stop retains old memories"), Memory->GetView()->GetObjectField(TEXT("remembered_entities"))->HasField(A));
    Observer->StartRecording();
    TestEqual(TEXT("New session clears archived episodes"), Memory->GetView()->GetArrayField(TEXT("action_episodes")).Num(), 0);
    TestFalse(TEXT("New recording session resets action history"), Memory->GetAgentStateJson().Contains(TEXT("action_result")));
    Observer->StopRecording();
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
