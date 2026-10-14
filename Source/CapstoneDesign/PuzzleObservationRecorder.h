#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PuzzleObservationRecorder.generated.h"

/** Place exactly one in the level. Starts recording after all actors' BeginPlay. */
UCLASS()
class CAPSTONEDESIGN_API APuzzleObservationRecorder : public AActor
{
    GENERATED_BODY()
public:
    APuzzleObservationRecorder();
    UPROPERTY(EditAnywhere, Category="Puzzle|Observation", meta=(ClampMin="0.02", ClampMax="1.0"))
    float SampleInterval = 0.1f;
protected:
    virtual void BeginPlay() override;
};
