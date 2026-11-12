#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "AdvancedPuzzleDefinitionExporterSubsystem.generated.h"

/** Authored-model export for legacy/tooling use; automatic companion-volume maps skip startup export. */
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
