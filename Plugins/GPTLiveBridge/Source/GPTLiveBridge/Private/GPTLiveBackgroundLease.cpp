#include "GPTLiveBackgroundLease.h"
#include "Misc/App.h"
#include "Misc/ConfigCacheIni.h"

namespace
{
    int32 Holders = 0;
    float PreviousVolume = 0;

    void SetRuntimeVolume(float Value)
    {
        // UE's setter also edits GConfig. Preserve that exact key immediately,
        // so saving preferences (or crashing mid-session) cannot persist 1.0.
        FString PreviousConfig;
        const bool bHadKey = GConfig->GetString(TEXT("Audio"), TEXT("UnfocusedVolumeMultiplier"), PreviousConfig, GEngineIni);
        FApp::SetUnfocusedVolumeMultiplier(Value);
        if (bHadKey) GConfig->SetString(TEXT("Audio"), TEXT("UnfocusedVolumeMultiplier"), *PreviousConfig, GEngineIni);
        else GConfig->RemoveKey(TEXT("Audio"), TEXT("UnfocusedVolumeMultiplier"), GEngineIni);
    }
}

FGPTLiveBackgroundLease::~FGPTLiveBackgroundLease() { Release(); }
void FGPTLiveBackgroundLease::Acquire()
{
    check(IsInGameThread());
    if (bHeld) return;
    bHeld = true;
    if (Holders++ == 0)
    {
        PreviousVolume = FApp::GetUnfocusedVolumeMultiplier();
        SetRuntimeVolume(1.f);
    }
}
void FGPTLiveBackgroundLease::Release()
{
    if (!bHeld) return;
    check(IsInGameThread());
    bHeld = false;
    // Respect a setting deliberately changed by another owner during the call.
    if (--Holders == 0 && FApp::GetUnfocusedVolumeMultiplier() == 1.f) SetRuntimeVolume(PreviousVolume);
}
bool FGPTLiveBackgroundLease::IsActive() { return Holders > 0; }
