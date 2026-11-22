#include "PuzzleObservationSubsystem.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Engine/StaticMeshActor.h"
#include "GameFramework/WorldSettings.h"
#include "Dom/JsonObject.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleObservationSchedulingTest, "Capstone.CausalDiscovery.ObservationScheduling",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleObservationSchedulingTest::RunTest(const FString& Parameters)
{
    TGuardValue<uint64> RestoreFrame(GFrameCounter, GFrameCounter);
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>();
    Observer->SessionRootOverride = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("Automation/ObservationScheduling"));
    auto* Room = World->SpawnActor<APuzzleContextVolume>();
    Room->bAutomaticObservation = false; Room->PuzzleId = TEXT("timing_room");
    auto* Lever = World->SpawnActor<AStaticMeshActor>();
    auto* Context = NewObject<UPuzzleContextComponent>(Lever);
    Lever->AddInstanceComponent(Context); Context->RegisterComponent();
    Context->PuzzleId = Room->PuzzleId; Context->EntityId = TEXT("timing_lever");
    auto* Device = NewObject<UPuzzleDeviceComponent>(Lever);
    Lever->AddInstanceComponent(Device); Device->RegisterComponent();
    Device->Mode = EPuzzleDeviceMode::Toggle;
    World->InitializeActorsForPlay(FURL());
    World->GetWorldSettings()->NotifyBeginPlay();
    TestTrue(TEXT("start recording"), Observer->StartRecording(0.05f));
    const FString Path = Observer->GetSessionDirectory() / TEXT("CurrentState.json");
    Observer->FlushDiagnosticFiles();
    FString InitialFile;
    TestTrue(TEXT("first snapshot written immediately"), FFileHelper::LoadFileToString(InitialFile, *Path));
    const auto InitialSnapshot = Observer->GetCurrentStateSnapshot();
    const double InitialRevision = InitialSnapshot->GetNumberField(TEXT("state_revision"));
    const FString EntityKey = Observer->Entities.CreateConstIterator().Key();
    const auto OriginalEntity = InitialSnapshot->GetObjectField(TEXT("entities"))->GetObjectField(EntityKey);
    TestFalse(TEXT("Event-only key does not contaminate cached state"), OriginalEntity->HasField(TEXT("key")));

    int32 Samples = 0;
    const FDelegateHandle Handle = Observer->OnSampled.AddLambda([&Samples]() { ++Samples; });
    Lever->SetActorHiddenInGame(true);
    Observer->SampleNow();
    const auto ChangedEntity = Observer->GetCurrentStateSnapshot()->GetObjectField(TEXT("entities"))->GetObjectField(EntityKey);
    Observer->SampleNow();
    TestEqual(TEXT("explicit samples in one frame are not suppressed"), Samples, 2);
    TestTrue(TEXT("memory snapshot updates before disk deadline"),
        Observer->GetCurrentStateSnapshot()->GetNumberField(TEXT("state_revision")) > InitialRevision);
    TestEqual(TEXT("previous snapshot remains immutable"), InitialSnapshot->GetNumberField(TEXT("state_revision")), InitialRevision);
    TestTrue(TEXT("Unchanged exported entity is reused"), ChangedEntity ==
        Observer->GetCurrentStateSnapshot()->GetObjectField(TEXT("entities"))->GetObjectField(EntityKey));
    TestTrue(TEXT("Changed state replaces exported entity"), OriginalEntity != ChangedEntity);
    TestEqual(TEXT("Previous exported state remains unchanged"),
        OriginalEntity->GetObjectField(TEXT("state"))->GetStringField(TEXT("actor.hidden")), FString(TEXT("false")));
    FString DeferredFile;
    TestTrue(TEXT("diagnostic snapshot remains readable"), FFileHelper::LoadFileToString(DeferredFile, *Path));
    TestEqual(TEXT("periodic snapshot write is deferred"), DeferredFile, InitialFile);
    TSharedPtr<FJsonObject> Parsed;
    TestTrue(TEXT("on-demand JSON valid"), FJsonSerializer::Deserialize(
        TJsonReaderFactory<>::Create(Observer->GetCurrentStateJson()), Parsed));
    if (Parsed) TestEqual(TEXT("JSON accessor returns live revision, not disk revision"),
        Parsed->GetNumberField(TEXT("state_revision")), Observer->GetCurrentStateSnapshot()->GetNumberField(TEXT("state_revision")));

    // Timers created before this isolated world's first tick are pending until
    // that tick ends. Activate them before measuring slow-frame catch-up.
    ++GFrameCounter; World->Tick(LEVELTICK_All, 0.01f);
    Samples = 0;
    ++GFrameCounter; World->Tick(LEVELTICK_All, 0.25f);
    TestEqual(TEXT("slow frame samples once, without timer catch-up burst"), Samples, 1);
    for (int32 I = 0; I < 4; ++I) { ++GFrameCounter; World->Tick(LEVELTICK_All, 0.25f); }
    FString PeriodicFile;
    Observer->FlushDiagnosticFiles();
    TestTrue(TEXT("periodic snapshot readable after deadline"), FFileHelper::LoadFileToString(PeriodicFile, *Path));
    TestNotEqual(TEXT("ordinary disk snapshot refreshes after one game second"), PeriodicFile, InitialFile);

    // Both state transitions must survive even when no world tick separates interactions.
    TestTrue(TEXT("first immediate toggle accepted"), Device->Interact(Lever));
    TestTrue(TEXT("second immediate toggle accepted"), Device->Interact(Lever));
    TestFalse(TEXT("two toggles restore inactive state"), Device->bDeviceActive);
    FString Events;
    Observer->FlushDiagnosticFiles();
    TestTrue(TEXT("event journal readable"), FFileHelper::LoadFileToString(Events,
        *(Observer->GetSessionDirectory() / TEXT("Observations.jsonl"))));
    TArray<FString> Lines; Events.ParseIntoArrayLines(Lines);
    int32 Actions = 0, Results = 0;
    for (const FString& Line : Lines)
    {
        TSharedPtr<FJsonObject> Event;
        if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Line), Event)) continue;
        const FString Type = Event->GetStringField(TEXT("type"));
        Actions += Type == TEXT("action") ? 1 : 0;
        Results += Type == TEXT("action_result") ? 1 : 0;
    }
    TestEqual(TEXT("both actions retained in order-preserving journal"), Actions, 2);
    TestEqual(TEXT("both outcomes retained"), Results, 2);
    Lever->Tags.Add(TEXT("Observation.Color.Purple")); Observer->SampleNow();
    const auto Retagged = Observer->GetCurrentStateSnapshot()->GetObjectField(TEXT("entities"))->GetObjectField(EntityKey);
    TestEqual(TEXT("Runtime tag edit invalidates exported metadata"),
        Retagged->GetObjectField(TEXT("public_metadata"))->GetStringField(TEXT("color")), FString(TEXT("purple")));
    TestEqual(TEXT("Previously published metadata remains unchanged"),
        OriginalEntity->GetObjectField(TEXT("public_metadata"))->GetStringField(TEXT("color")), FString(TEXT("unknown")));
    Observer->StopRecording();
    FString FinalFile;
    TestTrue(TEXT("stop snapshot readable"), FFileHelper::LoadFileToString(FinalFile, *Path));
    Parsed.Reset();
    TestTrue(TEXT("stop snapshot valid"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(FinalFile), Parsed));
    if (Parsed) TestFalse(TEXT("stop forces final snapshot within write interval"), Parsed->GetBoolField(TEXT("recording")));
    Observer->OnSampled.Remove(Handle);
    World->EndPlay(EEndPlayReason::Quit);
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
