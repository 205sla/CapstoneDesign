#include "RainbowCoopDoorComponent.h"
#include "PuzzleConditionComponent.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleObservationMetadata.h"
#include "AIController.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "GameFramework/Pawn.h"
#include "TimerManager.h"

namespace RainbowCoopDoor
{
    UPuzzleDeviceComponent* FindDevice(const AActor* Actor)
    {
        if (!IsValid(Actor)) return nullptr;
        TInlineComponentArray<UPuzzleDeviceComponent*> Devices;
        Actor->GetComponents(Devices);
        return Devices.Num() == 1 && IsValid(Devices[0]) ? Devices[0] : nullptr;
    }
}

URainbowCoopDoorComponent::URainbowCoopDoorComponent() { PrimaryComponentTick.bCanEverTick = false; }

bool URainbowCoopDoorComponent::ValidateLeverPair(const UWorld* World, const AActor* PlayerInput, const AActor* AIInput, FString& Error)
{
    Error.Reset();
    if (!World || !IsValid(PlayerInput) || !IsValid(AIInput) || PlayerInput == AIInput
        || PlayerInput->GetWorld() != World || AIInput->GetWorld() != World)
    {
        Error = TEXT("Assign two different lever Actors in this world: Player Lever and AI Lever.");
        return false;
    }
    auto Valid = [](const AActor* Input, const TCHAR* Role)
    {
        const auto* Device = RainbowCoopDoor::FindDevice(Input);
        const auto Meta = PuzzleObservationMetadata::Read(*Input);
        return Device && Device->Mode == EPuzzleDeviceMode::Toggle && Meta.Issues.IsEmpty()
            && Meta.Kind == TEXT("lever") && Meta.Color == TEXT("yellow") && Meta.InteractionActor == Role;
    };
    if (!Valid(PlayerInput, TEXT("player")) || !Valid(AIInput, TEXT("ai")))
    {
        Error = TEXT("Each lever needs one Toggle PuzzleDevice and Kind.Lever/Color.Yellow Actor Tags. Player Lever: Use.Player; AI Lever: Use.AI.");
        return false;
    }
    return true;
}

bool URainbowCoopDoorComponent::IsLeverPairSatisfied(const UWorld* World, const AActor* PlayerInput, const AActor* AIInput)
{
    FString Error;
    if (!ValidateLeverPair(World, PlayerInput, AIInput, Error)) return false;
    const auto* PlayerDevice = RainbowCoopDoor::FindDevice(PlayerInput);
    const auto* AIDevice = RainbowCoopDoor::FindDevice(AIInput);
    if (!PlayerDevice->bDeviceActive || !AIDevice->bDeviceActive) return false;
    const auto* Player = Cast<APawn>(PlayerDevice->GetLastInteractor());
    const auto* Agent = Cast<APawn>(AIDevice->GetLastInteractor());
    return IsValid(Player) && IsValid(Agent) && Player != Agent
        && Player->GetController() && Player->GetController()->IsPlayerController() && Player->IsPlayerControlled()
        && Cast<AAIController>(Agent->GetController()) != nullptr;
}

bool URainbowCoopDoorComponent::ValidateConfiguration(FString& Error) const
{
    if (!IsValid(GetOwner())) { Error = TEXT("Missing door owner."); return false; }
    TInlineComponentArray<URainbowCoopDoorComponent*> Controllers;
    GetOwner()->GetComponents(Controllers);
    if (Controllers.Num() != 1) { Error = TEXT("Keep exactly one Rainbow Coop Door controller on this door."); return false; }
    TInlineComponentArray<UPuzzleConditionComponent*> LegacyConditions;
    GetOwner()->GetComponents(LegacyConditions);
    for (const auto* Condition : LegacyConditions)
    {
        if (IsValid(Condition) && Condition->bEvaluationEnabled)
        {
            Error = FString::Printf(TEXT("Disable Evaluation Enabled on legacy condition '%s' so only Rainbow controls this door."), *Condition->GetName());
            return false;
        }
    }
    return ValidateLeverPair(GetWorld(), PlayerLever, AILever, Error);
}

void URainbowCoopDoorComponent::CheckSetup()
{
    bConfigurationValid = ValidateConfiguration(ConfigurationError);
    if (bConfigurationValid)
    {
        UE_LOG(LogTemp, Display, TEXT("[RainbowCoopDoor] %s: configuration valid; check BP OnDoorCommand -> Open/Close wiring in PIE."), *GetNameSafe(GetOwner()));
    }
    else
    {
        UE_LOG(LogTemp, Warning, TEXT("[RainbowCoopDoor] %s: %s"), *GetNameSafe(GetOwner()), *ConfigurationError);
    }
}

void URainbowCoopDoorComponent::BeginPlay()
{
    Super::BeginPlay();
    CheckSetup();
    // Existing door BeginPlay may cache closed mesh locations. Publish after that initialization.
    InitialTimer = GetWorld()->GetTimerManager().SetTimerForNextTick(this, &ThisClass::RefreshDoorState);
    GetWorld()->GetTimerManager().SetTimer(PollTimer, this, &ThisClass::RefreshDoorState, .1f, true);
}

void URainbowCoopDoorComponent::UnbindDevices()
{
    if (BoundPlayerDevice.IsValid()) BoundPlayerDevice->OnStateChanged.RemoveDynamic(this, &ThisClass::HandleLeverChanged);
    if (BoundAIDevice.IsValid()) BoundAIDevice->OnStateChanged.RemoveDynamic(this, &ThisClass::HandleLeverChanged);
    BoundPlayerDevice.Reset(); BoundAIDevice.Reset();
}

void URainbowCoopDoorComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    if (GetWorld())
    {
        GetWorld()->GetTimerManager().ClearTimer(PollTimer);
        GetWorld()->GetTimerManager().ClearTimer(InitialTimer);
    }
    UnbindDevices();
    Super::EndPlay(Reason);
}

void URainbowCoopDoorComponent::HandleLeverChanged(bool bActive) { RefreshDoorState(); }

void URainbowCoopDoorComponent::RefreshDoorState()
{
    bConfigurationValid = ValidateConfiguration(ConfigurationError);
    if (!bConfigurationValid) { UnbindDevices(); return; } // Never close an already-open gate on invalid wiring.
    auto* PlayerDevice = RainbowCoopDoor::FindDevice(PlayerLever);
    auto* AIDevice = RainbowCoopDoor::FindDevice(AILever);
    if (BoundPlayerDevice.Get() != PlayerDevice || BoundAIDevice.Get() != AIDevice)
    {
        UnbindDevices();
        BoundPlayerDevice = PlayerDevice; BoundAIDevice = AIDevice;
        PlayerDevice->OnStateChanged.AddUniqueDynamic(this, &ThisClass::HandleLeverChanged);
        AIDevice->OnStateChanged.AddUniqueDynamic(this, &ThisClass::HandleLeverChanged);
    }
    const bool bWasOpen = bOpenRequested;
    if (IsLeverPairSatisfied(GetWorld(), PlayerLever, AILever)) bOpenRequested = true;
    if (!bPublishedInitialState || bWasOpen != bOpenRequested)
    {
        bPublishedInitialState = true;
        OnDoorCommand.Broadcast(bOpenRequested);
    }
}
