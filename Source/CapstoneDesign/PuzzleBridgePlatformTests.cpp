#include "PuzzleBridgePlatform.h"
#include "PuzzleConditionComponent.h"
#include "PuzzleDeviceComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Engine/StaticMeshActor.h"
#include "Misc/AutomationTest.h"
#include "UObject/Script.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleBridgePlatformTest, "Capstone.Puzzle.BridgePlatform",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleBridgePlatformTest::RunTest(const FString& Parameters)
{
    // No BeginPlay, sockets, observation files or navigation build. Tests physical state only.
    // This isolated world has no initialized actors; allow reflected delegate calls here.
    FEditorScriptExecutionGuard ScriptExecution;
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Bridge = World->SpawnActor<APuzzleBridgePlatform>();
    auto* Lever = World->SpawnActor<AStaticMeshActor>();
    auto* Interactor = World->SpawnActor<AStaticMeshActor>();
    auto* Device = NewObject<UPuzzleDeviceComponent>(Lever);
    Lever->AddInstanceComponent(Device); Device->RegisterComponent();
    Bridge->Activation->Inputs.Add(Lever);
    Bridge->RefreshBridge();
    TestNotNull(TEXT("Default floor has a mesh"), Bridge->BridgeMesh->GetStaticMesh().Get());
    TestFalse(TEXT("Initially absent"), Bridge->bBridgeDeployed);
    TestTrue(TEXT("Initially hidden in game"), Bridge->BridgeMesh->bHiddenInGame);
    TestTrue(TEXT("Absent floor cannot support a pawn or navigation"), Bridge->BridgeMesh->GetCollisionEnabled() == ECollisionEnabled::NoCollision);
    TestTrue(TEXT("Geometry participates in navigation"), Bridge->BridgeMesh->CanEverAffectNavigation());
    TestTrue(TEXT("First interaction accepted"), Device->Interact(Interactor));
    // Simulates the condition's normal validation sample without starting the world timer.
    Bridge->Activation->EvaluateCondition();
    TestTrue(TEXT("Activation deploys floor via delegate"), Bridge->bBridgeDeployed);
    TestFalse(TEXT("Deployed floor visible"), Bridge->BridgeMesh->bHiddenInGame);
    TestTrue(TEXT("Deployed floor has physical collision"), Bridge->BridgeMesh->GetCollisionEnabled() == ECollisionEnabled::QueryAndPhysics);
    Device->Interact(Interactor); Bridge->Activation->EvaluateCondition();
    TestTrue(TEXT("Default latch survives lever off"), Bridge->bBridgeDeployed);
    Bridge->ResetBridge();
    TestFalse(TEXT("Reset with inactive lever removes floor"), Bridge->bBridgeDeployed);
    TestTrue(TEXT("Reset removes collision"), Bridge->BridgeMesh->GetCollisionEnabled() == ECollisionEnabled::NoCollision);
    Bridge->Activation->bLatchUntilReset = false;
    Device->Interact(Interactor); Bridge->Activation->EvaluateCondition();
    TestTrue(TEXT("Non-latched activation deploys floor"), Bridge->bBridgeDeployed);
    Device->Interact(Interactor); Bridge->Activation->EvaluateCondition();
    TestFalse(TEXT("Non-latched deactivation removes floor"), Bridge->bBridgeDeployed);
    Device->Interact(Interactor); Bridge->Activation->EvaluateCondition(); Bridge->ResetBridge();
    TestTrue(TEXT("Active input immediately satisfies a reset"), Bridge->bBridgeDeployed);
    Bridge->Activation->Inputs.Reset(); Bridge->RefreshBridge();
    TestFalse(TEXT("Missing input closes floor"), Bridge->bBridgeDeployed);
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
