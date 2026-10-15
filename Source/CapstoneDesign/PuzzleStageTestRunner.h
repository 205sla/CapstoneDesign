#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "AITypes.h"
#include "Navigation/PathFollowingComponent.h"
#include "PuzzleStageTestRunner.generated.h"

class APawn;
class AAIController;
class APuzzleContextVolume;
class UBoxComponent;
class UPuzzleAgentMemoryComponent;
class UNPCCommandComponent;

UENUM(BlueprintType)
enum class EPuzzleStageTestPhase : uint8
{
    Idle, FirstAILever, FirstPlayerLever, EnterSecondVolume, WaitPlayerEntry,
    BrownAI1, ApproachBrownPlayer, BrownPlayer, BrownAI3, FinalAILever,
    FinalPlayerLever, MoveToExit, WaitBothAtExit, Completed, Failed
};
DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FPuzzleStageTestFinished, bool, bCleared, FString, Detail);

/** Authored integration test route, NOT an action model or learned plan. Place at stage 2 entry. */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API APuzzleStageTestRunner : public AActor
{
    GENERATED_BODY()
public:
    APuzzleStageTestRunner();
    UPROPERTY(EditInstanceOnly, Category="Test Route|Characters") TObjectPtr<APawn> Companion;
    /** Blank uses the first local player's Pawn when starting. */
    UPROPERTY(EditInstanceOnly, Category="Test Route|Characters") TObjectPtr<APawn> Player;
    UPROPERTY(EditInstanceOnly, Category="Test Route|Volumes") TObjectPtr<APuzzleContextVolume> FirstVolume;
    UPROPERTY(EditInstanceOnly, Category="Test Route|Volumes") TObjectPtr<APuzzleContextVolume> SecondVolume;
    UPROPERTY(EditInstanceOnly, Category="Test Route|First Stage") TObjectPtr<AActor> FirstAILever;
    UPROPERTY(EditInstanceOnly, Category="Test Route|First Stage") TObjectPtr<AActor> FirstPlayerLever;
    UPROPERTY(EditInstanceOnly, Category="Test Route|Second Stage") TObjectPtr<AActor> BrownAI1;
    UPROPERTY(EditInstanceOnly, Category="Test Route|Second Stage") TObjectPtr<AActor> BrownPlayer;
    UPROPERTY(EditInstanceOnly, Category="Test Route|Second Stage") TObjectPtr<AActor> BrownAI3;
    UPROPERTY(EditInstanceOnly, Category="Test Route|Second Stage") TObjectPtr<AActor> FinalAILever;
    UPROPERTY(EditInstanceOnly, Category="Test Route|Second Stage") TObjectPtr<AActor> FinalPlayerLever;
    /** Move this child box beyond the last door, within SecondVolume. Both Pawn origins must enter. */
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Test Route|Exit") TObjectPtr<UBoxComponent> ExitZone;
    UPROPERTY(EditAnywhere, Category="Test Route") bool bAutoStart = false;
    UPROPERTY(EditAnywhere, Category="Test Route", meta=(ClampMin="5.0")) float MovementTimeoutSeconds = 60.f;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Test Route") EPuzzleStageTestPhase Phase = EPuzzleStageTestPhase::Idle;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Test Route") FString LastStatus;
    UPROPERTY(BlueprintAssignable, Category="Test Route") FPuzzleStageTestFinished OnFinished;
    UFUNCTION(BlueprintCallable, Category="Test Route") bool StartTest();
    UFUNCTION(BlueprintCallable, Category="Test Route") void StopTest();
    virtual void Tick(float DeltaSeconds) override;
protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    friend class FPuzzleStageTestRunnerTest;
    TWeakObjectPtr<AAIController> Controller;
    TWeakObjectPtr<UPuzzleAgentMemoryComponent> Memory;
    TWeakObjectPtr<UNPCCommandComponent> Commands;
    FDelegateHandle MoveHandle;
    FAIRequestID MoveId = FAIRequestID::InvalidRequest;
    FVector MoveDestination = FVector::ZeroVector, TargetAtStart = FVector::ZeroVector;
    TWeakObjectPtr<AActor> MoveTarget;
    double PhaseStarted = 0, NextMoveAttempt = 0;
    bool bRunning = false, bArrived = false, bMoveHasTarget = false;
    void SetPhase(EPuzzleStageTestPhase Next, const FString& Status);
    void SetStatus(const FString& Status);
    void Finish(bool bSuccess, const FString& Reason);
    void ReleaseExecutor();
    bool BlockCommand(const FString& Text, AActor* Target);
    void MoveFinished(FAIRequestID RequestId, const FPathFollowingResult& Result);
    bool MoveToPoint(const FVector& Destination, AActor* Target = nullptr);
    bool Approach(AActor* Lever);
    bool Activate(AActor* Lever);
    bool ObservedActive(AActor* Lever) const;
    bool BothAtExit() const;
    bool HasInteractionAccess(AActor* Lever) const;
};
