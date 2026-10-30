#include "Modules/ModuleManager.h"
#include "GPTLiveBackgroundLease.h"
#include "Editor.h"
#include "Editor/EditorEngine.h"
#include "Misc/CoreDelegates.h"
#include "Misc/App.h"
#include "TickableEditorObject.h"

class FGPTLiveBridgeEditorModule : public IModuleInterface, public FTickableEditorObject
{
    FDelegateHandle EngineInitHandle, ThrottleHandle;
    void RegisterThrottleException()
    {
        if (!GEditor || ThrottleHandle.IsValid()) return;
        auto Delegate = UEditorEngine::FShouldDisableCPUThrottling::CreateStatic(&FGPTLiveBackgroundLease::IsActive);
        ThrottleHandle = Delegate.GetHandle();
        GEditor->ShouldDisableCPUThrottlingDelegates.Add(MoveTemp(Delegate));
    }
public:
    virtual bool IsTickable() const override { return FGPTLiveBackgroundLease::IsActive(); }
    virtual TStatId GetStatId() const override { RETURN_QUICK_DECLARE_CYCLE_STAT(FGPTLiveBackgroundAudio, STATGROUP_Tickables); }
    virtual void Tick(float DeltaTime) override
    {
        // EditorEngine overwrites FApp volume independently of Windows' unfocused
        // multiplier. Editor tickables run after that assignment, before audio.
        // Do not change bAllowBackgroundAudio or save the user's preferences.
        if (FGPTLiveBackgroundLease::IsActive() && !FApp::HasFocus()) FApp::SetVolumeMultiplier(1.f);
    }
    virtual void StartupModule() override
    {
        EngineInitHandle = FCoreDelegates::OnPostEngineInit.AddRaw(this, &FGPTLiveBridgeEditorModule::RegisterThrottleException);
        RegisterThrottleException();
    }
    virtual void ShutdownModule() override
    {
        FCoreDelegates::OnPostEngineInit.Remove(EngineInitHandle);
        if (GEditor) GEditor->ShouldDisableCPUThrottlingDelegates.RemoveAll(
            [this](const UEditorEngine::FShouldDisableCPUThrottling& D) { return D.GetHandle() == ThrottleHandle; });
    }
};
IMPLEMENT_MODULE(FGPTLiveBridgeEditorModule, GPTLiveBridgeEditor)
