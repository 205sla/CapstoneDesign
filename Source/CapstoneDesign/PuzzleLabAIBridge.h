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

/** New volume-only adapter. Does not read authored door inputs, rules, or the old initial scene. */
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
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    APawn* Companion() const;
    AAIController* Controller() const;
    UNPCCommandComponent* Commands() const;
    UPuzzleAgentMemoryComponent* AgentMemory() const;
    void BindCommands();
    bool RouteCommand(const FString& Text, AActor* Target);
    TSharedPtr<FJsonObject> Observe(const TSharedPtr<FJsonObject>& Context);
    AActor* Resolve(const FString& Id) const;
    void Arrived();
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
    FVector TargetAtDispatch = FVector::ZeroVector;
    double Deadline = 0, ContactDeadline = 0, NextHeartbeat = 0;
    int64 Revision = 0;
    bool bAwaitingContact = false;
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
    UPROPERTY(EditInstanceOnly, BlueprintReadOnly, Category="Puzzle Lab|AI")
    TObjectPtr<APawn> Companion;
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Puzzle Lab|AI")
    TObjectPtr<UPuzzleLabAIComponent> PuzzleAI;
};
