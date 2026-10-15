#include "PuzzleObservationPolicy.h"

#include "Camera/CameraActor.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/PrimitiveComponent.h"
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
        // Explicit neutral probe points need no mesh or puzzle component.
        if (Actor.ActorHasTag(TEXT("Observation.NavTarget"))) return TEXT("");
        // Non-physical project actors can still contain puzzle state.
        if (IsProjectType(Actor.GetClass())) return TEXT("");
        TInlineComponentArray<UActorComponent*> Components;
        Actor.GetComponents(Components);
        for (const UActorComponent* Component : Components)
        {
            if (!IsValid(Component)) continue;
            if (IsProjectType(Component->GetClass())) return TEXT("");
            if (const auto* Primitive = Cast<UPrimitiveComponent>(Component);
                Primitive && Primitive->IsRegistered() && !Primitive->IsEditorOnly()) return TEXT("");
        }
        return TEXT("no_observable_geometry_or_project_state");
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
