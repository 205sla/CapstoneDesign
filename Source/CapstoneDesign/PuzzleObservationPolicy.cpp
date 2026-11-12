#include "PuzzleObservationPolicy.h"

#include "Camera/CameraActor.h"
#include "Camera/PlayerCameraManager.h"
#include "AIController.h"
#include "GameFramework/Pawn.h"
#include "PuzzleAgentMemoryComponent.h"
#include "Engine/World.h"
#include "GameFramework/Controller.h"
#include "GameFramework/Info.h"
#include "Interfaces/IPluginManager.h"
#include "Interfaces/IProjectManager.h"
#include "ProjectDescriptor.h"
#include "PluginDescriptor.h"
#include "Misc/SecureHash.h"
#include "PuzzleContextVolume.h"
#include "UObject/UnrealType.h"

namespace PuzzleObservationPolicy
{
    bool IsProjectType(const UStruct* Type)
    {
        if (!Type) return false;
        // Project descriptors work for other project/module names and packaged builds as well.
        // Engine modules/plugins are intentionally not automatically treated as gameplay data.
        static const TArray<FString> Roots = []
        {
            TArray<FString> Result { TEXT("/Game/") };
            if (const FProjectDescriptor* Project = IProjectManager::Get().GetCurrentProject())
                for (const FModuleDescriptor& Module : Project->Modules)
                    Result.Add(TEXT("/Script/") + Module.Name.ToString() + TEXT("/"));
            for (const TSharedRef<IPlugin>& Plugin : IPluginManager::Get().GetEnabledPlugins())
            {
                if (Plugin->GetLoadedFrom() != EPluginLoadedFrom::Project) continue;
                Result.Add(TEXT("/") + Plugin->GetName() + TEXT("/"));
                for (const FModuleDescriptor& Module : Plugin->GetDescriptor().Modules)
                    Result.Add(TEXT("/Script/") + Module.Name.ToString() + TEXT("/"));
            }
            return Result;
        }();
        const FString Package = Type->GetOutermost()->GetName() + TEXT("/");
        for (const FString& Root : Roots) if (Package.StartsWith(Root)) return true;
        return false;
    }

    bool IsAutomaticProperty(const FProperty& Property)
    {
        // Text, references, arrays and arbitrary structs are not dumped. This avoids collecting
        // dialogue/configuration strings and authored target references as inferred relationships.
        return IsProjectType(Property.GetOwnerStruct())
            && Property.HasAnyPropertyFlags(CPF_BlueprintVisible)
            && !Property.HasAnyPropertyFlags(CPF_Deprecated | CPF_EditorOnly)
            && (Property.IsA<FBoolProperty>() || Property.IsA<FNumericProperty>() || Property.IsA<FEnumProperty>());
    }

    FString ExclusionReason(const AActor& Actor)
    {
        if (Actor.ActorHasTag(TEXT("IgnoreCausalDiscovery"))) return TEXT("ignore_tag");
        if (Actor.IsEditorOnly()) return TEXT("editor_only");
        if (Actor.IsA<APuzzleContextVolume>()) return TEXT("observation_volume");
        if (Actor.IsA<AInfo>() || Actor.IsA<AController>() || Actor.IsA<APlayerCameraManager>()
            || Actor.IsA<ACameraActor>()) return TEXT("engine_manager_or_camera");
        if (const auto* Pawn = Cast<APawn>(&Actor))
        {
            if (Pawn->IsPlayerControlled() || Cast<AAIController>(Pawn->GetController())) return TEXT("");
            // Companion memory can be registered before AI possession during startup.
            if (const auto* Memory = Pawn->FindComponentByClass<UPuzzleAgentMemoryComponent>();
                IsValid(Memory) && Memory->IsRegistered()) return TEXT("");
        }
        for (FName Tag : Actor.Tags)
        {
            const FString Text = Tag.ToString();
            if (Text.StartsWith(TEXT("Observation.Kind."), ESearchCase::IgnoreCase)
                && Text.Len() > FCString::Strlen(TEXT("Observation.Kind."))) return TEXT("");
        }
        // Metadata validation reports unknown/conflicting Kind values separately.
        // BP class, puzzle components, meshes and NavTarget alone do not opt an actor in.
        return TEXT("missing_observation_kind_tag");
    }

    FString NormalizedActorPath(const AActor& Actor)
    {
        FString Path = Actor.GetPathName();
        if (const UWorld* World = Actor.GetWorld(); World && !World->StreamingLevelsPrefix.IsEmpty())
            Path.ReplaceInline(*World->StreamingLevelsPrefix, TEXT(""));
        return Path;
    }

    FString AutomaticId(const AActor& Actor, const TCHAR* Prefix)
    {
        const FString Path = NormalizedActorPath(Actor);
        const FTCHARToUTF8 Utf8(*Path);
        return FString(Prefix) + FMD5::HashBytes(reinterpret_cast<const uint8*>(Utf8.Get()), Utf8.Length());
    }
}
