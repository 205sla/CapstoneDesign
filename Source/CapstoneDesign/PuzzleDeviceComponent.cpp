#include "PuzzleDeviceComponent.h"
#include "PuzzleObservationSubsystem.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "TimerManager.h"
#include "ProceduralCoop.h"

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
    if (!GetWorld()) return false;
    const FString ActionId = Notify(TEXT("Interact"), InstigatorActor, TEXT("interaction"));
    const auto Report = [&](bool bAccepted, FName Reason)
    {
        if (auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>())
            Observer->RecordActionResult(ActionId, bAccepted, Reason);
        return bAccepted;
    };
    if (!IsValid(InstigatorActor) || InstigatorActor->GetWorld() != GetWorld())
        return Report(false, TEXT("invalid_instigator"));
    const FName Denial = GetInteractionDenial(InstigatorActor);
    if (!Denial.IsNone()) return Report(false, Denial);
    if (const auto* Device = Cast<AProceduralCoopDevice>(GetOwner()); Device && !Device->CanUse(InstigatorActor))
        return Report(false, TEXT("interaction_not_allowed"));
    if (Mode == EPuzzleDeviceMode::Hold) return Report(false, TEXT("requires_occupancy"));
    if (Mode == EPuzzleDeviceMode::TimedPulse && (!FMath::IsFinite(PulseSeconds) || PulseSeconds < 0.1f))
        return Report(false, TEXT("invalid_pulse_duration"));
    LastInteractor = InstigatorActor;
    if (Mode == EPuzzleDeviceMode::Toggle) SetDeviceState(!bDeviceActive);
    else
    {
        ActivationActionId = ActionId;
        SetDeviceState(true);
        GetWorld()->GetTimerManager().SetTimer(PulseTimer, this, &ThisClass::ExpirePulse, PulseSeconds, false);
    }
    FlushObservation();
    return Report(true, TEXT("device_applied"));
}
bool UPuzzleDeviceComponent::SetOccupant(AActor* Occupant, bool bPresent)
{
    if (Mode != EPuzzleDeviceMode::Hold || !IsValid(Occupant) || Occupant->GetWorld() != GetWorld()) return false;
    if (bPresent)
        if (const auto* Device = Cast<AProceduralCoopDevice>(GetOwner()); Device && !Device->CanUse(Occupant)) return false;
    const TWeakObjectPtr<AActor> Key(Occupant);
    if (Occupants.Contains(Key) == bPresent) return false;
    const FString ActionId = Notify(bPresent ? TEXT("Enter") : TEXT("Leave"), Occupant, TEXT("interaction"));
    if (bPresent) Occupants.Add(Key); else Occupants.Remove(Key);
    for (auto It = Occupants.CreateIterator(); It; ++It) if (!It->IsValid()) It.RemoveCurrent();
    SetDeviceState(!Occupants.IsEmpty()); FlushObservation();
    if (auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>())
        Observer->RecordActionResult(ActionId, true, TEXT("occupancy_changed"));
    return true;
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
    ActivationActionId.Reset(); Occupants.Reset(); LastInteractor.Reset(); SetDeviceState(false); FlushObservation();
}
