#include "AdvancedPuzzleContextComponent.h"

#include "PuzzleStateSubsystem.h"

namespace
{
    bool ValuesEqual(const FPuzzleValue& Left, const FPuzzleValue& Right)
    {
        if (Left.Type != Right.Type) return false;
        switch (Left.Type)
        {
        case EPuzzleValueType::Boolean: return Left.BoolValue == Right.BoolValue;
        case EPuzzleValueType::Number: return FMath::IsNearlyEqual(Left.NumberValue, Right.NumberValue);
        case EPuzzleValueType::Text: return Left.TextValue == Right.TextValue;
        default: return false;
        }
    }
}

UAdvancedPuzzleContextComponent::UAdvancedPuzzleContextComponent()
{
    PrimaryComponentTick.bCanEverTick = false;
}

void UAdvancedPuzzleContextComponent::BeginPlay()
{
    Super::BeginPlay();
    RuntimeState = InitialState;
}

FName UAdvancedPuzzleContextComponent::GetStableEntityId() const
{
    if (!EntityId.IsNone()) return EntityId;
    return GetOwner() ? GetOwner()->GetFName() : NAME_None;
}

bool UAdvancedPuzzleContextComponent::GetState(const FName Key, FPuzzleValue& OutValue) const
{
    const FPuzzleStateEntry* Entry = RuntimeState.FindByPredicate(
        [Key](const FPuzzleStateEntry& Candidate) { return Candidate.Key == Key; });
    if (!Entry)
    {
        Entry = InitialState.FindByPredicate(
            [Key](const FPuzzleStateEntry& Candidate) { return Candidate.Key == Key; });
    }
    if (!Entry) return false;
    OutValue = Entry->Value;
    return true;
}

bool UAdvancedPuzzleContextComponent::SetState(const FName Key, const FPuzzleValue& Value, AActor* InstigatorActor)
{
    if (Key.IsNone()) return false;
    FPuzzleValue OldValue;
    const bool bHadOldValue = GetState(Key, OldValue);
    if (bHadOldValue && ValuesEqual(OldValue, Value)) return false;

    FPuzzleStateEntry* Entry = RuntimeState.FindByPredicate(
        [Key](const FPuzzleStateEntry& Candidate) { return Candidate.Key == Key; });
    if (!Entry)
    {
        Entry = &RuntimeState.AddDefaulted_GetRef();
        Entry->Key = Key;
    }
    Entry->Value = Value;

    FPuzzleStateChange Change;
    Change.PuzzleId = PuzzleId;
    Change.EntityId = GetStableEntityId();
    Change.StateKey = Key;
    Change.OldValue = bHadOldValue ? OldValue : FPuzzleValue();
    Change.NewValue = Value;
    Change.InstigatorActor = InstigatorActor;
    Change.WorldTimeSeconds = GetWorld() ? GetWorld()->GetTimeSeconds() : 0.0f;
    OnStateChanged.Broadcast(Change);
    if (UWorld* World = GetWorld())
    {
        if (UPuzzleStateSubsystem* Subsystem = World->GetSubsystem<UPuzzleStateSubsystem>())
        {
            Subsystem->PublishStateChange(Change);
        }
    }
    return true;
}

bool UAdvancedPuzzleContextComponent::SetBoolState(FName Key, bool Value, AActor* InstigatorActor)
{
    return SetState(Key, FPuzzleValue::FromBool(Value), InstigatorActor);
}

bool UAdvancedPuzzleContextComponent::SetNumberState(FName Key, double Value, AActor* InstigatorActor)
{
    return SetState(Key, FPuzzleValue::FromNumber(Value), InstigatorActor);
}

bool UAdvancedPuzzleContextComponent::SetTextState(FName Key, const FString& Value, AActor* InstigatorActor)
{
    return SetState(Key, FPuzzleValue::FromText(Value), InstigatorActor);
}

bool UAdvancedPuzzleContextComponent::EvaluateCondition(const FPuzzleCondition& Condition) const
{
    const AActor* Source = Condition.Source ? Condition.Source.Get() : GetOwner();
    const UAdvancedPuzzleContextComponent* Context = Source
        ? Source->FindComponentByClass<UAdvancedPuzzleContextComponent>() : nullptr;
    FPuzzleValue Actual;
    if (!Context || !Context->GetState(Condition.StateKey, Actual)
        || Actual.Type != Condition.ExpectedValue.Type) return false;

    if (Actual.Type == EPuzzleValueType::Number)
    {
        switch (Condition.Comparison)
        {
        case EPuzzleComparison::Equal: return FMath::IsNearlyEqual(Actual.NumberValue, Condition.ExpectedValue.NumberValue);
        case EPuzzleComparison::NotEqual: return !FMath::IsNearlyEqual(Actual.NumberValue, Condition.ExpectedValue.NumberValue);
        case EPuzzleComparison::Greater: return Actual.NumberValue > Condition.ExpectedValue.NumberValue;
        case EPuzzleComparison::GreaterOrEqual: return Actual.NumberValue >= Condition.ExpectedValue.NumberValue;
        case EPuzzleComparison::Less: return Actual.NumberValue < Condition.ExpectedValue.NumberValue;
        case EPuzzleComparison::LessOrEqual: return Actual.NumberValue <= Condition.ExpectedValue.NumberValue;
        default: return false;
        }
    }
    const bool bEqual = ValuesEqual(Actual, Condition.ExpectedValue);
    return Condition.Comparison == EPuzzleComparison::Equal ? bEqual
        : Condition.Comparison == EPuzzleComparison::NotEqual && !bEqual;
}

bool UAdvancedPuzzleContextComponent::AreConditionsMet(const TArray<FPuzzleCondition>& Conditions) const
{
    for (const FPuzzleCondition& Condition : Conditions)
    {
        if (!EvaluateCondition(Condition)) return false;
    }
    return true;
}

bool UAdvancedPuzzleContextComponent::ApplyInteraction(FName Action, AActor* InstigatorActor)
{
    const FPuzzleInteractionDefinition* Interaction = Interactions.FindByPredicate(
        [Action](const FPuzzleInteractionDefinition& Item) { return Item.Action == Action; });
    if (!Interaction || !AreConditionsMet(Interaction->Preconditions)) return false;
    for (const FPuzzleEffectDefinition& Effect : Interaction->Effects)
    {
        if (AActor* Target = Effect.Target.Get())
        {
            if (UAdvancedPuzzleContextComponent* Context =
                Target->FindComponentByClass<UAdvancedPuzzleContextComponent>())
            {
                Context->SetState(Effect.StateKey, Effect.Value, InstigatorActor);
            }
        }
    }
    return true;
}

bool UAdvancedPuzzleContextComponent::IsObjectiveComplete(FName ObjectiveId) const
{
    const FPuzzleObjectiveDefinition* Objective = Objectives.FindByPredicate(
        [ObjectiveId](const FPuzzleObjectiveDefinition& Item) { return Item.ObjectiveId == ObjectiveId; });
    return Objective && AreConditionsMet(Objective->SuccessConditions);
}
