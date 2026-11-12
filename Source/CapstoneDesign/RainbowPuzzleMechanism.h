#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "RainbowPuzzleLever.h"
#include "RainbowPuzzleMechanism.generated.h"

class UBoxComponent;
class UStaticMeshComponent;
class USceneComponent;

DECLARE_DYNAMIC_MULTICAST_DELEGATE(FRainbowMechanismChanged);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FRainbowHazardContact, APawn*, Pawn);

/** Editor-wired gameplay only. Never sends ControlLever/PowerSource references as learned rules. */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API ARainbowPuzzleMechanism : public AActor
{
    GENERATED_BODY()
public:
    ARainbowPuzzleMechanism();
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|Components")
    TObjectPtr<USceneComponent> SceneRoot;
    /** Moving base: attach a platform's on-board lever to this component, not to SceneRoot. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|Components")
    TObjectPtr<UStaticMeshComponent> MechanismMesh;
    /** Orange/blue: clearance guard. Red: damage/contact volume. Green/purple: rider detection. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|Components")
    TObjectPtr<UBoxComponent> SafetyVolume;

    /** Red stop, Orange bridge, Yellow two-role door, Green XY travel, Blue yaw 90, Indigo power, Purple Z lift. */
    UPROPERTY(EditAnywhere, Category="Rainbow|Wiring")
    ERainbowPuzzleColor EffectColor = ERainbowPuzzleColor::Orange;
    /** Same-color tagged Actor with one Toggle PuzzleDevice; supports existing BP_LabLever. Yellow: Player-only. */
    UPROPERTY(EditInstanceOnly, Category="Rainbow|Wiring")
    TObjectPtr<AActor> ControlLever;
    /** Yellow only: a distinct AI-only lever. Leave empty for every other color. */
    UPROPERTY(EditInstanceOnly, Category="Rainbow|Wiring")
    TObjectPtr<AActor> PartnerLever;
    /** Optional Indigo mechanism. A power mechanism cannot itself have a PowerSource. */
    UPROPERTY(EditInstanceOnly, Category="Rainbow|Wiring")
    TObjectPtr<ARainbowPuzzleMechanism> PowerSource;

    /** Local XY travel; actor rotation chooses the direction. Z must remain zero. */
    UPROPERTY(EditAnywhere, Category="Rainbow|Motion", meta=(MakeEditWidget=true))
    FVector HorizontalOffset = FVector(1200.f, 0.f, 0.f);
    UPROPERTY(EditAnywhere, Category="Rainbow|Motion", meta=(ClampMin="1"))
    float LiftHeight = 600.f;
    /** One complete trip takes this many game seconds (without obstruction/power loss). */
    UPROPERTY(EditAnywhere, Category="Rainbow|Motion", meta=(ClampMin="0.1"))
    float TravelSeconds = 4.f;
    /** Green only: ON runs between fixed endpoints; OFF pauses without reversing. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bHeadingToEnd = true;
    UPROPERTY(EditAnywhere, Category="Rainbow|Hazard", meta=(ClampMin="1"))
    float HazardDegreesPerSecond = 90.f;
    /** 0: only OnHazardContact. Set >0 to also call Unreal ApplyDamage; health/respawn belongs to the Pawn/BP. */
    UPROPERTY(EditAnywhere, Category="Rainbow|Hazard", meta=(ClampMin="0"))
    float ContactDamage = 0.f;
    UPROPERTY(EditAnywhere, Category="Rainbow|Hazard", meta=(ClampMin="0.1"))
    float ContactInterval = .5f;

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bConfigurationValid = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    FString ConfigurationError;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bPowered = false;
    /** Red: stopped; Orange: deployed; Yellow: open; Indigo: output ON; moving mechanisms: at far stop. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bEffectActive = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bHazardRunning = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bMoving = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bBlocked = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bAtStart = true;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    bool bAtEnd = false;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Rainbow|State")
    float TravelAlpha = 0.f;

    UPROPERTY(BlueprintAssignable, Category="Rainbow|Events")
    FRainbowMechanismChanged OnMechanismChanged;
    UPROPERTY(BlueprintAssignable, Category="Rainbow|Events")
    FRainbowHazardContact OnHazardContact;

    UFUNCTION(CallInEditor, Category="Rainbow|Setup")
    void CheckSetup();
    UFUNCTION(BlueprintCallable, Category="Rainbow|Setup")
    bool ValidateConfiguration(FString& Error) const;
    /** Runtime rebind/re-evaluate after deliberately changing wiring. Does not operate the levers. */
    UFUNCTION(BlueprintCallable, Category="Rainbow|Setup")
    void RefreshMechanism();
    /** Test reset only: inputs OFF and SafetyVolume empty. Returns false instead of moving occupied geometry. */
    UFUNCTION(BlueprintCallable, Category="Rainbow|Setup")
    bool ResetMechanism();

    virtual void Tick(float DeltaSeconds) override;
protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    friend class FRainbowPuzzleGameplayTest;
    UFUNCTION() void HandleLeverState(bool bActive);
    UFUNCTION() void HandlePowerState();
    void UnbindInputs();
    void Advance(float DeltaSeconds);
    void SetSolid(bool bSolid);
    void UpdateNavigation(bool bAvailable);
    void MovePlatform(float DeltaSeconds, bool bTargetOn, const TArray<APawn*>& Riders);
    TArray<APawn*> GetNearbyPawns(const FTransform* OverrideTransform = nullptr) const;
    bool bInitialized = false;
    bool bDoorLatched = false;
    bool bNavigationAvailable = true;
    FTransform StartMeshTransform;
    FTransform StartSafetyTransform;
    float HazardAngle = 0.f;
    float ContactElapsed = 0.f;
    TWeakObjectPtr<UPuzzleDeviceComponent> BoundControl, BoundPartner;
    TWeakObjectPtr<ARainbowPuzzleMechanism> BoundPower;
};
