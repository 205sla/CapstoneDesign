#include "PuzzleExperienceMemory.h"
#include "Misc/AutomationTest.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
namespace PuzzleExperienceTest
{
    TSharedRef<FJsonObject> Entity(const FString& Kind, bool bActive = false)
    {
        auto E = MakeShared<FJsonObject>(), Tags = MakeShared<FJsonObject>(), State = MakeShared<FJsonObject>();
        E->SetBoolField(TEXT("ai_relevant"), true);
        E->SetStringField(TEXT("model_kind"), Kind == TEXT("lever") ? TEXT("interactable") : TEXT("observed_object"));
        Tags->SetStringField(TEXT("kind"), Kind); Tags->SetStringField(TEXT("color"), TEXT("yellow"));
        Tags->SetStringField(TEXT("interaction_actor"), TEXT("both")); Tags->SetBoolField(TEXT("valid"), true);
        E->SetObjectField(TEXT("public_metadata"), Tags);
        if (Kind == TEXT("lever")) E->SetBoolField(TEXT("device_active"), bActive);
        State->SetStringField(TEXT("property.bDoorOpen"), bActive ? TEXT("True") : TEXT("False"));
        E->SetObjectField(TEXT("state"), State); return E;
    }
    TSharedRef<FJsonObject> Event(int32 Sequence, const FString& Type, const TSharedRef<FJsonObject>& Data, double Time = 1.)
    {
        auto E = MakeShared<FJsonObject>(); E->SetStringField(TEXT("event_id"), FString::Printf(TEXT("experience:%d"), Sequence));
        E->SetStringField(TEXT("type"), Type); E->SetObjectField(TEXT("data"), Data);
        E->SetNumberField(TEXT("game_time_seconds"), Time); return E;
    }
    TSharedRef<FJsonObject> Action(const FString& Id, const FString& ActionId)
    {
        auto D = MakeShared<FJsonObject>(); D->SetStringField(TEXT("entity_id"), Id);
        D->SetStringField(TEXT("action_event_id"), ActionId); D->SetStringField(TEXT("action"), TEXT("Interact"));
        D->SetStringField(TEXT("origin"), TEXT("interaction")); return D;
    }
}
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleExperienceMemoryTest, "Capstone.CausalDiscovery.RelatedActionEpisodes",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleExperienceMemoryTest::RunTest(const FString& Parameters)
{
    FPuzzleExperienceMemory Memory;
    TMap<FString, TSharedPtr<FJsonObject>> Seen;
    Seen.Add(TEXT("lever_a"), PuzzleExperienceTest::Entity(TEXT("lever")));
    Seen.Add(TEXT("lever_b"), PuzzleExperienceTest::Entity(TEXT("lever")));
    Seen.Add(TEXT("door"), PuzzleExperienceTest::Entity(TEXT("door")));
    TSet<FString> Current { TEXT("lever_a"), TEXT("lever_b"), TEXT("door") };
    const TArray<FString> RoomA { TEXT("room_a") }, RoomB { TEXT("room_b") };
    Memory.Record(PuzzleExperienceTest::Event(1, TEXT("action"), PuzzleExperienceTest::Action(TEXT("lever_a"), TEXT("action:1"))), Seen, Current, RoomA);
    auto Change = MakeShared<FJsonObject>(); Change->SetStringField(TEXT("entity_id"), TEXT("lever_a"));
    Change->SetObjectField(TEXT("before"), Seen[TEXT("lever_a")]);
    Seen[TEXT("lever_a")] = PuzzleExperienceTest::Entity(TEXT("lever"), true);
    Change->SetObjectField(TEXT("after"), Seen[TEXT("lever_a")]);
    Memory.Record(PuzzleExperienceTest::Event(2, TEXT("entity_changed"), Change), Seen, Current, RoomA);
    Memory.Record(PuzzleExperienceTest::Event(3, TEXT("action"), PuzzleExperienceTest::Action(TEXT("lever_b"), TEXT("action:2"))), Seen, Current, RoomA);
    // More than ten bools must not hide the actual moving door component.
    const auto Closed = Seen[TEXT("door")];
    for (int32 I = 0; I < 20; ++I) Closed->GetObjectField(TEXT("state"))->SetStringField(FString::Printf(TEXT("property.Flag%d"), I), TEXT("False"));
    auto Moving = PuzzleExperienceTest::Entity(TEXT("door"));
    Moving->GetObjectField(TEXT("state"))->Values = Closed->GetObjectField(TEXT("state"))->Values;
    Closed->GetObjectField(TEXT("state"))->SetStringField(TEXT("component.Door.location"), TEXT("0,0,0"));
    Moving->GetObjectField(TEXT("state"))->SetStringField(TEXT("component.Door.location"), TEXT("0,100,0"));
    Change = MakeShared<FJsonObject>(); Change->SetStringField(TEXT("entity_id"), TEXT("door"));
    Change->SetObjectField(TEXT("before"), Closed); Change->SetObjectField(TEXT("after"), Moving);
    Memory.Record(PuzzleExperienceTest::Event(4, TEXT("entity_changed"), Change), Seen, Current, RoomA);
    Memory.Record(PuzzleExperienceTest::Event(5, TEXT("entity_changed"), Change), Seen, Current, RoomA);
    Memory.Record(PuzzleExperienceTest::Event(6, TEXT("scope_changed"), MakeShared<FJsonObject>()), Seen, Current, RoomB);
    for (int32 I = 7; I < 207; ++I)
        Memory.Record(PuzzleExperienceTest::Event(I, TEXT("entity_observed"), MakeShared<FJsonObject>()), Seen, Current, RoomB);
    Seen.Add(TEXT("new_lever"), PuzzleExperienceTest::Entity(TEXT("lever")));
    Current = { TEXT("new_lever") };
    auto Selected = Memory.Select(Seen, Current, RoomB);
    TestEqual(TEXT("Two first-room actions survive over 128 subsequent observations"), Selected.Num(), 2);
    if (Selected.Num() == 2)
    {
        TSharedPtr<FJsonObject> Detail;
        FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Selected[0]->AsObject()->GetStringField(TEXT("detail"))), Detail);
        TestEqual(TEXT("Episode closed on leaving"), Detail->GetStringField(TEXT("closed_by")), FString(TEXT("scope_changed")));
        const auto Changes = Detail->GetArrayField(TEXT("changes"));
        TestEqual(TEXT("Animation samples coalesced"), Changes.Num(), 1);
        TestEqual(TEXT("Repeated sample count disclosed"), Changes[0]->AsObject()->GetNumberField(TEXT("sample_count")), 2.);
        TestTrue(TEXT("Moving mesh kept even with stale BP bool"), Changes[0]->AsObject()->GetObjectField(TEXT("after"))->GetObjectField(TEXT("state"))->HasField(TEXT("component.Door.location")));
        bool bPriorLeverOn = false;
        for (const auto& Value : Detail->GetArrayField(TEXT("observed_before")))
            if (Value->AsObject()->GetStringField(TEXT("entity_id")) == TEXT("lever_a")) bPriorLeverOn = Value->AsObject()->GetBoolField(TEXT("device_active"));
        TestTrue(TEXT("Second action remembers first lever already active"), bPriorLeverOn);
        Memory.Record(PuzzleExperienceTest::Event(208, TEXT("entity_changed"), Change), Seen, Current, RoomB);
        TestEqual(TEXT("No changes after leaving added to old episode"), Memory.Select(Seen, Current, RoomB)[0]->AsObject()->GetStringField(TEXT("detail")), Selected[0]->AsObject()->GetStringField(TEXT("detail")));
    }
    TestEqual(TEXT("Unknown rooms cannot trigger global retrieval"), Memory.Select(Seen, {}, {}).Num(), 0);
    {
        FPuzzleExperienceMemory Diverse;
        auto OtherColor = PuzzleExperienceTest::Entity(TEXT("lever"));
        OtherColor->GetObjectField(TEXT("public_metadata"))->SetStringField(TEXT("color"), TEXT("blue"));
        Seen.Add(TEXT("other_color"), OtherColor);
        TSet<FString> Both { TEXT("new_lever"), TEXT("other_color") };
        Diverse.Record(PuzzleExperienceTest::Event(1, TEXT("action"), PuzzleExperienceTest::Action(TEXT("other_color"), TEXT("a:1"))), Seen, Both, RoomA);
        for (int32 I = 2; I < 6; ++I)
            Diverse.Record(PuzzleExperienceTest::Event(I, TEXT("action"), PuzzleExperienceTest::Action(TEXT("new_lever"), FString::FromInt(I))), Seen, Both, RoomA);
        const auto Retrieved = Diverse.Select(Seen, Both, RoomB);
        bool bOtherColor = false;
        for (const auto& Value : Retrieved)
        {
            TSharedPtr<FJsonObject> Detail;
            FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Value->AsObject()->GetStringField(TEXT("detail"))), Detail);
            bOtherColor |= Detail->GetObjectField(TEXT("target_metadata"))->GetStringField(TEXT("color")) == TEXT("blue");
        }
        TestTrue(TEXT("Recent same-colour duplicates cannot evict another visible category"), bOtherColor);
        TestEqual(TEXT("Retrieval remains within the wire contract"), Retrieved.Num(), 3);
        TestEqual(TEXT("Projection leaves the full archive intact"), Diverse.Export().Num(), 5);
    }
    for (int32 I = 209; I < 280; ++I)
        Memory.Record(PuzzleExperienceTest::Event(I, TEXT("action"), PuzzleExperienceTest::Action(TEXT("new_lever"), FString::FromInt(I))), Seen, Current, RoomB);
    TestEqual(TEXT("Archive bounded"), Memory.Export().Num(), 64);
    TestTrue(TEXT("Evictions disclosed"), Memory.GetEvictedCount() > 0);
    Memory.Advance(7.);
    TestEqual(TEXT("Observation window expires"), Memory.Export().Last()->AsObject()->GetStringField(TEXT("closed_by")), FString(TEXT("window_elapsed")));
    Memory.Reset();
    TestEqual(TEXT("New session clears episodes"), Memory.Export().Num(), 0);
    TestEqual(TEXT("New session clears omitted count"), Memory.GetEvictedCount(), 0);
    // A location discontinuity closes attribution, not the exact-ID outcome ledger.
    TMap<FString, TSharedPtr<FJsonObject>> LocalSeen;
    LocalSeen.Add(TEXT("control"), PuzzleExperienceTest::Entity(TEXT("lever")));
    TSet<FString> LocalIds { TEXT("control") };
    Memory.Record(PuzzleExperienceTest::Event(1, TEXT("action"), PuzzleExperienceTest::Action(TEXT("control"), TEXT("relocation:1"))), LocalSeen, LocalIds, RoomA);
    auto Relocation = MakeShared<FJsonObject>();
    auto Delta = MakeShared<FJsonObject>(); Delta->SetStringField(TEXT("entity_id"), TEXT("observer"));
    auto Before = MakeShared<FJsonObject>(), After = MakeShared<FJsonObject>();
    auto OldFields = MakeShared<FJsonObject>(), NewFields = MakeShared<FJsonObject>(), Meta = MakeShared<FJsonObject>();
    Meta->SetStringField(TEXT("kind"), TEXT("agent")); Meta->SetStringField(TEXT("color"), TEXT("unknown"));
    OldFields->SetStringField(TEXT("actor.location"), TEXT("0,0,0")); NewFields->SetStringField(TEXT("actor.location"), TEXT("3000,100,0"));
    Before->SetObjectField(TEXT("metadata"), Meta); Before->SetObjectField(TEXT("state"), OldFields);
    After->SetObjectField(TEXT("metadata"), Meta); After->SetObjectField(TEXT("state"), NewFields);
    Delta->SetObjectField(TEXT("before"), Before); Delta->SetObjectField(TEXT("after"), After);
    Relocation->SetArrayField(TEXT("changes"), { MakeShared<FJsonValueObject>(Delta) });
    Memory.Record(PuzzleExperienceTest::Event(2, TEXT("physical_relocation"), Relocation), LocalSeen, LocalIds, RoomA);
    Memory.Record(PuzzleExperienceTest::Event(3, TEXT("observation_gap"), MakeShared<FJsonObject>()), LocalSeen, LocalIds, RoomA);
    auto Outcome = PuzzleExperienceTest::Action(TEXT("control"), TEXT("relocation:1")); Outcome->SetStringField(TEXT("outcome"), TEXT("accepted"));
    Memory.Record(PuzzleExperienceTest::Event(4, TEXT("action_result"), Outcome), LocalSeen, LocalIds, RoomB);
    const auto Episode = Memory.Export()[0]->AsObject();
    TestTrue(TEXT("Exact result survives closed observation window"), Episode->HasField(TEXT("action_result")));
    TestEqual(TEXT("Disclosed physical change remains"), Episode->GetArrayField(TEXT("physical_changes")).Num(), 1);
    TestEqual(TEXT("Result does not reopen attribution"), Episode->GetStringField(TEXT("closed_by")), FString(TEXT("observation_gap")));
    auto Unrelated = PuzzleExperienceTest::Action(TEXT("control"), TEXT("other:1")); Unrelated->SetStringField(TEXT("outcome"), TEXT("rejected"));
    Memory.Record(PuzzleExperienceTest::Event(5, TEXT("action_result"), Unrelated), LocalSeen, LocalIds, RoomB);
    TestEqual(TEXT("Unrelated result cannot overwrite accepted outcome"), Episode->GetObjectField(TEXT("action_result"))->GetStringField(TEXT("outcome")), FString(TEXT("accepted")));
    return true;
}
#endif
