#include "PlayerLocationSharingVolume.h"
#include "Components/BoxComponent.h"
#include "EngineUtils.h"

APlayerLocationSharingVolume::APlayerLocationSharingVolume()
{
    PrimaryActorTick.bCanEverTick = false;
    Bounds = CreateDefaultSubobject<UBoxComponent>(TEXT("LocationSharingBounds"));
    SetRootComponent(Bounds);
    Bounds->SetBoxExtent(FVector(5000., 5000., 2000.));
    Bounds->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Bounds->SetGenerateOverlapEvents(false);
    Bounds->ShapeColor = FColor::Green;
}

bool APlayerLocationSharingVolume::ContainsPoint(FVector Point) const
{
    if (!Bounds) return false;
    const FVector Local = Bounds->GetComponentTransform().InverseTransformPosition(Point).GetAbs();
    const FVector Extent = Bounds->GetUnscaledBoxExtent().GetAbs();
    return Local.X <= Extent.X && Local.Y <= Extent.Y && Local.Z <= Extent.Z;
}

bool APlayerLocationSharingVolume::AllowsSharing(const AActor* Observer, const AActor* Player)
{
    if (!IsValid(Observer) || !IsValid(Player) || Observer->GetWorld() != Player->GetWorld()) return false;
    bool bHasVolumes = false;
    for (TActorIterator<APlayerLocationSharingVolume> It(Observer->GetWorld()); It; ++It)
    {
        bHasVolumes = true;
        if (It->bEnabled && It->ContainsPoint(Observer->GetActorLocation()) &&
            It->ContainsPoint(Player->GetActorLocation())) return true;
    }
    return !bHasVolumes;
}
