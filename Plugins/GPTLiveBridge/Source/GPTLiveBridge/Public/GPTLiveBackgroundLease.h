#pragma once
#include "CoreMinimal.h"

/** Process-wide policy held only by active voice sessions; game-thread only. */
class GPTLIVEBRIDGE_API FGPTLiveBackgroundLease
{
public:
    FGPTLiveBackgroundLease() = default;
    FGPTLiveBackgroundLease(const FGPTLiveBackgroundLease&) = delete;
    FGPTLiveBackgroundLease& operator=(const FGPTLiveBackgroundLease&) = delete;
    ~FGPTLiveBackgroundLease();
    void Acquire();
    void Release();
    static bool IsActive();
private:
    bool bHeld = false;
};
