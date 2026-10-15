#include "GPTLiveRuntimeKey.h"
#include "Misc/AutomationTest.h"
#include "Misc/Paths.h"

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
    const FString File = FPaths::CreateTempFilename(*FPaths::ProjectSavedDir(), TEXT("SyntheticStartupKey"), TEXT(".txt"));
    FFileHelper::SaveStringToFile(TEXT("  synthetic-startup-key\r\n"), *File);
    TestTrue(TEXT("Explicit file import succeeds"), RestartedProcess.LoadFromFile(File));
    TestTrue(TEXT("Imported value is trimmed for the existing masked field"), RestartedProcess.Get() == TEXT("synthetic-startup-key"));
    FFileHelper::SaveStringToFile(FString::ChrN(513, TCHAR('x')), *File);
    TestFalse(TEXT("Overlong key is rejected"), RestartedProcess.LoadFromFile(File));
    FFileHelper::SaveStringToFile(FString::ChrN(5000, TCHAR('x')), *File);
    TestFalse(TEXT("Large files are rejected before loading"), RestartedProcess.LoadFromFile(File));
    FFileHelper::SaveStringToFile(TEXT(" \r\n"), *File);
    TestFalse(TEXT("Empty key is rejected"), RestartedProcess.LoadFromFile(File));
    IFileManager::Get().Delete(*File);
    TestFalse(TEXT("Missing startup file is rejected"), RestartedProcess.LoadFromFile(File));
    TestTrue(TEXT("Failed import does not erase an existing key"), RestartedProcess.Get() == TEXT("synthetic-startup-key"));
    RestartedProcess.Clear();
    TestTrue(TEXT("Clear stays empty until explicitly imported again"), RestartedProcess.Get().IsEmpty());
    return true;
}
#endif
