#include "Modules/ModuleManager.h"
#include "GPTLiveRuntimeKey.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"

DEFINE_LOG_CATEGORY_STATIC(LogGPTLiveKey, Log, All);

namespace { FGPTLiveRuntimeKey RuntimeKey; }

FGPTLiveRuntimeKey& GetGPTLiveRuntimeKey()
{
    check(IsInGameThread());
    return RuntimeKey;
}

class FGPTLiveBridgeModule : public IModuleInterface
{
public:
    virtual void StartupModule() override
    {
        FString KeyFile;
        if (FParse::Value(FCommandLine::Get(), TEXT("GPTLiveKeyFile="), KeyFile))
        {
            if (RuntimeKey.LoadFromFile(KeyFile))
            {
                UE_LOG(LogGPTLiveKey, Display, TEXT("Startup key loaded into memory for the masked voice field. Voice remains disconnected."));
            }
            else
            {
                UE_LOG(LogGPTLiveKey, Warning, TEXT("Startup key file unavailable or invalid. Enter the key in the voice panel."));
            }
        }
    }
    virtual void ShutdownModule() override { RuntimeKey.Clear(); }
};

IMPLEMENT_MODULE(FGPTLiveBridgeModule, GPTLiveBridge)
