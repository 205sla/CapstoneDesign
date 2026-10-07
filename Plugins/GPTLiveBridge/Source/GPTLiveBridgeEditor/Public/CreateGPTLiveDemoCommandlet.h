#pragma once
#include "CoreMinimal.h"
#include "Commandlets/Commandlet.h"
#include "CreateGPTLiveDemoCommandlet.generated.h"

/** Creates a new test map, refuses to overwrite an existing map. */
UCLASS()
class UCreateGPTLiveDemoCommandlet : public UCommandlet
{
    GENERATED_BODY()
public:
    UCreateGPTLiveDemoCommandlet();
    virtual int32 Main(const FString& Params) override;
};
