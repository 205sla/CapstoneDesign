#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "CausalDiscoverySubsystem.h"
#include "PuzzleObservationSubsystem.generated.h"

DECLARE_MULTICAST_DELEGATE(FPuzzleObservationSampled);
DECLARE_MULTICAST_DELEGATE_OneParam(FPuzzleObservationRecorded, const TSharedRef<class FJsonObject>&);

/** Opt-in, multi-puzzle temporal evidence. Never reads authored device wiring as learned rules. */
UCLASS(BlueprintType)
class CAPSTONEDESIGN_API UPuzzleObservationSubsystem : public UWorldSubsystem
{
    GENERATED_BODY()
public:
    FPuzzleObservationSampled OnSampled;
    FPuzzleObservationRecorded OnRecorded;
    virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
    virtual void Deinitialize() override;
    virtual void OnWorldEndPlay(UWorld& InWorld) override;

    UFUNCTION(BlueprintCallable, Category="Puzzle|Observation")
    bool StartRecording(float SampleInterval = 0.1f);
    UFUNCTION(BlueprintCallable, Category="Puzzle|Observation")
    void StopRecording();
    /** Before gameplay logic. Blank return means no recording or invalid source/scope. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Observation")
    FString RecordAction(AActor* Source, FName Action, AActor* InstigatorActor = nullptr,
        FName Origin = TEXT("interaction"), FString RelatedActionId = TEXT(""));
    /** Pair once with a RecordAction ID. Accepted means the device accepted it, not puzzle success. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Observation")
    bool RecordActionResult(FString ActionId, bool bAccepted, FName Reason = NAME_None);
    /** Explicit game notification; completion is never guessed from an open door. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Observation")
    bool RecordStageEvent(FName StageId, bool bCompleted);
    /** After synchronous gameplay logic; periodic sampling also captures later changes. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Observation")
    void SampleNow();
    UFUNCTION(BlueprintPure, Category="Puzzle|Observation")
    bool IsRecording() const { return bRecording; }
    UFUNCTION(BlueprintPure, Category="Puzzle|Observation")
    FString GetSessionDirectory() const { return SessionDirectory; }
    UFUNCTION(BlueprintPure, Category="Puzzle|Observation")
    FString GetCurrentStateJson() const;
    // Explicit offline/test barrier; ordinary samples never wait for disk.
    void FlushDiagnosticFiles();
    // Internal read-only snapshot; consumers must not mutate nested JSON values.
    // Agent memory still applies its own live-volume disclosure gate.
    TSharedPtr<const class FJsonObject> GetCurrentStateSnapshot() const { return CurrentStateSnapshot; }
    /** Resolve only the current valid sample, never an arbitrary actor name from model text. */
    AActor* ResolveObservedActor(const FString& Key) const;
    UPROPERTY(BlueprintReadOnly, Category="Puzzle|Observation")
    FString LastError;
private:
    friend class FPuzzleTemporalTest;
    friend class FPuzzleVolumeOnlyTest;
    friend class FPuzzleLabAIBridgeTest;
    friend class FPuzzleLabPlayerLocationTest;
    friend class FPuzzleObservationContractTest;
    friend class FPuzzleAgentMemoryTest;
    friend class FPuzzleStageTestRunnerTest;
    friend class FPuzzleObservationSchedulingTest;
    using FSnapshot = UCausalDiscoverySubsystem::FActorSnapshot;
    struct FEntity
    {
        FSnapshot Snapshot;
        TWeakObjectPtr<AActor> Actor;
        FString PuzzleId;
        TArray<FString> ScopeIds;
        bool bAutomatic = false;
        FString Role;
        FString RuntimeAgentKind;
        bool bStableId = false;
        TArray<FString> Actions;
        TSharedPtr<class FJsonObject> Metadata;
        FString MetadataSignature;
        // Immutable exported value, reused only after live state and membership have been compared.
        mutable TSharedPtr<class FJsonObject> ExportedState;
    };
    bool bRecording = false, bWriteOutputFiles = true;
    bool bSampleValid = false;
    float Interval = 0.1f;
    double LastCheckpoint = 0;
    int32 Sequence = 0, Revision = 0;
    FString SessionId, SessionDirectory, LevelId, ReportedLayoutSignature;
    mutable FString CurrentStateJson;
    mutable bool bCurrentStateJsonDirty = true;
    TSharedPtr<class FJsonObject> CurrentStateSnapshot;
    double LastSnapshotWrite = -1;
    double LastSlowSampleLog = -1;
    FString SessionRootOverride;
    FString LastValidationError;
    TSharedPtr<class FPuzzleFileWriter, ESPMode::ThreadSafe> FileWriter;
    TMap<FString, FEntity> Entities;
    // A bounded ledger; unresolved attempts are reported, never silently evicted.
    TMap<FString, FString> PendingActions;
    TSharedPtr<class FJsonObject> Navigation;
    double LastNavigationSample = -1;
    FString NavigationMembership;
    TArray<TSharedPtr<class FJsonValue>> Layout;
    TMap<FString, int32> ExclusionCounts;
    FTimerHandle SampleTimer;
    // Tests retain events; production streams them to disk rather than growing RAM forever.
    TArray<TSharedPtr<class FJsonObject>> TestEvents;
    bool Capture(TMap<FString, FEntity>& Out);
    bool CaptureNavigation(const TMap<FString, FEntity>& Current);
    TSharedRef<class FJsonObject> StateObject(const FEntity& Entity) const;
    TSharedRef<class FJsonObject> NewEvent(const FString& Type);
    void AppendEvent(const TSharedRef<class FJsonObject>& Event);
    void WriteCurrentState(bool bForceDiskWrite = false);
};
