#include "PuzzleObservationSubsystem.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleObservationMetadata.h"
#include "PuzzleAgentMemoryComponent.h"
#include "PuzzleFileWriter.h"
#include "GameFramework/Pawn.h"
#include "AIController.h"
#include "NavigationSystem.h"
#include "NavigationData.h"
#include "Dom/JsonObject.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "TimerManager.h"
#include "ProfilingDebugging/CpuProfilerTrace.h"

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

FString UPuzzleObservationSubsystem::GetCurrentStateJson() const
{
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleObservation_SerializeSnapshot);
    if (bCurrentStateJsonDirty)
    {
        CurrentStateJson = CurrentStateSnapshot ? PuzzleObservation::Json(CurrentStateSnapshot.ToSharedRef()) : FString();
        bCurrentStateJsonDirty = false;
    }
    return CurrentStateJson;
}
void UPuzzleObservationSubsystem::FlushDiagnosticFiles()
{
    if (FileWriter) { FileWriter->Flush(); if (!FileWriter->GetError().IsEmpty()) LastError = FileWriter->GetError(); }
}

bool UPuzzleObservationSubsystem::StartRecording(float SampleInterval)
{
    if (bRecording || !GetWorld() || !FMath::IsFinite(SampleInterval) || SampleInterval < 0.02f || SampleInterval > 1.f)
        return false;
    LastError.Reset(); LastValidationError.Reset(); Entities.Reset(); TestEvents.Reset(); Layout.Reset(); ExclusionCounts.Reset();
    if (FileWriter) FileWriter->Flush();
    FileWriter.Reset();
    if (bWriteOutputFiles) FileWriter = MakeShared<FPuzzleFileWriter, ESPMode::ThreadSafe>();
    ReportedLayoutSignature.Reset();
    CurrentStateSnapshot.Reset(); CurrentStateJson.Reset(); bCurrentStateJsonDirty = true;
    LastSnapshotWrite = -1;
    LastSlowSampleLog = -1;
    Sequence = Revision = 0; Interval = SampleInterval;
    PendingActions.Reset(); Navigation.Reset(); NavigationMembership.Reset(); LastNavigationSample = -1;
    bSampleValid = false;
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
    // Missed periodic samples cannot recover past states. Do not replay them in a slow frame.
    // Explicit SampleNow calls before/after interactions remain unrestricted.
    FTimerManagerTimerParameters TimerParameters;
    TimerParameters.bLoop = true;
    TimerParameters.bMaxOncePerFrame = true;
    GetWorld()->GetTimerManager().SetTimer(SampleTimer, this, &ThisClass::SampleNow, Interval, TimerParameters);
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
    WriteCurrentState(true);
    OnSampled.Broadcast();
    if (FileWriter)
    {
        FileWriter->Flush();
        if (!FileWriter->GetError().IsEmpty()) { LastError = FileWriter->GetError(); UE_LOG(LogTemp, Error, TEXT("%s"), *LastError); }
    }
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
    Event->SetNumberField(TEXT("observation_extensions_version"), 1);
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
    OnRecorded.Broadcast(Event);
    if (!bWriteOutputFiles) { TestEvents.Add(Event); return; }
    const FString Line = PuzzleObservation::Json(Event) + TEXT("\n");
    if (!FileWriter) FileWriter = MakeShared<FPuzzleFileWriter, ESPMode::ThreadSafe>();
    FileWriter->Enqueue(FPaths::Combine(SessionDirectory, TEXT("Observations.jsonl")), Line, true);
    if (!FileWriter->GetError().IsEmpty()) LastError = FileWriter->GetError();
}

bool UPuzzleObservationSubsystem::Capture(TMap<FString, FEntity>& Out)
{
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleObservation_Capture);
    auto* CaptureService = GetWorld()->GetSubsystem<UCausalDiscoverySubsystem>();
    if (!CaptureService) { LastValidationError = TEXT("capture_service_missing"); return false; }
    UCausalDiscoverySubsystem::FPropertySelectionCache AutomaticProperties;
    // Memory components identify actual observing companions. Player position and
    // explicit object references must never activate an unvisited room.
    TArray<FVector> ObserverLocations;
    for (TActorIterator<APawn> It(GetWorld()); It; ++It)
        if (IsValid(*It))
            if (const auto* Memory = It->FindComponentByClass<UPuzzleAgentMemoryComponent>();
                IsValid(Memory) && Memory->IsRegistered() && !It->IsPlayerControlled())
                ObserverLocations.Add(It->GetActorLocation());
    TArray<APuzzleContextVolume*> Volumes;
    TSet<FString> PuzzleIds;
    TMap<const APuzzleContextVolume*, FString> VolumeIds;
    ExclusionCounts.Reset();
    TArray<TSharedPtr<FJsonValue>> NewLayout;
    bool bHasVolumes = false;
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It)
    {
        if (!IsValid(*It)) continue;
        bHasVolumes = true;
        // Legacy opt-in experiment volumes retain their explicit recording behavior.
        // Automatic gameplay volumes contribute no state/layout until a companion enters.
        if (It->bAutomaticObservation && !ObserverLocations.ContainsByPredicate(
            [&](const FVector& Location) { return It->ContainsObserverPoint(Location); })) continue;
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
        NewLayout.Add(MakeShared<FJsonValueObject>(Item));
    }
    if (!bHasVolumes) { LastValidationError = TEXT("no_puzzle_volumes"); return false; }
    for (int32 Index = 0; Index < Volumes.Num(); ++Index)
    {
        const auto* Volume = Volumes[Index];
        TArray<FString> Next;
        for (FName NextId : Volume->DeclaredNextPuzzleIds)
        {
            if (!Volume->bAutomaticObservation && !PuzzleIds.Contains(NextId.ToString()))
            { LastValidationError = TEXT("unknown_layout_puzzle:") + NextId.ToString(); return false; }
        }
        for (FName Name : Volume->DeclaredNextPuzzleIds)
            if (PuzzleIds.Contains(Name.ToString())) Next.Add(Name.ToString());
        NewLayout[Index]->AsObject()->SetArrayField(TEXT("declared_next_puzzle_ids"), PuzzleObservation::Strings(Next));
    }
    if (Volumes.IsEmpty())
    {
        // Outside every room (or no companion yet) is valid empty observation, not a gap.
        Layout.Reset(); LastValidationError.Reset(); return true;
    }
    for (TActorIterator<AActor> It(GetWorld()); It; ++It)
    {
        if (!IsValid(*It)) continue;
        TArray<APuzzleContextVolume*> Matches;
        TArray<APuzzleContextVolume*> AutomaticMatches;
        FString ExcludedReason;
        for (auto* Volume : Volumes)
        {
            if (Volume->bAutomaticObservation)
            {
                // AdditionalActors is an authoring hint, never permission to read future-room actors.
                if (!Volume->ContainsPoint(It->GetActorLocation())) continue;
                const FString Reason = Volume->IgnoredActors.Contains(*It)
                    ? TEXT("volume_ignored_actor") : PuzzleObservationPolicy::ExclusionReason(**It);
                if (!Reason.IsEmpty()) { ExcludedReason = Reason; continue; }
                AutomaticMatches.Add(Volume);
                continue;
            }
            if (!UCausalDiscoverySubsystem::IsActorObservable(**It, *Volume)) continue;
            const auto* Context = It->FindComponentByClass<UPuzzleContextComponent>();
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
        const auto* Context = It->FindComponentByClass<UPuzzleContextComponent>();
        FEntity Entity;
        Entity.bAutomatic = bAutomatic;
        Entity.Snapshot = CaptureService->CaptureActor(**It, bAutomatic, &AutomaticProperties);
        if (bAutomatic) Entity.Snapshot.Id = PuzzleObservationPolicy::AutomaticId(**It, TEXT("entity-"));
        Entity.Snapshot.State.Remove(TEXT("property.bHidden")); // alias of actor.hidden
        Entity.Actor = *It;
        Entity.Metadata = PuzzleObservationMetadata::Read(**It).ToJson();
        Entity.MetadataSignature = PuzzleObservation::Json(Entity.Metadata.ToSharedRef());
        const auto* Pawn = Cast<APawn>(*It);
        Entity.RuntimeAgentKind = Pawn ? (Pawn->IsPlayerControlled() ? TEXT("player") :
            Cast<AAIController>(Pawn->GetController()) ? TEXT("ai") : TEXT("unpossessed_or_other")) : TEXT("not_pawn");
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
    if (Entity.ExportedState) return Entity.ExportedState.ToSharedRef();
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
    if (Entity.Metadata.IsValid()) Object->SetObjectField(TEXT("public_metadata"), Entity.Metadata);
    Object->SetStringField(TEXT("runtime_agent_kind"), Entity.RuntimeAgentKind);
    auto State = MakeShared<FJsonObject>();
    TArray<FString> Keys; Entity.Snapshot.State.GetKeys(Keys); Keys.Sort();
    for (const auto& Key : Keys) State->SetStringField(Key, Entity.Snapshot.State[Key]);
    Object->SetObjectField(TEXT("state"), State);
    Entity.ExportedState = Object;
    return Object;
}

bool UPuzzleObservationSubsystem::CaptureNavigation(const TMap<FString, FEntity>& Current)
{
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleObservation_Navigation);
    TArray<FString> Pawns, Targets;
    for (const auto& Pair : Current)
    {
        if (Cast<APawn>(Pair.Value.Actor.Get())) Pawns.Add(Pair.Key);
        if (Pair.Value.Metadata.IsValid() && Pair.Value.Metadata->GetBoolField(TEXT("navigation_target")))
            Targets.Add(Pair.Key);
    }
    Pawns.Sort(); Targets.Sort();
    auto Members = MakeShared<FJsonObject>();
    Members->SetArrayField(TEXT("sources"), PuzzleObservation::Strings(Pawns));
    Members->SetArrayField(TEXT("targets"), PuzzleObservation::Strings(Targets));
    const FString Membership = PuzzleObservation::Json(Members);
    const double Now = GetWorld()->GetTimeSeconds();
    if (Navigation.IsValid() && Membership == NavigationMembership &&
        (Targets.IsEmpty() || Now - LastNavigationSample < 0.5)) return false;
    NavigationMembership = Membership; LastNavigationSample = Now;
    Navigation = MakeShared<FJsonObject>();
    Navigation->SetNumberField(TEXT("sampled_game_time_seconds"), Now);
    Navigation->SetNumberField(TEXT("sample_interval_seconds"), 0.5);
    Navigation->SetStringField(TEXT("provenance"), TEXT("engine_path_query_in_disclosed_volume_not_visual_perception_or_actual_traversal"));
    Navigation->SetStringField(TEXT("target_semantics"), TEXT("tagged_actor_origin_projected_with_extent_100_100_200_cm_not_interaction_reach"));
    auto* Nav = FNavigationSystem::GetCurrent<UNavigationSystemV1>(GetWorld());
    const bool bUpdating = Nav && UNavigationSystemV1::IsNavigationBeingBuiltOrLocked(GetWorld());
    Navigation->SetStringField(TEXT("system_status"), !Nav ? TEXT("unavailable") : bUpdating ? TEXT("updating") : TEXT("available"));
    constexpr int32 MaxPairs = 64;
    const int64 PairCount = static_cast<int64>(Pawns.Num()) * Targets.Num();
    Navigation->SetNumberField(TEXT("candidate_pair_count"), static_cast<double>(PairCount));
    Navigation->SetNumberField(TEXT("max_pairs"), MaxPairs);
    Navigation->SetBoolField(TEXT("complete"), PairCount <= MaxPairs);
    Navigation->SetStringField(TEXT("coverage_status"), Targets.IsEmpty() ? TEXT("no_tagged_targets") :
        Pawns.IsEmpty() ? TEXT("no_observed_pawns") : PairCount > MaxPairs ? TEXT("pair_limit_exceeded") : TEXT("all_pairs_reported"));
    TArray<TSharedPtr<FJsonValue>> Queries;
    for (const FString& SourceKey : Pawns)
    {
        for (const FString& TargetKey : Targets)
        {
            if (Queries.Num() >= MaxPairs) break;
            auto Item = MakeShared<FJsonObject>();
            Item->SetStringField(TEXT("source_key"), SourceKey);
            Item->SetStringField(TEXT("target_key"), TargetKey);
            const auto* Pawn = Cast<APawn>(Current[SourceKey].Actor.Get());
            const auto* Target = Current[TargetKey].Actor.Get();
            FString Status = TEXT("unknown");
            FString Reason = !Nav ? TEXT("navigation_system_missing") : bUpdating ? TEXT("navigation_updating") : TEXT("");
            if (Nav && !bUpdating && Pawn && Target)
            {
                const FVector Start = Pawn->GetNavAgentLocation();
                const ANavigationData* Data = Nav->GetNavDataForProps(Pawn->GetNavAgentPropertiesRef(), Start);
                FNavLocation ProjectedStart, ProjectedTarget;
                const FVector Extent(100, 100, 200);
                if (!Data) Reason = TEXT("agent_navigation_data_missing");
                else if (!Nav->ProjectPointToNavigation(Start, ProjectedStart, Extent, Data))
                    Reason = TEXT("source_not_on_navigation");
                else if (!Nav->ProjectPointToNavigation(Target->GetActorLocation(), ProjectedTarget, Extent, Data))
                    Reason = TEXT("target_not_on_navigation");
                else
                {
                    Item->SetNumberField(TEXT("source_projection_distance_cm"), FVector::Dist(Start, ProjectedStart.Location));
                    Item->SetNumberField(TEXT("target_projection_distance_cm"), FVector::Dist(Target->GetActorLocation(), ProjectedTarget.Location));
                    FPathFindingQuery Query(Pawn, *Data, ProjectedStart.Location, ProjectedTarget.Location);
                    Query.SetAllowPartialPaths(true);
                    const auto Result = Nav->FindPathSync(Pawn->GetNavAgentPropertiesRef(), Query);
                    if (Result.IsSuccessful() && Result.Path.IsValid())
                    {
                        Status = Result.Path->IsPartial() ? TEXT("partial") : TEXT("reachable");
                        Reason = Result.Path->IsPartial() ? TEXT("partial_path_only") : TEXT("complete_path_found");
                        Item->SetNumberField(TEXT("path_length_cm"), Result.Path->GetLength());
                    }
                    else if (Result.Result == ENavigationQueryResult::Fail)
                    { Status = TEXT("unreachable"); Reason = TEXT("path_query_failed"); }
                    else Reason = TEXT("path_query_error");
                }
            }
            Item->SetStringField(TEXT("status"), Status); Item->SetStringField(TEXT("reason"), Reason);
            Queries.Add(MakeShared<FJsonValueObject>(Item));
        }
        if (Queries.Num() >= MaxPairs) break;
    }
    Navigation->SetArrayField(TEXT("queries"), Queries);
    return true;
}

void UPuzzleObservationSubsystem::SampleNow()
{
    if (!bRecording) return;
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleObservation_Sample);
    const double SampleStarted = FPlatformTime::Seconds();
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
        WriteCurrentState(); OnSampled.Broadcast(); return;
    }
    const bool bRecovered = !PreviousError.IsEmpty();
    const double CaptureFinished = FPlatformTime::Seconds();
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
            auto Item = MakeShared<FJsonObject>(); Item->Values = StateObject(Pair.Value)->Values;
            Item->SetStringField(TEXT("key"), Pair.Key);
            Added.Add(MakeShared<FJsonValueObject>(Item));
            if (Before) Removed.Add(Pair.Key);
            continue;
        }
        TSet<FString> ChangedProperties;
        for (const auto& Change : Service->DiffActorSnapshots(Pair.Key, Before->Snapshot, Pair.Value.Snapshot))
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
        const bool bDescriptorChanged = Before->ScopeIds != Pair.Value.ScopeIds || Before->Role != Pair.Value.Role
            || Before->RuntimeAgentKind != Pair.Value.RuntimeAgentKind
            || Before->Actions != Pair.Value.Actions || Before->Snapshot.Name != Pair.Value.Snapshot.Name
            || Before->bAutomatic != Pair.Value.bAutomatic || Before->bStableId != Pair.Value.bStableId
            || Before->MetadataSignature != Pair.Value.MetadataSignature || bPropertySetChanged;
        if (bDescriptorChanged)
        {
            auto Item = MakeShared<FJsonObject>(); Item->Values = StateObject(Pair.Value)->Values;
            Item->SetStringField(TEXT("key"), Pair.Key);
            Updated.Add(MakeShared<FJsonValueObject>(Item));
        }
        else if (ChangedProperties.IsEmpty()) Pair.Value.ExportedState = Before->ExportedState;
    }
    for (const auto& Pair : Entities) if (!Next.Contains(Pair.Key)) Removed.Add(Pair.Key);
    const double CompareFinished = FPlatformTime::Seconds();
    const bool bNavigationChanged = CaptureNavigation(Next);
    const double NavigationFinished = FPlatformTime::Seconds();
    const bool bChanged = Changes.Num() || Added.Num() || Removed.Num() || Updated.Num() || bLayoutChanged || bNavigationChanged;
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
        if (Navigation.IsValid()) Event->SetObjectField(TEXT("navigation"), Navigation);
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
    const double PublishFinished = FPlatformTime::Seconds();
    OnSampled.Broadcast();
    const double Finished = FPlatformTime::Seconds();
    if (Finished - SampleStarted >= 0.05 && (LastSlowSampleLog < 0 || Finished - LastSlowSampleLog >= 5.0))
    {
        LastSlowSampleLog = Finished;
        UE_LOG(LogTemp, Warning, TEXT("[PuzzleObservationPerf] entities=%d total=%.1fms capture=%.1fms compare=%.1fms nav=%.1fms publish=%.1fms listeners=%.1fms"),
            Entities.Num(), (Finished - SampleStarted) * 1000.0, (CaptureFinished - SampleStarted) * 1000.0,
            (CompareFinished - CaptureFinished) * 1000.0, (NavigationFinished - CompareFinished) * 1000.0,
            (PublishFinished - NavigationFinished) * 1000.0, (Finished - PublishFinished) * 1000.0);
    }
}

FString UPuzzleObservationSubsystem::RecordAction(AActor* Source, FName Action, AActor* InstigatorActor,
    FName Origin, FString RelatedActionId)
{
    if (!bRecording || !IsValid(Source) || Source->GetWorld() != GetWorld() || Action.IsNone()) return TEXT("");
    SampleNow();
    if (!bSampleValid) return TEXT("");
    if (Origin == TEXT("interaction") && PendingActions.Num() >= 4096)
    { LastError = TEXT("unresolved_action_limit_exceeded"); return TEXT(""); }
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
        const auto* Pawn = Cast<APawn>(InstigatorActor);
        Event->SetStringField(TEXT("instigator_kind"), Pawn
            ? (Pawn->IsPlayerControlled() ? TEXT("player") : Cast<AAIController>(Pawn->GetController())
                ? TEXT("ai") : TEXT("unpossessed_or_other")) : TEXT("unknown"));
        // Only interaction attempts require outcomes; timer/lifecycle evidence remains a notification.
        if (Origin == TEXT("interaction")) PendingActions.Add(Event->GetStringField(TEXT("event_id")), Pair.Key);
        AppendEvent(Event);
        WriteCurrentState(true);
        return Event->GetStringField(TEXT("event_id"));
    }
    // A player can operate an unobserved room. Do not record its state/action or
    // turn normal scope exclusion into a persistent recorder error.
    return TEXT("");
}

bool UPuzzleObservationSubsystem::RecordActionResult(FString ActionId, bool bAccepted, FName Reason)
{
    if (!bRecording || !PendingActions.Contains(ActionId)) return false;
    const FString SourceKey = PendingActions.FindChecked(ActionId);
    SampleNow();
    auto Event = NewEvent(TEXT("action_result"));
    Event->SetStringField(TEXT("action_event_id"), ActionId);
    Event->SetStringField(TEXT("source_key"), SourceKey);
    Event->SetStringField(TEXT("outcome"), bAccepted ? TEXT("accepted") : TEXT("rejected"));
    Event->SetStringField(TEXT("reason"), Reason.IsNone() ? TEXT("unspecified") : Reason.ToString());
    Event->SetBoolField(TEXT("sample_valid"), bSampleValid);
    Event->SetStringField(TEXT("semantics"), TEXT("runtime_report_not_effect_or_stage_completion_proof"));
    AppendEvent(Event); PendingActions.Remove(ActionId); WriteCurrentState(true);
    return true;
}

bool UPuzzleObservationSubsystem::RecordStageEvent(FName StageId, bool bCompleted)
{
    if (!bRecording || StageId.IsNone()) return false;
    SampleNow();
    auto Event = NewEvent(bCompleted ? TEXT("stage_completed") : TEXT("stage_started"));
    Event->SetStringField(TEXT("stage_id"), StageId.ToString());
    Event->SetBoolField(TEXT("sample_valid"), bSampleValid);
    Event->SetStringField(TEXT("provenance"), TEXT("explicit_game_rule_notification_not_inferred_from_door"));
    AppendEvent(Event);
    WriteCurrentState(true);
    return true;
}

void UPuzzleObservationSubsystem::WriteCurrentState(bool bForceDiskWrite)
{
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleObservation_PublishSnapshot);
    auto Root = MakeShared<FJsonObject>();
    Root->SetNumberField(TEXT("schema_version"), 2);
    Root->SetNumberField(TEXT("observation_extensions_version"), 1);
    Root->SetStringField(TEXT("session_id"), SessionId);
    Root->SetStringField(TEXT("level_id"), LevelId);
    Root->SetNumberField(TEXT("state_revision"), Revision);
    Root->SetNumberField(TEXT("last_event_sequence"), Sequence);
    Root->SetNumberField(TEXT("game_time_seconds"), GetWorld()->GetTimeSeconds());
    Root->SetBoolField(TEXT("recording"), bRecording);
    Root->SetBoolField(TEXT("sample_valid"), bSampleValid);
    Root->SetStringField(TEXT("validation_error"), LastValidationError);
    Root->SetStringField(TEXT("io_error"), LastError);
    Root->SetStringField(TEXT("state_encoding"), TEXT("string_values_boolean_case_insensitive"));
    Root->SetNumberField(TEXT("sample_interval_seconds"), Interval);
    Root->SetStringField(TEXT("coverage"), TEXT("automatic: kind_tagged_actors_and_player_ai_pawns_inside_current_companion_volumes; legacy: explicit_opt_in; transient_between_samples_may_be_missed"));
    Root->SetStringField(TEXT("automatic_property_policy"), TEXT("project_and_project_plugin_blueprint_visible_numeric_boolean_enum; no_text_references_arrays; pawns_spatial_only"));
    Root->SetStringField(TEXT("action_coverage"), TEXT("notifications_optional; state_changes_do_not_identify_actions_or_causes"));
    auto Exclusions = MakeShared<FJsonObject>();
    for (const auto& Pair : ExclusionCounts) Exclusions->SetNumberField(Pair.Key, Pair.Value);
    Root->SetObjectField(TEXT("excluded_in_scope_counts"), Exclusions);
    Root->SetArrayField(TEXT("layout"), Layout);
    if (Navigation.IsValid()) Root->SetObjectField(TEXT("navigation"), Navigation);
    Root->SetNumberField(TEXT("unresolved_action_count"), PendingActions.Num());
    int32 MetadataIssueCount = 0;
    for (const auto& Pair : Entities)
        if (Pair.Value.Metadata.IsValid() && !Pair.Value.Metadata->GetBoolField(TEXT("valid"))) ++MetadataIssueCount;
    Root->SetNumberField(TEXT("entities_with_metadata_issues"), MetadataIssueCount);
    auto State = MakeShared<FJsonObject>();
    TArray<FString> Keys; Entities.GetKeys(Keys); Keys.Sort();
    for (const auto& Key : Keys) State->SetObjectField(Key, StateObject(Entities[Key]));
    Root->SetObjectField(TEXT("entities"), State);
    // Publish fresh in-memory state even when the diagnostic disk snapshot is throttled.
    CurrentStateSnapshot = Root;
    bCurrentStateJsonDirty = true;
    if (!bWriteOutputFiles) return;
    const double Now = GetWorld()->GetTimeSeconds();
    if (!bForceDiskWrite && LastSnapshotWrite >= 0 && Now - LastSnapshotWrite < 1.0) return;
    const FString Path = FPaths::Combine(SessionDirectory, TEXT("CurrentState.json"));
    if (!FileWriter) FileWriter = MakeShared<FPuzzleFileWriter, ESPMode::ThreadSafe>();
    FileWriter->Enqueue(Path, GetCurrentStateJson(), false);
    if (!FileWriter->GetError().IsEmpty()) LastError = FileWriter->GetError();
    LastSnapshotWrite = Now;
}
