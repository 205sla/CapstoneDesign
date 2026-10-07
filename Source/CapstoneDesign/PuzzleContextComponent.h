#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "PuzzleContextComponent.generated.h"

class AActor;

UENUM(BlueprintType)
enum class EPuzzleEntityRole : uint8
{
    Agent,
    PressurePlate,
    Door,
    Obstacle,
    Goal,
    Interactable
};

USTRUCT(BlueprintType)
struct FPuzzleEntityRelation
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle")
    FName Predicate;

    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    TObjectPtr<AActor> Target = nullptr;
};

/** Opts an actor into the compact initial puzzle scene graph. */
UCLASS(ClassGroup = (Puzzle), meta = (BlueprintSpawnableComponent))
class CAPSTONEDESIGN_API UPuzzleContextComponent : public UActorComponent
{
    GENERATED_BODY()

public:
    UPuzzleContextComponent();

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle")
    FName EntityId;

    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category = "Puzzle")
    FName PuzzleId = TEXT("DefaultPuzzle");

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle")
    EPuzzleEntityRole Role = EPuzzleEntityRole::Interactable;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle")
    TArray<FName> Affordances;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle")
    TArray<FPuzzleEntityRelation> Relations;

    UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Puzzle")
    bool bIncludeBounds = true;
};
