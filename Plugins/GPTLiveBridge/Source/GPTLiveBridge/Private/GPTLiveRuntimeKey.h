#pragma once

#include "CoreMinimal.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"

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
        Erase(Value);
    }
    // Explicit startup import only. The process never writes the key back.
    bool LoadFromFile(const FString& Path)
    {
        const int64 Size = IFileManager::Get().FileSize(*Path);
        if (Size <= 0 || Size > 4096) return false;
        FString Input;
        if (!FFileHelper::LoadFileToString(Input, *Path)) { Erase(Input); return false; }
        Input.TrimStartAndEndInline();
        const bool bValid = !Input.IsEmpty() && Input.Len() <= 512;
        if (bValid) Set(Input);
        Erase(Input);
        return bValid;
    }

private:
    static void Erase(FString& Text)
    {
        // Best effort for this buffer only; Slate/FText/OS copies cannot be guaranteed erased.
        if (!Text.IsEmpty()) FMemory::Memzero(Text.GetCharArray().GetData(), Text.GetCharArray().Num() * sizeof(TCHAR));
        Text.Empty();
    }
    FString Value;
};

/** Shared across voice reconnects and PIE worlds, discarded on module/editor shutdown. Game thread only. */
FGPTLiveRuntimeKey& GetGPTLiveRuntimeKey();
