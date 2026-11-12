#include "InitialLevelStateExporterSubsystem.h"

#include "Dom/JsonObject.h"
#include "EngineUtils.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "HAL/FileManager.h"
#include "Misc/DateTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

namespace InitialLevelStateExporter
{
    const FName AiTag(TEXT("AI"));
    const FName PressurePlateTag(TEXT("PressurePlate"));
    const FName ObstacleTag(TEXT("Obstacle"));
    const FName IgnoreTag(TEXT("IgnoreInitialState"));
    const FName DefaultPuzzleId(TEXT("DefaultPuzzle"));

    TSharedRef<FJsonObject> VectorToJson(const FVector& Vector)
    {
        TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
        Json->SetNumberField(TEXT("x"), Vector.X);
        Json->SetNumberField(TEXT("y"), Vector.Y);
        Json->SetNumberField(TEXT("z"), Vector.Z);
        return Json;
    }

    TSharedRef<FJsonObject> RotatorToJson(const FRotator& Rotator)
    {
        TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
        Json->SetNumberField(TEXT("pitch"), Rotator.Pitch);
        Json->SetNumberField(TEXT("yaw"), Rotator.Yaw);
        Json->SetNumberField(TEXT("roll"), Rotator.Roll);
        return Json;
    }

    FString RoleToString(const EPuzzleEntityRole Role)
    {
        switch (Role)
        {
        case EPuzzleEntityRole::Agent: return TEXT("agent");
        case EPuzzleEntityRole::PressurePlate: return TEXT("pressure_plate");
        case EPuzzleEntityRole::Door: return TEXT("door");
        case EPuzzleEntityRole::Obstacle: return TEXT("obstacle");
        case EPuzzleEntityRole::Goal: return TEXT("goal");
        default: return TEXT("interactable");
        }
    }

    FString StableId(const AActor& Actor, const UPuzzleContextComponent* Context)
    {
        return Context && !Context->EntityId.IsNone()
            ? Context->EntityId.ToString()
            : Actor.GetName();
    }

    TSharedRef<FJsonObject> ActorToJson(
        const AActor& Actor,
        const FString& Role,
        const UPuzzleContextComponent* Context,
        const bool bIncludeBounds)
    {
        TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
        Json->SetStringField(TEXT("id"), StableId(Actor, Context));
        Json->SetStringField(TEXT("role"), Role);
        Json->SetObjectField(TEXT("position"), VectorToJson(Actor.GetActorLocation()));
        Json->SetObjectField(TEXT("rotation"), RotatorToJson(Actor.GetActorRotation()));

        TArray<TSharedPtr<FJsonValue>> Affordances;
        if (Context)
        {
            for (const FName Affordance : Context->Affordances)
            {
                Affordances.Add(MakeShared<FJsonValueString>(Affordance.ToString()));
            }
        }
        Json->SetArrayField(TEXT("affordances"), Affordances);

        if (bIncludeBounds)
        {
            FVector Origin;
            FVector Extent;
            Actor.GetActorBounds(false, Origin, Extent, true);
            TSharedRef<FJsonObject> Bounds = MakeShared<FJsonObject>();
            Bounds->SetObjectField(TEXT("origin"), VectorToJson(Origin));
            Bounds->SetObjectField(TEXT("extent"), VectorToJson(Extent));
            Json->SetObjectField(TEXT("bounds"), Bounds);
        }
        return Json;
    }

    EPuzzleEntityRole LegacyRole(const AActor& Actor)
    {
        if (Actor.ActorHasTag(AiTag)) return EPuzzleEntityRole::Agent;
        if (Actor.ActorHasTag(PressurePlateTag)) return EPuzzleEntityRole::PressurePlate;
        return EPuzzleEntityRole::Obstacle;
    }

    bool IsLegacyRelevant(const AActor& Actor)
    {
        return Actor.ActorHasTag(AiTag)
            || Actor.ActorHasTag(PressurePlateTag)
            || Actor.ActorHasTag(ObstacleTag);
    }
}

bool UInitialLevelStateExporterSubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
    const UWorld* World = Cast<UWorld>(Outer);
    return World
        && (World->WorldType == EWorldType::Game || World->WorldType == EWorldType::PIE)
        && Super::ShouldCreateSubsystem(Outer);
}

void UInitialLevelStateExporterSubsystem::OnWorldBeginPlay(UWorld& InWorld)
{
    Super::OnWorldBeginPlay(InWorld);
    for (TActorIterator<APuzzleContextVolume> It(&InWorld); It; ++It)
        if (It->bAutomaticObservation)
        {
            // Automatic observation learns rooms on entry; a full-map prior would bypass that boundary.
            InitialStateJson.Reset();
            UE_LOG(LogTemp, Display, TEXT("Initial full-map export skipped: automatic companion-volume observation is active."));
            return;
        }
    ExportInitialState(InWorld);
}

void UInitialLevelStateExporterSubsystem::ExportInitialState(UWorld& World)
{
    using namespace InitialLevelStateExporter;

    TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
    Root->SetNumberField(TEXT("schema_version"), 2);
    Root->SetStringField(TEXT("snapshot_type"), TEXT("initial_only"));
    Root->SetStringField(TEXT("representation"), TEXT("task_relevant_scene_subgraphs"));
    Root->SetStringField(TEXT("generated_at_utc"), FDateTime::UtcNow().ToIso8601());
    Root->SetStringField(TEXT("map"), World.GetMapName());
    Root->SetStringField(TEXT("coordinate_system"), TEXT("Unreal world coordinates, centimeters"));

    APawn* PlayerPawn = nullptr;
    if (const APlayerController* PlayerController = World.GetFirstPlayerController())
    {
        PlayerPawn = PlayerController->GetPawn();
    }
    if (PlayerPawn)
    {
        Root->SetField(
            TEXT("player"),
            MakeShared<FJsonValueObject>(ActorToJson(*PlayerPawn, TEXT("player"), nullptr, false)));
    }
    else
    {
        Root->SetField(TEXT("player"), MakeShared<FJsonValueNull>());
    }

    struct FPuzzleGraph
    {
        TArray<TSharedPtr<FJsonValue>> Entities;
        TArray<TSharedPtr<FJsonValue>> Relations;
        TSet<const AActor*> IncludedActors;
        TSet<FString> IncludedRelations;
    };
    TMap<FName, FPuzzleGraph> Graphs;

    const auto AddRelation = [](FPuzzleGraph& Graph, const AActor& Subject, const FName Predicate, const AActor& Object)
    {
        if (Predicate.IsNone())
        {
            return;
        }
        const UPuzzleContextComponent* SubjectContext = Subject.FindComponentByClass<UPuzzleContextComponent>();
        const UPuzzleContextComponent* ObjectContext = Object.FindComponentByClass<UPuzzleContextComponent>();
        TSharedRef<FJsonObject> Edge = MakeShared<FJsonObject>();
        Edge->SetStringField(TEXT("subject"), StableId(Subject, SubjectContext));
        Edge->SetStringField(TEXT("predicate"), Predicate.ToString());
        Edge->SetStringField(TEXT("object"), StableId(Object, ObjectContext));
        FString Key;
        FJsonSerializer::Serialize(Edge, TJsonWriterFactory<>::Create(&Key));
        if (!Graph.IncludedRelations.Contains(Key))
        {
            Graph.IncludedRelations.Add(Key);
            Graph.Relations.Add(MakeShared<FJsonValueObject>(Edge));
        }
    };

    const auto AddEntity = [&AddRelation](FPuzzleGraph& Graph, const AActor& Actor)
    {
        // Overlapping volumes with the same PuzzleId form one subgraph.
        if (Graph.IncludedActors.Contains(&Actor)) return;
        Graph.IncludedActors.Add(&Actor);
        const UPuzzleContextComponent* Context = Actor.FindComponentByClass<UPuzzleContextComponent>();
        const EPuzzleEntityRole Role = Context
            ? Context->Role
            : (IsLegacyRelevant(Actor) ? LegacyRole(Actor) : EPuzzleEntityRole::Interactable);
        const bool bIncludeBounds = Context ? Context->bIncludeBounds : Role != EPuzzleEntityRole::Agent;
        Graph.Entities.Add(MakeShared<FJsonValueObject>(
            ActorToJson(Actor, RoleToString(Role), Context, bIncludeBounds)));

        if (Context)
        {
            for (const FPuzzleEntityRelation& Relation : Context->Relations)
            {
                if (IsValid(Relation.Target))
                {
                    AddRelation(Graph, Actor, Relation.Predicate, *Relation.Target);
                }
            }
        }
    };

    TArray<APuzzleContextVolume*> Volumes;
    for (TActorIterator<APuzzleContextVolume> It(&World); It; ++It)
    {
        if (IsValid(*It))
        {
            Volumes.Add(*It);
        }
    }

    if (Volumes.Num() > 0)
    {
        for (const APuzzleContextVolume* Volume : Volumes)
        {
            const FName RegionId = Volume->PuzzleId.IsNone() ? DefaultPuzzleId : Volume->PuzzleId;
            FPuzzleGraph& Graph = Graphs.FindOrAdd(RegionId);

            for (TActorIterator<AActor> It(&World); It; ++It)
            {
                const AActor* Actor = *It;
                if (!IsValid(Actor) || Actor == PlayerPawn || Actor == Volume
                    || Actor->ActorHasTag(IgnoreTag) || Volume->IgnoredActors.Contains(Actor)
                    || !Volume->ContainsActor(*Actor))
                {
                    continue;
                }

                const bool bHasContext = Actor->FindComponentByClass<UPuzzleContextComponent>() != nullptr;
                const bool bLegacyRelevant = Volume->bAcceptLegacyTags && IsLegacyRelevant(*Actor);
                if (bHasContext || bLegacyRelevant || Volume->MatchesAutoIncludeClass(*Actor))
                {
                    AddEntity(Graph, *Actor);
                }
            }

            for (const FPuzzleVolumeRelation& Relation : Volume->Relations)
            {
                if (IsValid(Relation.Subject) && IsValid(Relation.Object))
                {
                    AddRelation(Graph, *Relation.Subject, Relation.Predicate, *Relation.Object);
                }
            }
        }
    }
    else
    {
        // Migration fallback: projects without a volume keep component/tag grouping.
        for (TActorIterator<AActor> It(&World); It; ++It)
        {
            const AActor* Actor = *It;
            if (!IsValid(Actor) || Actor == PlayerPawn || Actor->ActorHasTag(IgnoreTag))
            {
                continue;
            }
            const UPuzzleContextComponent* Context = Actor->FindComponentByClass<UPuzzleContextComponent>();
            if (!Context && !IsLegacyRelevant(*Actor))
            {
                continue;
            }
            const FName RegionId = Context && !Context->PuzzleId.IsNone()
                ? Context->PuzzleId
                : DefaultPuzzleId;
            AddEntity(Graphs.FindOrAdd(RegionId), *Actor);
        }
    }

    TArray<FName> SortedPuzzleIds;
    Graphs.GetKeys(SortedPuzzleIds);
    SortedPuzzleIds.Sort(FNameLexicalLess());

    TArray<TSharedPtr<FJsonValue>> Puzzles;
    for (const FName RegionId : SortedPuzzleIds)
    {
        FPuzzleGraph& Graph = Graphs.FindChecked(RegionId);
        TSharedRef<FJsonObject> Puzzle = MakeShared<FJsonObject>();
        Puzzle->SetStringField(TEXT("id"), RegionId.ToString());
        Puzzle->SetArrayField(TEXT("entities"), MoveTemp(Graph.Entities));
        Puzzle->SetArrayField(TEXT("relations"), MoveTemp(Graph.Relations));
        Puzzles.Add(MakeShared<FJsonValueObject>(Puzzle));
    }
    Root->SetArrayField(TEXT("puzzles"), Puzzles);

    const TArray<FString> ActionNames = {
        TEXT("move_to"), TEXT("follow_player"), TEXT("hold_position"),
        TEXT("hold_switch"), TEXT("interact"), TEXT("cancel_action"), TEXT("wait")
    };
    TArray<TSharedPtr<FJsonValue>> AvailableActions;
    for (const FString& ActionName : ActionNames)
    {
        AvailableActions.Add(MakeShared<FJsonValueString>(ActionName));
    }
    Root->SetArrayField(TEXT("available_actions"), AvailableActions);

    FString JsonText;
    const TSharedRef<TJsonWriter<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>> Writer =
        TJsonWriterFactory<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>::Create(&JsonText);
    if (!FJsonSerializer::Serialize(Root, Writer))
    {
        UE_LOG(LogTemp, Error, TEXT("Failed to serialize the initial puzzle scene graph."));
        return;
    }

    InitialStateJson = JsonText;
    const FString OutputDirectory = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI"));
    IFileManager::Get().MakeDirectory(*OutputDirectory, true);
    const FString OutputPath = FPaths::Combine(OutputDirectory, TEXT("InitialGameState.json"));
    if (FFileHelper::SaveStringToFile(JsonText, *OutputPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
    {
        UE_LOG(LogTemp, Display, TEXT("Initial puzzle scene graph written to %s"), *OutputPath);
    }
    else
    {
        UE_LOG(LogTemp, Error, TEXT("Failed to write initial puzzle scene graph to %s"), *OutputPath);
    }
}
