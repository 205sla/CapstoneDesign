#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleContextVolume.h"
#include "PuzzleContextComponent.h"
#include "PuzzleAgentMemoryComponent.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Components/BoxComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "Engine/EngineBaseTypes.h"
#include "EngineUtils.h"
#include "GameFramework/WorldSettings.h"
#include "GameFramework/PlayerController.h"
#include "Misc/AutomationTest.h"
#include "Serialization/JsonSerializer.h"
#include "UObject/UnrealType.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleVolumeOnlyTest, "Capstone.CausalDiscovery.VolumeOnly",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FPuzzleVolumeOnlyTest::RunTest(const FString& Parameters)
{
    TGuardValue<uint64> RestoreFrame(GFrameCounter, GFrameCounter);
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("Isolated world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>();
    Observer->bWriteOutputFiles = false; // No user Saved/AI files touched.
    const auto Tick = [&](int Count)
    { for (int i = 0; i < Count; ++i) { ++GFrameCounter; World->Tick(LEVELTICK_All, 0.11f); } };
    auto* V1 = World->SpawnActor<APuzzleContextVolume>();
    auto* V2 = World->SpawnActor<APuzzleContextVolume>();
    V2->SetActorLocation(FVector(400, 0, 0));
    auto* Door = World->SpawnActor<AStaticMeshActor>();
    Door->Tags.Add(TEXT("Observation.Kind.Door"));
    Door->GetStaticMeshComponent()->SetMobility(EComponentMobility::Movable);
    auto* Ignored = World->SpawnActor<AStaticMeshActor>();
    Ignored->Tags.Add(TEXT("Observation.Kind.Door"));
    Ignored->Tags.Add(TEXT("IgnoreCausalDiscovery"));
    auto* Outside = World->SpawnActor<AStaticMeshActor>();
    Outside->Tags.Add(TEXT("Observation.Kind.Door"));
    Outside->GetStaticMeshComponent()->SetMobility(EComponentMobility::Movable);
    Outside->SetActorLocation(FVector(2000, 0, 0));
    auto* Manager = World->SpawnActor<APlayerController>();
    // Automatic gameplay collection requires a real observing companion in the room.
    auto* Companion = World->SpawnActor<ACharacter>();
    Companion->GetCharacterMovement()->DisableMovement(); // No floor/navigation in this observation-only fixture.
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(Companion); Memory->bWriteFiles = false;
    Companion->AddInstanceComponent(Memory); Memory->RegisterComponent();
    const FString DoorId = PuzzleObservationPolicy::AutomaticId(*Door, TEXT("entity-"));
    TestNull(TEXT("Fixture has no context metadata"), Door->FindComponentByClass<UPuzzleContextComponent>());
    TestTrue(TEXT("No class registration"), V1->AutoIncludeClasses.IsEmpty());
    TestTrue(TEXT("No explicit actor registration"), V1->AdditionalActors.IsEmpty());
    TestFalse(TEXT("Observer initially inactive"), Observer->IsRecording());
    // BeginPlay must follow actor initialization. Otherwise RouteEndPlay skips
    // actors (including Water's buoyancy manager), leaving dangling callback
    // output handles after the test world's physics solver is destroyed.
    World->InitializeActorsForPlay(FURL());
    TestTrue(TEXT("Fixture actors initialized before BeginPlay"), World->AreActorsInitialized());
    // No GameMode/initial exporter, no recorder actor, no BeginIntervention or manual StartRecording.
    World->GetWorldSettings()->NotifyBeginPlay();
    // Character initialization restores its default movement mode. This fixture
    // has no floor; keep the observer fixed after initialization, not before it.
    Companion->GetCharacterMovement()->DisableMovement();
    const FVector ObserverPosition = Companion->GetActorLocation();
    TArray<TWeakObjectPtr<AActor>> BegunActors;
    for (TActorIterator<AActor> It(World); It; ++It) if (It->HasActorBegunPlay())
    {
        TestTrue(TEXT("Every begun actor can receive RouteEndPlay"), It->IsActorInitialized());
        BegunActors.Add(*It);
    }
    Tick(2);
    TestTrue(TEXT("Volume BeginPlay automatically starts recording"), Observer->IsRecording());
    TestTrue(TEXT("Default IDs on overlapping volumes are valid"), Observer->bSampleValid);
    TestEqual(TEXT("Two unnamed volumes have layout entries"), Observer->Layout.Num(), 2);
    TestTrue(TEXT("Kind-tagged engine actor discovered without context component"), Observer->Entities.Contains(DoorId));
    if (const auto* Entity = Observer->Entities.Find(DoorId))
    {
        TestEqual(TEXT("Overlap represented as two scopes, one entity"), Entity->ScopeIds.Num(), 2);
        TestEqual(TEXT("No role guessed from actor class/name"), Entity->Role, FString(TEXT("unknown")));
        TestTrue(TEXT("No action API guessed"), Entity->Actions.IsEmpty());
    }
    TestFalse(TEXT("Ignored actor omitted"), Observer->Entities.Contains(PuzzleObservationPolicy::AutomaticId(*Ignored, TEXT("entity-"))));
    TestFalse(TEXT("Outside actor omitted"), Observer->Entities.Contains(PuzzleObservationPolicy::AutomaticId(*Outside, TEXT("entity-"))));
    TestFalse(TEXT("Manager omitted"), Observer->Entities.Contains(PuzzleObservationPolicy::AutomaticId(*Manager, TEXT("entity-"))));
    const FString Session = Observer->SessionId;
    // Existing gameplay can change state without ever calling an observation API.
    Door->SetActorHiddenInGame(true);
    Door->SetActorLocation(FVector(600, 0, 0));
    Tick(2);
    TestEqual(TEXT("Multiple volumes share one session"), Observer->SessionId, Session);
    TestTrue(TEXT("Moving between scopes preserves identity"), Observer->Entities.Contains(DoorId));
    if (const auto* Entity = Observer->Entities.Find(DoorId))
    {
        TestEqual(TEXT("Current scope updated"), Entity->ScopeIds.Num(), 1);
        TestEqual(TEXT("Periodic observer captures hidden state"), Entity->Snapshot.State.FindRef(TEXT("actor.hidden")), FString(TEXT("true")));
    }
    bool bObservedHiddenChange = false, bScopeUpdate = false;
    int32 Actions = 0;
    for (const auto& Event : Observer->TestEvents)
    {
        const FString Type = Event->GetStringField(TEXT("type"));
        if (Type == TEXT("action")) ++Actions;
        if (Type != TEXT("state_delta")) continue;
        for (const auto& Value : Event->GetArrayField(TEXT("changes")))
            if (Value->AsObject()->GetStringField(TEXT("key")) == DoorId
                && Value->AsObject()->GetStringField(TEXT("property")) == TEXT("actor.hidden")) bObservedHiddenChange = true;
        for (const auto& Value : Event->GetArrayField(TEXT("updated_entities")))
            if (Value->AsObject()->GetStringField(TEXT("key")) == DoorId) bScopeUpdate = true;
    }
    TestTrue(TEXT("Notification-free change is in timeline"), bObservedHiddenChange);
    TestTrue(TEXT("Scope change has replayable metadata upsert"), bScopeUpdate);
    TestEqual(TEXT("No fabricated actions from state changes"), Actions, 0);
    Door->SetActorLocation(FVector(2000, 0, 0)); Tick(2);
    TestFalse(TEXT("Leaving coverage removes from current observed set"), Observer->Entities.Contains(DoorId));
    Door->SetActorLocation(FVector(600, 0, 0)); Tick(2);
    TestTrue(TEXT("Re-entering restores same identity"), Observer->Entities.Contains(DoorId));
    auto* RuntimeBox = NewObject<UBoxComponent>(Door, TEXT("RuntimeProbe"));
    Door->AddInstanceComponent(RuntimeBox); RuntimeBox->SetupAttachment(Door->GetRootComponent()); RuntimeBox->RegisterComponent();
    Tick(2);
    if (const auto* Entity = Observer->Entities.Find(DoorId))
        TestTrue(TEXT("New component fields captured without action notification"), Entity->Snapshot.State.Contains(TEXT("component.RuntimeProbe.location")));
    RuntimeBox->DestroyComponent(); Tick(2);
    if (const auto* Entity = Observer->Entities.Find(DoorId))
        TestFalse(TEXT("Removed component fields do not remain stale"), Entity->Snapshot.State.Contains(TEXT("component.RuntimeProbe.location")));
    // Legacy authoring metadata must not stop automatic discovery or introduce duplicate identity.
    auto* Context = NewObject<UPuzzleContextComponent>(Door);
    Door->AddInstanceComponent(Context); Context->RegisterComponent();
    Context->PuzzleId = TEXT("stale_old_level"); Context->EntityId = TEXT("copied_id");
    Tick(2);
    TestTrue(TEXT("Stale authored zone ignored by automatic collection"), Observer->Entities.Contains(DoorId));
    TestTrue(TEXT("Project package detected from descriptor"), PuzzleObservationPolicy::IsProjectType(APuzzleContextVolume::StaticClass()));
    TestFalse(TEXT("Engine fields are not gameplay fields"), PuzzleObservationPolicy::IsProjectType(AActor::StaticClass()));
    const FProperty* Property = FindFProperty<FProperty>(APuzzleContextVolume::StaticClass(), TEXT("bAutomaticObservation"));
    TestTrue(TEXT("Exposed project boolean is supported"), Property && PuzzleObservationPolicy::IsAutomaticProperty(*Property));
    Property = FindFProperty<FProperty>(UPuzzleContextComponent::StaticClass(), TEXT("Relations"));
    TestFalse(TEXT("Authored reference array not dumped"), Property && PuzzleObservationPolicy::IsAutomaticProperty(*Property));
    FActorSpawnParameters UnicodeA; UnicodeA.Name = FName(TEXT("문_가"));
    FActorSpawnParameters UnicodeB; UnicodeB.Name = FName(TEXT("문_나"));
    auto* NamedA = World->SpawnActor<AStaticMeshActor>(UnicodeA);
    auto* NamedB = World->SpawnActor<AStaticMeshActor>(UnicodeB);
    TestNotEqual(TEXT("Unicode object paths do not collapse through ANSI conversion"),
        PuzzleObservationPolicy::AutomaticId(*NamedA, TEXT("entity-")),
        PuzzleObservationPolicy::AutomaticId(*NamedB, TEXT("entity-")));
    auto* LateVolume = World->SpawnActor<APuzzleContextVolume>();
    LateVolume->SetActorLocation(FVector(5000, 0, 0)); Tick(2);
    TestEqual(TEXT("Late volume does not restart recording"), Observer->SessionId, Session);
    TestEqual(TEXT("Unentered late volume is absent from layout"), Observer->Layout.Num(), 2);
    TestTrue(TEXT("Observation-only fixture keeps the companion in its room"),
        Companion->GetActorLocation().Equals(ObserverPosition, .1f));
    TSharedPtr<FJsonObject> Parsed;
    TestTrue(TEXT("Automatic snapshot is valid JSON"), FJsonSerializer::Deserialize(
        TJsonReaderFactory<>::Create(Observer->GetCurrentStateJson()), Parsed));
    if (Parsed.IsValid()) TestEqual(TEXT("New journal contract version"), Parsed->GetIntegerField(TEXT("schema_version")), 2);
    Door->Destroy(); Tick(2);
    TestFalse(TEXT("Destroyed actor leaves current state"), Observer->Entities.Contains(DoorId));
    Observer->StopRecording();
    TestTrue(TEXT("Fixture EndPlay dispatched"), World->EndPlay(EEndPlayReason::Quit));
    for (const auto& Actor : BegunActors) if (Actor.IsValid())
        TestFalse(TEXT("Begun actors ended before physics teardown"), Actor->HasActorBegunPlay());
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
