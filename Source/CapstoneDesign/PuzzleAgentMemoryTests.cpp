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
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(Pawn); Memory->bWriteFiles = false;
    Pawn->AddInstanceComponent(Memory); Memory->RegisterComponent(); Memory->InitializeObservation();
    auto* LeverA = World->SpawnActor<AStaticMeshActor>(); LeverA->SetActorLocation(FVector(100, 0, 0));
    auto* LeverB = World->SpawnActor<AStaticMeshActor>(); LeverB->SetActorLocation(FVector(2100, 0, 0));
    auto* DeviceA = NewObject<UPuzzleDeviceComponent>(LeverA);
    LeverA->AddInstanceComponent(DeviceA); DeviceA->RegisterComponent();
    auto* DeviceB = NewObject<UPuzzleDeviceComponent>(LeverB);
    LeverB->AddInstanceComponent(DeviceB); DeviceB->RegisterComponent();
    const FString A = PuzzleObservationPolicy::AutomaticId(*LeverA, TEXT("entity-"));
    const FString B = PuzzleObservationPolicy::AutomaticId(*LeverB, TEXT("entity-"));
    // Global recorder's explicit inclusions cannot grant remote knowledge to an AI.
    RoomA->AdditionalActors.Add(LeverB); RoomB->AdditionalActors.Add(Pawn);
    Observer->StartRecording();
    TestTrue(TEXT("A disclosed"), Memory->CanCurrentlyObserve(LeverA));
    TestFalse(TEXT("B not disclosed by AdditionalActors"), Memory->CanCurrentlyObserve(LeverB));
    TestFalse(TEXT("No B in current JSON or history before entry"), Memory->GetAgentStateJson().Contains(B));
    DeviceA->Interact(Pawn);
    TestTrue(TEXT("Witnessed action retained"), Memory->GetAgentStateJson().Contains(TEXT("action_result")));
    Pawn->SetActorLocation(FVector(1000, 0, 0));
    TestFalse(TEXT("Execution gate closes before next sample"), Memory->CanCurrentlyObserve(LeverA));
    Memory->RefreshObservation();
    auto View = Memory->GetView();
    TestEqual(TEXT("No live entities outside"), View->GetObjectField(TEXT("entities"))->Values.Num(), 0);
    TestTrue(TEXT("A's last seen active state remembered"), View->GetObjectField(TEXT("remembered_entities"))->GetObjectField(A)->GetBoolField(TEXT("device_active")));
    const int32 Sequence = static_cast<int32>(View->GetNumberField(TEXT("experience_sequence")));
    DeviceA->Interact(Pawn); DeviceB->Interact(Pawn);
    Memory->RefreshObservation(); View = Memory->GetView();
    TestEqual(TEXT("Unwitnessed actions create no experience"), static_cast<int32>(View->GetNumberField(TEXT("experience_sequence"))), Sequence);
    TestTrue(TEXT("Hidden A change cannot update its memory"), View->GetObjectField(TEXT("remembered_entities"))->GetObjectField(A)->GetBoolField(TEXT("device_active")));
    TestFalse(TEXT("B never visited remains unknown"), Memory->GetAgentStateJson().Contains(B));
    Pawn->SetActorLocation(FVector(2000, 0, 0)); Memory->RefreshObservation();
    TestTrue(TEXT("Entry B reveals B"), Memory->CanCurrentlyObserve(LeverB));
    TestFalse(TEXT("A remains memory"), Memory->CanCurrentlyObserve(LeverA));
    TestTrue(TEXT("B current baseline is active"), Memory->GetView()->GetObjectField(TEXT("entities"))->GetObjectField(B)->GetBoolField(TEXT("device_active")));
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
    // Overlap explicitly discloses the union of physically occupied volumes.
    RoomB->Bounds->SetBoxExtent(FVector(2300, 500, 300)); Memory->RefreshObservation();
    TestTrue(TEXT("Overlapping scopes disclose B"), Memory->CanCurrentlyObserve(LeverB));
    TestEqual(TEXT("Both actual scopes active"), Memory->GetView()->GetArrayField(TEXT("active_scope_ids")).Num(), 2);
    Observer->StopRecording();
    TestFalse(TEXT("Stopped sample unusable"), Memory->GetView()->GetBoolField(TEXT("sample_valid")));
    TestEqual(TEXT("Stopped snapshot has no current entities"), Memory->GetView()->GetObjectField(TEXT("entities"))->Values.Num(), 0);
    TestTrue(TEXT("Stop retains old memories"), Memory->GetView()->GetObjectField(TEXT("remembered_entities"))->HasField(A));
    Observer->StartRecording();
    TestFalse(TEXT("New recording session resets action history"), Memory->GetAgentStateJson().Contains(TEXT("action_result")));
    Observer->StopRecording();
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
