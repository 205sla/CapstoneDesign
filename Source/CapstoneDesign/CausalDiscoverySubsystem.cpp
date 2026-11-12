#include "CausalDiscoverySubsystem.h"

#include "Components/PrimitiveComponent.h"
#include "Camera/PlayerCameraManager.h"
#include "Dom/JsonObject.h"
#include "EngineUtils.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/Controller.h"
#include "HAL/FileManager.h"
#include "Misc/DateTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/SecureHash.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationPolicy.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "TimerManager.h"
#include "UObject/UnrealType.h"

namespace CausalDiscovery
{
    const FName IgnoreTag(TEXT("IgnoreCausalDiscovery"));
    constexpr double LocationThresholdCm = 5.0;
    constexpr double RotationThresholdDegrees = 2.0;
    constexpr double FloatThreshold = 0.01;

    // Length-prefix each field so actor/property strings cannot collide via delimiters.
    FString Key(const TArray<FString>& Parts)
    {
        FString Result;
        for (const FString& Part : Parts)
        {
            Result += FString::FromInt(Part.Len()) + TEXT(":") + Part;
        }
        return Result;
    }

    TArray<TSharedPtr<FJsonValue>> Strings(const TArray<FString>& Values)
    {
        TArray<TSharedPtr<FJsonValue>> Result;
        for (const FString& Value : Values) Result.Add(MakeShared<FJsonValueString>(Value));
        return Result;
    }

    bool IsSignificant(const FString& Property, const FString& Before, const FString& After, bool bFloating)
    {
        if (Before == After) return false;
        if (Property.StartsWith(TEXT("actor.")) || Property.StartsWith(TEXT("component.")))
        {
            if (Property.EndsWith(TEXT(".location")) || Property.EndsWith(TEXT(".rotation"))
                || Property.EndsWith(TEXT(".bounds_origin")) || Property.EndsWith(TEXT(".bounds_extent"))
                || Property.EndsWith(TEXT(".scale")))
            {
                TArray<FString> A, B;
                Before.ParseIntoArray(A, TEXT(","));
                After.ParseIntoArray(B, TEXT(","));
                if (A.Num() != 3 || B.Num() != 3) return true;
                const FVector V1(FCString::Atod(*A[0]), FCString::Atod(*A[1]), FCString::Atod(*A[2]));
                const FVector V2(FCString::Atod(*B[0]), FCString::Atod(*B[1]), FCString::Atod(*B[2]));
                if (Property.EndsWith(TEXT(".location")) || Property.EndsWith(TEXT(".bounds_origin")))
                    return FVector::Distance(V1, V2) > LocationThresholdCm;
                if (Property.EndsWith(TEXT(".bounds_extent"))) return FVector::Distance(V1, V2) > 0.1;
                if (Property.EndsWith(TEXT(".scale"))) return FVector::Distance(V1, V2) > FloatThreshold;
                const FQuat Q1 = FRotator(V1.X, V1.Y, V1.Z).Quaternion();
                const FQuat Q2 = FRotator(V2.X, V2.Y, V2.Z).Quaternion();
                return FMath::RadiansToDegrees(Q1.AngularDistance(Q2)) > RotationThresholdDegrees;
            }
        }
        if (bFloating) return FMath::Abs(FCString::Atod(*After) - FCString::Atod(*Before)) > FloatThreshold;
        return true;
    }

    FString JsonString(const TSharedRef<FJsonObject>& Root)
    {
        FString Result;
        const TSharedRef<TJsonWriter<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>> Writer =
            TJsonWriterFactory<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>::Create(&Result);
        FJsonSerializer::Serialize(Root, Writer);
        return Result;
    }

    FString BoolText(const bool Value)
    {
        return Value ? TEXT("true") : TEXT("false");
    }

    FString VectorText(const FVector& Value)
    {
        return FString::Printf(TEXT("%.3f,%.3f,%.3f"), Value.X, Value.Y, Value.Z);
    }

    FString RotatorText(const FRotator& Value)
    {
        return FString::Printf(TEXT("%.3f,%.3f,%.3f"), Value.Pitch, Value.Yaw, Value.Roll);
    }

    bool IsSupportedScalarProperty(const FProperty& Property)
    {
        return Property.IsA<FBoolProperty>()
            || Property.IsA<FNumericProperty>()
            || Property.IsA<FEnumProperty>()
            || Property.IsA<FNameProperty>()
            || Property.IsA<FStrProperty>();
    }

    bool ShouldObserveProperty(const FProperty& Property)
    {
        const EPropertyFlags Rejected = CPF_Transient | CPF_Deprecated | CPF_EditorOnly;
        const UStruct* Owner = Property.GetOwnerStruct();
        // Keep project/BP gameplay fields, not inherited Engine networking/rendering settings.
        const bool bGameplayField = Owner && (Owner->GetOutermost()->GetName().StartsWith(TEXT("/Game/"))
            || Owner->GetOutermost()->GetName() == TEXT("/Script/CapstoneDesign"));
        return !Property.HasAnyPropertyFlags(Rejected)
            && Property.HasAnyPropertyFlags(CPF_BlueprintVisible)
            && (bGameplayField || Property.GetFName() == TEXT("bHidden"))
            && IsSupportedScalarProperty(Property);
    }

    FString PropertyText(const FProperty& Property, const void* Container)
    {
        FString Result;
        const void* Value = Property.ContainerPtrToValuePtr<void>(Container);
        Property.ExportTextItem_Direct(Result, Value, nullptr, nullptr, PPF_None);
        return Result;
    }

    bool IsObservableActor(const AActor& Actor, const APuzzleContextVolume& Volume)
    {
        const auto* Context = Actor.FindComponentByClass<UPuzzleContextComponent>();
        return &Actor != &Volume
            && !Actor.IsA<APawn>()
            && !Actor.IsA<AController>()
            && !Actor.IsA<APlayerCameraManager>()
            && !Actor.IsA<APuzzleContextVolume>()
            && !Actor.ActorHasTag(IgnoreTag)
            && !Volume.IgnoredActors.Contains(&Actor)
            && (!Context || Context->PuzzleId.IsNone() || Context->PuzzleId == TEXT("DefaultPuzzle")
                || Context->PuzzleId == Volume.PuzzleId)
            && (Actor.FindComponentByClass<UPuzzleContextComponent>()
                || Volume.MatchesAutoIncludeClass(Actor) || Volume.AdditionalActors.Contains(&Actor))
            && Volume.ContainsActor(Actor);
    }
}

bool UCausalDiscoverySubsystem::IsActorObservable(const AActor& Actor, const APuzzleContextVolume& Volume)
{
    return CausalDiscovery::IsObservableActor(Actor, Volume);
}

bool UCausalDiscoverySubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
    const UWorld* World = Cast<UWorld>(Outer);
    return World
        && (World->WorldType == EWorldType::Game || World->WorldType == EWorldType::PIE)
        && Super::ShouldCreateSubsystem(Outer);
}

bool UCausalDiscoverySubsystem::BeginIntervention(
    AActor* SourceActor,
    const FName ActionName,
    const float ObservationWindowSeconds)
{
    if (GetWorld())
        if (auto* Timeline = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>())
            Timeline->RecordAction(SourceActor, ActionName, nullptr, TEXT("legacy_bp_notification"));
    return StartObservation(SourceActor, ActionName, ObservationWindowSeconds, false);
}

bool UCausalDiscoverySubsystem::BeginControlObservation(AActor* SourceActor, FName ComparedActionName, float Seconds)
{
    return StartObservation(SourceActor, ComparedActionName, Seconds, true);
}

void UCausalDiscoverySubsystem::Deinitialize()
{
    CancelActiveIntervention();
    Super::Deinitialize();
}

bool UCausalDiscoverySubsystem::StartObservation(AActor* SourceActor, FName ActionName, float Seconds, bool bControl)
{
    if (ControlledExperimentOwner.IsValid())
    {
        bUnexpectedExperimentAction = true;
        return false;
    }
    UWorld* World = GetWorld();
    if (!World || !IsValid(SourceActor) || SourceActor->GetWorld() != World
        || ActionName.IsNone() || !FMath::IsFinite(Seconds) || Seconds <= 0.0f)
    {
        UE_LOG(LogTemp, Warning, TEXT("Causal observation rejected: invalid source/action/window."));
        return false;
    }
    if (bInterventionActive)
    {
        // BP gameplay continues after a rejected call, so the current trial is no longer isolated.
        bActiveContaminated = true;
        UE_LOG(LogTemp, Warning, TEXT("Overlapping observation rejected; active trial excluded from aggregation."));
        return false;
    }

    TArray<APuzzleContextVolume*> Scopes;
    for (TActorIterator<APuzzleContextVolume> It(World); It; ++It)
        if (IsValid(*It) && CausalDiscovery::IsObservableActor(*SourceActor, **It)) Scopes.Add(*It);
    Scopes.Sort([](const APuzzleContextVolume& A, const APuzzleContextVolume& B) { return A.GetPathName() < B.GetPathName(); });
    if (Scopes.IsEmpty())
    {
        UE_LOG(LogTemp, Warning, TEXT("Causal observation rejected: source is excluded or outside PuzzleContextVolume."));
        return false;
    }
    const APuzzleContextVolume& Scope = *Scopes[0];
    BeforeSnapshot.Reset();
    ActiveActors.Reset();
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        if (!IsValid(*It) || !CausalDiscovery::IsObservableActor(**It, Scope)) continue;
        FActorSnapshot Snapshot = CaptureActor(**It);
        if (BeforeSnapshot.Contains(Snapshot.Id))
        {
            UE_LOG(LogTemp, Error, TEXT("Duplicate causal actor ID '%s'; observation rejected."), *Snapshot.Id);
            BeforeSnapshot.Reset(); ActiveActors.Reset();
            return false;
        }
        ActiveActors.Add(Snapshot.Id, *It);
        BeforeSnapshot.Add(Snapshot.Id, Snapshot);
    }
    bInterventionActive = true;
    bActiveControl = bControl;
    bActiveContaminated = false;
    ActiveWindowSeconds = FMath::Max(0.05f, Seconds);
    ActiveSource = SourceActor;
    ActiveSourceId = StableActorId(*SourceActor);
    ActiveSourceName = SourceActor->GetActorNameOrLabel();
    ActiveAction = ActionName.ToString();
    ActiveStartedAtUtc = FDateTime::UtcNow();
    ActiveStartedGameSeconds = World->GetTimeSeconds();
    ActivePuzzleId = Scope.PuzzleId.IsNone() ? TEXT("DefaultPuzzle") : Scope.PuzzleId.ToString();
    ActiveScopeId = Scope.GetPathName();
    ActiveContextKey = BuildContextKey();
    TSharedRef<FJsonObject> Context = MakeShared<FJsonObject>();
    Context->SetStringField(TEXT("puzzle_id"), ActivePuzzleId);
    Context->SetStringField(TEXT("scope_id"), ActiveScopeId);
    Context->SetStringField(TEXT("source_id"), ActiveSourceId);
    Context->SetStringField(TEXT("compared_action"), ActiveAction);
    Context->SetNumberField(TEXT("observation_window_seconds"), ActiveWindowSeconds);
    Context->SetObjectField(TEXT("before_state"), SnapshotToJson(BeforeSnapshot));
    Contexts.Add(ActiveContextKey, Context);
    World->GetTimerManager().SetTimer(
        CompletionTimer,
        [WeakThis = TWeakObjectPtr<UCausalDiscoverySubsystem>(this)]()
        {
            if (UCausalDiscoverySubsystem* StrongThis = WeakThis.Get())
            {
                StrongThis->CompleteActiveIntervention();
            }
        },
        ActiveWindowSeconds,
        false);

    UE_LOG(LogTemp, Display, TEXT("Causal intervention started: %s / %s (%d observed actors)"),
        *ActiveSourceId, *ActiveAction, BeforeSnapshot.Num());
    return true;
}

bool UCausalDiscoverySubsystem::CompleteActiveIntervention()
{
    UWorld* World = GetWorld();
    AActor* SourceActor = ActiveSource.Get();
    if (!bInterventionActive || !World || !IsValid(SourceActor))
    {
        CancelActiveIntervention();
        return false;
    }

    World->GetTimerManager().ClearTimer(CompletionTimer);
    // Keep the start cohort fixed, even if an actor moved outside the volume.
    TMap<FString, FActorSnapshot> AfterSnapshot;
    bool bMissingActor = false;
    for (const auto& Pair : ActiveActors)
    {
        if (AActor* Actor = Pair.Value.Get()) AfterSnapshot.Add(Pair.Key, CaptureActor(*Actor));
        else bMissingActor = true;
    }
    const TArray<FObservedChange> Changes = DiffSnapshots(BeforeSnapshot, AfterSnapshot);
    FTrial Trial;
    Trial.Id = FString::Printf(TEXT("exp-%04d"), NextInterventionNumber++);
    Trial.ContextKey = ActiveContextKey;
    Trial.bControl = bActiveControl;
    const double Elapsed = World->GetTimeSeconds() - ActiveStartedGameSeconds;
    const bool bWindowComplete = Elapsed + 0.001 >= ActiveWindowSeconds;
    Trial.bValid = !bActiveContaminated && !bMissingActor && bWindowComplete;
    Trial.Changes = Changes;

    TSharedRef<FJsonObject> Record = MakeShared<FJsonObject>();
    Record->SetStringField(TEXT("id"), Trial.Id);
    Record->SetStringField(TEXT("context_id"), ActiveContextKey);
    Record->SetStringField(TEXT("trial_type"), bActiveControl ? TEXT("control") : TEXT("intervention"));
    Record->SetBoolField(TEXT("valid_for_aggregation"), Trial.bValid);
    TArray<FString> InvalidReasons;
    if (bActiveContaminated) InvalidReasons.Add(TEXT("overlapping_intervention"));
    if (bMissingActor) InvalidReasons.Add(TEXT("observed_actor_destroyed"));
    if (!bWindowComplete) InvalidReasons.Add(TEXT("observation_window_incomplete"));
    Record->SetArrayField(TEXT("invalid_reasons"), CausalDiscovery::Strings(InvalidReasons));
    Record->SetNumberField(TEXT("observation_window_seconds"), ActiveWindowSeconds);
    Record->SetNumberField(TEXT("elapsed_game_seconds"), Elapsed);
    Record->SetObjectField(TEXT("before_state"), SnapshotToJson(BeforeSnapshot));
    Record->SetStringField(TEXT("puzzle_id"), ActivePuzzleId);
    Record->SetStringField(TEXT("source_id"), ActiveSourceId);
    Record->SetStringField(TEXT("source_name"), ActiveSourceName);
    Record->SetStringField(TEXT("action"), ActiveAction);
    Record->SetStringField(TEXT("started_at_utc"), ActiveStartedAtUtc.ToIso8601());
    Record->SetStringField(TEXT("completed_at_utc"), FDateTime::UtcNow().ToIso8601());

    TArray<TSharedPtr<FJsonValue>> ChangeValues;
    for (const FObservedChange& Change : Changes)
    {
        TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
        Json->SetStringField(TEXT("target_id"), Change.ActorId);
        Json->SetStringField(TEXT("target_name"), Change.ActorName);
        Json->SetStringField(TEXT("property"), Change.Property);
        Json->SetStringField(TEXT("before"), Change.Before);
        Json->SetStringField(TEXT("after"), Change.After);
        ChangeValues.Add(MakeShared<FJsonValueObject>(Json));
    }
    Record->SetArrayField(TEXT("changes"), ChangeValues);
    InterventionRecords.Add(MakeShared<FJsonValueObject>(Record));

    Trials.Add(Trial);
    UpdateEvidence(Trial);
    RebuildAndWriteJson();

    UE_LOG(LogTemp, Display, TEXT("Causal intervention completed: %s / %s -> %d state changes"),
        *ActiveSourceId, *ActiveAction, Changes.Num());

    bInterventionActive = false;
    ActiveSource.Reset();
    BeforeSnapshot.Reset();
    ActiveActors.Reset();
    return true;
}

void UCausalDiscoverySubsystem::CancelActiveIntervention()
{
    if (UWorld* World = GetWorld())
    {
        World->GetTimerManager().ClearTimer(CompletionTimer);
    }
    bInterventionActive = false;
    ActiveSource.Reset();
    BeforeSnapshot.Reset();
    ActiveActors.Reset();
}

TSharedRef<FJsonObject> UCausalDiscoverySubsystem::SnapshotToJson(const TMap<FString, FActorSnapshot>& Snapshot) const
{
    TSharedRef<FJsonObject> Result = MakeShared<FJsonObject>();
    TArray<FString> Ids;
    Snapshot.GetKeys(Ids); Ids.Sort();
    for (const FString& Id : Ids)
    {
        const FActorSnapshot& Actor = Snapshot.FindChecked(Id);
        TSharedRef<FJsonObject> Entry = MakeShared<FJsonObject>();
        Entry->SetStringField(TEXT("name"), Actor.Name);
        Entry->SetStringField(TEXT("class"), Actor.ClassPath);
        TSharedRef<FJsonObject> State = MakeShared<FJsonObject>();
        TArray<FString> Properties;
        Actor.State.GetKeys(Properties); Properties.Sort();
        for (const FString& Property : Properties) State->SetStringField(Property, Actor.State.FindChecked(Property));
        Entry->SetObjectField(TEXT("state"), State);
        Result->SetObjectField(Id, Entry);
    }
    return Result;
}

FString UCausalDiscoverySubsystem::BuildContextKey() const
{
    // Exact matching is conservative: no unobserved/hidden state or tolerance equivalence is claimed.
    TArray<FString> Parts = { ActivePuzzleId, ActiveScopeId, ActiveSourceId, ActiveAction,
        FString::SanitizeFloat(ActiveWindowSeconds) };
    TArray<FString> Ids; BeforeSnapshot.GetKeys(Ids); Ids.Sort();
    for (const FString& Id : Ids)
    {
        const FActorSnapshot& Actor = BeforeSnapshot.FindChecked(Id);
        Parts.Add(Id); Parts.Add(Actor.ClassPath);
        TArray<FString> Properties; Actor.State.GetKeys(Properties); Properties.Sort();
        for (const FString& Property : Properties) { Parts.Add(Property); Parts.Add(Actor.State.FindChecked(Property)); }
    }
    return TEXT("context-") + FMD5::HashAnsiString(*CausalDiscovery::Key(Parts));
}

UCausalDiscoverySubsystem::FActorSnapshot UCausalDiscoverySubsystem::CaptureActor(const AActor& Actor, bool bAutomatic,
    FPropertySelectionCache* AutomaticProperties) const
{
    using namespace CausalDiscovery;
    FPropertySelectionCache LocalProperties;
    FPropertySelectionCache& Properties = bAutomatic && AutomaticProperties ? *AutomaticProperties : LocalProperties;
    const auto SelectedProperties = [&](const UClass* Class) -> const TArray<const FProperty*>&
    {
        if (const auto* Found = Properties.Find(Class)) return *Found;
        TArray<const FProperty*> Selected;
        for (TFieldIterator<FProperty> It(Class, EFieldIterationFlags::IncludeSuper); It; ++It)
            if (bAutomatic ? PuzzleObservationPolicy::IsAutomaticProperty(**It) : ShouldObserveProperty(**It))
                Selected.Add(*It);
        return Properties.Add(Class, MoveTemp(Selected));
    };

    FActorSnapshot Result;
    Result.Id = StableActorId(Actor);
    Result.Name = Actor.GetActorNameOrLabel();
    Result.ClassPath = Actor.GetClass()->GetPathName();
    Result.State.Add(TEXT("actor.location"), VectorText(Actor.GetActorLocation()));
    Result.State.Add(TEXT("actor.rotation"), RotatorText(Actor.GetActorRotation()));
    Result.State.Add(TEXT("actor.scale"), VectorText(Actor.GetActorScale3D()));
    Result.State.Add(TEXT("actor.hidden"), BoolText(Actor.IsHidden()));
    Result.BooleanProperties.Add(TEXT("actor.hidden"));
    Result.State.Add(TEXT("actor.collision_enabled"), BoolText(Actor.GetActorEnableCollision()));
    Result.BooleanProperties.Add(TEXT("actor.collision_enabled"));

    TInlineComponentArray<UPrimitiveComponent*> Components;
    Actor.GetComponents(Components);
    Components.Sort([](const UPrimitiveComponent& Left, const UPrimitiveComponent& Right)
    {
        return Left.GetName() < Right.GetName();
    });
    for (const UPrimitiveComponent* Component : Components)
    {
        if (!IsValid(Component) || (bAutomatic && Component->IsEditorOnly()))
        {
            continue;
        }
        const FString Prefix = TEXT("component.") + Component->GetName();
        Result.State.Add(Prefix + TEXT(".location"), VectorText(Component->GetComponentLocation()));
        Result.State.Add(Prefix + TEXT(".rotation"), RotatorText(Component->GetComponentRotation()));
        Result.State.Add(Prefix + TEXT(".scale"), VectorText(Component->GetComponentScale()));
        Result.State.Add(Prefix + TEXT(".bounds_origin"), VectorText(Component->Bounds.Origin));
        Result.State.Add(Prefix + TEXT(".bounds_extent"), VectorText(Component->Bounds.BoxExtent));
        Result.State.Add(Prefix + TEXT(".registered"), BoolText(Component->IsRegistered()));
        Result.State.Add(Prefix + TEXT(".active"), BoolText(Component->IsActive()));
        Result.BooleanProperties.Add(Prefix + TEXT(".registered"));
        Result.BooleanProperties.Add(Prefix + TEXT(".active"));
        Result.State.Add(Prefix + TEXT(".visible"), BoolText(Component->IsVisible()));
        Result.BooleanProperties.Add(Prefix + TEXT(".visible"));
        Result.State.Add(Prefix + TEXT(".collision"),
            StaticEnum<ECollisionEnabled::Type>()->GetNameStringByValue(static_cast<int64>(Component->GetCollisionEnabled())));
    }

    if (!(bAutomatic && Actor.IsA<APawn>()))
    {
        for (const FProperty* Property : SelectedProperties(Actor.GetClass()))
        {
            Result.State.Add(TEXT("property.") + Property->GetName(), PropertyText(*Property, &Actor));
            if (Property->IsA<FBoolProperty>()) Result.BooleanProperties.Add(TEXT("property.") + Property->GetName());
            if (const FNumericProperty* Numeric = CastField<FNumericProperty>(Property))
                if (Numeric->IsFloatingPoint()) Result.FloatingProperties.Add(TEXT("property.") + Property->GetName());
        }
    }
    TInlineComponentArray<UActorComponent*> GameplayComponents;
    Actor.GetComponents(GameplayComponents);
    for (const UActorComponent* Component : GameplayComponents)
    {
        if (!IsValid(Component) || Component->IsA<UPuzzleContextComponent>()
            || (bAutomatic && (Actor.IsA<APawn>() || Component->IsEditorOnly()))) continue;
        for (const FProperty* Property : SelectedProperties(Component->GetClass()))
        {
            if (Property->GetFName() == TEXT("bHidden")) continue;
            const FString Key = TEXT("component.") + Component->GetName() + TEXT(".property.") + Property->GetName();
            Result.State.Add(Key, PropertyText(*Property, Component));
            if (Property->IsA<FBoolProperty>()) Result.BooleanProperties.Add(Key);
            if (const auto* Number = CastField<FNumericProperty>(Property); Number && Number->IsFloatingPoint())
                Result.FloatingProperties.Add(Key);
        }
    }
    return Result;
}

TArray<UCausalDiscoverySubsystem::FObservedChange> UCausalDiscoverySubsystem::DiffActorSnapshots(
    const FString& Key, const FActorSnapshot& Before, const FActorSnapshot& After) const
{
    TArray<FObservedChange> Changes;
    for (const auto& State : Before.State)
    {
        const FString* AfterValue = After.State.Find(State.Key);
        if (AfterValue && CausalDiscovery::IsSignificant(State.Key, State.Value, *AfterValue,
            Before.FloatingProperties.Contains(State.Key)))
        {
            FObservedChange& Change = Changes.AddDefaulted_GetRef();
            Change.ActorId = Key;
            Change.ActorName = After.Name;
            Change.Property = State.Key;
            Change.Before = State.Value;
            Change.After = *AfterValue;
        }
    }
    Changes.Sort([](const FObservedChange& Left, const FObservedChange& Right) { return Left.Property < Right.Property; });
    return Changes;
}

TArray<UCausalDiscoverySubsystem::FObservedChange> UCausalDiscoverySubsystem::DiffSnapshots(
    const TMap<FString, FActorSnapshot>& Before,
    const TMap<FString, FActorSnapshot>& After) const
{
    TArray<FObservedChange> Changes;
    for (const TPair<FString, FActorSnapshot>& Pair : Before)
    {
        const FActorSnapshot* AfterActor = After.Find(Pair.Key);
        if (!AfterActor)
        {
            continue;
        }
        Changes.Append(DiffActorSnapshots(Pair.Key, Pair.Value, *AfterActor));
    }
    Changes.Sort([](const FObservedChange& Left, const FObservedChange& Right)
    {
        return Left.ActorId == Right.ActorId
            ? Left.Property < Right.Property
            : Left.ActorId < Right.ActorId;
    });
    return Changes;
}

void UCausalDiscoverySubsystem::UpdateEvidence(const FTrial& Trial)
{
    if (!Trial.bValid || Trial.bControl) return;
    for (const FObservedChange& Change : Trial.Changes)
    {
        if (Change.ActorId == ActiveSourceId)
        {
            continue;
        }
        const FString Key = CausalDiscovery::Key({ Trial.ContextKey, Change.ActorId,
            Change.Property, Change.Before, Change.After });
        FCausalEdgeEvidence& Evidence = EvidenceByKey.FindOrAdd(Key);
        Evidence.SourceId = ActiveSourceId;
        Evidence.SourceName = ActiveSourceName;
        Evidence.Action = ActiveAction;
        Evidence.TargetId = Change.ActorId;
        Evidence.TargetName = Change.ActorName;
        Evidence.Property = Change.Property;
        Evidence.Before = Change.Before;
        Evidence.After = Change.After;
        Evidence.ContextKey = Trial.ContextKey;
    }
}

void UCausalDiscoverySubsystem::RebuildAndWriteJson()
{
    using namespace CausalDiscovery;
    if (ArchiveSessionId.IsEmpty()) ArchiveSessionId = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);

    TSharedRef<FJsonObject> LogRoot = MakeShared<FJsonObject>();
    LogRoot->SetNumberField(TEXT("schema_version"), 2);
    LogRoot->SetStringField(TEXT("session_id"), ArchiveSessionId);
    LogRoot->SetStringField(TEXT("map"), GetWorld()->GetMapName());
    LogRoot->SetStringField(TEXT("record_type"), TEXT("intervention_observations"));
    LogRoot->SetStringField(TEXT("capture_policy"), TEXT("scoped_gameplay_entities_project_scalar_fields_v1"));
    LogRoot->SetArrayField(TEXT("interventions"), InterventionRecords);
    InterventionLogJson = JsonString(LogRoot);

    TArray<FString> Keys;
    EvidenceByKey.GetKeys(Keys);
    Keys.Sort();
    TArray<TSharedPtr<FJsonValue>> Edges;
    for (const FString& Key : Keys)
    {
        const FCausalEdgeEvidence& Evidence = EvidenceByKey.FindChecked(Key);
        TArray<FString> InterventionIds, ObservedIds, ControlIds, ControlObservedIds;
        for (const FTrial& Trial : Trials)
        {
            if (!Trial.bValid || Trial.ContextKey != Evidence.ContextKey) continue;
            (Trial.bControl ? ControlIds : InterventionIds).Add(Trial.Id);
            const bool bChanged = Trial.Changes.ContainsByPredicate([&Evidence](const FObservedChange& Change)
            {
                return Change.ActorId == Evidence.TargetId && Change.Property == Evidence.Property
                    && Change.Before == Evidence.Before && Change.After == Evidence.After;
            });
            if (bChanged) (Trial.bControl ? ControlObservedIds : ObservedIds).Add(Trial.Id);
        }

        TSharedRef<FJsonObject> Effect = MakeShared<FJsonObject>();
        Effect->SetStringField(TEXT("property"), Evidence.Property);
        Effect->SetStringField(TEXT("before"), Evidence.Before);
        Effect->SetStringField(TEXT("after"), Evidence.After);

        TSharedRef<FJsonObject> EvidenceJson = MakeShared<FJsonObject>();
        EvidenceJson->SetNumberField(TEXT("interventions"), InterventionIds.Num());
        EvidenceJson->SetNumberField(TEXT("observed_changes"), ObservedIds.Num());
        EvidenceJson->SetArrayField(TEXT("intervention_ids"), Strings(InterventionIds));
        EvidenceJson->SetArrayField(TEXT("observed_change_ids"), Strings(ObservedIds));
        EvidenceJson->SetNumberField(TEXT("controls"), ControlIds.Num());
        EvidenceJson->SetNumberField(TEXT("control_changes"), ControlObservedIds.Num());
        EvidenceJson->SetArrayField(TEXT("control_ids"), Strings(ControlIds));
        EvidenceJson->SetArrayField(TEXT("control_change_ids"), Strings(ControlObservedIds));
        EvidenceJson->SetStringField(TEXT("method"), TEXT("pre_post_state_diff"));

        TSharedRef<FJsonObject> Edge = MakeShared<FJsonObject>();
        Edge->SetStringField(TEXT("source_id"), Evidence.SourceId);
        Edge->SetStringField(TEXT("source_name"), Evidence.SourceName);
        Edge->SetStringField(TEXT("action"), Evidence.Action);
        Edge->SetStringField(TEXT("target_id"), Evidence.TargetId);
        Edge->SetStringField(TEXT("target_name"), Evidence.TargetName);
        Edge->SetStringField(TEXT("relation"), TEXT("causes_state_change_candidate"));
        Edge->SetObjectField(TEXT("effect"), Effect);
        Edge->SetStringField(TEXT("context_id"), Evidence.ContextKey);
        Edge->SetStringField(TEXT("status"), TEXT("candidate"));
        Edge->SetNumberField(TEXT("observed_change_rate"),
            static_cast<double>(ObservedIds.Num()) / FMath::Max(1, InterventionIds.Num()));
        if (ControlIds.IsEmpty()) Edge->SetField(TEXT("control_change_rate"), MakeShared<FJsonValueNull>());
        else Edge->SetNumberField(TEXT("control_change_rate"), static_cast<double>(ControlObservedIds.Num()) / ControlIds.Num());
        Edge->SetObjectField(TEXT("evidence"), EvidenceJson);
        Edges.Add(MakeShared<FJsonValueObject>(Edge));
    }

    TSharedRef<FJsonObject> GraphRoot = MakeShared<FJsonObject>();
    GraphRoot->SetNumberField(TEXT("schema_version"), 2);
    GraphRoot->SetStringField(TEXT("session_id"), ArchiveSessionId);
    GraphRoot->SetStringField(TEXT("map"), GetWorld()->GetMapName());
    GraphRoot->SetStringField(TEXT("representation"), TEXT("bounded_puzzle_causal_candidates"));
    GraphRoot->SetStringField(TEXT("capture_policy"), TEXT("scoped_gameplay_entities_project_scalar_fields_v1"));
    GraphRoot->SetStringField(TEXT("generated_at_utc"), FDateTime::UtcNow().ToIso8601());
    TSharedRef<FJsonObject> ContextJson = MakeShared<FJsonObject>();
    TArray<FString> ContextIds; Contexts.GetKeys(ContextIds); ContextIds.Sort();
    for (const FString& Id : ContextIds) ContextJson->SetObjectField(Id, Contexts.FindChecked(Id));
    GraphRoot->SetObjectField(TEXT("contexts"), ContextJson);
    GraphRoot->SetStringField(TEXT("context_matching"), TEXT("exact_observed_start_state_source_action_scope_window"));
    GraphRoot->SetStringField(TEXT("rate_meaning"), TEXT("empirical_frequency_not_causal_probability"));
    TSharedRef<FJsonObject> Thresholds = MakeShared<FJsonObject>();
    Thresholds->SetNumberField(TEXT("location_cm"), LocationThresholdCm);
    Thresholds->SetNumberField(TEXT("rotation_degrees"), RotationThresholdDegrees);
    Thresholds->SetNumberField(TEXT("floating_property"), FloatThreshold);
    GraphRoot->SetObjectField(TEXT("change_thresholds"), Thresholds);
    GraphRoot->SetStringField(TEXT("discovery_method"), TEXT("lightweight_intervention_based_state_diff"));
    GraphRoot->SetArrayField(TEXT("edges"), Edges);
    CausalGraphJson = JsonString(GraphRoot);

    if (!bWriteOutputFiles) return;

    if (ArchiveSessionId.IsEmpty()) ArchiveSessionId = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);
    const FString Archive = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI/LegacySessions"), ArchiveSessionId);
    IFileManager::Get().MakeDirectory(*Archive, true);
    const bool bArchivedLog = FFileHelper::SaveStringToFile(InterventionLogJson,
        *FPaths::Combine(Archive, TEXT("InterventionLog.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
    const bool bArchivedGraph = FFileHelper::SaveStringToFile(CausalGraphJson,
        *FPaths::Combine(Archive, TEXT("CausalGraph.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
    if (!bArchivedLog || !bArchivedGraph) UE_LOG(LogTemp, Error, TEXT("Causal archive write failed: %s"), *Archive);

    const FString Directory = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI"));
    IFileManager::Get().MakeDirectory(*Directory, true);
    const FString InterventionLogPath = FPaths::Combine(Directory, TEXT("InterventionLog.json"));
    const FString GraphPath = FPaths::Combine(Directory, TEXT("CausalGraph.json"));
    const bool bLogSaved = FFileHelper::SaveStringToFile(
        InterventionLogJson, *InterventionLogPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
    const bool bGraphSaved = FFileHelper::SaveStringToFile(
        CausalGraphJson, *GraphPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
    if (!bLogSaved || !bGraphSaved)
    {
        UE_LOG(LogTemp, Error, TEXT("Failed to write causal discovery JSON under %s"), *Directory);
    }
}

FString UCausalDiscoverySubsystem::StableActorId(const AActor& Actor) const
{
    const UPuzzleContextComponent* Context = Actor.FindComponentByClass<UPuzzleContextComponent>();
    return Context && !Context->EntityId.IsNone()
        ? Context->EntityId.ToString()
        : Actor.GetName();
}
