#pragma once
#include "Commandlets/Commandlet.h"
#include "ProceduralCoopSetupCommandlet.generated.h"
UCLASS()
class UProceduralCoopSetupCommandlet : public UCommandlet
{
    GENERATED_BODY()
public:
    UProceduralCoopSetupCommandlet();
    virtual int32 Main(const FString& Params) override;
};
