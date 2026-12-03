#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "PuzzleExperienceMemory.h"
#include "PuzzleAgentMemoryComponent.generated.h"

class FJsonObject;
class UPuzzleObservationSubsystem;

/** Attach to the AI Pawn. Knowledge is acquired only inside its current automatic volumes. */
UCLASS(ClassGroup=(Puzzle), meta=(BlueprintSpawnableComponent))
class CAPSTONEDESIGN_API UPuzzleAgentMemoryComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UPuzzleAgentMemoryComponent();
    void InitializeObservation();
    UFUNCTION(BlueprintCallable, Category="Puzzle|Agent Observation")
    void RefreshObservation();
    UFUNCTION(BlueprintPure, Category="Puzzle|Agent Observation")
    FString GetAgentStateJson() const;
    UFUNCTION(BlueprintPure, Category="Puzzle|Agent Observation")
    TArray<AActor*> GetCurrentlyObservedActors() const;
    UFUNCTION(BlueprintPure, Category="Puzzle|Agent Observation")
    FString GetAgentDirectory() const { return Directory; }
    UFUNCTION(BlueprintPure, Category="Puzzle|Agent Observation")
    FString GetModelContextJson() const;
    bool CanCurrentlyObserve(const AActor* Actor) const;
    TSharedPtr<FJsonObject> GetView() const { return View; }
    TSharedRef<FJsonObject> GetModelContext() const;
    // A stage return revokes physical plans without erasing the Pawn's discoveries.
    void RecordStageRespawn() { ++RespawnEpoch; }
    void RecordPhysicalRelocation(const FString& Cause, const FVector& From, const FVector& To,
        AActor* ObservedOther = nullptr, const FVector& OtherFrom = FVector::ZeroVector);
    int32 GetRespawnEpoch() const { return RespawnEpoch; }
    bool IsPositionExchangeEpoch() const { return RespawnEpoch == LastPositionExchangeEpoch; }
    TOptional<FVector> SeenLiftStop(const FString& EntityId, bool bUpper) const;
    // Disable disk writes in isolated native tests, never via gameplay input.
    bool bWriteFiles = true;
protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    void CaptureView();
    void ReceiveEvent(const TSharedRef<FJsonObject>& Event);
    void Remember(const FString& Type, const TSharedRef<FJsonObject>& Data);
    void Publish(bool bForceDiskWrite = false);
    void WriteSnapshot(bool bForceDiskWrite);
    double LastSnapshotWrite = -1;
    FString Session, AgentId, Directory, IoError;
    TSharedPtr<class FPuzzleFileWriter, ESPMode::ThreadSafe> FileWriter;
    int32 Sequence = 0, OmittedEvents = 0, OmittedEntities = 0, ScopeRevision = 0;
    int32 RespawnEpoch = 0;
    int32 LastPositionExchangeEpoch = INDEX_NONE;
    FVector LastViewPosition = FVector::ZeroVector;
    double LastViewTime = -1;
    int32 LastViewEpoch = 0;
    bool bValidSample = false;
    TWeakObjectPtr<UPuzzleObservationSubsystem> Observer;
    TSet<FString> CurrentIds, WitnessedActions;
    TMap<FString, TSharedPtr<FJsonObject>> Memory;
    struct FLiftStops
    {
        TOptional<FVector> Lower, Upper;
        double MinZ = TNumericLimits<double>::Max(), MaxZ = TNumericLimits<double>::Lowest();
    };
    TMap<FString, FLiftStops> LiftStops;
    TMap<FString, FString> Signatures;
    TArray<FString> ActiveScopes;
    TArray<TSharedPtr<class FJsonValue>> Recent;
    TSharedPtr<FJsonObject> View;
    FPuzzleExperienceMemory ExperienceMemory;
};
