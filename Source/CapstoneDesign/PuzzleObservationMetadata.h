#pragma once

#include "CoreMinimal.h"

class AActor;
class FJsonObject;

/** Small public vocabulary only. Never exports arbitrary tags, effects or target wiring. */
namespace PuzzleObservationMetadata
{
    struct FMetadata
    {
        FString Color = TEXT("unknown");
        FString Kind = TEXT("unknown");
        FString InteractionActor = TEXT("unknown");
        bool bNavigationTarget = false;
        TArray<FString> Issues;
        TSharedRef<FJsonObject> ToJson() const;
    };
    FMetadata Read(const AActor& Actor);
}
