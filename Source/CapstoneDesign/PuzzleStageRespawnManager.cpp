#include "PuzzleStageRespawnManager.h"
#include "PuzzleContextVolume.h"
#include "PuzzleAgentMemoryComponent.h"
#include "NPCCommandComponent.h"
#include "AIController.h"
#include "Components/CapsuleComponent.h"
#include "Components/SceneComponent.h"
#include "Engine/TargetPoint.h"
#include "EngineUtils.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"

APuzzleStageRespawnManager::APuzzleStageRespawnManager()
{
    PrimaryActorTick.bCanEverTick = true;
    SetRootComponent(CreateDefaultSubobject<USceneComponent>(TEXT("Root")));
    Tags.Add(TEXT("IgnoreCausalDiscovery"));
}

void APuzzleStageRespawnManager::BeginPlay()
{
    Super::BeginPlay();
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It) StageVolumes.Add(*It);
}

void APuzzleStageRespawnManager::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    auto* Player = UGameplayStatics::GetPlayerCharacter(this, 0);
    if (!IsValid(Player) || bRespawning) return;
    const FVector Position = Player->GetActorLocation();
    // Remember the last room even after leaving its bounds. AI entry does not change it.
    if (Position.Z >= FallZ && (!IsValid(CurrentStage) || !CurrentStage->ContainsPoint(Position)))
        for (const auto& Stage : StageVolumes)
            if (Stage.IsValid() && Stage->ContainsPoint(Position))
            {
                CurrentStage = Stage.Get();
                break;
            }
    if (IsValid(Companion) && (Position.Z < FallZ || Companion->GetActorLocation().Z < FallZ))
        RespawnBoth();
}

void APuzzleStageRespawnManager::RespawnBoth()
{
    RespawnAt(CurrentStage);
}

bool APuzzleStageRespawnManager::RespawnAt(APuzzleContextVolume* Stage)
{
    auto* Player = UGameplayStatics::GetPlayerCharacter(this, 0);
    if (bRespawning || !IsValid(Player) || !IsValid(Companion) || Player == Companion || !IsValid(Stage)) return false;
    auto* PlayerPoint = Stage->PlayerRespawnPoint.Get();
    auto* AIPoint = Stage->AIRespawnPoint.Get();
    if (!IsValid(PlayerPoint) || !IsValid(AIPoint)) return false;
    TGuardValue<bool> Guard(bRespawning, true);
    UE_LOG(LogTemp, Display, TEXT("PuzzleRespawn: stage=%s player=%s companion=%s fall_z=%.1f player_fell=%d companion_fell=%d"),
        *Stage->GetName(), *Player->GetActorLocation().ToString(), *Companion->GetActorLocation().ToString(),
        FallZ, Player->GetActorLocation().Z < FallZ, Companion->GetActorLocation().Z < FallZ);
    if (auto* Commands = Companion->FindComponentByClass<UNPCCommandComponent>()) Commands->StopForStageRespawn();
    auto ReturnTo = [](ACharacter* Character, ATargetPoint* Point)
    {
        if (auto* AI = Cast<AAIController>(Character->GetController())) AI->StopMovement();
        auto* Movement = Character->GetCharacterMovement();
        Movement->StopMovementImmediately();
        Movement->ClearAccumulatedForces();
        Character->ConsumeMovementInputVector();
        Character->SetBase(static_cast<FMovementBaseInterfaceData*>(nullptr));
        const FVector Destination = Point->GetActorLocation() + FVector(0, 0, Character->GetCapsuleComponent()->GetScaledCapsuleHalfHeight() + 2.f);
        const bool bReturned = Character->SetActorLocation(Destination, false, nullptr, ETeleportType::TeleportPhysics);
        Movement->SetMovementMode(MOVE_Falling);
        Movement->bJustTeleported = true;
        Movement->bForceNextFloorCheck = true;
        return bReturned;
    };
    const bool bPlayerReturned = ReturnTo(Player, PlayerPoint);
    const bool bCompanionReturned = IsValid(Companion) && IsValid(AIPoint) && ReturnTo(Companion, AIPoint);
    UE_LOG(LogTemp, Display, TEXT("PuzzleRespawn: returned player=%d at=%s companion=%d at=%s"),
        bPlayerReturned, *Player->GetActorLocation().ToString(), bCompanionReturned, *Companion->GetActorLocation().ToString());
    if ((bPlayerReturned || bCompanionReturned) && IsValid(Companion))
    {
        if (auto* Memory = Companion->FindComponentByClass<UPuzzleAgentMemoryComponent>())
            Memory->RecordStageRespawn();
    }
    return bPlayerReturned && bCompanionReturned;
}
