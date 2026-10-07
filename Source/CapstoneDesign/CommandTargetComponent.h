#pragma once
#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "CommandTargetComponent.generated.h"

/** Add to a reusable plate BP once. Each placed instance gets its own runtime ID. */
UCLASS(ClassGroup=(AI), meta=(BlueprintSpawnableComponent))
class CAPSTONEDESIGN_API UCommandTargetComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UCommandTargetComponent() { PrimaryComponentTick.bCanEverTick = false; }

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Command Target")
    FString DisplayName = TEXT("발판");

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Command Target")
    FString Description;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Command Target")
    FName Role = TEXT("plate");

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Command Target")
    FVector LocalApproachOffset = FVector::ZeroVector;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Command Target", meta=(ClampMin="1.0"))
    float AcceptanceRadius = 5.0f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Command Target")
    bool bEnabled = true;

    /** For trigger targets: reaching the nav point alone is not enough. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Command Target")
    bool bRequireOverlap = true;

    FString GetTargetId() const { return GetOwner()->GetName() + TEXT(":") + GetName(); }
    FVector GetApproachLocation() const { return GetOwner()->GetActorTransform().TransformPosition(LocalApproachOffset); }
};
