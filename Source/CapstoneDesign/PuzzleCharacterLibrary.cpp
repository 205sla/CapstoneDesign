#include "PuzzleCharacterLibrary.h"
#include "AIController.h"
#include "Components/CapsuleComponent.h"
#include "Engine/ScopedMovementUpdate.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleAgentMemoryComponent.h"

bool UPuzzleCharacterLibrary::SwapPlayerAndAI(const UObject* WorldContextObject, ACharacter* AICharacter)
{
    ACharacter* Player = UGameplayStatics::GetPlayerCharacter(WorldContextObject, 0);
    if (!IsValid(Player) || !IsValid(AICharacter) || Player == AICharacter || !Player->IsPlayerControlled()
        || Player->GetWorld() != AICharacter->GetWorld() || !Cast<AAIController>(AICharacter->GetController())) return false;
    const FVector PlayerPosition = Player->GetActorLocation();
    const FVector AIPosition = AICharacter->GetActorLocation();
    auto* Memory = AICharacter->FindComponentByClass<UPuzzleAgentMemoryComponent>();
    const bool bObservedPlayer = Memory && Memory->CanCurrentlyObserve(Player);
    UWorld* World = Player->GetWorld();
    Cast<AAIController>(AICharacter->GetController())->StopMovement();
    for (ACharacter* Character : { Player, AICharacter })
    {
        Character->GetCharacterMovement()->StopMovementImmediately();
        Character->SetBase(static_cast<FMovementBaseInterfaceData*>(nullptr));
    }
    bool bSwapped = false;
    {
        // Notify overlaps after both moves, so BP events never see a half-completed exchange.
        FScopedMovementUpdate MovePlayer(Player->GetCapsuleComponent(), EScopedUpdate::DeferredUpdates);
        FScopedMovementUpdate MoveAI(AICharacter->GetCapsuleComponent(), EScopedUpdate::DeferredUpdates);
        const bool bPlayerMoved = Player->SetActorLocation(AIPosition, false, nullptr, ETeleportType::TeleportPhysics);
        const bool bAIMoved = AICharacter->SetActorLocation(PlayerPosition, false, nullptr, ETeleportType::TeleportPhysics);
        bSwapped = bPlayerMoved && bAIMoved;
        if (!bSwapped) { MovePlayer.RevertMove(); MoveAI.RevertMove(); }
        for (ACharacter* Character : { Player, AICharacter })
        {
            Character->GetCharacterMovement()->bJustTeleported = true;
            Character->GetCharacterMovement()->bForceNextFloorCheck = true;
        }
    }
    bSwapped = bSwapped && IsValid(Player) && IsValid(AICharacter)
        && Player->GetActorLocation().Equals(AIPosition, .1f) && AICharacter->GetActorLocation().Equals(PlayerPosition, .1f);
    if (bSwapped && Memory)
        Memory->RecordPhysicalRelocation(TEXT("runtime_position_exchange"), AIPosition, AICharacter->GetActorLocation(),
            bObservedPlayer ? Player : nullptr, PlayerPosition);
    if (IsValid(World))
        if (auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>()) Observer->SampleNow();
    return bSwapped;
}
