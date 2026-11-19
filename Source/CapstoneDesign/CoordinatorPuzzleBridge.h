#pragma once

#include "CoreMinimal.h"
#include "GPTLiveGameComponent.h"
#include "GPTLivePrintBridge.h"
#include "Subsystems/WorldSubsystem.h"
#include "AITypes.h"
#include "Navigation/PathFollowingComponent.h"
#include "CoordinatorPuzzleBridge.generated.h"

class AAIController;
class UNPCCommandComponent;
class UInputComponent;

/** Our adapter for the authored two_plate_door graph in LV_Kyungmin.
 *  Blueprint assets remain the source of plate/door/passage facts. */
UCLASS()
class CAPSTONEDESIGN_API UCoordinatorPuzzleComponent : public UGPTLiveGameComponent
{
    GENERATED_BODY()
public:
    UCoordinatorPuzzleComponent();
    virtual TSharedPtr<FJsonObject> Hello() const override;
    virtual void HandleMessage(const TSharedPtr<FJsonObject>& Message) override;
    virtual FString BuildGameObservation_Implementation(const FString& ContextJson) override;
    virtual bool CanExecuteGameAction_Implementation(const FString& CommandJson) override;
    virtual void ExecuteGameAction_Implementation(const FString& OperationId, const FString& CommandJson) override;
    virtual void CancelGameAction_Implementation(const FString& OperationId) override;
    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function) override;

private:
    friend class FCoordinatorInputLifecycleTest;
    friend class FCoordinatorLocalStopTest;
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    TSharedPtr<FJsonObject> InitialScene() const;
    TSharedPtr<FJsonObject> Observe(const TSharedPtr<FJsonObject>& Context);
    AActor* ResolveEntity(const FString& Id) const;
    AAIController* Controller() const;
    UNPCCommandComponent* Commands() const;
    void BindCommands();
    bool RouteCommand(const FString& Text, AActor* Target);
    bool PlateHeld() const;
    bool PlayerPassed(bool& bPassed) const;
    void Finish(const FString& Status, const FString& Detail, const FString& Error = TEXT(""));
    UFUNCTION() void MoveCompleted(FAIRequestID RequestId, EPathFollowingResult::Type Result);
    UFUNCTION() void PlayerEnteredExit(AActor* Trigger, AActor* OtherActor);
    UFUNCTION() void PlateActorLeft(AActor* Plate, AActor* OtherActor);

    int64 Revision = 0;
    TSharedPtr<FJsonObject> LastContext;
    TMap<FString, FString> CandidateFingerprints;
    TMap<FString, FString> CandidateTokens;
    TWeakObjectPtr<AAIController> ActiveController;
    TWeakObjectPtr<UNPCCommandComponent> BoundCommands;
    TSharedPtr<FJsonObject> InputContext;
    FString PendingInput;
    TWeakObjectPtr<AActor> ActivePlate;
    TWeakObjectPtr<AActor> PassageTrigger;
    FString ActiveOperation, ActiveAction;
    FAIRequestID MoveRequest;
    bool bReportedMotion = false;
    double StartedAt = 0, Deadline = 0, NextHeartbeat = 0;
    bool bHolding = false, bPlayerPassed = false, bHeldThroughPassage = false, bDoorOpenedDuringHold = false;
};

UCLASS()
class CAPSTONEDESIGN_API ACoordinatorPuzzleBridge : public AGPTLivePrintBridge
{
    GENERATED_BODY()
public:
    ACoordinatorPuzzleBridge();
    UPROPERTY(VisibleAnywhere) TObjectPtr<UCoordinatorPuzzleComponent> Puzzle;
};

/** I activates the coordinator in LV_Kyungmin; -GPTLiveCoordinator starts it immediately. */
UCLASS()
class CAPSTONEDESIGN_API UCoordinatorPuzzleBridgeSubsystem : public UTickableWorldSubsystem
{
    GENERATED_BODY()
public:
    virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
    virtual void OnWorldBeginPlay(UWorld& InWorld) override;
    virtual void OnWorldEndPlay(UWorld& InWorld) override;
    virtual void Deinitialize() override;
    virtual void Tick(float DeltaTime) override;
    virtual TStatId GetStatId() const override;

private:
    void TogglePanel();
    void ReleaseInput();
    AGPTLivePrintBridge* FindOrCreateBridge();
    UPROPERTY(Transient) TObjectPtr<UInputComponent> PanelInput;
    TWeakObjectPtr<APlayerController> InputController;
    bool bSupportedWorld = false;
};
