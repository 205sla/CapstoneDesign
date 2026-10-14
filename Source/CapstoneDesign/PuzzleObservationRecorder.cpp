#include "PuzzleObservationRecorder.h"
#include "PuzzleObservationSubsystem.h"
#include "Components/SceneComponent.h"
#include "Engine/World.h"
#include "TimerManager.h"

APuzzleObservationRecorder::APuzzleObservationRecorder()
{
    RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
    PrimaryActorTick.bCanEverTick = false;
    Tags.Add(TEXT("IgnoreCausalDiscovery"));
}
void APuzzleObservationRecorder::BeginPlay()
{
    Super::BeginPlay();
    GetWorldTimerManager().SetTimerForNextTick(FTimerDelegate::CreateWeakLambda(this, [this]()
    {
        auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>();
        if (Observer && !Observer->IsRecording()) Observer->StartRecording(SampleInterval);
    }));
}
