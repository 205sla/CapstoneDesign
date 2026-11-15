#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PuzzleContextVolume.generated.h"

class AActor;
class ATargetPoint;
class UBoxComponent;

USTRUCT(BlueprintType)
struct FPuzzleVolumeRelation
{
    GENERATED_BODY()

    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    TObjectPtr<AActor> Subject = nullptr;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle")
    FName Predicate;

    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    TObjectPtr<AActor> Object = nullptr;
};

/**
 * Defines one task-relevant puzzle region. Only eligible actors inside this
 * box (plus AdditionalActors) are exported to the region's scene subgraph.
 */
UCLASS(Blueprintable, ClassGroup = (Puzzle))
class CAPSTONEDESIGN_API APuzzleContextVolume : public AActor
{
    GENERATED_BODY()

public:
    APuzzleContextVolume();

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Puzzle")
    TObjectPtr<UBoxComponent> Bounds;

    /** Optional observer entry region. Bounds still controls which objects are disclosed. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Puzzle|Observation")
    TObjectPtr<UBoxComponent> ObserverBounds;

    /** Off preserves existing maps: the observer and objects both use Bounds. */
    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Observation")
    bool bUseSeparateObserverBounds = false;

    /** Default: collects Kind-tagged actors and player/AI pawns only while an observing companion is inside.
     * Disable only for the legacy opt-in/controlled-experiment observation path.
     */
    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Observation")
    bool bAutomaticObservation = true;

    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    FName PuzzleId = TEXT("DefaultPuzzle");

    /** Stage restart markers are feet positions, not capsule centres. Used only by PuzzleStageRespawnManager. */
    UPROPERTY(EditInstanceOnly, Category = "Puzzle|Respawn")
    TObjectPtr<ATargetPoint> PlayerRespawnPoint;

    UPROPERTY(EditInstanceOnly, Category = "Puzzle|Respawn")
    TObjectPtr<ATargetPoint> AIRespawnPoint;

    /** Authored level layout only, NOT an inferred causal relationship or a guaranteed open route. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle|Layout")
    TArray<FName> DeclaredNextPuzzleIds;

    /** Optional classes included even when they do not have PuzzleContextComponent. */
    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Collection")
    TArray<TSubclassOf<AActor>> AutoIncludeClasses;

    /** Legacy/export tooling only. Automatic companion observation never uses this to collect outside actors. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle|Collection")
    TArray<TObjectPtr<AActor>> AdditionalActors;

    /** Exclude individual actors even if another rule would include them. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle|Collection")
    TArray<TObjectPtr<AActor>> IgnoredActors;

    /** Designer-only checklist, NOT an include override or a rule supplied to the AI. */
    UPROPERTY(EditInstanceOnly, Category = "Puzzle|Observation Validation")
    TArray<TObjectPtr<AActor>> ExpectedObservedActors;

    UFUNCTION(BlueprintPure, Category = "Puzzle|Observation Validation")
    TArray<FString> GetObservationSetupIssues() const;

    /** Select the volume and press this Details button; results appear in Output Log. */
    UFUNCTION(BlueprintCallable, CallInEditor, Category = "Puzzle|Observation Validation")
    void ValidateObservationSetup() const;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Collection")
    bool bAcceptLegacyTags = true;

    /** Puzzle-level semantic relationships authored in one place. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    TArray<FPuzzleVolumeRelation> Relations;

    bool ContainsActor(const AActor& Actor) const;
    // Spatial membership only; AdditionalActors must not grant an observer remote knowledge.
    bool ContainsPoint(const FVector& WorldPoint) const;
    bool ContainsObserverPoint(const FVector& WorldPoint) const;
    bool MatchesAutoIncludeClass(const AActor& Actor) const;

protected:
    virtual void BeginPlay() override;
};
