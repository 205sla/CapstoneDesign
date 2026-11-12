#include "PuzzleObservationSubsystem.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleConditionComponent.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Engine/EngineBaseTypes.h"
#include "Engine/StaticMeshActor.h"
#include "GameFramework/WorldSettings.h"
#include "Dom/JsonObject.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "HAL/FileManager.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleTemporalTest, "Capstone.CausalDiscovery.TemporalDevices",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleTemporalTest::RunTest(const FString& Parameters)
{
    TGuardValue<uint64> RestoreFrame(GFrameCounter, GFrameCounter);
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>();
    Observer->bWriteOutputFiles = false;
    const auto Tick = [&](int Count)
    { for (int i = 0; i < Count; ++i) { ++GFrameCounter; World->Tick(LEVELTICK_All, 0.1f); } };
    const auto Actor = [&](FName Id, FName Puzzle)
    {
        auto* A = World->SpawnActor<AStaticMeshActor>();
        auto* Context = NewObject<UPuzzleContextComponent>(A); A->AddInstanceComponent(Context); Context->RegisterComponent();
        Context->EntityId = Id; Context->PuzzleId = Puzzle;
        return A;
    };
    const auto Device = [&](AActor* A, EPuzzleDeviceMode Mode)
    {
        auto* D = NewObject<UPuzzleDeviceComponent>(A, TEXT("Device")); A->AddInstanceComponent(D); D->RegisterComponent(); D->Mode = Mode;
        return D;
    };
    auto* V1 = World->SpawnActor<APuzzleContextVolume>(); V1->PuzzleId = TEXT("zone_a");
    auto* V2 = World->SpawnActor<APuzzleContextVolume>(); V2->PuzzleId = TEXT("zone_b");
    // This fixture deliberately exercises the older explicit-scope path. VolumeOnly covers the default.
    V1->bAutomaticObservation = false; V2->bAutomaticObservation = false;
    V1->DeclaredNextPuzzleIds.Add(TEXT("zone_b"));
    AActor* LeverActor = Actor(TEXT("lever"), TEXT("zone_a"));
    AActor* ButtonActor = Actor(TEXT("button"), TEXT("zone_a"));
    AActor* PlateActor = Actor(TEXT("plate"), TEXT("zone_a"));
    AActor* GateActor = Actor(TEXT("gate"), TEXT("zone_a"));
    AActor* OtherLeverActor = Actor(TEXT("lever"), TEXT("zone_b"));
    auto* Lever = Device(LeverActor, EPuzzleDeviceMode::Toggle);
    auto* Button = Device(ButtonActor, EPuzzleDeviceMode::TimedPulse); Button->PulseSeconds = 0.3f;
    auto* Plate = Device(PlateActor, EPuzzleDeviceMode::Hold);
    auto* Condition = NewObject<UPuzzleConditionComponent>(GateActor, TEXT("Condition"));
    GateActor->AddInstanceComponent(Condition); Condition->RegisterComponent();
    Condition->Inputs = { LeverActor, ButtonActor, PlateActor };
    // Synthetic world has no GameMode. Dispatch actor BeginPlay without running the initial exporter.
    World->InitializeActorsForPlay(FURL());
    World->GetWorldSettings()->NotifyBeginPlay();
    TestTrue(TEXT("start observer"), Observer->StartRecording(0.05f));
    TestEqual(TEXT("Only five gameplay actors; engine managers excluded"), Observer->Entities.Num(), 5);
    TestTrue(TEXT("Duplicate local IDs allowed in distinct regions"), Observer->bSampleValid);
    TestFalse(TEXT("No networking settings"), Observer->GetCurrentStateJson().Contains(TEXT("NetUpdateFrequency")));
    TestFalse(TEXT("No authored condition wiring exposed"), Observer->GetCurrentStateJson().Contains(TEXT("Inputs")));
    TestFalse(TEXT("No configured timer revealed as learned rule"), Observer->GetCurrentStateJson().Contains(TEXT("PulseSeconds")));
    TestTrue(TEXT("Lever interaction"), Lever->Interact(OtherLeverActor));
    Tick(15);
    TestTrue(TEXT("Lever holds without re-interaction"), Lever->bDeviceActive);
    Lever->Interact(OtherLeverActor);
    TestFalse(TEXT("Lever second interaction turns off"), Lever->bDeviceActive);
    Lever->Interact(OtherLeverActor);
    Plate->SetOccupant(OtherLeverActor, true);
    TestFalse(TEXT("AND waits for button"), Condition->bIsSatisfied);
    Button->Interact(OtherLeverActor);
    TestTrue(TEXT("Mixed AND all inputs active"), Condition->bIsSatisfied);
    Tick(1); Button->Interact(OtherLeverActor);
    Tick(1); TestTrue(TEXT("Retrigger restarts duration"), Button->bDeviceActive);
    Tick(6); TestFalse(TEXT("Button expires"), Button->bDeviceActive);
    TestFalse(TEXT("Mixed AND closes on expiry"), Condition->bIsSatisfied);
    Plate->SetOccupant(OtherLeverActor, false);
    TestFalse(TEXT("Plate release"), Plate->bDeviceActive);
    Condition->Mode = EPuzzleConditionMode::Any; Condition->EvaluateCondition();
    TestTrue(TEXT("OR active with lever only"), Condition->bIsSatisfied);
    Condition->bLatchUntilReset = true;
    Lever->Interact(OtherLeverActor);
    TestTrue(TEXT("Exit latch permits leaving devices"), Condition->bIsSatisfied);
    Condition->ResetCondition();
    TestFalse(TEXT("Latch reset with all inputs off"), Condition->bIsSatisfied);
    int ActionCount = 0, ExpiryCount = 0, CheckpointCount = 0;
    for (const auto& Event : Observer->TestEvents)
    {
        if (Event->GetStringField(TEXT("type")) == TEXT("checkpoint")) ++CheckpointCount;
        if (Event->GetStringField(TEXT("type")) != TEXT("action")) continue;
        ++ActionCount;
        if (Event->GetStringField(TEXT("origin")) == TEXT("timer"))
        { ++ExpiryCount; TestFalse(TEXT("Timer links to triggering action"), Event->GetStringField(TEXT("related_action_id")).IsEmpty()); }
    }
    TestTrue(TEXT("Concurrent/rapid actions retained"), ActionCount >= 8);
    TestEqual(TEXT("One auto-expiry after retrigger"), ExpiryCount, 1);
    TestTrue(TEXT("No-change checkpoints exist"), CheckpointCount > 0);
    auto* Duplicate = Actor(TEXT("lever"), TEXT("zone_a"));
    Observer->SampleNow(); TestFalse(TEXT("Same scope duplicate fails visibly"), Observer->bSampleValid);
    Duplicate->Destroy(); Observer->SampleNow(); TestTrue(TEXT("Recovers after ID repair"), Observer->bSampleValid);
    auto* OtherContext = OtherLeverActor->FindComponentByClass<UPuzzleContextComponent>();
    OtherContext->PuzzleId = TEXT("DefaultPuzzle");
    Observer->SampleNow(); TestFalse(TEXT("Ambiguous overlapping region rejected"), Observer->bSampleValid);
    OtherContext->PuzzleId = TEXT("zone_b"); Observer->SampleNow();
    TestTrue(TEXT("Explicit region resolves overlapping volume"), Observer->bSampleValid);
    Plate->SetOccupant(OtherLeverActor, true);
    OtherLeverActor->Destroy(); Tick(2);
    TestFalse(TEXT("Destroyed occupant releases hold"), Plate->bDeviceActive);
    TestEqual(TEXT("Despawn removed from latest state"), Observer->Entities.Num(), 4);
    Observer->StopRecording();
    const FString FixtureDir = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("Automation/PuzzleTemporalFixtures"), Observer->SessionId);
    IFileManager::Get().MakeDirectory(*FixtureDir, true);
    FString FixtureEvents;
    for (const auto& Event : Observer->TestEvents)
    {
        FString Line;
        FJsonSerializer::Serialize(Event.ToSharedRef(),
            TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Line));
        FixtureEvents += Line + TEXT("\n");
    }
    TestTrue(TEXT("Synthetic fixture timeline saved separately"), FFileHelper::SaveStringToFile(FixtureEvents,
        *(FixtureDir / TEXT("Observations.jsonl")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM));
    TestTrue(TEXT("Synthetic fixture state saved separately"), FFileHelper::SaveStringToFile(Observer->GetCurrentStateJson(),
        *(FixtureDir / TEXT("CurrentState.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM));
    // Test writes only into fresh GUID session directories, never the user's latest three JSON files.
    Observer->bWriteOutputFiles = true;
    Observer->SessionRootOverride = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("Automation/PuzzleTemporal"));
    TestTrue(TEXT("Disk session one"), Observer->StartRecording());
    const FString First = Observer->SessionDirectory;
    Observer->StopRecording();
    TestTrue(TEXT("Disk session two"), Observer->StartRecording());
    TestNotEqual(TEXT("Restart uses distinct path"), Observer->SessionDirectory, First);
    FString Saved;
    TestTrue(TEXT("Previous snapshot still exists"), FFileHelper::LoadFileToString(Saved, *(First / TEXT("CurrentState.json"))));
    TSharedPtr<FJsonObject> Parsed;
    TestTrue(TEXT("Snapshot JSON valid"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Saved), Parsed));
    Observer->StopRecording();
    World->EndPlay(EEndPlayReason::Quit);
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
