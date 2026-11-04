#include "ProceduralCoopSetupCommandlet.h"
#include "ProceduralCoop.h"
#include "Editor.h"
#include "FileHelpers.h"
#include "Engine/World.h"
#include "Engine/DirectionalLight.h"
#include "Engine/SkyLight.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/LightComponent.h"
#include "Components/SkyLightComponent.h"
#include "GameFramework/PlayerStart.h"
#include "GameFramework/WorldSettings.h"
#include "NavMesh/NavMeshBoundsVolume.h"
#include "NavMesh/RecastNavMesh.h"
#include "NavigationSystem.h"
#include "ActorFactories/ActorFactory.h"
#include "Builders/CubeBuilder.h"
#include "EngineUtils.h"
#include "UObject/UnrealType.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/Parse.h"

UProceduralCoopSetupCommandlet::UProceduralCoopSetupCommandlet() { IsClient=false; IsServer=false; IsEditor=true; LogToConsole=true; }
int32 UProceduralCoopSetupCommandlet::Main(const FString& Params)
{
    int32 Seed=17; FParse::Value(*Params,TEXT("Seed="),Seed);
    UWorld* World=UEditorLoadingAndSavingUtils::NewBlankMap(false); if(!World) return 1;
    World->GetWorldSettings()->DefaultGameMode=AProceduralCoopGameMode::StaticClass();
    auto* Arena=World->SpawnActor<AProceduralCoopArena>();
    if(!Arena->Build(Seed)) return 2;
    FString AuditSeeds;
    if(FParse::Value(*Params,TEXT("AuditSeeds="),AuditSeeds,false))
    {
        const FString Directory=FPaths::ProjectSavedDir()/TEXT("ProceduralCoop/manifests");IFileManager::Get().MakeDirectory(*Directory,true);
        TArray<FString> Seeds;AuditSeeds.ParseIntoArray(Seeds,TEXT(","),true);
        for(const FString& Item:Seeds)
        {
            if(!Item.IsNumeric()||!Arena->Build(FCString::Atoi(*Item)))return 6;
            if(!FFileHelper::SaveStringToFile(Arena->Manifest(),*(Directory/TEXT("seed-")+Item+TEXT(".json"))))return 7;
        }
        if(FParse::Param(*Params,TEXT("AuditOnly")))return 0;
        if(!Arena->Build(Seed))return 2;
    }
    World->SpawnActor<APlayerStart>(FVector(230,-220,100),FRotator::ZeroRotator);
    auto* Sun=World->SpawnActor<ADirectionalLight>(FVector(0,0,1000),FRotator(-50,-25,0));
    Sun->GetLightComponent()->SetMobility(EComponentMobility::Movable); Sun->GetLightComponent()->SetIntensity(3.0f);
    Sun->GetLightComponent()->SetLightColor(FLinearColor(1,.8f,.62f));
    auto* Sky=World->SpawnActor<ASkyLight>(); Sky->GetLightComponent()->SetMobility(EComponentMobility::Movable);
    Sky->GetLightComponent()->SetIntensity(1.1f); Sky->GetLightComponent()->SetRealTimeCaptureEnabled(true);
    World->SpawnActor<ASkyAtmosphere>();
    auto* Bounds=World->SpawnActor<ANavMeshBoundsVolume>(FVector(3600,0,220),FRotator::ZeroRotator);
    auto* Builder=NewObject<UCubeBuilder>(); Builder->X=7500; Builder->Y=1800; Builder->Z=800;
    UActorFactory::CreateBrushForVolumeActor(Bounds,Builder); Bounds->SetActorLocation(FVector(3600,0,220));
    auto* Nav=FNavigationSystem::GetCurrent<UNavigationSystemV1>(World);
    if(!Nav) { FNavigationSystem::AddNavigationSystemToWorld(*World,FNavigationSystemRunMode::EditorMode); Nav=FNavigationSystem::GetCurrent<UNavigationSystemV1>(World); }
    if(!Nav) return 3;
    if (!TActorIterator<ARecastNavMesh>(World)) World->SpawnActor<ARecastNavMesh>();
    for(TActorIterator<ARecastNavMesh> It(World);It;++It)
    {
        auto* Property=FindFProperty<FEnumProperty>(It->GetClass(),TEXT("RuntimeGeneration"));
        if(!Property) return 4;
        Property->GetUnderlyingProperty()->SetIntPropertyValue(Property->ContainerPtrToValuePtr<void>(*It),static_cast<uint64>(ERuntimeGenerationType::Dynamic));
        It->PostEditChange();
    }
    Nav->OnNavigationBoundsUpdated(Bounds);
    Nav->RemoveNavigationBuildLock(ENavigationBuildLock::AsyncLoadLock|ENavigationBuildLock::NoUpdateInEditor);
    Nav->Build();
    if(!UEditorLoadingAndSavingUtils::SaveMap(World,TEXT("/Game/Maps/LV_ProceduralCoop"))) return 5;
    IFileManager::Get().MakeDirectory(*(FPaths::ProjectSavedDir()/TEXT("ProceduralCoop")),true);
    FFileHelper::SaveStringToFile(Arena->Manifest(),*(FPaths::ProjectSavedDir()/TEXT("ProceduralCoop/editor-manifest.json")));
    UE_LOG(LogTemp,Display,TEXT("ProceduralCoop generated seed=%d actors=%d"),Seed,Arena->Generated.Num());
    return 0;
}
