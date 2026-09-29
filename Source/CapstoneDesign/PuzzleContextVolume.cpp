#include "PuzzleContextVolume.h"

#include "Components/BoxComponent.h"

APuzzleContextVolume::APuzzleContextVolume()
{
    PrimaryActorTick.bCanEverTick = false;
    Bounds = CreateDefaultSubobject<UBoxComponent>(TEXT("PuzzleBounds"));
    SetRootComponent(Bounds);
    Bounds->SetBoxExtent(FVector(500.0, 500.0, 300.0));
    Bounds->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Bounds->SetGenerateOverlapEvents(false);
    Bounds->ShapeColor = FColor(40, 180, 255);
}

bool APuzzleContextVolume::ContainsActor(const AActor& Actor) const
{
    if (AdditionalActors.Contains(&Actor))
    {
        return true;
    }
    if (!Bounds)
    {
        return false;
    }

    const FVector LocalPoint = Bounds->GetComponentTransform().InverseTransformPosition(Actor.GetActorLocation());
    const FVector Extent = Bounds->GetUnscaledBoxExtent();
    return FMath::Abs(LocalPoint.X) <= Extent.X
        && FMath::Abs(LocalPoint.Y) <= Extent.Y
        && FMath::Abs(LocalPoint.Z) <= Extent.Z;
}

bool APuzzleContextVolume::MatchesAutoIncludeClass(const AActor& Actor) const
{
    for (const TSubclassOf<AActor>& ActorClass : AutoIncludeClasses)
    {
        if (ActorClass && Actor.IsA(ActorClass))
        {
            return true;
        }
    }
    return false;
}
