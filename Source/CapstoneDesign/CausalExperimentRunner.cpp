#include "CausalExperimentRunner.h"

#include "Camera/PlayerCameraManager.h"
#include "Dom/JsonObject.h"
#include "EngineUtils.h"
#include "GameFramework/Controller.h"
#include "GameFramework/Pawn.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "PuzzleContextVolume.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "TimerManager.h"
#include "UObject/UnrealType.h"

namespace CausalExperiment
{
    bool Eligible(const AActor& Actor, const APuzzleContextVolume& Volume)
    {
        return !Actor.IsA<APawn>() && !Actor.IsA<AController>() && !Actor.IsA<APlayerCameraManager>()
            && !Actor.IsA<APuzzleContextVolume>() && !Actor.ActorHasTag(TEXT("IgnoreCausalDiscovery"))
            && !Volume.IgnoredActors.Contains(&Actor) && Volume.ContainsActor(Actor);
    }

    bool ParseBool(const FString& Value, bool& Result)
    {
        if (Value.Equals(TEXT("true"), ESearchCase::IgnoreCase)) { Result = true; return true; }
        if (Value.Equals(TEXT("false"), ESearchCase::IgnoreCase)) { Result = false; return true; }
        return false;
    }

    TArray<TSharedPtr<FJsonValue>> Strings(const TArray<FString>& Items)
    {
        TArray<TSharedPtr<FJsonValue>> Result;
        for (const FString& Item : Items) Result.Add(MakeShared<FJsonValueString>(Item));
        return Result;
    }
}

ACausalExperimentRunner::ACausalExperimentRunner()
{
    PrimaryActorTick.bCanEverTick = false;
    Tags.Add(TEXT("IgnoreCausalDiscovery"));
}

bool ACausalExperimentRunner::ResetExperiment_Implementation() { return false; }
bool ACausalExperimentRunner::ApplyExperimentCondition_Implementation(int32 ActiveMask) { return false; }

bool ACausalExperimentRunner::IsRunning() const
{
    return Phase == ECausalExperimentPhase::Resetting || Phase == ECausalExperimentPhase::Observing;
}

bool ACausalExperimentRunner::StartExperiment()
{
    if (IsRunning()) return false;
    LastError.Reset();
    UWorld* World = GetWorld();
    UCausalDiscoverySubsystem* Observer = World ? World->GetSubsystem<UCausalDiscoverySubsystem>() : nullptr;
    if (!Observer || Observer->HasActiveIntervention() || Observer->IsControlledExperimentRunning())
    { LastError = TEXT("world_observer_unavailable_or_busy"); return false; }
    if (!IsValid(ObservationVolume) || ObservationVolume->GetWorld() != World || Inputs.Num() < 1 || Inputs.Num() > 2
        || Repetitions < 1 || Repetitions > 20 || !FMath::IsFinite(ResetSettleSeconds)
        || !FMath::IsFinite(ObservationSeconds) || ResetSettleSeconds < 0.05f || ObservationSeconds < 0.05f)
    { LastError = TEXT("invalid_volume_inputs_repetitions_or_timing"); return false; }

    TSet<AActor*> UniqueInputs;
    for (const FCausalExperimentInput& Input : Inputs)
    {
        if (!IsValid(Input.Actor) || Input.Actor->GetWorld() != World || UniqueInputs.Contains(Input.Actor)
            || !CausalExperiment::Eligible(*Input.Actor, *ObservationVolume)
            || !FindFProperty<FBoolProperty>(Input.Actor->GetClass(), Input.StateProperty))
        { LastError = TEXT("inputs_require_distinct_observable_actors_and_bool_properties"); return false; }
        UniqueInputs.Add(Input.Actor);
    }

    Cohort.Reset();
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        if (!IsValid(*It) || !CausalExperiment::Eligible(**It, *ObservationVolume)) continue;
        const FString Id = Observer->StableActorId(**It);
        if (Cohort.Contains(Id)) { LastError = TEXT("duplicate_actor_id"); return false; }
        Cohort.Add(Id, *It);
    }
    Recorder = Observer;
    SessionVolume = ObservationVolume;
    SessionInputs.Reset(); SessionProperties.Reset(); InputIds.Reset();
    for (const FCausalExperimentInput& Input : Inputs)
    {
        SessionInputs.Add(Input.Actor); SessionProperties.Add(Input.StateProperty);
        InputIds.Add(Observer->StableActorId(*Input.Actor));
    }
    SessionRepetitions = Repetitions;
    SessionResetSeconds = ResetSettleSeconds; SessionWindowSeconds = ObservationSeconds;
    SessionId = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);
    PuzzleId = ObservationVolume->PuzzleId.ToString(); ScopeId = ObservationVolume->GetPathName();
    OutputPath = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI/Experiments"), SessionId + TEXT(".json"));
    Records.Reset(); Baseline.Reset(); ExperimentJson.Reset(); ActiveRecord = FRecord();
    Observer->ControlledExperimentOwner = this;
    Observer->bUnexpectedExperimentAction = false;
    BeginNextTrial();
    return IsRunning();
}

void ACausalExperimentRunner::BeginNextTrial()
{
    if (Records.Num() >= (1 << SessionInputs.Num()) * SessionRepetitions)
    { Finish(ECausalExperimentPhase::Completed); return; }
    if (!Recorder.IsValid() || !SessionVolume.IsValid())
    { Finish(ECausalExperimentPhase::Failed, TEXT("observer_or_volume_destroyed")); return; }
    ActiveRecord = FRecord();
    ActiveRecord.Id = FString::Printf(TEXT("trial-%04d"), Records.Num() + 1);
    // Interleave conditions per repetition; this is exhaustive, not adaptive experimental design.
    ActiveRecord.Mask = Records.Num() % (1 << SessionInputs.Num());
    Phase = ECausalExperimentPhase::Resetting;
    Recorder->bUnexpectedExperimentAction = false;
    bool bAccepted;
#if WITH_DEV_AUTOMATION_TESTS
    if (TestReset) bAccepted = TestReset(); else
#endif
    bAccepted = ResetExperiment();
    if (!IsRunning()) return; // BP may cancel synchronously.
    if (!bAccepted) { Finish(ECausalExperimentPhase::Failed, TEXT("reset_adapter_rejected_or_unimplemented")); return; }
    GetWorldTimerManager().SetTimer(Timer, this, &ACausalExperimentRunner::AfterReset, SessionResetSeconds, false);
}

bool ACausalExperimentRunner::ReadInputs(TArray<bool>& Values) const
{
    Values.Reset();
    for (int32 I = 0; I < SessionInputs.Num(); ++I)
    {
        const AActor* Actor = SessionInputs[I].Get();
        const FBoolProperty* Property = Actor ? FindFProperty<FBoolProperty>(Actor->GetClass(), SessionProperties[I]) : nullptr;
        if (!Property) return false;
        Values.Add(Property->GetPropertyValue_InContainer(Actor));
    }
    return true;
}

bool ACausalExperimentRunner::Capture(TMap<FString, FSnapshot>& Result) const
{
    Result.Reset();
    if (!Recorder.IsValid() || !SessionVolume.IsValid()) return false;
    // Reject newly spawned eligible actors. Follow original actors even outside the volume.
    for (TActorIterator<AActor> It(GetWorld()); It; ++It)
        if (IsValid(*It) && CausalExperiment::Eligible(**It, *SessionVolume))
        {
            const auto* Known = Cohort.Find(Recorder->StableActorId(**It));
            if (!Known || Known->Get() != *It) return false;
        }
    for (const auto& Pair : Cohort)
    {
        if (!Pair.Value.IsValid()) return false;
        FSnapshot Snapshot = Recorder->CaptureActor(*Pair.Value);
        if (Snapshot.Id != Pair.Key) return false;
        Result.Add(Pair.Key, MoveTemp(Snapshot));
    }
    return true;
}

bool ACausalExperimentRunner::MatchesBaseline(const TMap<FString, FSnapshot>& Snapshot) const
{
    if (Snapshot.Num() != Baseline.Num()) return false;
    for (const auto& Pair : Baseline)
    {
        const FSnapshot* Other = Snapshot.Find(Pair.Key);
        if (!Other || Other->ClassPath != Pair.Value.ClassPath || Other->State.Num() != Pair.Value.State.Num()) return false;
        for (const auto& State : Pair.Value.State)
        {
            const FString* Value = Other->State.Find(State.Key);
            if (!Value || *Value != State.Value) return false;
        }
    }
    return true;
}

void ACausalExperimentRunner::AfterReset()
{
    if (Phase != ECausalExperimentPhase::Resetting) return;
    TArray<bool> Values;
    if (!ReadInputs(Values) || Values.Contains(true))
    { Finish(ECausalExperimentPhase::Failed, TEXT("reset_inputs_not_all_inactive")); return; }
    if (!Capture(ActiveRecord.Before))
    { Finish(ECausalExperimentPhase::Failed, TEXT("observed_cohort_changed")); return; }
    if (Baseline.IsEmpty()) Baseline = ActiveRecord.Before;
    else if (!MatchesBaseline(ActiveRecord.Before))
    { Finish(ECausalExperimentPhase::Failed, TEXT("reset_baseline_mismatch")); return; }
    if (Recorder->bUnexpectedExperimentAction)
    { Finish(ECausalExperimentPhase::Failed, TEXT("unexpected_observation_during_reset")); return; }

    Phase = ECausalExperimentPhase::Observing;
    bool bAccepted = true;
    if (ActiveRecord.Mask != 0) // mask 0 is a true no-action control.
    {
#if WITH_DEV_AUTOMATION_TESTS
        if (TestApply) bAccepted = TestApply(ActiveRecord.Mask); else
#endif
        bAccepted = ApplyExperimentCondition(ActiveRecord.Mask);
    }
    if (!IsRunning()) return;
    if (!bAccepted) { Finish(ECausalExperimentPhase::Failed, TEXT("action_adapter_rejected_or_unimplemented")); return; }
    ObservationStartedAt = GetWorld()->GetTimeSeconds();
    GetWorldTimerManager().SetTimer(Timer, this, &ACausalExperimentRunner::AfterObservation, SessionWindowSeconds, false);
}

void ACausalExperimentRunner::AfterObservation()
{
    if (Phase != ECausalExperimentPhase::Observing) return;
    ActiveRecord.Elapsed = GetWorld()->GetTimeSeconds() - ObservationStartedAt;
    const bool bCaptured = Capture(ActiveRecord.After);
    const bool bRead = ReadInputs(ActiveRecord.ActualInputs);
    if (!bCaptured || !bRead) ActiveRecord.InvalidReason = TEXT("observed_cohort_or_input_changed");
    else if (Recorder->bUnexpectedExperimentAction) ActiveRecord.InvalidReason = TEXT("unexpected_observation_during_trial");
    else if (ActiveRecord.Elapsed + 0.001 < SessionWindowSeconds) ActiveRecord.InvalidReason = TEXT("incomplete_window");
    else for (int32 I = 0; I < ActiveRecord.ActualInputs.Num(); ++I)
        if (ActiveRecord.ActualInputs[I] != ((ActiveRecord.Mask & (1 << I)) != 0))
        { ActiveRecord.InvalidReason = TEXT("requested_input_state_not_observed"); break; }
    ActiveRecord.bValid = ActiveRecord.InvalidReason.IsEmpty();
    if (Recorder.IsValid()) ActiveRecord.Changes = Recorder->DiffSnapshots(ActiveRecord.Before, ActiveRecord.After);
    Records.Add(ActiveRecord);
    if (!ExportJson()) { Finish(ECausalExperimentPhase::Failed, TEXT("json_write_failed")); return; }
    BeginNextTrial();
}

void ACausalExperimentRunner::Finish(ECausalExperimentPhase FinalPhase, const FString& Error)
{
    GetWorldTimerManager().ClearTimer(Timer);
    if (!Error.IsEmpty()) LastError = Error;
    if (FinalPhase != ECausalExperimentPhase::Completed && !ActiveRecord.Id.IsEmpty()
        && (Records.IsEmpty() || Records.Last().Id != ActiveRecord.Id))
    {
        ActiveRecord.bValid = false;
        ActiveRecord.InvalidReason = Error.IsEmpty() ? TEXT("cancelled") : Error;
        Records.Add(ActiveRecord);
    }
    Phase = FinalPhase;
    if (Recorder.IsValid() && Recorder->ControlledExperimentOwner.Get() == this)
    {
        Recorder->ControlledExperimentOwner.Reset();
        Recorder->bUnexpectedExperimentAction = false;
    }
    if (!ExportJson()) { LastError = TEXT("json_write_failed"); Phase = ECausalExperimentPhase::Failed; }
    OnExperimentFinished.Broadcast(Phase == ECausalExperimentPhase::Completed, OutputPath);
}

void ACausalExperimentRunner::CancelExperiment()
{
    if (IsRunning()) Finish(ECausalExperimentPhase::Cancelled, TEXT("cancelled"));
}

void ACausalExperimentRunner::EndPlay(const EEndPlayReason::Type Reason)
{
    CancelExperiment();
    Super::EndPlay(Reason);
}

bool ACausalExperimentRunner::ExportJson()
{
    if (!Recorder.IsValid()) return false;
    using namespace CausalExperiment;
    const auto Root = MakeShared<FJsonObject>();
    Root->SetNumberField(TEXT("schema_version"), 1);
    Root->SetStringField(TEXT("record_type"), TEXT("controlled_boolean_rule_experiment"));
    Root->SetStringField(TEXT("session_id"), SessionId);
    Root->SetStringField(TEXT("puzzle_id"), PuzzleId);
    Root->SetStringField(TEXT("scope_id"), ScopeId);
    Root->SetStringField(TEXT("phase"), StaticEnum<ECausalExperimentPhase>()->GetNameStringByValue(static_cast<int64>(Phase)));
    Root->SetStringField(TEXT("last_error"), LastError);
    Root->SetStringField(TEXT("method"), TEXT("exhaustive_reset_controlled_boolean_candidate_comparison"));
    Root->SetStringField(TEXT("claim_scope"), TEXT("candidate_consistency_with_tested_conditions_not_causal_proof"));
    Root->SetNumberField(TEXT("repetitions_requested"), SessionRepetitions);
    Root->SetNumberField(TEXT("planned_trials"), (1 << SessionInputs.Num()) * SessionRepetitions);
    Root->SetNumberField(TEXT("observation_seconds"), SessionWindowSeconds);
    Root->SetNumberField(TEXT("reset_settle_seconds"), SessionResetSeconds);
    Root->SetObjectField(TEXT("baseline"), Recorder->SnapshotToJson(Baseline));
    TArray<TSharedPtr<FJsonValue>> InputValues, TrialValues;
    for (int32 I = 0; I < InputIds.Num(); ++I)
    {
        const auto Input = MakeShared<FJsonObject>();
        Input->SetNumberField(TEXT("bit"), 1 << I);
        Input->SetStringField(TEXT("actor_id"), InputIds[I]);
        Input->SetStringField(TEXT("state_property"), SessionProperties[I].ToString());
        InputValues.Add(MakeShared<FJsonValueObject>(Input));
    }
    Root->SetArrayField(TEXT("inputs"), InputValues);
    TArray<int32> Coverage; Coverage.Init(0, 1 << InputIds.Num());
    for (const FRecord& Record : Records)
    {
        const auto Trial = MakeShared<FJsonObject>();
        Trial->SetStringField(TEXT("id"), Record.Id);
        Trial->SetNumberField(TEXT("active_mask"), Record.Mask);
        Trial->SetStringField(TEXT("trial_type"), Record.Mask == 0 ? TEXT("control") : TEXT("intervention"));
        Trial->SetBoolField(TEXT("valid_for_analysis"), Record.bValid);
        Trial->SetStringField(TEXT("invalid_reason"), Record.InvalidReason);
        Trial->SetNumberField(TEXT("elapsed_game_seconds"), Record.Elapsed);
        Trial->SetObjectField(TEXT("before_state"), Recorder->SnapshotToJson(Record.Before));
        Trial->SetObjectField(TEXT("after_state"), Recorder->SnapshotToJson(Record.After));
        TArray<TSharedPtr<FJsonValue>> Actual, Changes;
        for (bool Value : Record.ActualInputs) Actual.Add(MakeShared<FJsonValueBoolean>(Value));
        Trial->SetArrayField(TEXT("actual_inputs_at_end"), Actual);
        for (const FChange& Change : Record.Changes)
        {
            const auto Item = MakeShared<FJsonObject>();
            Item->SetStringField(TEXT("target_id"), Change.ActorId);
            Item->SetStringField(TEXT("property"), Change.Property);
            Item->SetStringField(TEXT("before"), Change.Before);
            Item->SetStringField(TEXT("after"), Change.After);
            Changes.Add(MakeShared<FJsonValueObject>(Item));
        }
        Trial->SetArrayField(TEXT("changes"), Changes);
        TrialValues.Add(MakeShared<FJsonValueObject>(Trial));
        if (Record.bValid) ++Coverage[Record.Mask];
    }
    Root->SetArrayField(TEXT("trials"), TrialValues);
    bool bFullCoverage = true;
    TArray<TSharedPtr<FJsonValue>> Counts;
    for (int32 Count : Coverage)
    {
        Counts.Add(MakeShared<FJsonValueNumber>(Count));
        bFullCoverage &= Count >= SessionRepetitions;
    }
    Root->SetArrayField(TEXT("valid_trials_per_mask"), Counts);
    Root->SetBoolField(TEXT("all_conditions_repeated"), bFullCoverage);

    // Discover boolean effect transitions without a supplied target actor or ground truth rule.
    TMap<FString, FChange> Effects;
    for (const FRecord& Record : Records)
        if (Record.bValid && Record.Mask != 0)
            for (const FChange& Change : Record.Changes)
            {
                bool Before, After;
                const FSnapshot* Actor = Record.Before.Find(Change.ActorId);
                if (Actor && Actor->BooleanProperties.Contains(Change.Property) && !InputIds.Contains(Change.ActorId)
                    && ParseBool(Change.Before, Before) && ParseBool(Change.After, After))
                {
                    const FString Key = FString::FromInt(Change.ActorId.Len()) + TEXT(":") + Change.ActorId + Change.Property;
                    Effects.Add(Key, Change);
                }
            }
    TArray<FString> EffectKeys; Effects.GetKeys(EffectKeys); EffectKeys.Sort();
    TArray<TSharedPtr<FJsonValue>> EffectValues;
    for (const FString& Key : EffectKeys)
    {
        const FChange& Effect = Effects[Key];
        bool EffectValue = false; ParseBool(Effect.After, EffectValue);
        const auto Entry = MakeShared<FJsonObject>();
        Entry->SetStringField(TEXT("target_id"), Effect.ActorId);
        Entry->SetStringField(TEXT("property"), Effect.Property);
        Entry->SetStringField(TEXT("baseline_value"), Effect.Before);
        Entry->SetStringField(TEXT("effect_value"), Effect.After);
        TArray<FString> Rules = { TEXT("input_A") };
        if (InputIds.Num() == 2) Rules.Append({ TEXT("input_B"), TEXT("AND"), TEXT("OR") });
        Rules.Append({ TEXT("always"), TEXT("never") });
        TArray<TSharedPtr<FJsonValue>> Hypotheses;
        TArray<FString> Remaining;
        for (const FString& Rule : Rules)
        {
            TArray<FString> Consistent, Contradictions;
            for (const FRecord& Record : Records)
            {
                if (!Record.bValid) continue;
                const FSnapshot* Snapshot = Record.After.Find(Effect.ActorId);
                const FString* Text = Snapshot ? Snapshot->State.Find(Effect.Property) : nullptr;
                bool Value;
                if (!Text || !ParseBool(*Text, Value)) continue;
                const bool A = (Record.Mask & 1) != 0, B = (Record.Mask & 2) != 0;
                const bool Predicted = Rule == TEXT("input_A") ? A : Rule == TEXT("input_B") ? B
                    : Rule == TEXT("AND") ? A && B : Rule == TEXT("OR") ? A || B : Rule == TEXT("always");
                ((Value == EffectValue) == Predicted ? Consistent : Contradictions).Add(Record.Id);
            }
            const auto Hypothesis = MakeShared<FJsonObject>();
            Hypothesis->SetStringField(TEXT("rule"), Rule);
            const bool bConsistent = Contradictions.IsEmpty();
            Hypothesis->SetStringField(TEXT("status"), !bConsistent ? TEXT("rejected_by_observations")
                : bFullCoverage ? TEXT("supported_within_tested_scope") : TEXT("candidate"));
            Hypothesis->SetArrayField(TEXT("consistent_trial_ids"), Strings(Consistent));
            Hypothesis->SetArrayField(TEXT("contradicting_trial_ids"), Strings(Contradictions));
            Hypotheses.Add(MakeShared<FJsonValueObject>(Hypothesis));
            if (bConsistent) Remaining.Add(Rule);
        }
        Entry->SetArrayField(TEXT("hypotheses"), Hypotheses);
        Entry->SetArrayField(TEXT("remaining_candidates"), Strings(Remaining));
        Entry->SetStringField(TEXT("assessment"), Remaining.IsEmpty() ? TEXT("model_mismatch")
            : !bFullCoverage ? TEXT("insufficient_coverage") : Remaining.Num() > 1 ? TEXT("ambiguous")
            : Remaining[0] == TEXT("always") ? TEXT("not_action_specific") : TEXT("supported_within_tested_scope"));
        EffectValues.Add(MakeShared<FJsonValueObject>(Entry));
    }
    Root->SetArrayField(TEXT("discovered_boolean_effects"), EffectValues);
    ExperimentJson.Reset();
    const auto Writer = TJsonWriterFactory<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>::Create(&ExperimentJson);
    if (!FJsonSerializer::Serialize(Root, Writer)) return false;
    if (!bWriteOutputFiles) return true;
    const FString Directory = FPaths::GetPath(OutputPath);
    return IFileManager::Get().MakeDirectory(*Directory, true)
        && FFileHelper::SaveStringToFile(ExperimentJson, *OutputPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
}
