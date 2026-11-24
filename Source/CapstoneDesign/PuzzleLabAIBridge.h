#pragma once

#include "CoreMinimal.h"
#include "GPTLiveGameComponent.h"
#include "GPTLivePrintBridge.h"
#include "AITypes.h"
#include "Navigation/PathFollowingComponent.h"
#include "PuzzleLabAIBridge.generated.h"

class AAIController;
class APawn;
class UNPCCommandComponent;
class UCommandTargetComponent;
class UPuzzleAgentMemoryComponent;
class UTVHeadComponent;
class ARainbowPuzzleMechanism;

/** Volume-scoped puzzles plus an explicit player-location movement exception. */
UCLASS()
class CAPSTONEDESIGN_API UPuzzleLabAIComponent : public UGPTLiveGameComponent
{
    GENERATED_BODY()
public:
    UPuzzleLabAIComponent();
    virtual TSharedPtr<FJsonObject> Hello() const override;
    virtual void HandleMessage(const TSharedPtr<FJsonObject>& Message) override;
    virtual FString BuildGameObservation_Implementation(const FString& ContextJson) override;
    virtual bool CanExecuteGameAction_Implementation(const FString& CommandJson) override;
    virtual void ExecuteGameAction_Implementation(const FString& OperationId, const FString& CommandJson) override;
    virtual void CancelGameAction_Implementation(const FString& OperationId) override;
    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function) override;

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle Lab|AI")
    FString LastBridgeError;
private:
    friend class FCoordinatorLocalStopTest;
    friend class FPuzzleLabPlayerLocationTest;

    friend class FPuzzleLabAIBridgeTest;
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    APawn* Companion() const;
    APawn* PlayerPawn() const;
    AAIController* Controller() const;
    UNPCCommandComponent* Commands() const;
    UPuzzleAgentMemoryComponent* AgentMemory() const;
    void BindCommands();
    bool RouteCommand(const FString& Text, AActor* Target);
    TSharedPtr<FJsonObject> Observe(const TSharedPtr<FJsonObject>& Context);
    AActor* Resolve(const FString& Id) const;
    bool ActiveTargetValid() const;
    bool IsTest1016() const;
    bool OpenPassageDestination(AActor* Door, FVector& Destination) const;
    bool HasWalkableRoute(const FVector& Destination, FString* Failure = nullptr) const;
    FVector ApproachDestination(AActor* Target) const;
    bool FindInteractionApproach(AActor* Target, FVector& Destination, FString* Failure = nullptr) const;
    bool CanReachInteractionFrom(AActor* Target, const FVector& PawnLocation) const;
    TMap<TWeakObjectPtr<AActor>, FVector> ObservedDoorExits;
    bool bCrossingPassage = false;
    bool CanBoardLift(const ARainbowPuzzleMechanism* Lift, const FString& Id, bool bUpper) const;
    bool CanStandOnLift(const ARainbowPuzzleMechanism* Lift, FString* Failure = nullptr) const;
    void TickLiftRide(double Now);
    bool bBoardLiftOnly = false;
    bool bRideUpper = false, bRideTogether = false, bRideBoarded = false, bRidePairBoarded = false;
    bool bRideAtDestination = false, bRideHumanAtDestination = false;
    TWeakObjectPtr<APawn> RidePartner;
    TOptional<FVector> LiftExit;
    double RideContactLostAt = 0;
    double BoardingProgressAt = 0;
    FVector BoardingProgressPosition = FVector::ZeroVector;
    bool bBoardingJumpUsed = false;
    FString LastRidePhase;
    void Arrived();
    void ReleaseHold(const FString& Status, const FString& Detail, const FString& Error = TEXT(""));
    void Finish(const FString& Status, const FString& Detail, const FString& Error = TEXT(""));
    bool CanReachInteraction(AActor* Target) const;
    UFUNCTION() void MoveCompleted(FAIRequestID RequestId, EPathFollowingResult::Type Result);

    TSharedPtr<FJsonObject> LastContext, InputContext;
    TMap<FString, FString> Fingerprints, Tokens;
    TWeakObjectPtr<UNPCCommandComponent> BoundCommands;
    TWeakObjectPtr<AAIController> ActiveController;
    TWeakObjectPtr<APawn> ActivePawn;
    TWeakObjectPtr<AActor> ActiveTarget;
    // Transient movement descriptor, NOT a component added to the target BP or actor's component list.
    UPROPERTY(Transient) TObjectPtr<UCommandTargetComponent> MoveTarget;
    FString PendingInput, ActiveOperation, ActiveAction, ActiveEntityId;
    FAIRequestID MoveRequest;
    bool bReportedMotion = false;
    FVector TargetAtDispatch = FVector::ZeroVector;
    double Deadline = 0, ContactDeadline = 0, NextHeartbeat = 0;
    int64 Revision = 0;
    int32 ActiveRespawnEpoch = 0;
    bool bAwaitingContact = false;
    bool bPersistentHold = false, bHolding = false, bReleasing = false;
    FString ReleaseStatus, ReleaseDetail, ReleaseError;
    bool bPlayerLocationMove = false;
    bool bDeviceActiveAtDispatch = false;
    int32 DeviceModeAtDispatch = -1;
};

/** Place ONE in LV_PuzzleLab and select the existing AI pawn. No per-device AI wiring. */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API APuzzleLabAIBridge : public AGPTLivePrintBridge
{
    GENERATED_BODY()
public:
    APuzzleLabAIBridge();
    virtual void Tick(float DeltaSeconds) override;
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category="Puzzle Lab|AI")
    TObjectPtr<APawn> Companion;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle Lab|AI")
    TObjectPtr<UPuzzleLabAIComponent> PuzzleAI;
    UPROPERTY(EditAnywhere, Category="Presentation") bool bUseTVHead = true;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Presentation") TObjectPtr<UTVHeadComponent> TVHead;
protected:
    virtual void BeginPlay() override;
private:
    TWeakObjectPtr<APawn> TVHeadCompanion;
    bool bTVHeadEnabled = false;
};
