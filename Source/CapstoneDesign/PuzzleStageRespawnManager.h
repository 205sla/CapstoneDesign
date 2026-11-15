#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PuzzleStageRespawnManager.generated.h"

class ACharacter;
class APuzzleContextVolume;

UCLASS(Blueprintable)
class CAPSTONEDESIGN_API APuzzleStageRespawnManager : public AActor
{
    GENERATED_BODY()
public:
    APuzzleStageRespawnManager();

    UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category="Stage Respawn")
    TObjectPtr<ACharacter> Companion;

    /** World Z below the playable floors and above World Settings Kill Z. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Stage Respawn")
    float FallZ = -2000.f;

    UPROPERTY(VisibleInstanceOnly, BlueprintReadOnly, Category="Stage Respawn")
    TObjectPtr<APuzzleContextVolume> CurrentStage;

    UFUNCTION(BlueprintCallable, Category="Stage Respawn")
    void RespawnBoth();

    virtual void Tick(float DeltaSeconds) override;
protected:
    virtual void BeginPlay() override;
private:
    TArray<TWeakObjectPtr<APuzzleContextVolume>> StageVolumes;
    bool bRespawning = false;
};
