#include "AdvancedPuzzleDefinitionExporterSubsystem.h"

#include "AdvancedPuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "Dom/JsonObject.h"
#include "EngineUtils.h"
#include "HAL/FileManager.h"
#include "Misc/DateTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

namespace AdvancedPuzzleExporter
{
    TSharedRef<FJsonValue> ValueToJson(const FPuzzleValue& Value)
    {
        switch (Value.Type)
        {
        case EPuzzleValueType::Boolean: return MakeShared<FJsonValueBoolean>(Value.BoolValue);
        case EPuzzleValueType::Number: return MakeShared<FJsonValueNumber>(Value.NumberValue);
        case EPuzzleValueType::Text: return MakeShared<FJsonValueString>(Value.TextValue);
        default: return MakeShared<FJsonValueNull>();
        }
    }

    FString ComparisonName(EPuzzleComparison Comparison)
    {
        switch (Comparison)
        {
        case EPuzzleComparison::Equal: return TEXT("equals");
        case EPuzzleComparison::NotEqual: return TEXT("not_equals");
        case EPuzzleComparison::Greater: return TEXT("greater");
        case EPuzzleComparison::GreaterOrEqual: return TEXT("greater_or_equal");
        case EPuzzleComparison::Less: return TEXT("less");
        case EPuzzleComparison::LessOrEqual: return TEXT("less_or_equal");
        default: return TEXT("equals");
        }
    }

    FString ActivationName(EPuzzleActivationMode Mode)
    {
        switch (Mode)
        {
        case EPuzzleActivationMode::WhileActive: return TEXT("while_active");
        case EPuzzleActivationMode::Toggle: return TEXT("toggle");
        case EPuzzleActivationMode::OneShot: return TEXT("one_shot");
        default: return TEXT("while_active");
        }
    }

    FString ActorId(const AActor* Actor)
    {
        if (!Actor) return FString();
        if (const UAdvancedPuzzleContextComponent* Context =
            Actor->FindComponentByClass<UAdvancedPuzzleContextComponent>())
        {
            return Context->GetStableEntityId().ToString();
        }
        return Actor->GetName();
    }

    TSharedRef<FJsonObject> ConditionToJson(const FPuzzleCondition& Condition, const AActor* Owner)
    {
        TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
        Json->SetStringField(TEXT("source"), ActorId(Condition.Source ? Condition.Source.Get() : Owner));
        Json->SetStringField(TEXT("property"), Condition.StateKey.ToString());
        Json->SetStringField(TEXT("operator"), ComparisonName(Condition.Comparison));
        Json->SetField(TEXT("value"), ValueToJson(Condition.ExpectedValue));
        return Json;
    }
}

bool UAdvancedPuzzleDefinitionExporterSubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
    const UWorld* World = Cast<UWorld>(Outer);
    return World && (World->WorldType == EWorldType::Game || World->WorldType == EWorldType::PIE)
        && Super::ShouldCreateSubsystem(Outer);
}

void UAdvancedPuzzleDefinitionExporterSubsystem::OnWorldBeginPlay(UWorld& InWorld)
{
    Super::OnWorldBeginPlay(InWorld);
    for (TActorIterator<APuzzleContextVolume> It(&InWorld); It; ++It)
        if (It->bAutomaticObservation)
        {
            UE_LOG(LogTemp, Display, TEXT("Automatic full-map puzzle definition export skipped: companion-volume observation is active."));
            return;
        }
    ExportPuzzleDefinition();
}

bool UAdvancedPuzzleDefinitionExporterSubsystem::ExportPuzzleDefinition()
{
    using namespace AdvancedPuzzleExporter;
    UWorld* World = GetWorld();
    if (!World) return false;

    TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
    Root->SetNumberField(TEXT("schema_version"), 1);
    Root->SetStringField(TEXT("representation"), TEXT("causal_puzzle_definition"));
    Root->SetStringField(TEXT("generated_at_utc"), FDateTime::UtcNow().ToIso8601());
    Root->SetStringField(TEXT("map"), World->GetMapName());

    TMap<FName, TArray<TSharedPtr<FJsonValue>>> PuzzleEntities;
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        AActor* Actor = *It;
        const UAdvancedPuzzleContextComponent* Context = IsValid(Actor)
            ? Actor->FindComponentByClass<UAdvancedPuzzleContextComponent>() : nullptr;
        if (!Context) continue;

        TSharedRef<FJsonObject> Entity = MakeShared<FJsonObject>();
        Entity->SetStringField(TEXT("id"), Context->GetStableEntityId().ToString());
        Entity->SetStringField(TEXT("kind"), Context->EntityKind.ToString());
        TSharedRef<FJsonObject> State = MakeShared<FJsonObject>();
        for (const FPuzzleStateEntry& Entry : Context->InitialState)
        {
            if (!Entry.Key.IsNone()) State->SetField(Entry.Key.ToString(), ValueToJson(Entry.Value));
        }
        Entity->SetObjectField(TEXT("initial_state"), State);

        TArray<TSharedPtr<FJsonValue>> Interactions;
        for (const FPuzzleInteractionDefinition& Interaction : Context->Interactions)
        {
            TSharedRef<FJsonObject> Item = MakeShared<FJsonObject>();
            Item->SetStringField(TEXT("action"), Interaction.Action.ToString());
            Item->SetStringField(TEXT("activation_mode"), ActivationName(Interaction.ActivationMode));
            Item->SetNumberField(TEXT("required_actors"), Interaction.RequiredActors);
            TArray<TSharedPtr<FJsonValue>> Preconditions;
            for (const FPuzzleCondition& Condition : Interaction.Preconditions)
                Preconditions.Add(MakeShared<FJsonValueObject>(ConditionToJson(Condition, Actor)));
            Item->SetArrayField(TEXT("preconditions"), Preconditions);
            TArray<TSharedPtr<FJsonValue>> Effects;
            for (const FPuzzleEffectDefinition& Effect : Interaction.Effects)
            {
                TSharedRef<FJsonObject> EffectJson = MakeShared<FJsonObject>();
                EffectJson->SetStringField(TEXT("target"), ActorId(Effect.Target));
                EffectJson->SetStringField(TEXT("property"), Effect.StateKey.ToString());
                EffectJson->SetField(TEXT("value"), ValueToJson(Effect.Value));
                Effects.Add(MakeShared<FJsonValueObject>(EffectJson));
            }
            Item->SetArrayField(TEXT("effects"), Effects);
            Interactions.Add(MakeShared<FJsonValueObject>(Item));
        }
        Entity->SetArrayField(TEXT("interactions"), Interactions);

        TArray<TSharedPtr<FJsonValue>> Objectives;
        for (const FPuzzleObjectiveDefinition& Objective : Context->Objectives)
        {
            TSharedRef<FJsonObject> Item = MakeShared<FJsonObject>();
            Item->SetStringField(TEXT("id"), Objective.ObjectiveId.ToString());
            Item->SetStringField(TEXT("description"), Objective.Description.ToString());
            TArray<TSharedPtr<FJsonValue>> Conditions;
            for (const FPuzzleCondition& Condition : Objective.SuccessConditions)
                Conditions.Add(MakeShared<FJsonValueObject>(ConditionToJson(Condition, Actor)));
            Item->SetArrayField(TEXT("success_conditions"), Conditions);
            Objectives.Add(MakeShared<FJsonValueObject>(Item));
        }
        Entity->SetArrayField(TEXT("objectives"), Objectives);
        PuzzleEntities.FindOrAdd(Context->PuzzleId).Add(MakeShared<FJsonValueObject>(Entity));
    }

    TArray<TSharedPtr<FJsonValue>> Puzzles;
    TArray<FName> PuzzleIds;
    PuzzleEntities.GetKeys(PuzzleIds);
    PuzzleIds.Sort(FNameLexicalLess());
    for (const FName PuzzleId : PuzzleIds)
    {
        TSharedRef<FJsonObject> Puzzle = MakeShared<FJsonObject>();
        Puzzle->SetStringField(TEXT("id"), PuzzleId.ToString());
        Puzzle->SetArrayField(TEXT("entities"), PuzzleEntities.FindChecked(PuzzleId));
        Puzzles.Add(MakeShared<FJsonValueObject>(Puzzle));
    }
    Root->SetArrayField(TEXT("puzzles"), Puzzles);

    FString Text;
    const TSharedRef<TJsonWriter<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>> Writer =
        TJsonWriterFactory<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>::Create(&Text);
    if (!FJsonSerializer::Serialize(Root, Writer)) return false;
    const FString Directory = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI"));
    IFileManager::Get().MakeDirectory(*Directory, true);
    return FFileHelper::SaveStringToFile(Text,
        *FPaths::Combine(Directory, TEXT("PuzzleDefinition.json")),
        FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
}
