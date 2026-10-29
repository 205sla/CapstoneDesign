#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"

/** Bounded, per-session witness memory. An action window is evidence, never a causal rule. */
class FPuzzleExperienceMemory
{
public:
    void Reset();
    void Record(const TSharedRef<FJsonObject>& Event,
        const TMap<FString, TSharedPtr<FJsonObject>>& Observed, const TSet<FString>& CurrentIds,
        const TArray<FString>& Scopes);
    void Advance(double GameTime);
    void Close(const FString& Reason);
    TArray<TSharedPtr<FJsonValue>> Select(const TMap<FString, TSharedPtr<FJsonObject>>& Observed,
        const TSet<FString>& CurrentIds, const TArray<FString>& Scopes) const;
    TArray<TSharedPtr<FJsonValue>> Export() const;
    int32 GetEvictedCount() const { return Evicted; }
    int32 Num() const { return Episodes.Num(); }
private:
    TArray<TSharedPtr<FJsonObject>> Episodes;
    TSharedPtr<FJsonObject> Active;
    int32 Evicted = 0;
};
