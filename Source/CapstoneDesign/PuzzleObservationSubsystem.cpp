#include "PuzzleObservationSubsystem.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleObservationPolicy.h"
#include "GameFramework/Pawn.h"
#include "Dom/JsonObject.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "TimerManager.h"

namespace PuzzleObservation
{
    FString Json(const TSharedRef<FJsonObject>& Object)
    {
        FString Text;
        FJsonSerializer::Serialize(Object, TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Text));
        return Text;
    }
    TArray<TSharedPtr<FJsonValue>> Strings(const TArray<FString>& Items)
    {
        TArray<TSharedPtr<FJsonValue>> Result;
        for (const FString& Item : Items) Result.Add(MakeShared<FJsonValueString>(Item));
        return Result;
    }
    FString Qualified(const FString& Puzzle, const FString& Entity)
    {
        return FString::FromInt(Puzzle.Len()) + TEXT(":") + Puzzle + TEXT(":") + Entity;
    }
}

bool UPuzzleObservationSubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
    const UWorld* World = Cast<UWorld>(Outer);
    return World && (World->WorldType == EWorldType::Game || World->WorldType == EWorldType::PIE)
        && Super::ShouldCreateSubsystem(Outer);
}

AActor* UPuzzleObservationSubsystem::ResolveObservedActor(const FString& Key) const
{
    const FEntity* Entity = bRecording && bSampleValid ? Entities.Find(Key) : nullptr;
    return Entity && Entity->Actor.IsValid() ? Entity->Actor.Get() : nullptr;
}

bool UPuzzleObservationSubsystem::StartRecording(float SampleInterval)
{
    if (bRecording || !GetWorld() || !FMath::IsFinite(SampleInterval) || SampleInterval < 0.02f || SampleInterval > 1.f)
        return false;
    LastError.Reset(); LastValidationError.Reset(); Entities.Reset(); TestEvents.Reset(); Layout.Reset(); ExclusionCounts.Reset();
    ReportedLayoutSignature.Reset();
    Sequence = Revision = 0; Interval = SampleInterval;
    SessionId = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);
    LevelId = GetWorld()->GetOutermost()->GetName();
    // PIE prefixes are execution details, not a different level identity.
    if (!GetWorld()->StreamingLevelsPrefix.IsEmpty())
        LevelId.ReplaceInline(*GetWorld()->StreamingLevelsPrefix, TEXT(""));
    SessionDirectory = FPaths::Combine(SessionRootOverride.IsEmpty()
        ? FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI/Sessions")) : SessionRootOverride, SessionId);
    if (bWriteOutputFiles && !IFileManager::Get().MakeDirectory(*SessionDirectory, true))
    { LastError = TEXT("session_directory_failed"); return false; }
    bRecording = true;
    auto Start = NewEvent(TEXT("session_started"));
    Start->SetNumberField(TEXT("sample_interval_seconds"), Interval);
    Start->SetStringField(TEXT("semantics"), TEXT("observations_not_causal_proof"));
    AppendEvent(Start);
    LastCheckpoint = GetWorld()->GetTimeSeconds();
    SampleNow();
    GetWorld()->GetTimerManager().SetTimer(SampleTimer, this, &ThisClass::SampleNow, Interval, true);
    UE_LOG(LogTemp, Display, TEXT("Puzzle observation session: %s"), *SessionDirectory);
    return true;
}

void UPuzzleObservationSubsystem::StopRecording()
{
    if (!bRecording) return;
    SampleNow();
    GetWorld()->GetTimerManager().ClearTimer(SampleTimer);
    AppendEvent(NewEvent(TEXT("session_ended")));
    bRecording = false;
    WriteCurrentState();
}

void UPuzzleObservationSubsystem::Deinitialize()
{
    StopRecording();
    Super::Deinitialize();
}

void UPuzzleObservationSubsystem::OnWorldEndPlay(UWorld& InWorld)
{
    StopRecording();
    Super::OnWorldEndPlay(InWorld);
}

TSharedRef<FJsonObject> UPuzzleObservationSubsystem::NewEvent(const FString& Type)
{
    auto Event = MakeShared<FJsonObject>();
    Event->SetNumberField(TEXT("schema_version"), 2);
    Event->SetStringField(TEXT("session_id"), SessionId);
    Event->SetStringField(TEXT("level_id"), LevelId);
    Event->SetStringField(TEXT("event_id"), SessionId + TEXT(":") + FString::FromInt(++Sequence));
    Event->SetStringField(TEXT("type"), Type);
    Event->SetNumberField(TEXT("game_time_seconds"), GetWorld()->GetTimeSeconds());
    Event->SetStringField(TEXT("utc"), FDateTime::UtcNow().ToIso8601());
    Event->SetNumberField(TEXT("state_revision"), Revision);
    return Event;
}

void UPuzzleObservationSubsystem::AppendEvent(const TSharedRef<FJsonObject>& Event)
{
    if (!bWriteOutputFiles) { TestEvents.Add(Event); return; }
    const FString Line = PuzzleObservation::Json(Event) + TEXT("\n");
    if (!FFileHelper::SaveStringToFile(Line, *FPaths::Combine(SessionDirectory, TEXT("Observations.jsonl")),
        FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM, &IFileManager::Get(), FILEWRITE_Append))
    {
        LastError = TEXT("event_write_failed");
        UE_LOG(LogTemp, Error, TEXT("Puzzle observation event write failed: %s"), *SessionDirectory);
    }
}

bool UPuzzleObservationSubsystem::Capture(TMap<FString, FEntity>& Out)
{
    auto* CaptureService = GetWorld()->GetSubsystem<UCausalDiscoverySubsystem>();
    if (!CaptureService) { LastValidationError = TEXT("capture_service_missing"); return false; }
    TArray<APuzzleContextVolume*> Volumes;
    TSet<FString> PuzzleIds;
    TMap<const APuzzleContextVolume*, FString> VolumeIds;
    ExclusionCounts.Reset();
    TArray<TSharedPtr<FJsonValue>> NewLayout;
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It)
    {
        if (!IsValid(*It)) continue;
        const bool bUnnamed = It->PuzzleId.IsNone() || It->PuzzleId == TEXT("DefaultPuzzle");
        const FString Id = It->bAutomaticObservation && bUnnamed
            ? PuzzleObservationPolicy::AutomaticId(**It, TEXT("zone-")) : It->PuzzleId.ToString();
        if ((!It->bAutomaticObservation && It->PuzzleId.IsNone()) || PuzzleIds.Contains(Id))
        { LastValidationError = TEXT("missing_or_duplicate_puzzle_id:") + Id; return false; }
        PuzzleIds.Add(Id); Volumes.Add(*It); VolumeIds.Add(*It, Id);
        auto Item = MakeShared<FJsonObject>();
        Item->SetStringField(TEXT("puzzle_id"), Id);
        Item->SetStringField(TEXT("name"), It->GetActorNameOrLabel());
        Item->SetStringField(TEXT("collection_mode"), It->bAutomaticObservation ? TEXT("automatic") : TEXT("legacy_opt_in"));
        Item->SetStringField(TEXT("provenance"), TEXT("authored_layout_not_inferred"));
        TArray<FString> Next;
        for (FName Name : It->DeclaredNextPuzzleIds) Next.Add(Name.ToString());
        Item->SetArrayField(TEXT("declared_next_puzzle_ids"), PuzzleObservation::Strings(Next));
        NewLayout.Add(MakeShared<FJsonValueObject>(Item));
    }
    if (Volumes.IsEmpty()) { LastValidationError = TEXT("no_puzzle_volumes"); return false; }
    for (const auto* Volume : Volumes)
        for (FName Next : Volume->DeclaredNextPuzzleIds)
            if (!PuzzleIds.Contains(Next.ToString()))
            { LastValidationError = TEXT("unknown_layout_puzzle:") + Next.ToString(); return false; }
    for (TActorIterator<AActor> It(GetWorld()); It; ++It)
    {
        if (!IsValid(*It)) continue;
        const auto* Context = It->FindComponentByClass<UPuzzleContextComponent>();
        TArray<APuzzleContextVolume*> Matches;
        TArray<APuzzleContextVolume*> AutomaticMatches;
        FString ExcludedReason;
        for (auto* Volume : Volumes)
        {
            if (Volume->bAutomaticObservation)
            {
                if (!Volume->ContainsActor(**It)) continue;
                const FString Reason = Volume->IgnoredActors.Contains(*It)
                    ? TEXT("volume_ignored_actor") : PuzzleObservationPolicy::ExclusionReason(**It);
                if (!Reason.IsEmpty()) { ExcludedReason = Reason; continue; }
                AutomaticMatches.Add(Volume);
                continue;
            }
            if (!UCausalDiscoverySubsystem::IsActorObservable(**It, *Volume)) continue;
            if (Context && !Context->PuzzleId.IsNone() && Context->PuzzleId != TEXT("DefaultPuzzle")
                && Context->PuzzleId != Volume->PuzzleId) continue;
            Matches.Add(Volume);
        }
        // An automatic volume owns discovery regardless of stale BP PuzzleId/EntityId metadata.
        // Overlaps are multiple spatial memberships, not duplicate entities or inferred relations.
        const bool bAutomatic = !AutomaticMatches.IsEmpty();
        if (bAutomatic) Matches = MoveTemp(AutomaticMatches);
        if (Matches.IsEmpty())
        {
            if (!ExcludedReason.IsEmpty()) ++ExclusionCounts.FindOrAdd(ExcludedReason);
            continue;
        }
        if (!bAutomatic && Matches.Num() > 1)
        { LastValidationError = TEXT("ambiguous_scope:") + It->GetName(); return false; }
        FEntity Entity;
        Entity.bAutomatic = bAutomatic;
        Entity.Snapshot = CaptureService->CaptureActor(**It, bAutomatic);
        if (bAutomatic) Entity.Snapshot.Id = PuzzleObservationPolicy::AutomaticId(**It, TEXT("entity-"));
        Entity.Snapshot.State.Remove(TEXT("property.bHidden")); // alias of actor.hidden
        Entity.Actor = *It;
        for (const auto* Volume : Matches) Entity.ScopeIds.Add(VolumeIds[Volume]);
        Entity.ScopeIds.Sort();
        Entity.PuzzleId = Entity.ScopeIds[0]; // Compatibility summary; scope_ids contains every membership.
        Entity.bStableId = !bAutomatic && Context && !Context->EntityId.IsNone();
        Entity.Role = Context ? StaticEnum<EPuzzleEntityRole>()->GetNameStringByValue(static_cast<int64>(Context->Role)) : TEXT("unknown");
        if (Context) for (FName Action : Context->Affordances) Entity.Actions.AddUnique(Action.ToString());
        if (const auto* Device = It->FindComponentByClass<UPuzzleDeviceComponent>())
            Entity.Actions.AddUnique(Device->Mode == EPuzzleDeviceMode::Hold ? TEXT("occupy") : TEXT("interact"));
        const FString Key = bAutomatic ? Entity.Snapshot.Id
            : PuzzleObservation::Qualified(Entity.PuzzleId, Entity.Snapshot.Id);
        if (Out.Contains(Key)) { LastValidationError = TEXT("duplicate_entity_id:") + Key; return false; }
        Out.Add(Key, MoveTemp(Entity));
    }
    Layout = MoveTemp(NewLayout);
    LastValidationError.Reset();
    return true;
}

TSharedRef<FJsonObject> UPuzzleObservationSubsystem::StateObject(const FEntity& Entity) const
{
    auto Object = MakeShared<FJsonObject>();
    Object->SetStringField(TEXT("entity_id"), Entity.Snapshot.Id);
    Object->SetStringField(TEXT("puzzle_id"), Entity.PuzzleId);
    Object->SetArrayField(TEXT("scope_ids"), PuzzleObservation::Strings(Entity.ScopeIds));
    Object->SetStringField(TEXT("name"), Entity.Snapshot.Name);
    Object->SetStringField(TEXT("role"), Entity.Role);
    Object->SetBoolField(TEXT("stable_id"), Entity.bStableId);
    Object->SetStringField(TEXT("identity_provenance"), Entity.bAutomatic
        ? TEXT("normalized_actor_path_hash_not_persistent_across_rename_or_respawn") : TEXT("legacy_identity"));
    Object->SetStringField(TEXT("metadata_provenance"), TEXT("optional_authored_metadata_not_inferred"));
    Object->SetStringField(TEXT("collection_mode"), Entity.bAutomatic ? TEXT("automatic") : TEXT("legacy_opt_in"));
    Object->SetStringField(TEXT("state_coverage"), Entity.bAutomatic && Entity.Actor.IsValid() && Entity.Actor->IsA<APawn>()
        ? TEXT("pawn_spatial_visibility_collision_only") : TEXT("supported_observable_properties_only"));
    Object->SetArrayField(TEXT("available_actions"), PuzzleObservation::Strings(Entity.Actions));
    auto State = MakeShared<FJsonObject>();
    TArray<FString> Keys; Entity.Snapshot.State.GetKeys(Keys); Keys.Sort();
    for (const auto& Key : Keys) State->SetStringField(Key, Entity.Snapshot.State[Key]);
    Object->SetObjectField(TEXT("state"), State);
    return Object;
}

void UPuzzleObservationSubsystem::SampleNow()
{
    if (!bRecording) return;
    TMap<FString, FEntity> Next;
    const FString PreviousError = LastValidationError;
    if (!Capture(Next))
    {
        bSampleValid = false;
        if (PreviousError != LastValidationError)
        {
            auto Error = NewEvent(TEXT("validation_error"));
            Error->SetStringField(TEXT("reason"), LastValidationError); AppendEvent(Error);
            UE_LOG(LogTemp, Warning, TEXT("Puzzle observation: %s"), *LastValidationError);
        }
        WriteCurrentState(); return;
    }
    const bool bRecovered = !PreviousError.IsEmpty();
    bSampleValid = true;
    auto LayoutObject = MakeShared<FJsonObject>(); LayoutObject->SetArrayField(TEXT("layout"), Layout);
    const FString LayoutSignature = PuzzleObservation::Json(LayoutObject);
    const bool bLayoutChanged = ReportedLayoutSignature != LayoutSignature;
    auto* Service = GetWorld()->GetSubsystem<UCausalDiscoverySubsystem>();
    TArray<TSharedPtr<FJsonValue>> Changes, Added, Updated;
    TArray<FString> Removed;
    for (auto& Pair : Next)
    {
        const FEntity* Before = Entities.Find(Pair.Key);
        if (!Before || Before->Actor != Pair.Value.Actor)
        {
            auto Item = StateObject(Pair.Value); Item->SetStringField(TEXT("key"), Pair.Key);
            Added.Add(MakeShared<FJsonValueObject>(Item));
            if (Before) Removed.Add(Pair.Key);
            continue;
        }
        TMap<FString, FSnapshot> A, B;
        A.Add(Pair.Key, Before->Snapshot); B.Add(Pair.Key, Pair.Value.Snapshot);
        TSet<FString> ChangedProperties;
        for (const auto& Change : Service->DiffSnapshots(A, B))
        {
            ChangedProperties.Add(Change.Property);
            auto Item = MakeShared<FJsonObject>();
            Item->SetStringField(TEXT("key"), Pair.Key);
            Item->SetStringField(TEXT("puzzle_id"), Pair.Value.PuzzleId);
            Item->SetStringField(TEXT("entity_id"), Pair.Value.Snapshot.Id);
            Item->SetStringField(TEXT("property"), Change.Property);
            Item->SetStringField(TEXT("before"), Change.Before);
            Item->SetStringField(TEXT("after"), Change.After);
            Changes.Add(MakeShared<FJsonValueObject>(Item));
        }
        for (const auto& Prior : Before->Snapshot.State)
            if (!ChangedProperties.Contains(Prior.Key) && Pair.Value.Snapshot.State.Contains(Prior.Key))
                Pair.Value.Snapshot.State[Prior.Key] = Prior.Value;
        bool bPropertySetChanged = Before->Snapshot.State.Num() != Pair.Value.Snapshot.State.Num();
        for (const auto& Field : Pair.Value.Snapshot.State)
            if (!Before->Snapshot.State.Contains(Field.Key)) { bPropertySetChanged = true; break; }
        if (Before->ScopeIds != Pair.Value.ScopeIds || Before->Role != Pair.Value.Role
            || Before->Actions != Pair.Value.Actions || Before->Snapshot.Name != Pair.Value.Snapshot.Name
            || bPropertySetChanged)
        {
            auto Item = StateObject(Pair.Value); Item->SetStringField(TEXT("key"), Pair.Key);
            Updated.Add(MakeShared<FJsonValueObject>(Item));
        }
    }
    for (const auto& Pair : Entities) if (!Next.Contains(Pair.Key)) Removed.Add(Pair.Key);
    const bool bChanged = Changes.Num() || Added.Num() || Removed.Num() || Updated.Num() || bLayoutChanged;
    // Preserve the last REPORTED values so sub-threshold drift can accumulate to a detectable change.
    if (bChanged || bRecovered || Revision == 0)
    {
        const int32 BeforeRevision = Revision++;
        Entities = MoveTemp(Next);
        ReportedLayoutSignature = LayoutSignature;
        auto Event = NewEvent(TEXT("state_delta"));
        Event->SetNumberField(TEXT("before_revision"), BeforeRevision);
        Event->SetBoolField(TEXT("after_observation_gap"), bRecovered);
        Event->SetStringField(TEXT("attribution"), TEXT("unassigned_observation_not_causal_proof"));
        Event->SetArrayField(TEXT("layout"), Layout);
        Event->SetArrayField(TEXT("changes"), Changes);
        Event->SetArrayField(TEXT("added_entities"), Added);
        // Full upsert after applying property changes; records scope changes even for stationary actors.
        Event->SetArrayField(TEXT("updated_entities"), Updated);
        Event->SetArrayField(TEXT("removed_entity_keys"), PuzzleObservation::Strings(Removed));
        Event->SetStringField(TEXT("removal_semantics"), TEXT("out_of_observation_scope_or_destroyed_not_gameplay_deletion_proof"));
        AppendEvent(Event);
    }
    const double Now = GetWorld()->GetTimeSeconds();
    if (Now - LastCheckpoint >= 1.0)
    {
        auto Check = NewEvent(TEXT("checkpoint"));
        Check->SetBoolField(TEXT("changed_in_this_sample"), bChanged);
        Check->SetStringField(TEXT("meaning"), TEXT("sampled_state_only_not_a_control_experiment"));
        AppendEvent(Check); LastCheckpoint = Now;
    }
    WriteCurrentState();
}

FString UPuzzleObservationSubsystem::RecordAction(AActor* Source, FName Action, AActor* InstigatorActor,
    FName Origin, FString RelatedActionId)
{
    if (!bRecording || !IsValid(Source) || Source->GetWorld() != GetWorld() || Action.IsNone()) return TEXT("");
    SampleNow();
    if (!bSampleValid) return TEXT("");
    for (const auto& Pair : Entities)
    {
        if (Pair.Value.Actor.Get() != Source) continue;
        auto Event = NewEvent(TEXT("action"));
        Event->SetStringField(TEXT("source_key"), Pair.Key);
        Event->SetStringField(TEXT("puzzle_id"), Pair.Value.PuzzleId);
        Event->SetStringField(TEXT("entity_id"), Pair.Value.Snapshot.Id);
        Event->SetStringField(TEXT("action"), Action.ToString());
        Event->SetStringField(TEXT("origin"), Origin.ToString());
        Event->SetStringField(TEXT("instigator_id"), IsValid(InstigatorActor)
            ? (Pair.Value.bAutomatic ? PuzzleObservationPolicy::AutomaticId(*InstigatorActor, TEXT("entity-"))
                : GetWorld()->GetSubsystem<UCausalDiscoverySubsystem>()->StableActorId(*InstigatorActor)) : TEXT("unknown"));
        Event->SetStringField(TEXT("related_action_id"), RelatedActionId);
        Event->SetStringField(TEXT("provenance"), TEXT("runtime_notification_not_inferred"));
        AppendEvent(Event);
        return Event->GetStringField(TEXT("event_id"));
    }
    LastError = TEXT("action_source_not_observed:") + Source->GetName();
    return TEXT("");
}

void UPuzzleObservationSubsystem::WriteCurrentState()
{
    auto Root = MakeShared<FJsonObject>();
    Root->SetNumberField(TEXT("schema_version"), 2);
    Root->SetStringField(TEXT("session_id"), SessionId);
    Root->SetStringField(TEXT("level_id"), LevelId);
    Root->SetNumberField(TEXT("state_revision"), Revision);
    Root->SetNumberField(TEXT("game_time_seconds"), GetWorld()->GetTimeSeconds());
    Root->SetBoolField(TEXT("recording"), bRecording);
    Root->SetBoolField(TEXT("sample_valid"), bSampleValid);
    Root->SetStringField(TEXT("validation_error"), LastValidationError);
    Root->SetStringField(TEXT("io_error"), LastError);
    Root->SetStringField(TEXT("state_encoding"), TEXT("string_values_boolean_case_insensitive"));
    Root->SetNumberField(TEXT("sample_interval_seconds"), Interval);
    Root->SetStringField(TEXT("coverage"), TEXT("actor_origins_inside_volumes_plus_explicit_additions; structural_filter_not_semantic_discovery; transient_between_samples_may_be_missed"));
    Root->SetStringField(TEXT("automatic_property_policy"), TEXT("project_and_project_plugin_blueprint_visible_numeric_boolean_enum; no_text_references_arrays; pawns_spatial_only"));
    Root->SetStringField(TEXT("action_coverage"), TEXT("notifications_optional; state_changes_do_not_identify_actions_or_causes"));
    auto Exclusions = MakeShared<FJsonObject>();
    for (const auto& Pair : ExclusionCounts) Exclusions->SetNumberField(Pair.Key, Pair.Value);
    Root->SetObjectField(TEXT("excluded_in_scope_counts"), Exclusions);
    Root->SetArrayField(TEXT("layout"), Layout);
    auto State = MakeShared<FJsonObject>();
    TArray<FString> Keys; Entities.GetKeys(Keys); Keys.Sort();
    for (const auto& Key : Keys) State->SetObjectField(Key, StateObject(Entities[Key]));
    Root->SetObjectField(TEXT("entities"), State);
    CurrentStateJson = PuzzleObservation::Json(Root);
    if (!bWriteOutputFiles) return;
    const FString Path = FPaths::Combine(SessionDirectory, TEXT("CurrentState.json"));
    const FString Temp = Path + TEXT(".tmp");
    if (!FFileHelper::SaveStringToFile(CurrentStateJson, *Temp, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM)
        || !IFileManager::Get().Move(*Path, *Temp, true, true))
    { LastError = TEXT("current_state_write_failed"); UE_LOG(LogTemp, Error, TEXT("Puzzle snapshot write failed: %s"), *Path); }
}
