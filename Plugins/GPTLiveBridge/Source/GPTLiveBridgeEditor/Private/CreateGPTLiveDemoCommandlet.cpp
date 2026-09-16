#include "CreateGPTLiveDemoCommandlet.h"
#include "GPTLivePrintBridge.h"
#include "Camera/CameraActor.h"
#include "Editor.h"
#include "Engine/World.h"
#include "FileHelpers.h"
#include "GameFramework/PlayerStart.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"

UCreateGPTLiveDemoCommandlet::UCreateGPTLiveDemoCommandlet()
{
    IsClient = false;
    IsServer = false;
    IsEditor = true;
    LogToConsole = true;
}

int32 UCreateGPTLiveDemoCommandlet::Main(const FString& Params)
{
    const FString PackageName = TEXT("/Game/LiveDemo/L_GPTLiveDemo");
    if (FPackageName::DoesPackageExist(PackageName))
    {
        UE_LOG(LogTemp, Display, TEXT("GPT-Live demo map already exists; preserved."));
        return 0;
    }
    if (!GEditor) return 1;
    UWorld* World = GEditor->NewMap();
    if (!World) return 2;
    auto* Bridge = World->SpawnActor<AGPTLivePrintBridge>();
    Bridge->SetActorLabel(TEXT("GPTLivePrintBridge"));
    World->SpawnActor<APlayerStart>(FVector(0, 0, 100), FRotator::ZeroRotator);
    auto* Camera = World->SpawnActor<ACameraActor>(FVector(-300, 0, 150), FRotator::ZeroRotator);
    Camera->SetActorLabel(TEXT("DemoCamera"));
    const FString Filename = FPackageName::LongPackageNameToFilename(PackageName, FPackageName::GetMapPackageExtension());
    if (!FEditorFileUtils::SaveMap(World, Filename)) return 3;
    UE_LOG(LogTemp, Display, TEXT("GPT-Live demo map saved: %s"), *Filename);
    return 0;
}
