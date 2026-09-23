#include "GPTLiveRuntimeKey.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLiveRuntimeKeyTest, "GPTLive.Native.RuntimeKey",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGPTLiveRuntimeKeyTest::RunTest(const FString& Parameters)
{
    // Isolated stores + synthetic values only. Never read, change or print the user's current key.
    FGPTLiveRuntimeKey Store;
    TestTrue(TEXT("A fresh editor process has no key"), Store.Get().IsEmpty());
    Store.Set(TEXT("  synthetic-test-key  "));
    {
        FString ConnectionCopy = Store.Get();
        ConnectionCopy.Empty(); // Releasing one session does not release the editor-owned value.
    }
    TestTrue(TEXT("Voice/session teardown keeps the process value"), Store.Get() == TEXT("synthetic-test-key"));
    {
        const FString NextWorldInput = Store.Get();
        TestTrue(TEXT("A new PIE world can initialize its masked field"), NextWorldInput == TEXT("synthetic-test-key"));
    }
    Store.Set(Store.Get());
    TestTrue(TEXT("Remembering the same key is alias-safe"), Store.Get() == TEXT("synthetic-test-key"));
    Store.Set(TEXT("replacement-test-key"));
    TestTrue(TEXT("User can replace the key"), Store.Get() == TEXT("replacement-test-key"));
    Store.Clear();
    TestTrue(TEXT("Explicit clear / module shutdown removes the value"), Store.Get().IsEmpty());
    Store.Set(FString::ChrN(513, TCHAR('x')));
    TestTrue(TEXT("Oversized input is not retained"), Store.Get().IsEmpty());
    Store.Set(TEXT("synthetic-test-key"));
    Store.Set(TEXT(" "));
    TestTrue(TEXT("Deleting the input clears the remembered key"), Store.Get().IsEmpty());
    FGPTLiveRuntimeKey RestartedProcess;
    TestTrue(TEXT("A new store cannot recover another process key"), RestartedProcess.Get().IsEmpty());
    return true;
}
#endif
