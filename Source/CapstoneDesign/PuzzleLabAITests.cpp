#include "PuzzleLabAIBridge.h"
#include "PlayerLocationSharingVolume.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleAgentMemoryComponent.h"
#include "NPCCommandComponent.h"
#include "AIController.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Engine/StaticMeshActor.h"
#include "Components/BoxComponent.h"
#include "Components/StaticMeshComponent.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerState.h"
#include "Dom/JsonObject.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "HAL/FileManager.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleLabAIBridgeTest, "Capstone.CausalDiscovery.PuzzleLabAIContract",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleLabAIBridgeTest::RunTest(const FString& Parameters)
{
    // Do NOT begin play: no socket, voice panel, model, navigation, or user evidence files.
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>();
    Observer->bWriteOutputFiles = false;
    auto* Volume = World->SpawnActor<APuzzleContextVolume>();
    auto* Bridge = World->SpawnActor<APuzzleLabAIBridge>();
    auto* Pawn = World->SpawnActor<ACharacter>();
    auto* AI = World->SpawnActor<AAIController>(); AI->Possess(Pawn);
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(Pawn); Memory->bWriteFiles = false;
    Pawn->AddInstanceComponent(Memory); Memory->RegisterComponent(); Memory->InitializeObservation();
    auto* Commands = NewObject<UNPCCommandComponent>(Pawn);
    Pawn->AddInstanceComponent(Commands); Commands->RegisterComponent();
    Bridge->Companion = Pawn;
    auto* Lever = World->SpawnActor<AStaticMeshActor>();
    auto* Plate = World->SpawnActor<AStaticMeshActor>();
    const TArray<FName> LeverTags { TEXT("Observation.Kind.Lever"), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.Both") };
    Lever->Tags = LeverTags;
    Plate->Tags = { TEXT("Observation.Kind.Plate"), TEXT("Observation.Use.Both") };
    auto* LeverDevice = NewObject<UPuzzleDeviceComponent>(Lever);
    Lever->AddInstanceComponent(LeverDevice); LeverDevice->RegisterComponent();
    auto* PlateDevice = NewObject<UPuzzleDeviceComponent>(Plate);
    Plate->AddInstanceComponent(PlateDevice); PlateDevice->RegisterComponent(); PlateDevice->Mode = EPuzzleDeviceMode::Hold;
    Volume->AdditionalActors.Add(Pawn); Volume->AdditionalActors.Add(Lever); Volume->AdditionalActors.Add(Plate);
    Observer->StartRecording();
    const FString LeverId = PuzzleObservationPolicy::AutomaticId(*Lever, TEXT("entity-"));
    const FString PlateId = PuzzleObservationPolicy::AutomaticId(*Plate, TEXT("entity-"));
    const FString Context = TEXT("{\"schema_version\":1,\"session_id\":\"fixture\",\"map_instance_id\":\"fixture_map\",\"observer_id\":\"companion\"}");
    const auto ParseJson = [](const FString& S)
    { TSharedPtr<FJsonObject> O; FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(S), O); return O; };
    const auto Encode = [](const TSharedPtr<FJsonObject>& O)
    { FString S; FJsonSerializer::Serialize(O.ToSharedRef(), TJsonWriterFactory<>::Create(&S)); return S; };
    const FString Text = Bridge->PuzzleAI->BuildGameObservation_Implementation(Context);
    const auto Observation = ParseJson(Text);
    TestTrue(TEXT("Observation generated without old scene graph"), Observation.IsValid());
    TestFalse(TEXT("No authored wiring"), Text.Contains(TEXT("TargetDoor")) || Text.Contains(TEXT("PulseSeconds")) || Text.Contains(TEXT("initial_scene")));
    if (Observation)
    {
        TSharedPtr<FJsonObject> Interact;
        bool bPlate = false, bInvalidHold = false, bUncheckedPlateMove = false, bLeverApproach = false;
        for (const auto& Value : Observation->GetArrayField(TEXT("available_actions")))
        {
            auto C = Value->AsObject();
            if (C->GetStringField(TEXT("action")) == TEXT("interact") && C->GetStringField(TEXT("target_id")) == LeverId) Interact = C;
            if (C->GetStringField(TEXT("action")) == TEXT("occupy_plate") && C->GetStringField(TEXT("target_id")) == PlateId) bPlate = true;
            bInvalidHold |= C->GetStringField(TEXT("action")) == TEXT("hold_plate");
            if (C->GetStringField(TEXT("action")) == TEXT("move_to"))
            {
                bUncheckedPlateMove |= C->GetStringField(TEXT("target_id")) == PlateId;
                bLeverApproach |= C->GetStringField(TEXT("target_id")) == LeverId;
            }
        }
        TestTrue(TEXT("Toggle supports interact"), Interact.IsValid());
        TestTrue(TEXT("Hold supports occupy_plate"), bPlate);
        TestFalse(TEXT("No invented exit-long hold"), bInvalidHold);
        TestFalse(TEXT("Every plate entry requires actual contact confirmation"), bUncheckedPlateMove);
        TestTrue(TEXT("Non-hold device still permits approach without interaction"), bLeverApproach);
        if (Interact)
        {
            auto Command = MakeShared<FJsonObject>(), Action = MakeShared<FJsonObject>();
            Command->SetStringField(TEXT("candidate_id"), Interact->GetStringField(TEXT("candidate_id")));
            Command->SetStringField(TEXT("guard_token"), Interact->GetStringField(TEXT("guard_token")));
            for (const TCHAR* K : { TEXT("action"), TEXT("target_id"), TEXT("arguments") }) Action->SetField(K, Interact->Values[K]);
            Command->SetObjectField(TEXT("action"), Action);
            TestTrue(TEXT("Fresh exact candidate accepted"), Bridge->PuzzleAI->CanExecuteGameAction_Implementation(Encode(Command)));
            Action->GetObjectField(TEXT("arguments"))->SetBoolField(TEXT("force"), true);
            TestFalse(TEXT("Extra argument rejected"), Bridge->PuzzleAI->CanExecuteGameAction_Implementation(Encode(Command)));
            Action->GetObjectField(TEXT("arguments"))->RemoveField(TEXT("force"));
            LeverDevice->Interact(Pawn);
            TestFalse(TEXT("Changed device invalidates old guard"), Bridge->PuzzleAI->CanExecuteGameAction_Implementation(Encode(Command)));
        }
    }
    TestFalse(TEXT("No fabricated occupancy"), PlateDevice->IsOccupiedBy(Pawn));
    TestTrue(TEXT("Sample resolves observed actor"), Observer->ResolveObservedActor(LeverId) == Lever);
    for (const FName Restriction : { FName(TEXT("Observation.Use.Player")), FName(TEXT("Observation.Use.None")) })
    {
        Lever->Tags = { TEXT("Observation.Kind.Lever"), TEXT("Observation.Color.Yellow"), Restriction };
        const auto Restricted = ParseJson(Bridge->PuzzleAI->BuildGameObservation_Implementation(Context));
        bool bInteractOffered = false, bMoveOffered = false;
        for (const auto& Item : Restricted->GetArrayField(TEXT("available_actions")))
        {
            const auto Candidate = Item->AsObject();
            FString Target; Candidate->TryGetStringField(TEXT("target_id"), Target);
            if (Target != LeverId) continue;
            bInteractOffered |= Candidate->GetStringField(TEXT("action")) == TEXT("interact");
            bMoveOffered |= Candidate->GetStringField(TEXT("action")) == TEXT("move_to");
        }
        TestFalse(TEXT("Restricted lever cannot be an AI interact candidate"), bInteractOffered);
        TestTrue(TEXT("May approach a lever to coordinate with player"), bMoveOffered);
    }
    Lever->Tags = LeverTags;
    // Actual executor/device path with no NavMesh. Being within reach must not
    // require a degenerate approach path, or skip physical/permission guards.
    Lever->GetStaticMeshComponent()->SetMobility(EComponentMobility::Movable);
    auto* DeviceBounds = NewObject<UBoxComponent>(Lever);
    Lever->AddInstanceComponent(DeviceBounds); DeviceBounds->SetupAttachment(Lever->GetRootComponent());
    DeviceBounds->SetBoxExtent(FVector(10)); DeviceBounds->SetCollisionProfileName(TEXT("BlockAll")); DeviceBounds->RegisterComponent();
    int32 Interactions = 0;
    const auto Recorded = Observer->OnRecorded.AddLambda([&](const TSharedRef<FJsonObject>& Event)
    {
        FString Action;
        if (Event->TryGetStringField(TEXT("action"), Action) && Action == TEXT("Interact")) ++Interactions;
    });
    const auto ExecuteNear = [&]()
    {
        Bridge->PuzzleAI->BuildGameObservation_Implementation(Context);
        Bridge->PuzzleAI->ExecuteGameAction_Implementation(FGuid::NewGuid().ToString(),
            FString::Printf(TEXT("{\"action\":{\"action\":\"interact\",\"target_id\":\"%s\",\"arguments\":{}}}"), *LeverId));
    };
    LeverDevice->ResetDevice();
    Lever->SetActorLocation(FVector(120, 0, 0));
    ExecuteNear();
    TestTrue(TEXT("In-range interaction works without a navigation path"), LeverDevice->bDeviceActive);
    TestEqual(TEXT("Exactly one real interaction"), Interactions, 1);
    ExecuteNear();
    TestFalse(TEXT("A fresh second operation toggles back"), LeverDevice->bDeviceActive);
    TestEqual(TEXT("Exactly one interaction per operation"), Interactions, 2);
    const auto CanReach = [&](FVector Location)
    {
        Lever->SetActorLocation(Location); Bridge->PuzzleAI->ActivePawn = Pawn;
        return Bridge->PuzzleAI->CanReachInteraction(Lever);
    };
    TestTrue(TEXT("Horizontal reach boundary allowed"), CanReach(FVector(220, 0, 0)));
    TestFalse(TEXT("Beyond horizontal reach rejected"), CanReach(FVector(221, 0, 0)));
    TestTrue(TEXT("Vertical reach boundary allowed"), CanReach(FVector(120, 0, 180)));
    TestFalse(TEXT("Beyond vertical reach rejected"), CanReach(FVector(120, 0, 181)));
    Lever->SetActorLocation(FVector(400, 0, 0));
    const FVector OriginalPawnLocation = Pawn->GetActorLocation();
    TestFalse(TEXT("Current pawn cannot reach a distant lever"), Bridge->PuzzleAI->CanReachInteraction(Lever));
    TestTrue(TEXT("Candidate body position uses the same interaction reach"),
        Bridge->PuzzleAI->CanReachInteractionFrom(Lever, FVector(280, 0, 0)));
    TestFalse(TEXT("Candidate beyond vertical reach is rejected"),
        Bridge->PuzzleAI->CanReachInteractionFrom(Lever, FVector(280, 0, -181)));
    TestTrue(TEXT("Testing candidate positions never moves the real pawn"), Pawn->GetActorLocation().Equals(OriginalPawnLocation));
    Lever->SetActorLocation(FVector(120, 0, 0));
    Lever->Tags = { TEXT("Observation.Kind.Lever"), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.Player") };
    ExecuteNear(); TestEqual(TEXT("Player-only device remains guarded"), Interactions, 2);
    Lever->Tags = LeverTags;
    auto* Wall = World->SpawnActor<AActor>();
    auto* Barrier = NewObject<UBoxComponent>(Wall); Wall->SetRootComponent(Barrier); Wall->AddInstanceComponent(Barrier);
    Barrier->SetBoxExtent(FVector(5, 100, 200)); Barrier->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
    Barrier->SetCollisionResponseToAllChannels(ECR_Ignore); Barrier->SetCollisionResponseToChannel(ECC_Pawn, ECR_Block);
    Barrier->RegisterComponent(); Wall->SetActorLocation(FVector(60, 0, 0));
    TestFalse(TEXT("Transparent pawn-blocking wall prevents reaching through"), CanReach(FVector(120, 0, 0)));
    TestFalse(TEXT("Candidate eye trace also rejects a transparent blocking wall"),
        Bridge->PuzzleAI->CanReachInteractionFrom(Lever, FVector(0, 20, 0)));
    TestTrue(TEXT("An unobstructed candidate on the target side can reach"),
        Bridge->PuzzleAI->CanReachInteractionFrom(Lever, FVector(150, 0, 0)));
    ExecuteNear(); TestEqual(TEXT("Blocked near interaction does not touch device"), Interactions, 2);
    Barrier->SetCollisionResponseToChannel(ECC_Pawn, ECR_Ignore); Barrier->SetCollisionResponseToChannel(ECC_Visibility, ECR_Block);
    TestFalse(TEXT("Visibility-blocking wall prevents reaching through"), CanReach(FVector(120, 0, 0)));
    Wall->Destroy();
    Observer->OnRecorded.Remove(Recorded);
    Bridge->PuzzleAI->ActivePawn.Reset();
    Pawn->SetActorLocation(FVector(5000, 0, 0));
    const auto Outside = ParseJson(Bridge->PuzzleAI->BuildGameObservation_Implementation(Context));
    TestTrue(TEXT("Outside volume still has a valid memory observation"), Outside.IsValid());
    if (Outside)
    {
        TestEqual(TEXT("Only wait is executable outside all volumes"), Outside->GetArrayField(TEXT("available_actions")).Num(), 1);
        for (const auto& Item : Outside->GetArrayField(TEXT("known_objects")))
            TestEqual(TEXT("Outside objects are memories"), Item->AsObject()->GetStringField(TEXT("visibility")), FString(TEXT("remembered")));
        TestTrue(TEXT("Observed experience reaches action input"), Outside->GetObjectField(TEXT("agent_context"))->GetArrayField(TEXT("recent_experiences")).Num() > 0);
    }
    // Korean labels and scope IDs must obey the Node observation byte budget,
    // even when their UTF-16 character count is below the engine's own cap.
    FString Korean; for (int I = 0; I < 100; ++I) Korean += TEXT("가");
    Volume->PuzzleId = FName(*Korean);
    Pawn->SetActorLocation(FVector::ZeroVector);
    for (int I = 0; I < 50; ++I)
    {
        auto* Object = World->SpawnActor<AStaticMeshActor>();
        Object->Tags.Add(TEXT("Observation.Kind.Door"));
#if WITH_EDITOR
        Object->SetActorLabel(Korean + FString::FromInt(I));
#endif
    }
    Memory->RefreshObservation();
    Pawn->SetActorLocation(FVector(5000, 0, 0));
    const FString UnicodeText = Bridge->PuzzleAI->BuildGameObservation_Implementation(Context);
    const auto Unicode = ParseJson(UnicodeText);
    TestTrue(TEXT("Large Korean memory remains usable"), Unicode.IsValid());
    if (Unicode)
    {
        FTCHARToUTF8 Bytes(*UnicodeText);
        TestTrue(TEXT("Observation fits Node's default 32 KiB budget"), Bytes.Length() <= 32768);
        TestTrue(TEXT("Large memories trimmed explicitly"), Unicode->GetObjectField(TEXT("agent_context"))->GetNumberField(TEXT("omitted_remembered_objects")) > 0);
        const FString Directory = FPaths::ProjectSavedDir() / TEXT("Automation");
        IFileManager::Get().MakeDirectory(*Directory, true);
        TestTrue(TEXT("Cross-language observation evidence saved"), FFileHelper::SaveStringToFile(UnicodeText,
            *(Directory / TEXT("PuzzleLabUnicodeObservation.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM));
    }
    Observer->StopRecording();
    TestNull(TEXT("Stopped session cannot resolve stale actors"), Observer->ResolveObservedActor(LeverId));
    Bridge->Destroy();
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleLabPlayerLocationTest, "Capstone.CausalDiscovery.PuzzleLabPlayerLocation",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleLabPlayerLocationTest::RunTest(const FString& Parameters)
{
    // Contract/target checks only: no BeginPlay, navigation, model, sockets or evidence writes.
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>(); Observer->bWriteOutputFiles = false;
    auto* RoomA = World->SpawnActor<APuzzleContextVolume>(); RoomA->PuzzleId = TEXT("Stage_01");
    auto* RoomB = World->SpawnActor<APuzzleContextVolume>(); RoomB->PuzzleId = TEXT("Stage_02");
    RoomB->SetActorLocation(FVector(2000, 0, 0));
    auto* Bridge = World->SpawnActor<APuzzleLabAIBridge>();
    FActorSpawnParameters Spawn; Spawn.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
    auto* Pawn = World->SpawnActor<ACharacter>(FVector(0, 0, 100), FRotator::ZeroRotator, Spawn);
    auto* AI = World->SpawnActor<AAIController>(); AI->Possess(Pawn);
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(Pawn); Memory->bWriteFiles = false;
    Pawn->AddInstanceComponent(Memory); Memory->RegisterComponent(); Memory->InitializeObservation();
    auto* Commands = NewObject<UNPCCommandComponent>(Pawn); Pawn->AddInstanceComponent(Commands); Commands->RegisterComponent();
    Bridge->Companion = Pawn;
    auto* PC = World->SpawnActor<APlayerController>();
    // This isolated world has not run PostInitializeComponents, which normally registers controllers.
    World->AddController(PC);
    TestTrue(TEXT("Fixture controller is registered"), World->GetFirstPlayerController() == PC);
    PC->PlayerState = World->SpawnActor<APlayerState>(); // No GameMode in this isolated fixture.
    auto* Player = World->SpawnActor<ACharacter>(FVector(2000, 0, 100), FRotator::ZeroRotator, Spawn); PC->Possess(Player);
    TestTrue(TEXT("Fixture player is human-controlled"), Player->IsPlayerControlled());
    auto* HiddenLever = World->SpawnActor<AStaticMeshActor>(); HiddenLever->SetActorLocation(FVector(2100, 0, 0));
    HiddenLever->Tags.Add(TEXT("Observation.Kind.Lever"));
    auto* Device = NewObject<UPuzzleDeviceComponent>(HiddenLever);
    HiddenLever->AddInstanceComponent(Device); Device->RegisterComponent();
    const FString PlayerId = PuzzleObservationPolicy::AutomaticId(*Player, TEXT("entity-"));
    const FString LeverId = PuzzleObservationPolicy::AutomaticId(*HiddenLever, TEXT("entity-"));
    auto* Component = Bridge->PuzzleAI.Get();
    Observer->StartRecording();
    TestFalse(TEXT("Player entering the next room does not activate companion collection"), Observer->Entities.Contains(LeverId));
    TestEqual(TEXT("Only companion room appears in recorder layout"), Observer->Layout.Num(), 1);
    const FString Context = TEXT("{\"schema_version\":1,\"session_id\":\"fixture\",\"map_instance_id\":\"fixture_map\",\"observer_id\":\"companion\"}");
    const auto Read = [&]()
    {
        TSharedPtr<FJsonObject> O;
        FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Component->BuildGameObservation_Implementation(Context)), O);
        return O;
    };
    const auto O = Read();
    TestNotNull(TEXT("Cross-room observation"), O.Get());
    if (O)
    {
        int32 PlayerRecords = 0, PlayerActions = 0;
        TSharedPtr<FJsonObject> Move;
        for (const auto& V : O->GetArrayField(TEXT("known_objects")))
        {
            const auto Object = V->AsObject();
            TestNotEqual(TEXT("Other room lever stays undisclosed"), Object->GetStringField(TEXT("id")), LeverId);
            if (Object->GetStringField(TEXT("id")) != PlayerId) continue;
            ++PlayerRecords;
            TestEqual(TEXT("Explicit location provenance"), Object->GetObjectField(TEXT("state"))->GetStringField(TEXT("observation_scope")), FString(TEXT("player_location_exception")));
            TestEqual(TEXT("Only minimal player state"), Object->GetObjectField(TEXT("state"))->Values.Num(), 3);
        }
        for (const auto& V : O->GetArrayField(TEXT("available_actions")))
        {
            const auto C = V->AsObject(); FString Id; C->TryGetStringField(TEXT("target_id"), Id);
            if (Id != PlayerId) continue;
            ++PlayerActions; Move = C;
            TestEqual(TEXT("Player only supports movement"), C->GetStringField(TEXT("action")), FString(TEXT("move_to")));
        }
        TestEqual(TEXT("One live player record"), PlayerRecords, 1);
        TestEqual(TEXT("One player move candidate"), PlayerActions, 1);
        TestTrue(TEXT("Resolve cross-room player"), Component->Resolve(PlayerId) == Player);
        TestNull(TEXT("Cannot resolve undisclosed lever"), Component->Resolve(LeverId));
        if (Move)
        {
            auto Command = MakeShared<FJsonObject>(), Action = MakeShared<FJsonObject>();
            Command->SetStringField(TEXT("candidate_id"), Move->GetStringField(TEXT("candidate_id")));
            Command->SetStringField(TEXT("guard_token"), Move->GetStringField(TEXT("guard_token")));
            for (const TCHAR* K : { TEXT("action"), TEXT("target_id"), TEXT("arguments") }) Action->SetField(K, Move->Values[K]);
            Command->SetObjectField(TEXT("action"), Action);
            FString Encoded; FJsonSerializer::Serialize(Command, TJsonWriterFactory<>::Create(&Encoded));
            Player->SetActorLocation(FVector(2300, 0, 0));
            // Keep this a continuous sub-threshold move. The old fixture's
            // 1000 horizontal + 100 vertical jump was a physical-reset event.
            Pawn->SetActorLocation(FVector(900, 0, 100)); // Neither room contains the AI.
            TestTrue(TEXT("Fresh player position and scope transition preserve movement guard"), Component->CanExecuteGameAction_Implementation(Encoded));
            Component->ActiveTarget = Player; Component->ActiveEntityId = PlayerId;
            Component->ActiveAction = TEXT("move_to"); Component->bPlayerLocationMove = true;
            Component->TargetAtDispatch = Player->GetActorLocation();
            Component->ActiveRespawnEpoch = Memory->GetRespawnEpoch();
            Player->SetActorLocation(FVector(2400, 0, 0));
            TestTrue(TEXT("Player movement does not cancel snapshot move"), Component->ActiveTargetValid());
            Component->bPlayerLocationMove = false;
            TestFalse(TEXT("Other moves retain target movement check"), Component->ActiveTargetValid());
            Component->bPlayerLocationMove = true;
            PC->UnPossess();
            TestFalse(TEXT("Possession loss invalidates active player target"), Component->ActiveTargetValid());
            TestFalse(TEXT("Possession loss invalidates candidate"), Component->CanExecuteGameAction_Implementation(Encoded));
            PC->Possess(Player);
        }
        Pawn->SetActorLocation(FVector(2000, 0, 0));
        const auto Entered = Read();
        bool bLeverNowVisible = false; int32 PlayerCount = 0;
        if (Entered) for (const auto& V : Entered->GetArrayField(TEXT("known_objects")))
        {
            const auto Object = V->AsObject();
            bLeverNowVisible |= Object->GetStringField(TEXT("id")) == LeverId && Object->GetStringField(TEXT("visibility")) == TEXT("visible");
            PlayerCount += Object->GetStringField(TEXT("id")) == PlayerId ? 1 : 0;
        }
        TestTrue(TEXT("Room B lever disclosed only after entry"), bLeverNowVisible);
        TestEqual(TEXT("No duplicate player after entry"), PlayerCount, 1);
    }
    auto* Sharing = World->SpawnActor<APlayerLocationSharingVolume>();
    TestTrue(TEXT("Sharing volume permits cross-room player"), Component->PlayerPawn() == Player);
    Sharing->bEnabled = false;
    TestNull(TEXT("Disabled sharing volume removes player exception"), Component->PlayerPawn());
    Sharing->bEnabled = true;
    Sharing->SetActorLocation(FVector(20000, 0, 0));
    TestNull(TEXT("Outside sharing volume removes player exception"), Component->PlayerPawn());
    Sharing->SetActorLocation(Player->GetActorLocation());
    Sharing->SetActorScale3D(FVector(2, 1, 1));
    Sharing->SetActorRotation(FRotator(0, 45, 0));
    TestTrue(TEXT("Rotated scaled bounds include player"), Sharing->ContainsPoint(Player->GetActorLocation()));
    TestTrue(TEXT("Sharing does not disclose another actor"), !Sharing->ContainsPoint(FVector(50000, 0, 0)));
    Sharing->Destroy();
    TestTrue(TEXT("Removing volumes preserves legacy sharing"), Component->PlayerPawn() == Player);
    Observer->StopRecording(); Bridge->Destroy();
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
