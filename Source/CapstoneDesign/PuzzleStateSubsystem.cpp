#include "PuzzleStateSubsystem.h"

#include "Dom/JsonObject.h"
#include "HAL/FileManager.h"
#include "Misc/DateTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "AdvancedPuzzleContextComponent.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

namespace
{
    TSharedRef<FJsonValue> PuzzleValueToJson(const FPuzzleValue& Value)
    {
        switch (Value.Type)
        {
        case EPuzzleValueType::Boolean: return MakeShared<FJsonValueBoolean>(Value.BoolValue);
        case EPuzzleValueType::Number: return MakeShared<FJsonValueNumber>(Value.NumberValue);
        case EPuzzleValueType::Text: return MakeShared<FJsonValueString>(Value.TextValue);
        default: return MakeShared<FJsonValueNull>();
        }
    }
}

bool UPuzzleStateSubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
    const UWorld* World = Cast<UWorld>(Outer);
    return World && (World->WorldType == EWorldType::Game || World->WorldType == EWorldType::PIE)
        && Super::ShouldCreateSubsystem(Outer);
}

void UPuzzleStateSubsystem::OnWorldBeginPlay(UWorld& InWorld)
{
    Super::OnWorldBeginPlay(InWorld);
    const FString Directory = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI"));
    IFileManager::Get().MakeDirectory(*Directory, true);
    EventLogPath = FPaths::Combine(Directory, TEXT("PuzzleEvents.jsonl"));
    FFileHelper::SaveStringToFile(FString(), *EventLogPath);
}

void UPuzzleStateSubsystem::PublishStateChange(const FPuzzleStateChange& Change)
{
    OnPuzzleStateChanged.Broadcast(Change);
    AppendEventLog(Change);
}

bool UPuzzleStateSubsystem::GetEntityState(
    const UObject* WorldContextObject, AActor* Entity, const FName StateKey, FPuzzleValue& OutValue)
{
    if (!WorldContextObject || !Entity) return false;
    const UAdvancedPuzzleContextComponent* Context = Entity->FindComponentByClass<UAdvancedPuzzleContextComponent>();
    return Context && Context->GetState(StateKey, OutValue);
}

void UPuzzleStateSubsystem::AppendEventLog(const FPuzzleStateChange& Change) const
{
    if (EventLogPath.IsEmpty()) return;

    TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
    Json->SetStringField(TEXT("event"), TEXT("state_changed"));
    Json->SetStringField(TEXT("timestamp_utc"), FDateTime::UtcNow().ToIso8601());
    Json->SetNumberField(TEXT("world_time_seconds"), Change.WorldTimeSeconds);
    Json->SetStringField(TEXT("puzzle_id"), Change.PuzzleId.ToString());
    Json->SetStringField(TEXT("entity_id"), Change.EntityId.ToString());
    Json->SetStringField(TEXT("state_key"), Change.StateKey.ToString());
    Json->SetField(TEXT("old_value"), PuzzleValueToJson(Change.OldValue));
    Json->SetField(TEXT("new_value"), PuzzleValueToJson(Change.NewValue));
    Json->SetStringField(TEXT("instigator"), Change.InstigatorActor ? Change.InstigatorActor->GetName() : FString());

    FString Line;
    const TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> Writer =
        TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Line);
    FJsonSerializer::Serialize(Json, Writer);
    Line.AppendChar(TEXT('\n'));
    FFileHelper::SaveStringToFile(Line, *EventLogPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM,
        &IFileManager::Get(), FILEWRITE_Append);
}
