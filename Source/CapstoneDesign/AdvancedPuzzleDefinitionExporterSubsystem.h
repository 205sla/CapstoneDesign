#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "AdvancedPuzzleDefinitionExporterSubsystem.generated.h"

/** Writes the extended Blueprint-authored puzzle model without replacing the legacy exporter. */
UCLASS()
class CAPSTONEDESIGN_API UAdvancedPuzzleDefinitionExporterSubsystem : public UWorldSubsystem
{
    GENERATED_BODY()

public:
    virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
    virtual void OnWorldBeginPlay(UWorld& InWorld) override;

    UFUNCTION(BlueprintCallable, Category = "Puzzle|Export")
    bool ExportPuzzleDefinition();
};
