#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "PuzzleBridgePlatform.generated.h"

class USceneComponent;
class UStaticMeshComponent;
class UPuzzleConditionComponent;

/** A physical floor enabled by ordinary gameplay wiring; color does not encode its effect for the AI. */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API APuzzleBridgePlatform : public AActor
{
    GENERATED_BODY()
public:
    APuzzleBridgePlatform();

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle|Bridge")
    TObjectPtr<USceneComponent> SceneRoot;
    /** Default engine cube, 600 x 300 x 30 cm. Resize this component or the placed actor. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle|Bridge")
    TObjectPtr<UStaticMeshComponent> BridgeMesh;
    /** Set Inputs[0] to the brown lever. LatchUntilReset defaults to true. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle|Bridge")
    TObjectPtr<UPuzzleConditionComponent> Activation;
    /** Physical floor state, not proof that navigation is rebuilt or anyone has crossed. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle|Bridge")
    bool bBridgeDeployed = false;

    /** Bind/sync to Activation; also useful after an explicit test reset. Never invokes a lever. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Bridge")
    void RefreshBridge();
    /** Reset input devices first. An active input will immediately satisfy the condition again. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Bridge")
    void ResetBridge();

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    UFUNCTION() void ApplyDeployment(bool bActive);
};
