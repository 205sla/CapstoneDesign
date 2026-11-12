#pragma once

#include "CoreMinimal.h"
#include "Kismet/BlueprintFunctionLibrary.h"
#include "PuzzleCharacterLibrary.generated.h"

class ACharacter;

UCLASS()
class CAPSTONEDESIGN_API UPuzzleCharacterLibrary : public UBlueprintFunctionLibrary
{
    GENERATED_BODY()
public:
    /** Exchange the local player's and assigned AI's current positions once; preserve facing. */
    UFUNCTION(BlueprintCallable, Category="Puzzle", meta=(WorldContext="WorldContextObject", DisplayName="Swap Player And AI"))
    static bool SwapPlayerAndAI(const UObject* WorldContextObject, ACharacter* AICharacter);
};
