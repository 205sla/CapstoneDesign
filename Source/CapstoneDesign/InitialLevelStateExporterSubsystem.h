#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "InitialLevelStateExporterSubsystem.generated.h"

/**
 * Writes one immutable legacy snapshot when play begins, only without automatic observation volumes.
 *
 * The snapshot is intended to be prior information for an external AI. It is
 * deliberately not updated while the game is running.
 */
UCLASS()
class CAPSTONEDESIGN_API UInitialLevelStateExporterSubsystem : public UWorldSubsystem
{
    GENERATED_BODY()

public:
    virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
    virtual void OnWorldBeginPlay(UWorld& InWorld) override;

    // Read-only bridge access to this world's original snapshot (never the mutable Saved file).
    const FString& GetInitialStateJson() const { return InitialStateJson; }

private:
    void ExportInitialState(UWorld& World);
    FString InitialStateJson;
};
