#pragma once

#include "CoreMinimal.h"
#include "PuzzleTypes.h"
#include "Subsystems/WorldSubsystem.h"
#include "PuzzleStateSubsystem.generated.h"

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FGlobalPuzzleStateChangedSignature, const FPuzzleStateChange&, Change);

/** Central event stream used by Blueprints, external AI bridges, and evaluation logging. */
UCLASS()
class CAPSTONEDESIGN_API UPuzzleStateSubsystem : public UWorldSubsystem
{
    GENERATED_BODY()

public:
    virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
    virtual void OnWorldBeginPlay(UWorld& InWorld) override;

    UPROPERTY(BlueprintAssignable, Category = "Puzzle|Events")
    FGlobalPuzzleStateChangedSignature OnPuzzleStateChanged;

    UFUNCTION(BlueprintCallable, Category = "Puzzle|Events")
    void PublishStateChange(const FPuzzleStateChange& Change);

    UFUNCTION(BlueprintPure, Category = "Puzzle|State", meta = (WorldContext = "WorldContextObject"))
    static bool GetEntityState(const UObject* WorldContextObject, AActor* Entity, FName StateKey, FPuzzleValue& OutValue);

private:
    FString EventLogPath;
    void AppendEventLog(const FPuzzleStateChange& Change) const;
};
