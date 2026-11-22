#include "PuzzleFileWriter.h"
#include "Async/Async.h"
#include "HAL/Event.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformProcess.h"
#include "Misc/FileHelper.h"
#include "Misc/ScopeLock.h"

FPuzzleFileWriter::FPuzzleFileWriter()
{
    Idle = FPlatformProcess::GetSynchEventFromPool(true);
    Idle->Trigger();
}
FPuzzleFileWriter::~FPuzzleFileWriter() { FPlatformProcess::ReturnSynchEventToPool(Idle); }
void FPuzzleFileWriter::Enqueue(const FString& Path, FString Text, bool bAppend)
{
    bool bStart = false;
    {
        FScopeLock Lock(&Mutex);
        // Replace only an unwritten snapshot; append journals are never dropped.
        FWrite* Existing = Pending.FindByPredicate([&](const FWrite& W) { return W.Path == Path && W.bAppend == bAppend; });
        if (Existing)
        {
            if (bAppend) Existing->Text += Text;
            else Existing->Text = MoveTemp(Text);
        }
        else Pending.Add({Path, MoveTemp(Text), bAppend});
        if (!bRunning) { bRunning = true; Idle->Reset(); bStart = true; }
    }
    if (bStart) AsyncTask(ENamedThreads::AnyBackgroundThreadNormalTask, [Self = AsShared()]() { Self->Drain(); });
}
void FPuzzleFileWriter::Drain()
{
    for (;;)
    {
        TArray<FWrite> Batch;
        {
            FScopeLock Lock(&Mutex);
            if (Pending.IsEmpty()) { bRunning = false; Idle->Trigger(); return; }
            Batch = MoveTemp(Pending);
        }
        for (const FWrite& W : Batch)
        {
            const FString Destination = W.bAppend ? W.Path : W.Path + TEXT(".tmp");
            const bool bSaved = FFileHelper::SaveStringToFile(W.Text, *Destination,
                FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM, &IFileManager::Get(), W.bAppend ? FILEWRITE_Append : 0);
            const bool bSucceeded = bSaved && (W.bAppend || IFileManager::Get().Move(*W.Path, *Destination, true, true));
            if (!bSucceeded) { FScopeLock Lock(&Mutex); Error = TEXT("diagnostic_write_failed: ") + W.Path; }
        }
    }
}
void FPuzzleFileWriter::Flush() { Idle->Wait(); }
FString FPuzzleFileWriter::GetError() const { FScopeLock Lock(&Mutex); return Error; }
