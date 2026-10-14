#pragma once

#include "CoreMinimal.h"

class AActor;
class UStruct;
class FProperty;

/** Generic observation policy. No puzzle classes, target wiring or device modes are required. */
namespace PuzzleObservationPolicy
{
    bool IsProjectType(const UStruct* Type);
    bool IsAutomaticProperty(const FProperty& Property);
    /** Empty reason means eligible. Eligibility is structural, NOT a claim that this is a puzzle object. */
    FString ExclusionReason(const AActor& Actor);
    FString NormalizedActorPath(const AActor& Actor);
    FString AutomaticId(const AActor& Actor, const TCHAR* Prefix);
}
