#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "CausalDiscoverySubsystem.h"
#include "PuzzleObservationSubsystem.generated.h"

/** Opt-in, multi-puzzle temporal evidence. Never reads authored device wiring as learned rules. */
UCLASS(BlueprintType)
class CAPSTONEDESIGN_API UPuzzleObservationSubsystem : public UWorldSubsystem
{
    GENERATED_BODY()
public:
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
    /** After synchronous gameplay logic; periodic sampling also captures later changes. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Observation")
    void SampleNow();
    UFUNCTION(BlueprintPure, Category="Puzzle|Observation")
    bool IsRecording() const { return bRecording; }
    UFUNCTION(BlueprintPure, Category="Puzzle|Observation")
    FString GetSessionDirectory() const { return SessionDirectory; }
    UFUNCTION(BlueprintPure, Category="Puzzle|Observation")
    FString GetCurrentStateJson() const { return CurrentStateJson; }
    /** Resolve only the current valid sample, never an arbitrary actor name from model text. */
    AActor* ResolveObservedActor(const FString& Key) const;
    UPROPERTY(BlueprintReadOnly, Category="Puzzle|Observation")
    FString LastError;
private:
    friend class FPuzzleTemporalTest;
    friend class FPuzzleVolumeOnlyTest;
    friend class FPuzzleLabAIBridgeTest;
    using FSnapshot = UCausalDiscoverySubsystem::FActorSnapshot;
    struct FEntity
    {
        FSnapshot Snapshot;
        TWeakObjectPtr<AActor> Actor;
        FString PuzzleId;
        TArray<FString> ScopeIds;
        bool bAutomatic = false;
        FString Role;
        bool bStableId = false;
        TArray<FString> Actions;
    };
    bool bRecording = false, bWriteOutputFiles = true;
    bool bSampleValid = false;
    float Interval = 0.1f;
    double LastCheckpoint = 0;
    int32 Sequence = 0, Revision = 0;
    FString SessionId, SessionDirectory, LevelId, CurrentStateJson, ReportedLayoutSignature;
    FString SessionRootOverride;
    FString LastValidationError;
    TMap<FString, FEntity> Entities;
    TArray<TSharedPtr<class FJsonValue>> Layout;
    TMap<FString, int32> ExclusionCounts;
    FTimerHandle SampleTimer;
    // Tests retain events; production streams them to disk rather than growing RAM forever.
    TArray<TSharedPtr<class FJsonObject>> TestEvents;
    bool Capture(TMap<FString, FEntity>& Out);
    TSharedRef<class FJsonObject> StateObject(const FEntity& Entity) const;
    TSharedRef<class FJsonObject> NewEvent(const FString& Type);
    void AppendEvent(const TSharedRef<class FJsonObject>& Event);
    void WriteCurrentState();
};
