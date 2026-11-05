#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "RainbowCoopDoorComponent.generated.h"

class AActor;
class UPuzzleDeviceComponent;

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FRainbowDoorCommand, bool, bOpen);

/** Today's yellow-door rule as an attachable controller. Existing BP owns meshes and animation. */
UCLASS(ClassGroup=(Puzzle), meta=(BlueprintSpawnableComponent))
class CAPSTONEDESIGN_API URainbowCoopDoorComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    URainbowCoopDoorComponent();
    UPROPERTY(EditInstanceOnly, Category="Rainbow|Coop Door")
    TObjectPtr<AActor> PlayerLever;
    UPROPERTY(EditInstanceOnly, Category="Rainbow|Coop Door")
    TObjectPtr<AActor> AILever;

    /** Command intent only, not proof that the BP's animation/collision has finished opening. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bOpenRequested = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bConfigurationValid = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    FString ConfigurationError;
    /** Wire True to the existing BP Open, False to Close. Initial False is sent after owner BeginPlay. */
    UPROPERTY(BlueprintAssignable, Category="Rainbow|Events")
    FRainbowDoorCommand OnDoorCommand;

    UFUNCTION(BlueprintCallable, Category="Rainbow|Coop Door")
    void RefreshDoorState();
    UFUNCTION(BlueprintCallable, Category="Rainbow|Coop Door")
    bool ValidateConfiguration(FString& Error) const;
    UFUNCTION(CallInEditor, Category="Rainbow|Coop Door")
    void CheckSetup();

    // Shared with ARainbowPuzzleMechanism: no second implementation of the yellow rule.
    static bool ValidateLeverPair(const UWorld* World, const AActor* PlayerInput, const AActor* AIInput, FString& Error);
    static bool IsLeverPairSatisfied(const UWorld* World, const AActor* PlayerInput, const AActor* AIInput);
protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    UFUNCTION() void HandleLeverChanged(bool bActive);
    void UnbindDevices();
    TWeakObjectPtr<UPuzzleDeviceComponent> BoundPlayerDevice, BoundAIDevice;
    FTimerHandle PollTimer, InitialTimer;
    bool bPublishedInitialState = false;
};
