#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PlayerLocationSharingVolume.generated.h"

class UBoxComponent;

/** Shares only the player movement target, never puzzle observations. */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API APlayerLocationSharingVolume : public AActor
{
    GENERATED_BODY()
public:
    APlayerLocationSharingVolume();

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Player Location")
    TObjectPtr<UBoxComponent> Bounds;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Player Location")
    bool bEnabled = true;

    UFUNCTION(BlueprintPure, Category="Player Location")
    bool ContainsPoint(FVector Point) const;

    /** No placed volumes preserves the existing level-wide player exception. */
    static bool AllowsSharing(const AActor* Observer, const AActor* Player);
};
