#include "PuzzleBridgePlatform.h"
#include "PuzzleConditionComponent.h"
#include "Components/SceneComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "NavigationSystem.h"
#include "UObject/ConstructorHelpers.h"

APuzzleBridgePlatform::APuzzleBridgePlatform()
{
    PrimaryActorTick.bCanEverTick = false;
    SceneRoot = CreateDefaultSubobject<USceneComponent>(TEXT("SceneRoot"));
    SetRootComponent(SceneRoot);
    BridgeMesh = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("BridgeMesh"));
    BridgeMesh->SetupAttachment(SceneRoot);
    BridgeMesh->SetMobility(EComponentMobility::Movable);
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cube(TEXT("/Engine/BasicShapes/Cube.Cube"));
    if (Cube.Succeeded()) BridgeMesh->SetStaticMesh(Cube.Object);
    BridgeMesh->SetRelativeScale3D(FVector(6., 3., 0.3));
    BridgeMesh->SetCollisionProfileName(TEXT("BlockAll"));
    BridgeMesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    BridgeMesh->SetGenerateOverlapEvents(false);
    BridgeMesh->SetCanEverAffectNavigation(true);
    BridgeMesh->SetHiddenInGame(true); // Editor preview remains visible for placing the future floor.
    Activation = CreateDefaultSubobject<UPuzzleConditionComponent>(TEXT("Activation"));
    Activation->Mode = EPuzzleConditionMode::All;
    Activation->bLatchUntilReset = true;
    Tags.Add(TEXT("Observation.Kind.Bridge"));
}

void APuzzleBridgePlatform::BeginPlay()
{
    Super::BeginPlay();
    // Reassert the closed collision baseline even if the mesh was edited in the BP.
    RefreshBridge();
}

void APuzzleBridgePlatform::RefreshBridge()
{
    if (!IsValid(Activation) || !IsValid(BridgeMesh)) return;
    Activation->OnConditionChanged.AddUniqueDynamic(this, &ThisClass::ApplyDeployment);
    Activation->EvaluateCondition();
    ApplyDeployment(Activation->bIsSatisfied);
}

void APuzzleBridgePlatform::ApplyDeployment(bool bActive)
{
    if (!IsValid(BridgeMesh)) return;
    const bool bDeployed = bActive && IsValid(BridgeMesh->GetStaticMesh());
    const ECollisionEnabled::Type Collision = bDeployed ? ECollisionEnabled::QueryAndPhysics : ECollisionEnabled::NoCollision;
    const bool bCollisionChanged = BridgeMesh->GetCollisionEnabled() != Collision;
    bBridgeDeployed = bDeployed;
    BridgeMesh->SetHiddenInGame(!bDeployed);
    BridgeMesh->SetVisibility(true);
    BridgeMesh->SetCollisionEnabled(Collision);
    // Only invalidate this geometry. Recast Dynamic schedules affected tiles asynchronously.
    // This request is NOT a navigation-ready or stage-completed notification.
    if (bCollisionChanged && BridgeMesh->IsRegistered())
        UNavigationSystemV1::UpdateComponentInNavOctree(*BridgeMesh);
    // Device.Interact samples after its delegate completes; the recorder also samples periodically.
    // Do not sample inside the delegate: the other gameplay listeners may not have finished yet.
}

void APuzzleBridgePlatform::ResetBridge()
{
    if (!IsValid(Activation)) return;
    Activation->ResetCondition();
    RefreshBridge();
}

void APuzzleBridgePlatform::EndPlay(const EEndPlayReason::Type Reason)
{
    if (IsValid(Activation)) Activation->OnConditionChanged.RemoveAll(this);
    Super::EndPlay(Reason);
}
