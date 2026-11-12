#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "CausalDiscoverySubsystem.generated.h"

class AActor;
class FProperty;

/**
 * Records one bounded intervention and exports observed state changes as JSON.
 *
 * Blueprint only identifies the source actor and action. Targets and changed
 * state are discovered by comparing generic actor/component snapshots inside
 * the containing PuzzleContextVolume.
 */
UCLASS(BlueprintType)
class CAPSTONEDESIGN_API UCausalDiscoverySubsystem : public UWorldSubsystem
{
    GENERATED_BODY()

public:
    virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
    virtual void Deinitialize() override;

    /**
     * Capture the current puzzle state and finish the observation automatically
     * after ObservationWindowSeconds. Call this immediately before BP logic.
     */
    UFUNCTION(BlueprintCallable, Category = "Puzzle|Causal Discovery")
    bool BeginIntervention(
        AActor* SourceActor,
        FName ActionName,
        float ObservationWindowSeconds = 0.75f);

    /** Observe the same source/action context WITHOUT executing that action. */
    UFUNCTION(BlueprintCallable, Category = "Puzzle|Causal Discovery")
    bool BeginControlObservation(
        AActor* SourceActor,
        FName ComparedActionName,
        float ObservationWindowSeconds = 0.75f);

    /** Finish the active observation immediately (mainly useful for tests). */
    UFUNCTION(BlueprintCallable, Category = "Puzzle|Causal Discovery")
    bool CompleteActiveIntervention();

    UFUNCTION(BlueprintCallable, Category = "Puzzle|Causal Discovery")
    void CancelActiveIntervention();

    UFUNCTION(BlueprintPure, Category = "Puzzle|Causal Discovery")
    bool HasActiveIntervention() const { return bInterventionActive; }

    /** Controlled experiments own observation; their BP adapters must skip BeginIntervention. */
    UFUNCTION(BlueprintPure, Category = "Puzzle|Causal Discovery")
    bool IsControlledExperimentRunning() const { return ControlledExperimentOwner.IsValid(); }

    UFUNCTION(BlueprintPure, Category = "Puzzle|Causal Discovery")
    FString GetInterventionLogJson() const { return InterventionLogJson; }

    UFUNCTION(BlueprintPure, Category = "Puzzle|Causal Discovery")
    FString GetCausalGraphJson() const { return CausalGraphJson; }

    static bool IsActorObservable(const AActor& Actor, const class APuzzleContextVolume& Volume);

private:
    friend class FCausalDiscoveryJsonTest;
    friend class ACausalExperimentRunner;
    friend class UPuzzleObservationSubsystem;

    TWeakObjectPtr<AActor> ControlledExperimentOwner;
    bool bUnexpectedExperimentAction = false;

    struct FActorSnapshot
    {
        FString Id;
        FString Name;
        FString ClassPath;
        TMap<FString, FString> State;
        TSet<FString> FloatingProperties;
        TSet<FString> BooleanProperties;
    };

    struct FObservedChange
    {
        FString ActorId;
        FString ActorName;
        FString Property;
        FString Before;
        FString After;
    };

    struct FCausalEdgeEvidence
    {
        FString SourceId;
        FString SourceName;
        FString Action;
        FString TargetId;
        FString TargetName;
        FString Property;
        FString Before;
        FString After;
        FString ContextKey;
    };

    struct FTrial
    {
        FString Id;
        FString ContextKey;
        bool bControl = false;
        bool bValid = true;
        TArray<FObservedChange> Changes;
    };

    // Scratch cache lives for one capture pass only; never retain reflection pointers across frames/BP recompiles.
    using FPropertySelectionCache = TMap<const UClass*, TArray<const FProperty*>>;
    FActorSnapshot CaptureActor(const AActor& Actor, bool bAutomatic = false, FPropertySelectionCache* AutomaticProperties = nullptr) const;
    TArray<FObservedChange> DiffActorSnapshots(const FString& Key, const FActorSnapshot& Before, const FActorSnapshot& After) const;
    TArray<FObservedChange> DiffSnapshots(
        const TMap<FString, FActorSnapshot>& Before,
        const TMap<FString, FActorSnapshot>& After) const;
    bool StartObservation(AActor* SourceActor, FName ActionName, float Seconds, bool bControl);
    TSharedRef<class FJsonObject> SnapshotToJson(const TMap<FString, FActorSnapshot>& Snapshot) const;
    FString BuildContextKey() const;
    void UpdateEvidence(const FTrial& Trial);
    void RebuildAndWriteJson();
    FString StableActorId(const AActor& Actor) const;

    bool bInterventionActive = false;
    TWeakObjectPtr<AActor> ActiveSource;
    FString ActiveSourceId;
    FString ActiveSourceName;
    FString ActiveAction;
    FString ActivePuzzleId;
    FString ActiveScopeId;
    FString ActiveContextKey;
    float ActiveWindowSeconds = 0.75f;
    bool bActiveControl = false;
    bool bActiveContaminated = false;
    bool bWriteOutputFiles = true;
    double ActiveStartedGameSeconds = 0.0;
    TMap<FString, TWeakObjectPtr<AActor>> ActiveActors;
    FDateTime ActiveStartedAtUtc;
    TMap<FString, FActorSnapshot> BeforeSnapshot;
    FTimerHandle CompletionTimer;
    int32 NextInterventionNumber = 1;
    TArray<TSharedPtr<class FJsonValue>> InterventionRecords;
    TArray<FTrial> Trials;
    TMap<FString, TSharedPtr<class FJsonObject>> Contexts;
    TMap<FString, FCausalEdgeEvidence> EvidenceByKey;
    FString InterventionLogJson;
    FString CausalGraphJson;
    FString ArchiveSessionId;
};
