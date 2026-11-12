#pragma once

#include "CoreMinimal.h"

class AActor;
class UStruct;
class FProperty;

/** Explicit Kind-tag observation plus player/AI pawns. Does not infer authored puzzle relationships. */
namespace PuzzleObservationPolicy
{
    bool IsProjectType(const UStruct* Type);
    bool IsAutomaticProperty(const FProperty& Property);
    /** Empty means eligible: a Kind-tagged actor or player/AI pawn, after explicit exclusions. */
    FString ExclusionReason(const AActor& Actor);
    FString NormalizedActorPath(const AActor& Actor);
    FString AutomaticId(const AActor& Actor, const TCHAR* Prefix);
}
