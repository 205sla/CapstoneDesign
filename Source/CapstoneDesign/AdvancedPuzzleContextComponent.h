#pragma once

#include "CoreMinimal.h"
#include "PuzzleContextComponent.h"
#include "PuzzleTypes.h"
#include "AdvancedPuzzleContextComponent.generated.h"

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FAdvancedPuzzleStateChangedSignature, const FPuzzleStateChange&, Change);

/**
 * Optional extension of the existing PuzzleContextComponent.
 * Existing exporters and volumes see this as a normal puzzle context, while
 * Blueprint puzzle actors gain runtime state, causal rules, and objectives.
 */
UCLASS(ClassGroup = (Puzzle), meta = (BlueprintSpawnableComponent, DisplayName = "Advanced Puzzle Context"))
class CAPSTONEDESIGN_API UAdvancedPuzzleContextComponent : public UPuzzleContextComponent
{
    GENERATED_BODY()

public:
    UAdvancedPuzzleContextComponent();

    /** More specific planner-facing kind, e.g. elevator, carryable, or laser_emitter. */
    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Identity")
    FName EntityKind;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|State")
    TArray<FPuzzleStateEntry> InitialState;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Interaction")
    TArray<FPuzzleInteractionDefinition> Interactions;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Objective")
    TArray<FPuzzleObjectiveDefinition> Objectives;

    UFUNCTION(BlueprintPure, Category = "Puzzle|Identity")
    FName GetStableEntityId() const;

    UFUNCTION(BlueprintPure, Category = "Puzzle|State")
    bool GetState(FName Key, FPuzzleValue& OutValue) const;

    UFUNCTION(BlueprintCallable, Category = "Puzzle|State")
    bool SetState(FName Key, const FPuzzleValue& Value, AActor* InstigatorActor);

    UFUNCTION(BlueprintCallable, Category = "Puzzle|State")
    bool SetBoolState(FName Key, bool Value, AActor* InstigatorActor);

    UFUNCTION(BlueprintCallable, Category = "Puzzle|State")
    bool SetNumberState(FName Key, double Value, AActor* InstigatorActor);

    UFUNCTION(BlueprintCallable, Category = "Puzzle|State")
    bool SetTextState(FName Key, const FString& Value, AActor* InstigatorActor);

    UFUNCTION(BlueprintPure, Category = "Puzzle|Condition")
    bool EvaluateCondition(const FPuzzleCondition& Condition) const;

    UFUNCTION(BlueprintPure, Category = "Puzzle|Condition")
    bool AreConditionsMet(const TArray<FPuzzleCondition>& Conditions) const;

    UFUNCTION(BlueprintCallable, Category = "Puzzle|Interaction")
    bool ApplyInteraction(FName Action, AActor* InstigatorActor);

    UFUNCTION(BlueprintPure, Category = "Puzzle|Objective")
    bool IsObjectiveComplete(FName ObjectiveId) const;

    UPROPERTY(BlueprintAssignable, Category = "Puzzle|Events")
    FAdvancedPuzzleStateChangedSignature OnStateChanged;

protected:
    virtual void BeginPlay() override;

private:
    UPROPERTY(Transient)
    TArray<FPuzzleStateEntry> RuntimeState;
};
