#pragma once

#include "CoreMinimal.h"

/** Process/module-lifetime memory only: no UObject, config, asset, file or keychain serialization. */
class FGPTLiveRuntimeKey
{
public:
    ~FGPTLiveRuntimeKey() { Clear(); }
    const FString& Get() const { return Value; }
    void Set(const FString& Input)
    {
        // Copy first: callers may pass our existing value back to Set.
        FString Next = Input.TrimStartAndEnd();
        Clear();
        if (Next.Len() <= 512) Value = MoveTemp(Next);
    }
    void Clear()
    {
        // Best effort for this buffer only; Slate/FText/OS copies cannot be guaranteed erased.
        if (!Value.IsEmpty()) FMemory::Memzero(Value.GetCharArray().GetData(), Value.GetCharArray().Num() * sizeof(TCHAR));
        Value.Empty();
    }

private:
    FString Value;
};

/** Shared across voice reconnects and PIE worlds, discarded on module/editor shutdown. Game thread only. */
FGPTLiveRuntimeKey& GetGPTLiveRuntimeKey();
