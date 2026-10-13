#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "CausalDiscoverySubsystem.h"
#include "CausalExperimentRunner.generated.h"

class APuzzleContextVolume;

/** Names an operable input, not an input/output relationship. Readback is mandatory. */
USTRUCT(BlueprintType)
struct FCausalExperimentInput
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Experiment")
    TObjectPtr<AActor> Actor = nullptr;

    /** Actual bool variable name, e.g. bIsPressed (not its display label). */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Experiment")
    FName StateProperty = TEXT("bIsPressed");
};

UENUM(BlueprintType)
enum class ECausalExperimentPhase : uint8
{
    Idle, Resetting, Observing, Completed, Failed, Cancelled
};

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FCausalExperimentFinished, bool, bSuccess, FString, OutputPath);

/**
 * Exhaustive, bounded 1-2 input experiment runner. Does not read authored Relations.
 * BP supplies only reset and input execution. Effects are discovered from snapshots.
 */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API ACausalExperimentRunner : public AActor
{
    GENERATED_BODY()
public:
    ACausalExperimentRunner();

    UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category = "Experiment")
    TObjectPtr<APuzzleContextVolume> ObservationVolume;

    /** Index 0 = A (bit 1), index 1 = B (bit 2). One or two distinct actors. */
    UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category = "Experiment")
    TArray<FCausalExperimentInput> Inputs;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Experiment", meta = (ClampMin = "1", ClampMax = "20"))
    int32 Repetitions = 3;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Experiment", meta = (ClampMin = "0.05"))
    float ResetSettleSeconds = 1.0f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Experiment", meta = (ClampMin = "0.05"))
    float ObservationSeconds = 1.0f;

    /** Implement in BP: clear occupiers/timers/latches and restore all puzzle actors. */
    UFUNCTION(BlueprintNativeEvent, Category = "Experiment")
    bool ResetExperiment();
    virtual bool ResetExperiment_Implementation();

    /** Implement in BP using real gameplay functions; return true if execution was accepted. */
    UFUNCTION(BlueprintNativeEvent, Category = "Experiment")
    bool ApplyExperimentCondition(int32 ActiveMask);
    virtual bool ApplyExperimentCondition_Implementation(int32 ActiveMask);

    UFUNCTION(BlueprintCallable, Category = "Experiment")
    bool StartExperiment();

    UFUNCTION(BlueprintCallable, Category = "Experiment")
    void CancelExperiment();

    UFUNCTION(BlueprintPure, Category = "Experiment")
    FString GetExperimentJson() const { return ExperimentJson; }

    UPROPERTY(BlueprintReadOnly, Category = "Experiment")
    ECausalExperimentPhase Phase = ECausalExperimentPhase::Idle;

    UPROPERTY(BlueprintReadOnly, Category = "Experiment")
    FString LastError;

    UPROPERTY(BlueprintReadOnly, Category = "Experiment")
    FString OutputPath;

    UPROPERTY(BlueprintAssignable, Category = "Experiment")
    FCausalExperimentFinished OnExperimentFinished;

protected:
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
    friend class FCausalExperimentTest;
    using FSnapshot = UCausalDiscoverySubsystem::FActorSnapshot;
    using FChange = UCausalDiscoverySubsystem::FObservedChange;
    struct FRecord
    {
        FString Id;
        int32 Mask = 0;
        bool bValid = false;
        FString InvalidReason;
        double Elapsed = 0;
        TArray<bool> ActualInputs;
        TMap<FString, FSnapshot> Before, After;
        TArray<FChange> Changes;
    };

    void BeginNextTrial();
    void AfterReset();
    void AfterObservation();
    void Finish(ECausalExperimentPhase FinalPhase, const FString& Error = FString());
    bool ExportJson();
    bool Capture(TMap<FString, FSnapshot>& Result) const;
    bool ReadInputs(TArray<bool>& Values) const;
    bool MatchesBaseline(const TMap<FString, FSnapshot>& Snapshot) const;
    bool IsRunning() const;

    TWeakObjectPtr<UCausalDiscoverySubsystem> Recorder;
    TWeakObjectPtr<APuzzleContextVolume> SessionVolume;
    TArray<TWeakObjectPtr<AActor>> SessionInputs;
    TArray<FName> SessionProperties;
    TArray<FString> InputIds;
    TMap<FString, TWeakObjectPtr<AActor>> Cohort;
    TMap<FString, FSnapshot> Baseline;
    TArray<FRecord> Records;
    FRecord ActiveRecord;
    FTimerHandle Timer;
    FString SessionId, PuzzleId, ScopeId, ExperimentJson;
    int32 SessionRepetitions = 0;
    float SessionResetSeconds = 0, SessionWindowSeconds = 0;
    double ObservationStartedAt = 0;
    bool bWriteOutputFiles = true;
#if WITH_DEV_AUTOMATION_TESTS
    TFunction<bool()> TestReset;
    TFunction<bool(int32)> TestApply;
#endif
};
