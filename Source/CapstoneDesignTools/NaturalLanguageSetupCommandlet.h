#pragma once

#include "Commandlets/Commandlet.h"
#include "NaturalLanguageSetupCommandlet.generated.h"

/** Audits the existing cooperative graph; explicit -Configure installs command support. */
UCLASS()
class UNaturalLanguageSetupCommandlet : public UCommandlet
{
    GENERATED_BODY()
public:
    UNaturalLanguageSetupCommandlet();
    virtual int32 Main(const FString& Params) override;
};
