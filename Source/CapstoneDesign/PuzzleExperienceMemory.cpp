#include "PuzzleExperienceMemory.h"
#include "Serialization/JsonSerializer.h"

namespace PuzzleExperience
{
    constexpr int32 MaxEpisodes = 64, MaxEntities = 8;
    constexpr double WindowSeconds = 5.;
    FString Encode(const TSharedRef<FJsonObject>& Object)
    {
        FString Text;
        FJsonSerializer::Serialize(Object, TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Text));
        return Text;
    }
    TSharedPtr<FJsonObject> State(const TSharedPtr<FJsonObject>& Entity, const TSet<FString>& ChangedKeys = {})
    {
        if (!Entity || !Entity->GetBoolField(TEXT("ai_relevant"))) return nullptr;
        const FString Kind = Entity->GetStringField(TEXT("model_kind"));
        if (Kind == TEXT("agent") || Kind == TEXT("character")) return nullptr;
        auto Out = MakeShared<FJsonObject>();
        const auto Metadata = Entity->GetObjectField(TEXT("public_metadata"));
        auto Tags = MakeShared<FJsonObject>();
        for (const TCHAR* Key : { TEXT("kind"), TEXT("color"), TEXT("interaction_actor"), TEXT("valid") })
            if (Metadata->HasField(Key)) Tags->SetField(Key, Metadata->Values[Key]);
        Out->SetObjectField(TEXT("metadata"), Tags);
        if (Entity->HasField(TEXT("device_active"))) Out->SetField(TEXT("device_active"), Entity->Values[TEXT("device_active")]);
        const auto Raw = Entity->GetObjectField(TEXT("state"));
        TArray<FString> Keys;
        for (const auto& Pair : Raw->Values) Keys.Add(FString(*Pair.Key));
        // Stable ordering across samples; retain actual geometry as well as BP bools.
        Keys.Sort([&ChangedKeys](const FString& A, const FString& B)
        {
            if (ChangedKeys.Contains(A) != ChangedKeys.Contains(B)) return ChangedKeys.Contains(A);
            const bool AP = A.Contains(TEXT("property.")), BP = B.Contains(TEXT("property."));
            return AP != BP ? AP : A < B;
        });
        auto Fields = MakeShared<FJsonObject>();
        int32 Omitted = 0;
        for (const auto& Key : Keys)
        {
            if (!(Key.Contains(TEXT("property.")) || Key.EndsWith(TEXT(".location")) || Key.EndsWith(TEXT(".rotation")) ||
                Key.EndsWith(TEXT(".hidden")) || Key.EndsWith(TEXT(".visible")) || Key.EndsWith(TEXT(".collision")) ||
                Key == TEXT("actor.collision_enabled"))) continue;
            const FString Value = Raw->GetStringField(Key);
            if (Fields->Values.Num() >= 10 || Key.Len() > 160 || Value.Len() > 100) { ++Omitted; continue; }
            Fields->SetStringField(Key, Value);
        }
        Out->SetObjectField(TEXT("state"), Fields);
        Out->SetNumberField(TEXT("omitted_fields"), Omitted);
        return Out;
    }
    TSharedRef<FJsonObject> Envelope(const TSharedPtr<FJsonObject>& Episode)
    {
        auto Out = MakeShared<FJsonObject>();
        for (const TCHAR* Key : { TEXT("episode_id"), TEXT("trigger_sequence"), TEXT("last_sequence"), TEXT("game_time_seconds"), TEXT("scope_ids") })
            Out->SetField(Key, Episode->Values[Key]);
        // Keep the full archive intact; the model needs changed values rather
        // than eight repeated, mostly unchanged scene snapshots per action.
        auto Compact = MakeShared<FJsonObject>(); Compact->Values = Episode->Values;
        TArray<TSharedPtr<FJsonValue>> Before, Changes;
        for (const auto& Value : Episode->GetArrayField(TEXT("observed_before")))
        {
            const auto Raw = Value->AsObject(); auto Item = MakeShared<FJsonObject>();
            for (const TCHAR* Key : { TEXT("entity_id"), TEXT("metadata"), TEXT("device_active") })
                if (Raw->HasField(Key)) Item->SetField(Key, Raw->Values[Key]);
            Before.Add(MakeShared<FJsonValueObject>(Item));
        }
        for (const auto& Value : Episode->GetArrayField(TEXT("changes")))
        {
            const auto Raw = Value->AsObject(); auto Item = MakeShared<FJsonObject>(); Item->Values = Raw->Values;
            const auto A = Raw->GetObjectField(TEXT("before")), B = Raw->GetObjectField(TEXT("after"));
            for (const TCHAR* Side : { TEXT("before"), TEXT("after") })
            {
                const auto Source = Raw->GetObjectField(Side); auto Snapshot = MakeShared<FJsonObject>();
                Snapshot->Values = Source->Values; auto Fields = MakeShared<FJsonObject>();
                for (const auto& Pair : Source->GetObjectField(TEXT("state"))->Values)
                {
                    const FString Key(*Pair.Key);
                    FString Old, New;
                    const bool bOld = A->GetObjectField(TEXT("state"))->TryGetStringField(Key, Old);
                    const bool bNew = B->GetObjectField(TEXT("state"))->TryGetStringField(Key, New);
                    if (bOld != bNew || Old != New) Fields->SetField(Key, Pair.Value);
                }
                Snapshot->SetObjectField(TEXT("state"), Fields); Item->SetObjectField(Side, Snapshot);
            }
            Changes.Add(MakeShared<FJsonValueObject>(Item));
        }
        Compact->SetArrayField(TEXT("observed_before"), Before);
        Compact->SetArrayField(TEXT("changes"), Changes);
        Out->SetStringField(TEXT("detail"), Encode(Compact));
        return Out;
    }
}

void FPuzzleExperienceMemory::Reset() { Episodes.Reset(); Active.Reset(); Evicted = 0; }
void FPuzzleExperienceMemory::Close(const FString& Reason)
{
    if (!Active) return;
    Active->SetStringField(TEXT("closed_by"), Reason);
    Active.Reset();
}
void FPuzzleExperienceMemory::Advance(double GameTime)
{
    if (Active && GameTime - Active->GetNumberField(TEXT("game_time_seconds")) > PuzzleExperience::WindowSeconds)
        Close(TEXT("window_elapsed"));
}
void FPuzzleExperienceMemory::Record(const TSharedRef<FJsonObject>& Event,
    const TMap<FString, TSharedPtr<FJsonObject>>& Observed, const TSet<FString>& CurrentIds,
    const TArray<FString>& Scopes)
{
    const FString Type = Event->GetStringField(TEXT("type"));
    Advance(Event->GetNumberField(TEXT("game_time_seconds")));
    if (Type == TEXT("scope_changed") || Type == TEXT("observation_gap")) { Close(Type); return; }
    const auto Data = Event->GetObjectField(TEXT("data"));
    const int32 Sequence = FCString::Atoi(*Event->GetStringField(TEXT("event_id")).RightChop(11));
    if (Type == TEXT("action_result"))
    {
        // Results correlate by action ID, even when a relocation retired its window.
        // Never reopen that window or attribute later scene changes to it.
        for (int32 I = Episodes.Num() - 1; I >= 0; --I)
            if (Episodes[I]->GetObjectField(TEXT("action"))->GetStringField(TEXT("action_event_id")) == Data->GetStringField(TEXT("action_event_id")))
            {
                if (!Episodes[I]->HasField(TEXT("action_result")))
                {
                    Episodes[I]->SetObjectField(TEXT("action_result"), Data);
                    Episodes[I]->SetNumberField(TEXT("last_sequence"), Sequence);
                }
                return;
            }
        return;
    }
    if (Type == TEXT("physical_relocation"))
    {
        if (Active && Data->HasTypedField<EJson::Array>(TEXT("changes")))
        {
            Active->SetArrayField(TEXT("physical_changes"), Data->GetArrayField(TEXT("changes")));
            Active->SetNumberField(TEXT("last_sequence"), Sequence);
        }
        return;
    }
    if (Type == TEXT("action"))
    {
        Close(TEXT("next_action"));
        if (Data->GetStringField(TEXT("origin")) != TEXT("interaction")) return;
        const FString Target = Data->GetStringField(TEXT("entity_id"));
        if (!CurrentIds.Contains(Target)) return;
        const auto TargetState = PuzzleExperience::State(Observed.FindRef(Target));
        if (!TargetState) return;
        Active = MakeShared<FJsonObject>();
        Active->SetStringField(TEXT("episode_id"), Event->GetStringField(TEXT("event_id")));
        Active->SetNumberField(TEXT("trigger_sequence"), Sequence);
        Active->SetNumberField(TEXT("last_sequence"), Sequence);
        Active->SetField(TEXT("game_time_seconds"), Event->Values[TEXT("game_time_seconds")]);
        Active->SetNumberField(TEXT("window_seconds"), PuzzleExperience::WindowSeconds);
        Active->SetStringField(TEXT("semantics"), TEXT("witnessed_action_window_not_causal_proof"));
        Active->SetStringField(TEXT("closed_by"), TEXT("pending"));
        Active->SetObjectField(TEXT("action"), Data);
        Active->SetObjectField(TEXT("target_metadata"), TargetState->GetObjectField(TEXT("metadata")));
        TArray<TSharedPtr<FJsonValue>> ScopeValues, Before;
        for (const auto& Scope : Scopes) ScopeValues.Add(MakeShared<FJsonValueString>(Scope));
        Active->SetArrayField(TEXT("scope_ids"), ScopeValues);
        TArray<FString> Keys = CurrentIds.Array(); Keys.Sort(); Keys.Remove(Target); Keys.Insert(Target, 0);
        int32 Omitted = 0;
        for (const auto& Key : Keys)
        {
            auto Snapshot = PuzzleExperience::State(Observed.FindRef(Key));
            if (!Snapshot) continue;
            if (Before.Num() >= PuzzleExperience::MaxEntities) { ++Omitted; continue; }
            Snapshot->SetStringField(TEXT("entity_id"), Key);
            Before.Add(MakeShared<FJsonValueObject>(Snapshot));
        }
        Active->SetArrayField(TEXT("observed_before"), Before);
        Active->SetArrayField(TEXT("changes"), {});
        Active->SetNumberField(TEXT("omitted_entities"), Omitted);
        Active->SetNumberField(TEXT("omitted_changes"), 0);
        Episodes.Add(Active);
        if (Episodes.Num() > PuzzleExperience::MaxEpisodes) { Episodes.RemoveAt(0); ++Evicted; }
        return;
    }
    if (!Active) return;
    if (Type != TEXT("entity_changed") || !Data->HasField(TEXT("before"))) return;
    const auto RawBefore = Data->GetObjectField(TEXT("before")), RawAfter = Data->GetObjectField(TEXT("after"));
    TSet<FString> ChangedKeys;
    const auto BeforeFields = RawBefore->GetObjectField(TEXT("state")), AfterFields = RawAfter->GetObjectField(TEXT("state"));
    for (const auto& Pair : AfterFields->Values)
    {
        const FString Key(*Pair.Key);
        if (!BeforeFields->HasField(Key) || BeforeFields->GetStringField(Key) != Pair.Value->AsString()) ChangedKeys.Add(Key);
    }
    auto Before = PuzzleExperience::State(RawBefore, ChangedKeys);
    auto After = PuzzleExperience::State(RawAfter, ChangedKeys);
    if (!Before || !After || PuzzleExperience::Encode(Before.ToSharedRef()) == PuzzleExperience::Encode(After.ToSharedRef())) return;
    auto Changes = Active->GetArrayField(TEXT("changes"));
    const FString Id = Data->GetStringField(TEXT("entity_id"));
    TSharedPtr<FJsonObject> Change;
    for (const auto& Value : Changes)
        if (Value->AsObject()->GetStringField(TEXT("entity_id")) == Id) { Change = Value->AsObject(); break; }
    if (!Change)
    {
        if (Changes.Num() >= PuzzleExperience::MaxEntities)
        { Active->SetNumberField(TEXT("omitted_changes"), Active->GetNumberField(TEXT("omitted_changes")) + 1); return; }
        Change = MakeShared<FJsonObject>(); Change->SetStringField(TEXT("entity_id"), Id);
        Change->SetObjectField(TEXT("before"), Before);
        Change->SetStringField(TEXT("first_event_id"), Event->GetStringField(TEXT("event_id")));
        Change->SetNumberField(TEXT("sample_count"), 0);
        Changes.Add(MakeShared<FJsonValueObject>(Change));
    }
    // Coalesce animations per entity, retaining endpoints and the number of intermediate samples.
    Change->SetObjectField(TEXT("after"), After);
    Change->SetStringField(TEXT("last_event_id"), Event->GetStringField(TEXT("event_id")));
    Change->SetNumberField(TEXT("sample_count"), Change->GetNumberField(TEXT("sample_count")) + 1);
    Active->SetArrayField(TEXT("changes"), Changes);
    Active->SetNumberField(TEXT("last_sequence"), Sequence);
}
TArray<TSharedPtr<FJsonValue>> FPuzzleExperienceMemory::Export() const
{
    TArray<TSharedPtr<FJsonValue>> Out;
    for (const auto& Episode : Episodes) Out.Add(MakeShared<FJsonValueObject>(Episode));
    return Out;
}
TArray<TSharedPtr<FJsonValue>> FPuzzleExperienceMemory::Select(
    const TMap<FString, TSharedPtr<FJsonObject>>& Observed, const TSet<FString>& CurrentIds,
    const TArray<FString>& Scopes) const
{
    struct FMatch { int32 Index; int32 Score; };
    TArray<FMatch> Matches;
    for (int32 I = 0; I < Episodes.Num(); ++I)
    {
        const auto Episode = Episodes[I], Tags = Episode->GetObjectField(TEXT("target_metadata"));
        if (!Tags->GetBoolField(TEXT("valid"))) continue;
        int32 Score = 0;
        for (const auto& Id : CurrentIds)
        {
            const auto Entity = Observed.FindRef(Id);
            if (!Entity) continue;
            const auto Current = Entity->GetObjectField(TEXT("public_metadata"));
            if (!Current->GetBoolField(TEXT("valid")) || Tags->GetStringField(TEXT("kind")) == TEXT("unknown") ||
                Tags->GetStringField(TEXT("kind")) != Current->GetStringField(TEXT("kind"))) continue;
            Score = FMath::Max(Score, Tags->GetStringField(TEXT("color")) != TEXT("unknown") &&
                Tags->GetStringField(TEXT("color")) == Current->GetStringField(TEXT("color")) ? 5 : 1);
        }
        if (!Score) continue;
        bool bSameScope = false;
        for (const auto& Scope : Episode->GetArrayField(TEXT("scope_ids"))) bSameScope |= Scopes.Contains(Scope->AsString());
        if (bSameScope) Score += 2;
        Matches.Add({ I, Score });
    }
    Matches.Sort([](const FMatch& A, const FMatch& B) { return A.Score != B.Score ? A.Score > B.Score : A.Index > B.Index; });
    TArray<TSharedPtr<FJsonValue>> Out;
    TSet<FString> Groups;
    TSet<int32> Selected;
    int32 Characters = 0;
    // First cover distinct device categories. Two old same-colour levers must
    // not crowd out the only witnessed example of another visible category.
    for (int32 Pass = 0; Pass < 2 && Out.Num() < 3; ++Pass)
    for (const auto& Match : Matches)
    {
        if (Selected.Contains(Match.Index)) continue;
        const auto Tags = Episodes[Match.Index]->GetObjectField(TEXT("target_metadata"));
        const FString Group = Tags->GetStringField(TEXT("kind")) + TEXT(":") + Tags->GetStringField(TEXT("color"));
        if (Pass == 0 && Groups.Contains(Group)) continue;
        auto Item = PuzzleExperience::Envelope(Episodes[Match.Index]);
        const int32 Length = Item->GetStringField(TEXT("detail")).Len();
        if (Length > 10000 || Characters + Length > 14000) continue;
        Out.Add(MakeShared<FJsonValueObject>(Item)); Characters += Length;
        Groups.Add(Group); Selected.Add(Match.Index);
        if (Out.Num() == 3) break;
    }
    return Out; // Relevance order; each episode carries its own chronological event IDs.
}
