#pragma once
#include "Commandlets/Commandlet.h"
#include "RuleDiscoveryCollectCommandlet.generated.h"

/** Isolated, fully observed collection fixture. No model or live coordinator. */
UCLASS()
class URuleDiscoveryCollectCommandlet : public UCommandlet
{
    GENERATED_BODY()
public:
    URuleDiscoveryCollectCommandlet();
    virtual int32 Main(const FString& Params) override;
};
