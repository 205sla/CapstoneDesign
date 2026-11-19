#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PuzzleClearZone.generated.h"

class APawn;
class UBoxComponent;
class UPuzzleClearWidget;

DECLARE_DYNAMIC_MULTICAST_DELEGATE(FPuzzleClearZoneCleared);

/** Place beyond an exit door. Both selected Pawn origins must be inside together. */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API APuzzleClearZone : public AActor
{
    GENERATED_BODY()
public:
    APuzzleClearZone();

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle Clear")
    TObjectPtr<UBoxComponent> ClearBounds;

    /** Select the actual AI companion placed in this level. */
    UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category="Puzzle Clear")
    TObjectPtr<APawn> Companion;

    /** None uses local player 0's current Pawn, including after respawn. */
    UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category="Puzzle Clear")
    TObjectPtr<APawn> Player;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Puzzle Clear")
    FText ClearMessage;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Puzzle Clear", meta=(ClampMin="1.0", ClampMax="30.0"))
    float DisplaySeconds = 5.f;

    UPROPERTY(VisibleInstanceOnly, BlueprintReadOnly, Category="Puzzle Clear")
    bool bCleared = false;

    /** Fired once per clear. Can also drive a BP sound or another effect. */
    UPROPERTY(BlueprintAssignable, Category="Puzzle Clear")
    FPuzzleClearZoneCleared OnCleared;

    UFUNCTION(BlueprintPure, Category="Puzzle Clear")
    bool AreBothInside() const;

    /** For an explicit replay/reset. Starting a new Play also resets the latch. */
    UFUNCTION(BlueprintCallable, Category="Puzzle Clear")
    void ResetClear();

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
    UPROPERTY(Transient) TObjectPtr<UPuzzleClearWidget> ClearWidget;
    FTimerHandle CheckTimer;
    void StartChecking();
    void CheckCompletion();
    bool ContainsPawn(const APawn* Pawn) const;
};
