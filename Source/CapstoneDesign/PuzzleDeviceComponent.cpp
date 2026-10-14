#include "PuzzleDeviceComponent.h"
#include "PuzzleObservationSubsystem.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "TimerManager.h"

UPuzzleDeviceComponent::UPuzzleDeviceComponent() { PrimaryComponentTick.bCanEverTick = false; }
bool UPuzzleDeviceComponent::IsOccupiedBy(AActor* Occupant) const
{
    return IsValid(Occupant) && Mode == EPuzzleDeviceMode::Hold && bDeviceActive &&
        Occupants.Contains(TWeakObjectPtr<AActor>(Occupant));
}
void UPuzzleDeviceComponent::BeginPlay()
{
    Super::BeginPlay();
    if (Mode == EPuzzleDeviceMode::Hold)
        GetWorld()->GetTimerManager().SetTimer(OccupantTimer, this, &ThisClass::PruneOccupants, 0.1f, true);
}
void UPuzzleDeviceComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    if (GetWorld()) { GetWorld()->GetTimerManager().ClearTimer(PulseTimer); GetWorld()->GetTimerManager().ClearTimer(OccupantTimer); }
    Super::EndPlay(Reason);
}
FString UPuzzleDeviceComponent::Notify(FName Action, AActor* InstigatorActor, FName Origin, const FString& Related)
{
    if (auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>())
        return Observer->RecordAction(GetOwner(), Action, InstigatorActor, Origin, Related);
    return TEXT("");
}
void UPuzzleDeviceComponent::FlushObservation()
{
    if (auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>()) Observer->SampleNow();
}
void UPuzzleDeviceComponent::SetDeviceState(bool bValue)
{
    if (bDeviceActive == bValue) return;
    bDeviceActive = bValue;
    OnStateChanged.Broadcast(bValue);
}
bool UPuzzleDeviceComponent::Interact(AActor* InstigatorActor)
{
    if (!IsValid(InstigatorActor) || InstigatorActor->GetWorld() != GetWorld() || Mode == EPuzzleDeviceMode::Hold) return false;
    if (Mode == EPuzzleDeviceMode::TimedPulse && (!FMath::IsFinite(PulseSeconds) || PulseSeconds < 0.1f)) return false;
    const FString ActionId = Notify(TEXT("Interact"), InstigatorActor, TEXT("interaction"));
    if (Mode == EPuzzleDeviceMode::Toggle) SetDeviceState(!bDeviceActive);
    else
    {
        ActivationActionId = ActionId;
        SetDeviceState(true);
        GetWorld()->GetTimerManager().SetTimer(PulseTimer, this, &ThisClass::ExpirePulse, PulseSeconds, false);
    }
    FlushObservation();
    return true;
}
bool UPuzzleDeviceComponent::SetOccupant(AActor* Occupant, bool bPresent)
{
    if (Mode != EPuzzleDeviceMode::Hold || !IsValid(Occupant) || Occupant->GetWorld() != GetWorld()) return false;
    const TWeakObjectPtr<AActor> Key(Occupant);
    if (Occupants.Contains(Key) == bPresent) return false;
    Notify(bPresent ? TEXT("Enter") : TEXT("Leave"), Occupant, TEXT("interaction"));
    if (bPresent) Occupants.Add(Key); else Occupants.Remove(Key);
    for (auto It = Occupants.CreateIterator(); It; ++It) if (!It->IsValid()) It.RemoveCurrent();
    SetDeviceState(!Occupants.IsEmpty()); FlushObservation(); return true;
}
void UPuzzleDeviceComponent::ExpirePulse()
{
    Notify(TEXT("AutoDeactivate"), nullptr, TEXT("timer"), ActivationActionId);
    SetDeviceState(false); ActivationActionId.Reset(); FlushObservation();
}
void UPuzzleDeviceComponent::PruneOccupants()
{
    bool bInvalid = false;
    for (const auto& Occupant : Occupants) if (!Occupant.IsValid()) { bInvalid = true; break; }
    if (!bInvalid) return;
    Notify(TEXT("OccupantRemoved"), nullptr, TEXT("lifecycle"));
    for (auto It = Occupants.CreateIterator(); It; ++It) if (!It->IsValid()) It.RemoveCurrent();
    SetDeviceState(!Occupants.IsEmpty()); FlushObservation();
}
void UPuzzleDeviceComponent::ResetDevice()
{
    Notify(TEXT("Reset"), nullptr, TEXT("test_reset"));
    GetWorld()->GetTimerManager().ClearTimer(PulseTimer);
    ActivationActionId.Reset(); Occupants.Reset(); SetDeviceState(false); FlushObservation();
}
