#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"

class APawn;
namespace SpatialObservation
{
    // Same-snapshot public pose only. No target selection, visibility or authority.
    CAPSTONEDESIGN_API TSharedPtr<FJsonObject> Subject(APawn& Pawn, const FString& Id, bool bPlayer, bool bHeadingDisclosed);
}
