#pragma once

#include "CoreMinimal.h"

/** Ordered diagnostic I/O. Only immutable text crosses the worker boundary. */
class FPuzzleFileWriter : public TSharedFromThis<FPuzzleFileWriter, ESPMode::ThreadSafe>
{
public:
    FPuzzleFileWriter();
    ~FPuzzleFileWriter();
    void Enqueue(const FString& Path, FString Text, bool bAppend);
    void Flush();
    FString GetError() const;
private:
    struct FWrite { FString Path, Text; bool bAppend; };
    void Drain();
    mutable FCriticalSection Mutex;
    TArray<FWrite> Pending;
    bool bRunning = false;
    class FEvent* Idle = nullptr;
    FString Error;
};
