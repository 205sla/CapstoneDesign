#include "CapstoneActorAuditCommandlet.h"

#include "Dom/JsonObject.h"
#include "Engine/Level.h"
#include "Engine/World.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "PuzzleContextComponent.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "UObject/Package.h"

UCapstoneActorAuditCommandlet::UCapstoneActorAuditCommandlet()
{
    IsClient = false;
    IsEditor = true;
    IsServer = false;
    LogToConsole = true;
}

int32 UCapstoneActorAuditCommandlet::Main(const FString& Params)
{
    FString MapPath = TEXT("/Game/Maps/L_Main");
    FParse::Value(*Params, TEXT("Map="), MapPath);

    const FString PackageName = FPackageName::ObjectPathToPackageName(MapPath);
    UPackage* Package = LoadPackage(nullptr, *PackageName, LOAD_None);
    UWorld* World = Package ? UWorld::FindWorldInPackage(Package) : nullptr;
    if (!World)
    {
        UE_LOG(LogTemp, Error, TEXT("Actor audit could not load map: %s"), *MapPath);
        return 1;
    }

    TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
    Root->SetStringField(TEXT("map"), MapPath);
    TArray<TSharedPtr<FJsonValue>> ActorValues;

    for (ULevel* Level : World->GetLevels())
    {
        if (!Level)
        {
            continue;
        }
        for (AActor* Actor : Level->Actors)
        {
            if (!IsValid(Actor))
            {
                continue;
            }

            TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
            Json->SetStringField(TEXT("label"), Actor->GetActorNameOrLabel());
            Json->SetStringField(TEXT("name"), Actor->GetName());
            Json->SetStringField(TEXT("class"), Actor->GetClass()->GetPathName());
            Json->SetStringField(TEXT("level"), Level->GetPathName());

            const FVector Location = Actor->GetActorLocation();
            TSharedRef<FJsonObject> Position = MakeShared<FJsonObject>();
            Position->SetNumberField(TEXT("x"), Location.X);
            Position->SetNumberField(TEXT("y"), Location.Y);
            Position->SetNumberField(TEXT("z"), Location.Z);
            Json->SetObjectField(TEXT("position"), Position);

            TArray<TSharedPtr<FJsonValue>> Tags;
            for (const FName Tag : Actor->Tags)
            {
                Tags.Add(MakeShared<FJsonValueString>(Tag.ToString()));
            }
            Json->SetArrayField(TEXT("tags"), Tags);

            const UPuzzleContextComponent* Context =
                Actor->FindComponentByClass<UPuzzleContextComponent>();
            Json->SetBoolField(TEXT("has_puzzle_context"), Context != nullptr);
            if (Context)
            {
                Json->SetStringField(TEXT("configured_role"),
                    StaticEnum<EPuzzleEntityRole>()->GetNameStringByValue(static_cast<int64>(Context->Role)));
            }
            ActorValues.Add(MakeShared<FJsonValueObject>(Json));
        }
    }

    ActorValues.Sort([](const TSharedPtr<FJsonValue>& Left, const TSharedPtr<FJsonValue>& Right)
    {
        return Left->AsObject()->GetStringField(TEXT("label"))
            < Right->AsObject()->GetStringField(TEXT("label"));
    });
    Root->SetNumberField(TEXT("actor_count"), ActorValues.Num());
    Root->SetArrayField(TEXT("actors"), ActorValues);

    FString Text;
    const TSharedRef<TJsonWriter<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>> Writer =
        TJsonWriterFactory<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>::Create(&Text);
    FJsonSerializer::Serialize(Root, Writer);

    const FString Directory = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI"));
    IFileManager::Get().MakeDirectory(*Directory, true);
    const FString OutputPath = FPaths::Combine(Directory, TEXT("ActorAudit.json"));
    if (!FFileHelper::SaveStringToFile(Text, *OutputPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
    {
        UE_LOG(LogTemp, Error, TEXT("Could not write actor audit: %s"), *OutputPath);
        return 2;
    }

    UE_LOG(LogTemp, Display, TEXT("Actor audit wrote %d actors to %s"), ActorValues.Num(), *OutputPath);
    return 0;
}
