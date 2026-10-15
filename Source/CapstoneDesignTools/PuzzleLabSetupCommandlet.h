#pragma once
#include "Commandlets/Commandlet.h"
#include "PuzzleLabSetupCommandlet.generated.h"

/** Audits Puzzle Lab. Explicit -Configure repairs its navigation and observation layout. */
UCLASS()
class UPuzzleLabSetupCommandlet : public UCommandlet
{
    GENERATED_BODY()
public:
    UPuzzleLabSetupCommandlet();
    virtual int32 Main(const FString& Params) override;
};
