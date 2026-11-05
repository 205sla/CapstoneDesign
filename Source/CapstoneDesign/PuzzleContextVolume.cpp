#include "PuzzleContextVolume.h"

#include "Components/BoxComponent.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleObservationMetadata.h"
#include "Engine/World.h"
#include "TimerManager.h"

APuzzleContextVolume::APuzzleContextVolume()
{
    PrimaryActorTick.bCanEverTick = false;
    Bounds = CreateDefaultSubobject<UBoxComponent>(TEXT("PuzzleBounds"));
    SetRootComponent(Bounds);
    Bounds->SetBoxExtent(FVector(500.0, 500.0, 300.0));
    Bounds->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Bounds->SetGenerateOverlapEvents(false);
    Bounds->ShapeColor = FColor(40, 180, 255);
    ObserverBounds = CreateDefaultSubobject<UBoxComponent>(TEXT("ObserverBounds"));
    ObserverBounds->SetupAttachment(Bounds);
    ObserverBounds->SetBoxExtent(FVector(500.0, 500.0, 300.0));
    ObserverBounds->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    ObserverBounds->SetGenerateOverlapEvents(false);
    ObserverBounds->ShapeColor = FColor(255, 170, 40);
}

void APuzzleContextVolume::BeginPlay()
{
    Super::BeginPlay();
    if (!bAutomaticObservation) return;
    // All placed actors finish BeginPlay before the first baseline. Multiple volumes share one recorder.
    GetWorldTimerManager().SetTimerForNextTick(FTimerDelegate::CreateWeakLambda(this, [this]()
    {
        if (!bAutomaticObservation) return;
        ValidateObservationSetup();
        auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>();
        if (Observer && !Observer->IsRecording()) Observer->StartRecording();
    }));
}

TArray<FString> APuzzleContextVolume::GetObservationSetupIssues() const
{
    TArray<FString> Issues;
    if (!bAutomaticObservation) Issues.Add(TEXT("automatic_observation_disabled"));
    if (ExpectedObservedActors.IsEmpty()) Issues.Add(TEXT("expected_actor_checklist_empty: add levers, door and bridges"));
    for (int32 I = 0; I < ExpectedObservedActors.Num(); ++I)
    {
        const AActor* Actor = ExpectedObservedActors[I];
        if (!IsValid(Actor)) { Issues.Add(FString::Printf(TEXT("expected_actor_missing:%d"), I)); continue; }
        const FString Name = Actor->GetActorNameOrLabel();
        if (!ContainsPoint(Actor->GetActorLocation())) Issues.Add(Name + TEXT(": actor_origin_outside_volume"));
        if (IgnoredActors.Contains(Actor)) Issues.Add(Name + TEXT(": actor_is_ignored"));
        const FString Excluded = PuzzleObservationPolicy::ExclusionReason(*Actor);
        if (!Excluded.IsEmpty()) Issues.Add(Name + TEXT(": ") + Excluded);
        const auto Metadata = PuzzleObservationMetadata::Read(*Actor);
        if (Metadata.Kind == TEXT("unknown")) Issues.Add(Name + TEXT(": add Observation.Kind tag"));
        for (const auto& Issue : Metadata.Issues) Issues.Add(Name + TEXT(": ") + Issue);
    }
    return Issues;
}

void APuzzleContextVolume::ValidateObservationSetup() const
{
    const auto Issues = GetObservationSetupIssues();
    if (Issues.IsEmpty()) UE_LOG(LogTemp, Display, TEXT("[PuzzleObservationSetup] %s: placement and tags OK (not gameplay proof)"), *GetActorNameOrLabel());
    for (const auto& Issue : Issues) UE_LOG(LogTemp, Warning, TEXT("[PuzzleObservationSetup] %s: %s"), *GetActorNameOrLabel(), *Issue);
}

bool APuzzleContextVolume::ContainsActor(const AActor& Actor) const
{
    if (AdditionalActors.Contains(&Actor))
    {
        return true;
    }
    return ContainsPoint(Actor.GetActorLocation());
}

namespace
{
bool ContainsBoxPoint(const UBoxComponent* Box, const FVector& WorldPoint)
{
    if (!Box)
    {
        return false;
    }

    const FVector LocalPoint = Box->GetComponentTransform().InverseTransformPosition(WorldPoint);
    const FVector Extent = Box->GetUnscaledBoxExtent();
    return FMath::Abs(LocalPoint.X) <= Extent.X
        && FMath::Abs(LocalPoint.Y) <= Extent.Y
        && FMath::Abs(LocalPoint.Z) <= Extent.Z;
}
}

bool APuzzleContextVolume::ContainsPoint(const FVector& WorldPoint) const
{
    return ContainsBoxPoint(Bounds, WorldPoint);
}

bool APuzzleContextVolume::ContainsObserverPoint(const FVector& WorldPoint) const
{
    return ContainsBoxPoint(bUseSeparateObserverBounds ? ObserverBounds.Get() : Bounds.Get(), WorldPoint);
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
