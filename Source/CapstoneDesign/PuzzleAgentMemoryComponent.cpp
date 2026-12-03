#include "PuzzleAgentMemoryComponent.h"
#include "PuzzleFileWriter.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleConditionComponent.h"
#include "RainbowPuzzleMechanism.h"
#include "Components/StaticMeshComponent.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "EngineUtils.h"
#include "Engine/World.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonSerializer.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "HAL/FileManager.h"
#include "ProfilingDebugging/CpuProfilerTrace.h"

namespace PuzzleAgentMemory
{
    FString Encode(const TSharedRef<FJsonObject>& Object)
    {
        FString Text;
        FJsonSerializer::Serialize(Object, TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Text));
        return Text;
    }
    TArray<TSharedPtr<FJsonValue>> Strings(const TArray<FString>& Values)
    {
        TArray<TSharedPtr<FJsonValue>> Out;
        for (const auto& Value : Values) Out.Add(MakeShared<FJsonValueString>(Value));
        return Out;
    }
}

UPuzzleAgentMemoryComponent::UPuzzleAgentMemoryComponent() { PrimaryComponentTick.bCanEverTick = false; }
TOptional<FVector> UPuzzleAgentMemoryComponent::SeenLiftStop(const FString& EntityId, bool bUpper) const
{
    const auto* Stops = LiftStops.Find(EntityId);
    return Stops ? (bUpper ? Stops->Upper : Stops->Lower) : TOptional<FVector>();
}
void UPuzzleAgentMemoryComponent::BeginPlay() { Super::BeginPlay(); InitializeObservation(); }
void UPuzzleAgentMemoryComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    WriteSnapshot(true);
    if (FileWriter)
    {
        FileWriter->Flush();
        if (!FileWriter->GetError().IsEmpty()) UE_LOG(LogTemp, Error, TEXT("%s"), *FileWriter->GetError());
    }
    if (Observer.IsValid()) { Observer->OnSampled.RemoveAll(this); Observer->OnRecorded.RemoveAll(this); }
    Super::EndPlay(Reason);
}
void UPuzzleAgentMemoryComponent::InitializeObservation()
{
    if (!GetWorld() || !Cast<APawn>(GetOwner())) return;
    auto* Found = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>();
    if (Observer.Get() == Found) return;
    if (Observer.IsValid()) { Observer->OnSampled.RemoveAll(this); Observer->OnRecorded.RemoveAll(this); }
    Observer = Found;
    if (!Found) return;
    Found->OnSampled.AddUObject(this, &ThisClass::CaptureView);
    Found->OnRecorded.AddUObject(this, &ThisClass::ReceiveEvent);
    CaptureView();
}
void UPuzzleAgentMemoryComponent::RefreshObservation()
{
    InitializeObservation();
    if (Observer.IsValid()) Observer->SampleNow();
}
void UPuzzleAgentMemoryComponent::RecordPhysicalRelocation(const FString& Cause, const FVector& From, const FVector& To,
    AActor* ObservedOther, const FVector& OtherFrom)
{
    ++RespawnEpoch;
    if (Cause == TEXT("runtime_position_exchange")) LastPositionExchangeEpoch = RespawnEpoch;
    LastViewPosition = To; LastViewEpoch = RespawnEpoch;
    LastViewTime = GetWorld() ? GetWorld()->GetTimeSeconds() : -1;
    if (Session.IsEmpty() || !bValidSample) return;
    auto Data = MakeShared<FJsonObject>();
    Data->SetStringField(TEXT("reason"), Cause);
    Data->SetStringField(TEXT("from_position"), From.ToString());
    Data->SetStringField(TEXT("to_position"), To.ToString());
    TArray<TSharedPtr<FJsonValue>> Changes;
    auto AddPosition = [&Changes](const FString& Id, const FString& Kind, const FVector& Before, const FVector& After)
    {
        auto Change = MakeShared<FJsonObject>(); Change->SetStringField(TEXT("entity_id"), Id);
        auto Tags = MakeShared<FJsonObject>(); Tags->SetStringField(TEXT("kind"), Kind);
        Tags->SetStringField(TEXT("color"), TEXT("unknown")); Tags->SetBoolField(TEXT("valid"), true);
        for (const TCHAR* Side : { TEXT("before"), TEXT("after") })
        {
            auto Snapshot = MakeShared<FJsonObject>(), Fields = MakeShared<FJsonObject>();
            Fields->SetStringField(TEXT("actor.location"), (FCString::Strcmp(Side, TEXT("before")) == 0 ? Before : After).ToString());
            Snapshot->SetObjectField(TEXT("metadata"), Tags); Snapshot->SetObjectField(TEXT("state"), Fields);
            Change->SetObjectField(Side, Snapshot);
        }
        Changes.Add(MakeShared<FJsonValueObject>(Change));
    };
    AddPosition(AgentId, TEXT("agent"), From, To);
    if (IsValid(ObservedOther) && ObservedOther->GetWorld() == GetWorld())
    {
        const FString OtherId = PuzzleObservationPolicy::AutomaticId(*ObservedOther, TEXT("entity-"));
        if (CurrentIds.Contains(OtherId)) AddPosition(OtherId, TEXT("character"), OtherFrom, ObservedOther->GetActorLocation());
    }
    Data->SetArrayField(TEXT("changes"), Changes);
    Remember(TEXT("physical_relocation"), Data);
    Remember(TEXT("observation_gap"), Data);
}
FString UPuzzleAgentMemoryComponent::GetAgentStateJson() const
{ return View ? PuzzleAgentMemory::Encode(View.ToSharedRef()) : TEXT(""); }
FString UPuzzleAgentMemoryComponent::GetModelContextJson() const
{ return PuzzleAgentMemory::Encode(GetModelContext()); }
TSharedRef<FJsonObject> UPuzzleAgentMemoryComponent::GetModelContext() const
{
    auto Context = MakeShared<FJsonObject>();
    Context->SetStringField(TEXT("agent_id"), AgentId);
    Context->SetStringField(TEXT("observation_session"), Session);
    Context->SetNumberField(TEXT("respawn_epoch"), RespawnEpoch);
    if (IsPositionExchangeEpoch()) Context->SetNumberField(TEXT("position_exchange_epoch"), RespawnEpoch);
    Context->SetArrayField(TEXT("active_scope_ids"), PuzzleAgentMemory::Strings(ActiveScopes));
    Context->SetNumberField(TEXT("experience_sequence"), Sequence);
    Context->SetNumberField(TEXT("entity_samples_omitted"), OmittedEntities);
    TArray<TSharedPtr<FJsonValue>> Events;
    int32 Characters = 0;
    for (int32 I = Recent.Num() - 1; I >= 0; --I)
    {
        const auto Event = Recent[I]->AsObject(), Data = Event->GetObjectField(TEXT("data"));
        auto Compact = MakeShared<FJsonObject>();
        for (const TCHAR* Key : { TEXT("entity_id"), TEXT("action_event_id"), TEXT("action"), TEXT("origin"),
            TEXT("instigator_id"), TEXT("outcome"), TEXT("reason"), TEXT("previous_scopes"), TEXT("current_scopes"),
            TEXT("from_position"), TEXT("to_position") })
            if (Data->HasField(Key)) Compact->SetField(Key, Data->Values[Key]);
        bool bRelevant = true;
        for (const TCHAR* Side : { TEXT("before"), TEXT("after") })
        {
            const TSharedPtr<FJsonObject>* Entity = nullptr;
            if (!Data->TryGetObjectField(Side, Entity)) continue;
            const FString Kind = (*Entity)->GetStringField(TEXT("model_kind"));
            if (!(*Entity)->GetBoolField(TEXT("ai_relevant")) || Kind == TEXT("agent") || Kind == TEXT("character"))
            { bRelevant = false; break; }
            auto State = MakeShared<FJsonObject>();
            if ((*Entity)->HasField(TEXT("device_active"))) State->SetField(TEXT("device_active"), (*Entity)->Values[TEXT("device_active")]);
            State->SetObjectField(TEXT("metadata"), (*Entity)->GetObjectField(TEXT("public_metadata")));
            int32 Count = 0;
            for (const auto& Pair : (*Entity)->GetObjectField(TEXT("state"))->Values)
            {
                const FString Key(*Pair.Key), Value = Pair.Value->AsString();
                if (Count < 8 && Key.Len() <= 160 && Value.Len() <= 100 && !Value.IsEmpty() &&
                    (Key.StartsWith(TEXT("property.")) || Key.Contains(TEXT(".property.")) || Key == TEXT("actor.location") || Key == TEXT("actor.hidden")))
                { State->SetStringField(Key, Value); ++Count; }
            }
            Compact->SetObjectField(Side, State);
        }
        if (!bRelevant) continue;
        const FString Detail = PuzzleAgentMemory::Encode(Compact);
        if (Detail.Len() > 2000) continue;
        if (Events.Num() >= 16 || Characters + Detail.Len() > 7000) break;
        Characters += Detail.Len();
        auto Item = MakeShared<FJsonObject>();
        for (const TCHAR* Key : { TEXT("event_id"), TEXT("type"), TEXT("game_time_seconds") }) Item->SetField(Key, Event->Values[Key]);
        Item->SetStringField(TEXT("detail"), Detail);
        Events.Insert(MakeShared<FJsonValueObject>(Item), 0);
    }
    Context->SetNumberField(TEXT("omitted_experiences"), Sequence - Events.Num());
    Context->SetArrayField(TEXT("recent_experiences"), Events);
    const auto Related = ExperienceMemory.Select(Memory, CurrentIds, ActiveScopes);
    Context->SetArrayField(TEXT("related_episodes"), Related);
    Context->SetNumberField(TEXT("omitted_episodes"), ExperienceMemory.GetEvictedCount() + ExperienceMemory.Num() - Related.Num());
    return Context;
}
bool UPuzzleAgentMemoryComponent::CanCurrentlyObserve(const AActor* Actor) const
{
    if (!bValidSample || !Observer.IsValid() || !Observer->IsRecording() || !IsValid(Actor)) return false;
    if (!PuzzleObservationPolicy::ExclusionReason(*Actor).IsEmpty()) return false;
    const FString Id = PuzzleObservationPolicy::AutomaticId(*Actor, TEXT("entity-"));
    if (!CurrentIds.Contains(Id)) return false;
    // Recheck geometry at execution time, even between periodic samples.
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It)
        if (It->bAutomaticObservation && It->ContainsObserverPoint(GetOwner()->GetActorLocation()) &&
            It->ContainsPoint(Actor->GetActorLocation()) && !It->IgnoredActors.Contains(const_cast<AActor*>(Actor))) return true;
    return false;
}
TArray<AActor*> UPuzzleAgentMemoryComponent::GetCurrentlyObservedActors() const
{
    TArray<AActor*> Out;
    if (Observer.IsValid())
        for (const auto& Id : CurrentIds)
            if (AActor* Actor = Observer->ResolveObservedActor(Id); CanCurrentlyObserve(Actor)) Out.Add(Actor);
    return Out;
}
void UPuzzleAgentMemoryComponent::Remember(const FString& Type, const TSharedRef<FJsonObject>& Data)
{
    auto Event = MakeShared<FJsonObject>();
    Event->SetStringField(TEXT("event_id"), FString::Printf(TEXT("experience:%d"), ++Sequence));
    Event->SetStringField(TEXT("session_id"), Session);
    Event->SetStringField(TEXT("agent_id"), AgentId);
    Event->SetStringField(TEXT("type"), Type);
    Event->SetNumberField(TEXT("game_time_seconds"), GetWorld()->GetTimeSeconds());
    Event->SetObjectField(TEXT("data"), Data);
    Event->SetStringField(TEXT("semantics"), TEXT("witnessed_observation_not_causal_proof"));
    ExperienceMemory.Record(Event, Memory, CurrentIds, ActiveScopes);
    Recent.Add(MakeShared<FJsonValueObject>(Event));
    if (Recent.Num() > 128) { Recent.RemoveAt(0); ++OmittedEvents; }
    if (bWriteFiles && !Directory.IsEmpty())
    {
        if (!FileWriter) FileWriter = MakeShared<FPuzzleFileWriter, ESPMode::ThreadSafe>();
        FileWriter->Enqueue(FPaths::Combine(Directory, TEXT("Experiences.jsonl")), PuzzleAgentMemory::Encode(Event) + TEXT("\n"), true);
        if (!FileWriter->GetError().IsEmpty()) IoError = FileWriter->GetError();
    }
}
void UPuzzleAgentMemoryComponent::CaptureView()
{
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleMemory_CaptureView);
    if (!Observer.IsValid() || !Observer->IsRecording())
    {
        ExperienceMemory.Close(TEXT("recording_stopped"));
        bValidSample = false; LastViewTime = -1; CurrentIds.Reset(); ActiveScopes.Reset();
        if (!Session.IsEmpty()) Publish(true);
        return;
    }
    // Same observation and disclosure gates, without encoding/decoding the entire level.
    const TSharedPtr<const FJsonObject> Snapshot = Observer->GetCurrentStateSnapshot();
    if (!Snapshot)
    {
        ExperienceMemory.Close(TEXT("observation_gap"));
        bValidSample = false; LastViewTime = -1; CurrentIds.Reset(); ActiveScopes.Reset(); ++ScopeRevision;
        if (!Session.IsEmpty()) Publish();
        return;
    }
    const FString NewSession = Snapshot->GetStringField(TEXT("session_id"));
    if (Session != NewSession)
    {
        Session = NewSession; AgentId = PuzzleObservationPolicy::AutomaticId(*GetOwner(), TEXT("entity-"));
        Memory.Reset(); Signatures.Reset(); CurrentIds.Reset(); ActiveScopes.Reset(); Recent.Reset(); WitnessedActions.Reset();
        ExperienceMemory.Reset(); LiftStops.Reset();
        Sequence = OmittedEvents = OmittedEntities = ScopeRevision = 0; IoError.Reset();
        LastSnapshotWrite = -1;
        LastViewTime = -1;
        Directory = FPaths::Combine(Observer->GetSessionDirectory(), TEXT("Agents"), AgentId);
        if (bWriteFiles && !IFileManager::Get().MakeDirectory(*Directory, true)) IoError = TEXT("agent_directory_failed");
    }
    bValidSample = Snapshot->GetBoolField(TEXT("sample_valid"));
    if (!bValidSample)
    {
        LastViewTime = -1;
        ExperienceMemory.Close(TEXT("observation_gap"));
        if (!CurrentIds.IsEmpty()) Remember(TEXT("observation_gap"), MakeShared<FJsonObject>());
        CurrentIds.Reset(); ActiveScopes.Reset(); ++ScopeRevision; Publish(); return;
    }
    const double ViewTime = GetWorld()->GetTimeSeconds();
    const FVector ObserverPosition = GetOwner()->GetActorLocation();
    const auto* Character = Cast<ACharacter>(GetOwner());
    const float MaxSpeed = Character && Character->GetCharacterMovement() ? Character->GetCharacterMovement()->GetMaxSpeed() : 0.f;
    // BP hazard returns and scripted teleports may bypass the stage manager.
    // Retire physical plans on a large discontinuity without guessing its cause.
    if (LastViewTime >= 0 && LastViewEpoch == RespawnEpoch && ViewTime >= LastViewTime &&
        FVector::Dist(ObserverPosition, LastViewPosition) > FMath::Max(1000., (ViewTime - LastViewTime) * FMath::Max(MaxSpeed, 1200.f) + 500.))
    {
        ++RespawnEpoch;
        auto Data = MakeShared<FJsonObject>();
        Data->SetStringField(TEXT("reason"), TEXT("abrupt_relocation_cause_unknown"));
        Data->SetStringField(TEXT("from_position"), LastViewPosition.ToString());
        Data->SetStringField(TEXT("to_position"), ObserverPosition.ToString());
        Remember(TEXT("observation_gap"), Data);
        UE_LOG(LogTemp, Display, TEXT("PuzzleRelocation: pawn=%s from=%s to=%s epoch=%d cause=unknown"),
            *GetOwner()->GetName(), *LastViewPosition.ToString(), *ObserverPosition.ToString(), RespawnEpoch);
    }
    LastViewPosition = ObserverPosition; LastViewTime = ViewTime; LastViewEpoch = RespawnEpoch;
    ExperienceMemory.Advance(ViewTime);
    TArray<APuzzleContextVolume*> Volumes;
    TArray<FString> Scopes;
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It)
    {
        if (!It->bAutomaticObservation || !It->ContainsObserverPoint(GetOwner()->GetActorLocation())) continue;
        Volumes.Add(*It);
        Scopes.Add(It->PuzzleId.IsNone() || It->PuzzleId == TEXT("DefaultPuzzle")
            ? PuzzleObservationPolicy::AutomaticId(**It, TEXT("zone-")) : It->PuzzleId.ToString());
    }
    Scopes.Sort();
    if (Scopes != ActiveScopes)
    {
        ++ScopeRevision;
        auto Data = MakeShared<FJsonObject>();
        Data->SetArrayField(TEXT("previous_scopes"), PuzzleAgentMemory::Strings(ActiveScopes));
        Data->SetArrayField(TEXT("current_scopes"), PuzzleAgentMemory::Strings(Scopes));
        Remember(TEXT("scope_changed"), Data); ActiveScopes = Scopes;
    }
    TSet<FString> NextIds;
    const auto Entities = Snapshot->GetObjectField(TEXT("entities"));
    TArray<FString> Keys;
    for (const auto& Pair : Entities->Values) Keys.Emplace(*Pair.Key);
    Keys.Sort();
    for (const auto& Key : Keys)
    {
        AActor* Actor = Observer->ResolveObservedActor(Key);
        if (!IsValid(Actor)) continue;
        TArray<FString> Membership;
        for (const auto* Volume : Volumes)
            if (Volume->ContainsPoint(Actor->GetActorLocation()) && !Volume->IgnoredActors.Contains(Actor))
                Membership.Add(Volume->PuzzleId.IsNone() || Volume->PuzzleId == TEXT("DefaultPuzzle")
                    ? PuzzleObservationPolicy::AutomaticId(*Volume, TEXT("zone-")) : Volume->PuzzleId.ToString());
        if (Membership.IsEmpty()) continue;
        auto Entity = MakeShared<FJsonObject>(); Entity->Values = Entities->GetObjectField(Key)->Values;
        if (Entity->GetStringField(TEXT("collection_mode")) != TEXT("automatic")) continue;
        Membership.Sort();
        Entity->SetStringField(TEXT("puzzle_id"), Membership[0]);
        Entity->SetArrayField(TEXT("scope_ids"), PuzzleAgentMemory::Strings(Membership));
        // This flag is for the model's compact object list; the disk journal retains observed geometry too.
        Entity->SetBoolField(TEXT("ai_relevant"), Actor->IsA<APawn>() || Actor->FindComponentByClass<UPuzzleDeviceComponent>() ||
            Actor->FindComponentByClass<UPuzzleConditionComponent>() || PuzzleObservationPolicy::IsProjectType(Actor->GetClass()) ||
            Entity->GetObjectField(TEXT("public_metadata"))->GetStringField(TEXT("kind")) != TEXT("unknown"));
        // Capture here: remembered objects must never read a live actor outside the scope.
        const auto* Mechanism = Cast<ARainbowPuzzleMechanism>(Actor);
        const bool bPlatform = Entity->GetObjectField(TEXT("public_metadata"))->GetStringField(TEXT("kind")) == TEXT("platform");
        const FVector Position = bPlatform && Mechanism && IsValid(Mechanism->MechanismMesh)
            ? Mechanism->MechanismMesh->GetComponentLocation() : Actor->GetActorLocation();
        if (bPlatform && Mechanism && Mechanism->EffectColor == ERainbowPuzzleColor::Purple &&
            Volumes.ContainsByPredicate([&](const APuzzleContextVolume* V) { return V->ContainsPoint(Position) && !V->IgnoredActors.Contains(Actor); }))
        {
            auto& Stops = LiftStops.FindOrAdd(Key);
            Stops.MinZ = FMath::Min(Stops.MinZ, Position.Z);
            Stops.MaxZ = FMath::Max(Stops.MaxZ, Position.Z);
            if (!Mechanism->bMoving && Mechanism->bAtStart) Stops.Lower = Position;
            if (!Mechanism->bMoving && Mechanism->bAtEnd) Stops.Upper = Position;
            auto FormatStop = [](const TOptional<FVector>& P) -> FString {
                return P ? FString::Printf(TEXT("(%d,%d,%d)"), FMath::RoundToInt(P->X), FMath::RoundToInt(P->Y), FMath::RoundToInt(P->Z)) : TEXT("?");
            };
            // Publish a stable, conservative travel range. Exact samples stay in Unreal.
            const int32 From = FMath::CeilToInt(Stops.MinZ / 100.);
            const int32 To = FMath::FloorToInt(Stops.MaxZ / 100.);
            const FString Range = To > From ? FString::Printf(TEXT("; seen z=%d..%d m"), From, To) : FString();
            Entity->SetStringField(TEXT("lift_route"), FString::Printf(TEXT("seen lower=%s upper=%s cm%s"),
                *FormatStop(Stops.Lower), *FormatStop(Stops.Upper), *Range));
        }
        Entity->SetArrayField(TEXT("position"), { MakeShared<FJsonValueNumber>(Position.X),
            MakeShared<FJsonValueNumber>(Position.Y), MakeShared<FJsonValueNumber>(Position.Z) });
        const auto* Device = Actor->FindComponentByClass<UPuzzleDeviceComponent>();
        Entity->SetStringField(TEXT("model_kind"), Actor == GetOwner() ? TEXT("agent") : Actor->IsA<APawn>() ? TEXT("character") :
            Device ? (Device->Mode == EPuzzleDeviceMode::Hold ? TEXT("pressure_plate") : TEXT("interactable")) : TEXT("observed_object"));
        if (Device) Entity->SetBoolField(TEXT("device_active"), Device->bDeviceActive);
        const FString Signature = PuzzleAgentMemory::Encode(Entity);
        if (!Memory.Contains(Key) && Memory.Num() >= 4096) { ++OmittedEntities; continue; }
        NextIds.Add(Key);
        if (!CurrentIds.Contains(Key) || Signatures.FindRef(Key) != Signature)
        {
            // Re-entry is a fresh baseline, never a claim to have witnessed changes while absent.
            auto Data = MakeShared<FJsonObject>(); Data->SetStringField(TEXT("entity_id"), Key);
            Data->SetObjectField(TEXT("after"), Entity);
            if (CurrentIds.Contains(Key) && Memory.Contains(Key)) Data->SetObjectField(TEXT("before"), Memory[Key]);
            // Continuous pawn motion should not evict puzzle interactions from the recent history.
            if (!Actor->IsA<APawn>() || !CurrentIds.Contains(Key))
                Remember(CurrentIds.Contains(Key) ? TEXT("entity_changed") : TEXT("entity_observed"), Data);
        }
        Signatures.Add(Key, Signature);
        auto Remembered = MakeShared<FJsonObject>(); Remembered->Values = Entity->Values;
        Remembered->SetNumberField(TEXT("last_seen_game_time"), GetWorld()->GetTimeSeconds());
        Memory.Add(Key, Remembered);
    }
    for (const auto& Key : CurrentIds) if (!NextIds.Contains(Key))
    {
        auto Data = MakeShared<FJsonObject>(); Data->SetStringField(TEXT("entity_id"), Key);
        Remember(TEXT("entity_unobserved"), Data);
    }
    CurrentIds = MoveTemp(NextIds);
    Publish();
}
void UPuzzleAgentMemoryComponent::ReceiveEvent(const TSharedRef<FJsonObject>& Event)
{
    if (Session.IsEmpty() || !bValidSample || Event->GetStringField(TEXT("session_id")) != Session) return;
    const FString Type = Event->GetStringField(TEXT("type"));
    if (Type != TEXT("action") && Type != TEXT("action_result")) return;
    // Settle bookkeeping even if the result occurs after leaving; never publish that result.
    bool bWitnessed = false;
    if (Type == TEXT("action_result")) bWitnessed = WitnessedActions.Remove(Event->GetStringField(TEXT("action_event_id"))) > 0;
    const FString Key = Event->GetStringField(TEXT("source_key"));
    if (!CurrentIds.Contains(Key)) return;
    auto* Actor = Observer.IsValid() ? Observer->ResolveObservedActor(Key) : nullptr;
    if (!CanCurrentlyObserve(Actor)) return;
    auto Data = MakeShared<FJsonObject>(); Data->SetStringField(TEXT("entity_id"), Key);
    if (Type == TEXT("action"))
    {
        const FString Id = Event->GetStringField(TEXT("event_id"));
        if (WitnessedActions.Num() >= 4096) { ++OmittedEvents; return; }
        if (Event->GetStringField(TEXT("origin")) == TEXT("interaction")) WitnessedActions.Add(Id);
        Data->SetStringField(TEXT("action_event_id"), Id);
        Data->SetStringField(TEXT("action"), Event->GetStringField(TEXT("action")));
        Data->SetStringField(TEXT("origin"), Event->GetStringField(TEXT("origin")));
        const FString Instigator = Event->GetStringField(TEXT("instigator_id"));
        if (CurrentIds.Contains(Instigator)) Data->SetStringField(TEXT("instigator_id"), Instigator);
    }
    else
    {
        const FString Id = Event->GetStringField(TEXT("action_event_id"));
        if (!bWitnessed) return;
        Data->SetStringField(TEXT("action_event_id"), Id);
        Data->SetStringField(TEXT("outcome"), Event->GetStringField(TEXT("outcome")));
        Data->SetStringField(TEXT("reason"), Event->GetStringField(TEXT("reason")));
    }
    Remember(Type, Data); Publish(true);
}
void UPuzzleAgentMemoryComponent::Publish(bool bForceDiskWrite)
{
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleMemory_Publish);
    View = MakeShared<FJsonObject>();
    View->SetNumberField(TEXT("schema_version"), 1);
    View->SetStringField(TEXT("session_id"), Session); View->SetStringField(TEXT("agent_id"), AgentId);
    View->SetBoolField(TEXT("sample_valid"), bValidSample);
    View->SetBoolField(TEXT("recording"), Observer.IsValid() && Observer->IsRecording());
    View->SetStringField(TEXT("io_error"), IoError);
    View->SetNumberField(TEXT("experience_sequence"), Sequence);
    View->SetNumberField(TEXT("scope_revision"), ScopeRevision);
    View->SetNumberField(TEXT("older_events_omitted"), OmittedEvents);
    View->SetNumberField(TEXT("entity_samples_omitted"), OmittedEntities);
    View->SetArrayField(TEXT("active_scope_ids"), PuzzleAgentMemory::Strings(ActiveScopes));
    auto Current = MakeShared<FJsonObject>(), Remembered = MakeShared<FJsonObject>();
    for (const auto& Pair : Memory)
    {
        auto Entity = MakeShared<FJsonObject>(); Entity->Values = Pair.Value->Values;
        Entity->SetStringField(TEXT("visibility"), CurrentIds.Contains(Pair.Key) ? TEXT("visible") : TEXT("remembered"));
        (CurrentIds.Contains(Pair.Key) ? Current : Remembered)->SetObjectField(Pair.Key, Entity);
    }
    View->SetObjectField(TEXT("entities"), Current); View->SetObjectField(TEXT("remembered_entities"), Remembered);
    View->SetArrayField(TEXT("recent_experiences"), Recent);
    View->SetArrayField(TEXT("action_episodes"), ExperienceMemory.Export());
    View->SetNumberField(TEXT("evicted_action_episodes"), ExperienceMemory.GetEvictedCount());
    // Also expose exactly the compact retrieval projection for offline/BP inspection.
    View->SetObjectField(TEXT("model_context"), GetModelContext());
    WriteSnapshot(bForceDiskWrite);
}

void UPuzzleAgentMemoryComponent::WriteSnapshot(bool bForceDiskWrite)
{
    if (!bWriteFiles || Directory.IsEmpty() || !View || !GetWorld()) return;
    const double Now = GetWorld()->GetTimeSeconds();
    if (!bForceDiskWrite && LastSnapshotWrite >= 0 && Now - LastSnapshotWrite < 1.0) return;
    TRACE_CPUPROFILER_EVENT_SCOPE(PuzzleMemory_WriteSnapshot);
    const FString Path = FPaths::Combine(Directory, TEXT("CurrentState.json"));
    if (!FileWriter) FileWriter = MakeShared<FPuzzleFileWriter, ESPMode::ThreadSafe>();
    FileWriter->Enqueue(Path, PuzzleAgentMemory::Encode(View.ToSharedRef()), false);
    if (!FileWriter->GetError().IsEmpty()) { IoError = FileWriter->GetError(); View->SetStringField(TEXT("io_error"), IoError); }
    LastSnapshotWrite = Now;
}
