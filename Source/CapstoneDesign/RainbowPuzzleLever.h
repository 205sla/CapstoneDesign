#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PuzzleDeviceComponent.h"
#include "RainbowPuzzleLever.generated.h"

class APawn;
class UStaticMeshComponent;
class USceneComponent;

/** One effect per color. These settings are authored wiring, not rules sent to the model. */
UENUM(BlueprintType)
enum class ERainbowPuzzleColor : uint8 { Red, Orange, Yellow, Green, Blue, Indigo, Purple };
UENUM(BlueprintType)
enum class ERainbowLeverUser : uint8 { Player, AI, Both, None };

/** The existing AI bridge calls this through UPuzzleDeviceComponent::Interact. */
UCLASS(ClassGroup=(Puzzle))
class CAPSTONEDESIGN_API URainbowLeverDeviceComponent : public UPuzzleDeviceComponent
{
    GENERATED_BODY()
protected:
    virtual FName GetInteractionDenial(AActor* InstigatorActor) const override;
};

/** New opt-in lever. Old BP_LabLever assets are not migrated or modified. */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API ARainbowPuzzleLever : public AActor
{
    GENERATED_BODY()
public:
    ARainbowPuzzleLever();
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|Components")
    TObjectPtr<USceneComponent> SceneRoot;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|Components")
    TObjectPtr<UStaticMeshComponent> LeverMesh;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|Components")
    TObjectPtr<URainbowLeverDeviceComponent> Device;

    UPROPERTY(EditAnywhere, Category="Rainbow|Lever")
    ERainbowPuzzleColor Color = ERainbowPuzzleColor::Yellow;
    UPROPERTY(EditAnywhere, Category="Rainbow|Lever")
    ERainbowLeverUser AllowedUser = ERainbowLeverUser::Both;
    /** Must cover the bridge's 220 cm approach distance. Distance is measured from actor origins. */
    UPROPERTY(EditAnywhere, Category="Rainbow|Lever", meta=(ClampMin="1"))
    float InteractionDistance = 250.f;
    UPROPERTY(EditAnywhere, Category="Rainbow|Lever")
    bool bRequireLineOfSight = true;

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bLeverActive = false;

    /** Call this from the player's existing E hit/overlap path, passing the actual controlled Pawn. */
    UFUNCTION(BlueprintCallable, Category="Rainbow|Lever")
    bool TryInteract(APawn* InteractingPawn);
    UFUNCTION(BlueprintPure, Category="Rainbow|Lever")
    bool CanInteract(APawn* InteractingPawn) const;
    UFUNCTION(BlueprintPure, Category="Rainbow|Lever")
    FName GetDenialReason(APawn* InteractingPawn) const;
    /** Rebuilds only Kind/Color/Use tags; does not choose a material. */
    UFUNCTION(CallInEditor, BlueprintCallable, Category="Rainbow|Lever")
    void RefreshObservationTags();
    UFUNCTION(BlueprintImplementableEvent, Category="Rainbow|Lever")
    void OnLeverVisualChanged(bool bActive);

    virtual void OnConstruction(const FTransform& Transform) override;
protected:
    virtual void BeginPlay() override;
private:
    UFUNCTION() void HandleDeviceState(bool bActive);
};
