#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PuzzleContextVolume.generated.h"

class AActor;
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

    /** Default: placing this volume starts temporal recording and discovers actors without BP wiring.
     * Disable only for the legacy opt-in/controlled-experiment observation path.
     */
    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Observation")
    bool bAutomaticObservation = true;

    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    FName PuzzleId = TEXT("DefaultPuzzle");

    /** Authored level layout only, NOT an inferred causal relationship or a guaranteed open route. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle|Layout")
    TArray<FName> DeclaredNextPuzzleIds;

    /** Optional classes included even when they do not have PuzzleContextComponent. */
    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Collection")
    TArray<TSubclassOf<AActor>> AutoIncludeClasses;

    /** Explicitly include important actors located outside the volume. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle|Collection")
    TArray<TObjectPtr<AActor>> AdditionalActors;

    /** Exclude individual actors even if another rule would include them. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle|Collection")
    TArray<TObjectPtr<AActor>> IgnoredActors;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle|Collection")
    bool bAcceptLegacyTags = true;

    /** Puzzle-level semantic relationships authored in one place. */
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    TArray<FPuzzleVolumeRelation> Relations;

    bool ContainsActor(const AActor& Actor) const;
    // Spatial membership only; AdditionalActors must not grant an observer remote knowledge.
    bool ContainsPoint(const FVector& WorldPoint) const;
    bool MatchesAutoIncludeClass(const AActor& Actor) const;

protected:
    virtual void BeginPlay() override;
};
