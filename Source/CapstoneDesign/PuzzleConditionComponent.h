#pragma once
#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleConditionComponent.generated.h"

UENUM(BlueprintType)
enum class EPuzzleConditionMode : uint8 { All, Any };

/** Authored gameplay wiring. Observation never reads Inputs or Mode as inferred relations. */
UCLASS(ClassGroup=(Puzzle), meta=(BlueprintSpawnableComponent))
class CAPSTONEDESIGN_API UPuzzleConditionComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UPuzzleConditionComponent();
    /** Disable when another controller owns the door. Suppresses evaluation and notifications. */
    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category="Puzzle|Condition")
    bool bEvaluationEnabled = true;
    UFUNCTION(BlueprintCallable, Category="Puzzle|Condition")
    void SetEvaluationEnabled(bool bEnabled);
    /** Each actor must have exactly one PuzzleDeviceComponent. Empty/invalid inputs fail closed. */
    UPROPERTY(EditInstanceOnly, Category="Puzzle|Condition")
    TArray<TObjectPtr<AActor>> Inputs;
    UPROPERTY(EditAnywhere, Category="Puzzle|Condition")
    EPuzzleConditionMode Mode = EPuzzleConditionMode::All;
    /** Optional gameplay latch for an exit gate; never exported as an inferred rule. */
    UPROPERTY(EditAnywhere, Category="Puzzle|Condition")
    bool bLatchUntilReset = false;
    UPROPERTY(BlueprintReadOnly, Category="Puzzle|Condition")
    bool bIsSatisfied = false;
    UPROPERTY(BlueprintAssignable, Category="Puzzle|Condition")
    FPuzzleDeviceStateChanged OnConditionChanged;
    UFUNCTION(BlueprintCallable, Category="Puzzle|Condition")
    void EvaluateCondition();
    /** Reset input devices first if a fresh closed baseline is required. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Condition")
    void ResetCondition();
protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    UFUNCTION() void HandleDeviceChanged(bool bActive);
    FTimerHandle ValidationTimer;
};
