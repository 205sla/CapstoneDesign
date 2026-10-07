#pragma once

#include "CoreMinimal.h"
#include "Commandlets/Commandlet.h"
#include "CapstoneActorAuditCommandlet.generated.h"

/** Writes a read-only inventory of actors placed in a map for puzzle authoring. */
UCLASS()
class CAPSTONEDESIGN_API UCapstoneActorAuditCommandlet : public UCommandlet
{
    GENERATED_BODY()

public:
    UCapstoneActorAuditCommandlet();
    virtual int32 Main(const FString& Params) override;
};
