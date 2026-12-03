#pragma once
#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "AITypes.h"
#include "LLMActionComponent.h"
#include "Navigation/PathFollowingComponent.h"
#include "NPCCommandComponent.generated.h"

class UCommandTargetComponent;
class UNPCCommandWidget;
class UInputComponent;
class AAIController;
struct FPathFollowingResult;

// Optional coordinator boundary; unbound retains the original standalone path.
DECLARE_DELEGATE_RetVal_TwoParams(bool, FNPCCommandInterceptor, const FString&, AActor*);

UCLASS(ClassGroup=(AI), meta=(BlueprintSpawnableComponent))
class CAPSTONEDESIGN_API UNPCCommandComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UNPCCommandComponent();

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Natural Language")
    bool bShowCommandUI = true;

    UPROPERTY(BlueprintReadOnly, Category="Natural Language")
    FString LastStatus = TEXT("준비 중");

    UPROPERTY(BlueprintReadOnly, Category="Natural Language")
    FString CooperativeStatus;

    UPROPERTY(BlueprintReadOnly, Category="Natural Language")
    FString LastDecision;

    UPROPERTY(BlueprintReadOnly, Category="Natural Language")
    TObjectPtr<ULLMActionComponent> Model;

    UFUNCTION(BlueprintCallable, Category="Natural Language")
    void SubmitCommand(const FString& Command);

    UFUNCTION(BlueprintCallable, Category="Natural Language")
    void StopCommand();

    void StopForStageRespawn();
    bool IsStoppingForStageRespawn() const { return bStoppingForStageRespawn; }

    UFUNCTION(BlueprintCallable, Category="Natural Language")
    void ToggleCommandUI();

    /** Shared entry for the old level keyboard command and natural-language moves. */
    UFUNCTION(BlueprintCallable, Category="Natural Language")
    static void MoveCooperativeNPC(AActor* NPC, AActor* Target);

    UFUNCTION(BlueprintCallable, Category="Natural Language")
    static void CompleteCooperativeTask(AActor* NPC);

    /** Adapter for the current BP-owned door and its player exit overlap. */
    UFUNCTION(BlueprintCallable, Category="Natural Language")
    static void ObserveCooperativePassage(AActor* NPC, AActor* OtherActor, AActor* Door);

    /** Validates against the current snapshot; also used by deterministic tests. */
    UFUNCTION(BlueprintCallable, Category="Natural Language")
    void ExecuteAction(FLLMAction Action);

    void RefreshTargets();
    FString BuildSceneContext() const;
    TArray<FString> GetTargetIds() const;
    FNPCCommandInterceptor CommandInterceptor;
    FPathFollowingRequestResult StartCoordinatedMove(UCommandTargetComponent* Target);
    bool IsCoordinatedMoveInMotion(FAIRequestID RequestId) const;
    void CancelCoordinatedMove(FAIRequestID RequestId);
    FString LastMoveFailure;

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* TickFunction) override;

private:
    bool bStoppingForStageRespawn = false;
    UPROPERTY(Transient) TObjectPtr<UNPCCommandWidget> CommandWidget;
    UPROPERTY(Transient) TObjectPtr<UInputComponent> CommandInput;
    TMap<FString, TWeakObjectPtr<UCommandTargetComponent>> Targets;
    TWeakObjectPtr<UCommandTargetComponent> ActiveTarget;
    TWeakObjectPtr<AAIController> BoundController;
    FAIRequestID MoveId;
    FDelegateHandle MoveHandle;
    bool bMoving = false;
    bool bWaiting = false;
    int64 LastCoopState = INDEX_NONE;
    FString ClarificationCommand;
    FString LastUtterance;

    UFUNCTION() void HandleModelError(FString Error);
    void SetStatus(const FString& Status);
    FPathFollowingRequestResult MoveToTarget(UCommandTargetComponent* Target);
    void FinishMove(bool bSucceeded, const FString& Reason);
    void CancelMovement();
    void HandleMoveFinished(FAIRequestID RequestId, const FPathFollowingResult& Result);
    void SetCoopState(int64 State);
    bool IsOnAIPlate() const;
};
