#include "Modules/ModuleManager.h"
#include "GPTLiveRuntimeKey.h"

namespace { FGPTLiveRuntimeKey RuntimeKey; }

FGPTLiveRuntimeKey& GetGPTLiveRuntimeKey()
{
    check(IsInGameThread());
    return RuntimeKey;
}

class FGPTLiveBridgeModule : public IModuleInterface
{
public:
    virtual void ShutdownModule() override { RuntimeKey.Clear(); }
};

IMPLEMENT_MODULE(FGPTLiveBridgeModule, GPTLiveBridge)
