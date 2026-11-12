#include "PuzzleClearZone.h"
#include "PuzzleClearWidget.h"
#include "AIController.h"
#include "Components/BoxComponent.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "TimerManager.h"

APuzzleClearZone::APuzzleClearZone()
{
    PrimaryActorTick.bCanEverTick = false;
    ClearBounds = CreateDefaultSubobject<UBoxComponent>(TEXT("ClearBounds"));
    SetRootComponent(ClearBounds);
    ClearBounds->SetBoxExtent(FVector(220, 220, 160));
    ClearBounds->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    ClearBounds->SetGenerateOverlapEvents(false);
    ClearBounds->SetCanEverAffectNavigation(false);
    ClearBounds->ShapeColor = FColor::Green;
    Tags.Add(TEXT("IgnoreCausalDiscovery"));
    ClearMessage = NSLOCTEXT("PuzzleClear", "DefaultMessage", "스테이지 클리어!");
}

void APuzzleClearZone::BeginPlay()
{
    Super::BeginPlay();
    if (!IsValid(Companion))
        UE_LOG(LogTemp, Warning, TEXT("[PuzzleClear] %s: set Companion in Details."), *GetName());
    StartChecking();
}

void APuzzleClearZone::StartChecking()
{
    // Check two known Pawns, without scanning the level or relying on overlap setup.
    FTimerManagerTimerParameters Parameters;
    Parameters.bLoop = true;
    Parameters.bMaxOncePerFrame = true;
    GetWorldTimerManager().SetTimer(CheckTimer,
        FTimerDelegate::CreateUObject(this, &ThisClass::CheckCompletion), 0.1f, Parameters);
}

bool APuzzleClearZone::ContainsPawn(const APawn* Pawn) const
{
    if (!IsValid(Pawn) || !IsValid(ClearBounds) || Pawn->GetWorld() != GetWorld()) return false;
    const FVector Local = ClearBounds->GetComponentTransform().InverseTransformPosition(Pawn->GetActorLocation()).GetAbs();
    const FVector Extent = ClearBounds->GetUnscaledBoxExtent().GetAbs();
    return Local.X <= Extent.X && Local.Y <= Extent.Y && Local.Z <= Extent.Z;
}

bool APuzzleClearZone::AreBothInside() const
{
    const APawn* CurrentPlayer = IsValid(Player) ? Player.Get() : UGameplayStatics::GetPlayerPawn(this, 0);
    return IsValid(CurrentPlayer) && CurrentPlayer->IsPlayerControlled()
        && IsValid(Companion) && Companion.Get() != CurrentPlayer
        && Cast<AAIController>(Companion->GetController())
        && ContainsPawn(CurrentPlayer) && ContainsPawn(Companion);
}

void APuzzleClearZone::CheckCompletion()
{
    if (bCleared || !AreBothInside()) return;
    bCleared = true;
    GetWorldTimerManager().ClearTimer(CheckTimer);
    if (auto* PC = UGameplayStatics::GetPlayerController(this, 0); PC && PC->IsLocalController())
    {
        ClearWidget = CreateWidget<UPuzzleClearWidget>(PC, UPuzzleClearWidget::StaticClass());
        if (ClearWidget)
        {
            ClearWidget->Configure(ClearMessage, DisplaySeconds);
            ClearWidget->AddToPlayerScreen(100);
        }
    }
    UE_LOG(LogTemp, Display, TEXT("[PuzzleClear] %s: player and companion reached the exit."), *GetName());
    OnCleared.Broadcast();
}

void APuzzleClearZone::ResetClear()
{
    if (ClearWidget) ClearWidget->RemoveFromParent();
    ClearWidget = nullptr;
    bCleared = false;
    if (HasActorBegunPlay()) StartChecking();
}

void APuzzleClearZone::EndPlay(const EEndPlayReason::Type Reason)
{
    GetWorldTimerManager().ClearTimer(CheckTimer);
    if (ClearWidget) ClearWidget->RemoveFromParent();
    ClearWidget = nullptr;
    Super::EndPlay(Reason);
}
