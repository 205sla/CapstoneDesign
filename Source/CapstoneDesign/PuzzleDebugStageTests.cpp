#include "PuzzleStageRespawnManager.h"
#include "PuzzleContextVolume.h"
#include "PuzzleAgentMemoryComponent.h"
#include "PuzzleDeviceComponent.h"
#include "Components/CapsuleComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Engine/TargetPoint.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleDebugStartStageTest, "Capstone.Puzzle.DebugStartStage",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleDebugStartStageTest::RunTest(const FString& Parameters)
{
    // No BeginPlay, network, microphone, level edits, or evidence-file writes.
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Player = World->SpawnActor<ACharacter>();
    auto* AI = World->SpawnActor<ACharacter>(FVector(500, 0, 200), FRotator::ZeroRotator);
    auto* PC = World->SpawnActor<APlayerController>();
    PC->Possess(Player);
    World->AddController(PC);
    TestTrue(TEXT("Player lookup matches the local pawn"), UGameplayStatics::GetPlayerCharacter(World, 0) == Player);
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(AI); Memory->bWriteFiles = false;
    AI->AddInstanceComponent(Memory); Memory->RegisterComponent();
    auto* Device = NewObject<UPuzzleDeviceComponent>(AI);
    AI->AddInstanceComponent(Device); Device->RegisterComponent();
    Device->bDeviceActive = true;
    auto* Manager = World->SpawnActor<APuzzleStageRespawnManager>(); Manager->Companion = AI;
    const auto Stage = [&](FName Id, FVector Position)
    {
        auto* Room = World->SpawnActor<APuzzleContextVolume>(); Room->PuzzleId = Id;
        Room->PlayerRespawnPoint = World->SpawnActor<ATargetPoint>(Position, FRotator(0, 90, 0));
        Room->AIRespawnPoint = World->SpawnActor<ATargetPoint>(Position + FVector(400, 0, 0), FRotator(0, -90, 0));
        return Room;
    };
    auto* Third = Stage(TEXT("Stage_03"), FVector(1000, 2500, 600));
    auto* First = Stage(TEXT("Stage_01"), FVector(-2000, -3000, 100));
    auto* Missing = World->SpawnActor<APuzzleContextVolume>(); Missing->PuzzleId = TEXT("missing");
    Stage(TEXT("duplicate"), FVector(0, 0, 100));
    Stage(TEXT("duplicate"), FVector(0, 500, 100));
    auto* Shared = Stage(TEXT("shared"), FVector(0, 1000, 100)); Shared->AIRespawnPoint = Shared->PlayerRespawnPoint;
    Stage(NAME_None, FVector(0, 1500, 100));
    const auto Ids = Manager->GetDebugStartStageIds();
    TestEqual(TEXT("Only unique stages with two distinct markers are offered"), Ids.Num(), 2);
    if (Ids.Num() == 2) { TestEqual(TEXT("Stable first"), Ids[0], First->PuzzleId); TestEqual(TEXT("Stable last"), Ids[1], Third->PuzzleId); }
    const FVector Original = Player->GetActorLocation();
    TestNull(TEXT("Listing keeps the default spawn/checkpoint"), Manager->CurrentStage.Get());
    FString Message;
    for (FName Bad : { FName(TEXT("unknown")), FName(TEXT("missing")), FName(TEXT("duplicate")), FName(TEXT("shared")), FName(NAME_None) })
    {
        TestFalse(TEXT("Invalid selection refused"), Manager->TrySetDebugStartStage(Bad, Message));
        TestEqual(TEXT("Invalid input leaves pawn in place"), Player->GetActorLocation(), Original);
        TestEqual(TEXT("Invalid input preserves epoch"), Memory->GetRespawnEpoch(), 0);
    }
    Player->GetCharacterMovement()->Velocity = FVector(500, 30, -100);
    AI->GetCharacterMovement()->Velocity = FVector(-200, 20, 10);
    const auto AtMarker = [](ACharacter* Pawn, ATargetPoint* Point)
    { return Pawn->GetActorLocation().Equals(Point->GetActorLocation() + FVector(0, 0, Pawn->GetCapsuleComponent()->GetScaledCapsuleHalfHeight() + 2.f), 0.01); };
    TestTrue(TEXT("Select a later stage before voice"), Manager->TrySetDebugStartStage(Third->PuzzleId, Message));
    TestTrue(TEXT("Both capsules stand above their own authored feet markers"), AtMarker(Player, Third->PlayerRespawnPoint) && AtMarker(AI, Third->AIRespawnPoint));
    TestTrue(TEXT("Old movement cleared"), Player->GetVelocity().IsNearlyZero() && AI->GetVelocity().IsNearlyZero());
    TestEqual(TEXT("Player facing uses marker"), PC->GetControlRotation().Yaw, 90.0);
    TestTrue(TEXT("Checkpoint changes together with placement"), Manager->CurrentStage == Third);
    TestTrue(TEXT("Puzzle device state is preserved"), Device->bDeviceActive);
    TestEqual(TEXT("Reposition invalidates old execution epoch"), Memory->GetRespawnEpoch(), 1);
    Player->SetActorLocation(FVector(0, 0, -3000));
    Manager->Tick(0.016f);
    TestTrue(TEXT("Falling returns both to the selected stage"), AtMarker(Player, Third->PlayerRespawnPoint) && AtMarker(AI, Third->AIRespawnPoint));
    TestEqual(TEXT("Normal fall still records a new epoch"), Memory->GetRespawnEpoch(), 2);
    TestTrue(TEXT("Can change back before voice"), Manager->TrySetDebugStartStage(First->PuzzleId, Message));
    TestTrue(TEXT("Reverse selection moves both"), AtMarker(Player, First->PlayerRespawnPoint) && AtMarker(AI, First->AIRespawnPoint));
    Manager->Companion = nullptr;
    TestFalse(TEXT("Unavailable companion disables setup"), Manager->CanSetDebugStartStage());
    TestFalse(TEXT("Unavailable companion refuses mutation"), Manager->TrySetDebugStartStage(Third->PuzzleId, Message));
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
