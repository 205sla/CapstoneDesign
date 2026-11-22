#include "PuzzleFileWriter.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "HAL/FileManager.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleFileWriterTest, "Capstone.CausalDiscovery.OrderedDiagnosticWrites",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleFileWriterTest::RunTest(const FString& Parameters)
{
    const FString Directory = FPaths::ProjectSavedDir() / TEXT("Automation/OrderedWrites") / FGuid::NewGuid().ToString();
    IFileManager::Get().MakeDirectory(*Directory, true);
    auto Writer = MakeShared<FPuzzleFileWriter, ESPMode::ThreadSafe>();
    FString Expected;
    for (int32 I = 0; I < 1000; ++I)
    {
        const FString Line = FString::Printf(TEXT("%d\n"), I); Expected += Line;
        Writer->Enqueue(Directory / TEXT("events.jsonl"), Line, true);
        Writer->Enqueue(Directory / TEXT("snapshot.json"), FString::FromInt(I), false);
    }
    Writer->Flush();
    FString Actual, Snapshot;
    TestTrue(TEXT("Journal exists after flush"), FFileHelper::LoadFileToString(Actual, *(Directory / TEXT("events.jsonl"))));
    TestEqual(TEXT("Every append is retained in order"), Actual, Expected);
    TestTrue(TEXT("Snapshot exists after flush"), FFileHelper::LoadFileToString(Snapshot, *(Directory / TEXT("snapshot.json"))));
    TestEqual(TEXT("Latest snapshot survives coalescing"), Snapshot, FString(TEXT("999")));
    TestTrue(TEXT("No write error"), Writer->GetError().IsEmpty());
    // A directory cannot be opened as an append-only journal. Report, never hide, I/O failure.
    Writer->Enqueue(Directory, TEXT("not a file"), true); Writer->Flush();
    TestFalse(TEXT("Asynchronous failure remains observable"), Writer->GetError().IsEmpty());
    return true;
}
#endif
