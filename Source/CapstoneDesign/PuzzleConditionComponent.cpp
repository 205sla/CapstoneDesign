#include "PuzzleConditionComponent.h"
#include "Engine/World.h"
#include "TimerManager.h"

UPuzzleConditionComponent::UPuzzleConditionComponent() { PrimaryComponentTick.bCanEverTick = false; }
void UPuzzleConditionComponent::BeginPlay()
{
    Super::BeginPlay();
    for (AActor* Input : Inputs)
        if (IsValid(Input))
            if (auto* Device = Input->FindComponentByClass<UPuzzleDeviceComponent>())
                Device->OnStateChanged.AddUniqueDynamic(this, &ThisClass::HandleDeviceChanged);
    GetWorld()->GetTimerManager().SetTimerForNextTick(FTimerDelegate::CreateWeakLambda(this, [this]() { EvaluateCondition(); }));
    if (bEvaluationEnabled)
        GetWorld()->GetTimerManager().SetTimer(ValidationTimer, this, &ThisClass::EvaluateCondition, 0.1f, true);
}
void UPuzzleConditionComponent::SetEvaluationEnabled(bool bEnabled)
{
    bEvaluationEnabled = bEnabled;
    if (!GetWorld()) return;
    GetWorld()->GetTimerManager().ClearTimer(ValidationTimer);
    if (bEvaluationEnabled && HasBegunPlay())
    {
        GetWorld()->GetTimerManager().SetTimer(ValidationTimer, this, &ThisClass::EvaluateCondition, 0.1f, true);
        EvaluateCondition();
    }
}
void UPuzzleConditionComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    if (GetWorld()) GetWorld()->GetTimerManager().ClearTimer(ValidationTimer);
    for (AActor* Input : Inputs)
        if (IsValid(Input))
            if (auto* Device = Input->FindComponentByClass<UPuzzleDeviceComponent>()) Device->OnStateChanged.RemoveAll(this);
    Super::EndPlay(Reason);
}
void UPuzzleConditionComponent::HandleDeviceChanged(bool bActive) { EvaluateCondition(); }
void UPuzzleConditionComponent::EvaluateCondition()
{
    if (!bEvaluationEnabled) return;
    bool Value = Mode == EPuzzleConditionMode::All;
    bool bValidInputs = !Inputs.IsEmpty();
    if (Inputs.IsEmpty()) Value = false;
    TSet<AActor*> Seen;
    for (AActor* Input : Inputs)
    {
        if (!IsValid(Input) || Input->GetWorld() != GetWorld() || Seen.Contains(Input)) { bValidInputs = false; Value = false; break; }
        Seen.Add(Input);
        TInlineComponentArray<UPuzzleDeviceComponent*> Devices; Input->GetComponents(Devices);
        if (Devices.Num() != 1) { bValidInputs = false; Value = false; break; }
        if (Mode == EPuzzleConditionMode::All) Value &= Devices[0]->bDeviceActive;
        else Value |= Devices[0]->bDeviceActive;
    }
    if (bValidInputs && bLatchUntilReset && bIsSatisfied) Value = true;
    if (Value != bIsSatisfied) { bIsSatisfied = Value; OnConditionChanged.Broadcast(Value); }
}
void UPuzzleConditionComponent::ResetCondition()
{
    if (!bEvaluationEnabled) return;
    if (bIsSatisfied) { bIsSatisfied = false; OnConditionChanged.Broadcast(false); }
    EvaluateCondition();
}
