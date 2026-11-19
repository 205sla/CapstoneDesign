#include "CoordinatorPuzzleBridge.h"
#include "InitialLevelStateExporterSubsystem.h"
#include "NPCCommandComponent.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleLabAIBridge.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FCoordinatorLocalStopTest, "Capstone.Coordinator.LocalStop",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FCoordinatorLocalStopTest::RunTest(const FString& Parameters)
{
    auto* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Pawn = World->SpawnActor<ACharacter>();
    auto* Commands = NewObject<UNPCCommandComponent>(Pawn);
    Pawn->AddInstanceComponent(Commands); Commands->RegisterComponent();
    auto* Bridge = World->SpawnActor<ACoordinatorPuzzleBridge>();
    Bridge->Puzzle->BoundCommands = Commands;
    int32 Notifications = 0;
    Commands->CommandInterceptor.BindLambda([&](const FString& Text, AActor*)
    { ++Notifications; TestEqual(TEXT("Canonical stop"), Text, FString(TEXT("stop"))); return Bridge->Puzzle->RouteCommand(Text, nullptr); });
    for (const FString Text : { FString(TEXT("멈춰")), FString(TEXT("정지")), FString(TEXT("STOP")) })
    {
        Pawn->GetCharacterMovement()->Velocity = FVector(400, 0, 0);
        const int32 Before = Notifications;
        Commands->SubmitCommand(Text);
        TestEqual(TEXT("Coordinator notified once"), Notifications, Before + 1);
        TestTrue(TEXT("Intercepted stop still stops local movement"), Pawn->GetVelocity().IsNearlyZero());
    }
    Pawn->GetCharacterMovement()->Velocity = FVector(400, 0, 0);
    Commands->StopCommand();
    TestTrue(TEXT("Direct stop also stops local movement"), Pawn->GetVelocity().IsNearlyZero());
    auto* Lab = World->SpawnActor<APuzzleLabAIBridge>(); Lab->PuzzleAI->BoundCommands = Commands;
    Commands->CommandInterceptor.BindLambda([&](const FString& Text, AActor*) { return Lab->PuzzleAI->RouteCommand(Text, nullptr); });
    Pawn->GetCharacterMovement()->Velocity = FVector(400, 0, 0);
    Commands->SubmitCommand(TEXT("멈춰"));
    TestTrue(TEXT("Disconnected Puzzle Lab also permits local stop"), Pawn->GetVelocity().IsNearlyZero());
    Commands->CommandInterceptor.Unbind();
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FCoordinatorInputLifecycleTest, "Capstone.Coordinator.InputLifecycle",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FCoordinatorInputLifecycleTest::RunTest(const FString& Parameters)
{
    auto* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Pawn = World->SpawnActor<ACharacter>();
    auto* Commands = NewObject<UNPCCommandComponent>(Pawn);
    Pawn->AddInstanceComponent(Commands); Commands->RegisterComponent();
    auto* Bridge = World->SpawnActor<ACoordinatorPuzzleBridge>();
    auto* Component = Bridge->Puzzle.Get();
    Component->BoundCommands = Commands;
    const auto Status = [&]()
    {
        auto Message = Component->UGPTLiveGameComponent::Hello();
        Message->SetStringField(TEXT("type"), TEXT("game.coordinator.status"));
        Message->SetStringField(TEXT("session_id"), TEXT("review_session"));
        Message->SetStringField(TEXT("command_id"), TEXT("pending"));
        Message->SetStringField(TEXT("state"), TEXT("completed"));
        return Message;
    };
    for (const FString State : { FString(TEXT("completed")), FString(TEXT("cancelled")), FString(TEXT("failed")) })
    {
        auto Message = Status(); Message->SetStringField(TEXT("state"), State);
        Component->InputContext = Message; Component->PendingInput = TEXT("pending");
        Component->HandleMessage(Message);
        TestTrue(TEXT("Terminal releases input correlation"), Component->PendingInput.IsEmpty());
    }
    auto Closed = Status(); Closed->RemoveField(TEXT("command_id")); Closed->SetBoolField(TEXT("closed"), true);
    Component->InputContext = Closed; Component->PendingInput = TEXT("pending");
    Component->HandleMessage(Closed);
    TestFalse(TEXT("Session close clears context without command id"), Component->InputContext.IsValid());
    TestTrue(TEXT("Session close releases input correlation"), Component->PendingInput.IsEmpty());
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FCoordinatorInitialGraphTest, "Capstone.Coordinator.OverlappingInitialGraph",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FCoordinatorInitialGraphTest::RunTest(const FString& Parameters)
{
    auto* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Agent = World->SpawnActor<ACharacter>();
    auto* Target = World->SpawnActor<AActor>();
    Agent->Tags.Add(TEXT("AI")); Target->Tags.Add(TEXT("PressurePlate"));
    auto* Context = NewObject<UPuzzleContextComponent>(Agent);
    Agent->AddInstanceComponent(Context); Context->RegisterComponent();
    Context->Role = EPuzzleEntityRole::Agent; Context->EntityId = TEXT("agent_one");
    FPuzzleEntityRelation EntityRelation; EntityRelation.Predicate = TEXT("near"); EntityRelation.Target = Target;
    Context->Relations.Add(EntityRelation);
    for (int I = 0; I < 2; ++I)
    {
        auto* Volume = World->SpawnActor<APuzzleContextVolume>(); Volume->PuzzleId = TEXT("two_plate_door");
        Volume->bAutomaticObservation = false; // This test exercises the explicitly authored legacy initial graph.
        Volume->AdditionalActors.Add(Agent); Volume->AdditionalActors.Add(Target);
        FPuzzleVolumeRelation Relation; Relation.Subject = Agent; Relation.Predicate = TEXT("near"); Relation.Object = Target;
        Volume->Relations.Add(Relation);
    }
    const FString Path = FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AI/InitialGameState.json"));
    FString Prior;
    const bool bHadPrior = FFileHelper::LoadFileToString(Prior, *Path);
    auto* Exporter = World->GetSubsystem<UInitialLevelStateExporterSubsystem>();
    Exporter->OnWorldBeginPlay(*World);
    TSharedPtr<FJsonObject> Scene;
    TestTrue(TEXT("Initial scene parses"), FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Exporter->GetInitialStateJson()), Scene));
    if (Scene)
    {
        const auto& Puzzles = Scene->GetArrayField(TEXT("puzzles"));
        TestEqual(TEXT("Overlapping volumes share one graph"), Puzzles.Num(), 1);
        if (Puzzles.Num() == 1)
        {
            const auto Graph = Puzzles[0]->AsObject();
            TestEqual(TEXT("Each actor exported once"), Graph->GetArrayField(TEXT("entities")).Num(), 2);
            TestEqual(TEXT("Repeated component and volume relation exported once"), Graph->GetArrayField(TEXT("relations")).Num(), 1);
        }
    }
    // Automatic room observation must not also produce a full-map prior at startup.
    // BeginPlay is a one-shot world lifecycle hook. Use a separate startup world
    // for the automatic-volume case instead of invoking the same hook twice.
    auto* AutomaticWorld = UWorld::CreateWorld(EWorldType::Game, false);
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(AutomaticWorld);
    auto* AutomaticVolume = AutomaticWorld->SpawnActor<APuzzleContextVolume>();
    AutomaticVolume->bAutomaticObservation = true;
    auto* AutomaticExporter = AutomaticWorld->GetSubsystem<UInitialLevelStateExporterSubsystem>();
    FString BeforeSkip; FFileHelper::LoadFileToString(BeforeSkip, *Path);
    AutomaticExporter->OnWorldBeginPlay(*AutomaticWorld);
    TestTrue(TEXT("Automatic rooms suppress full-map prior in memory"), AutomaticExporter->GetInitialStateJson().IsEmpty());
    FString AfterSkip; FFileHelper::LoadFileToString(AfterSkip, *Path);
    TestEqual(TEXT("Automatic rooms do not overwrite old full-map evidence"), AfterSkip, BeforeSkip);
    GEngine->DestroyWorldContext(AutomaticWorld); AutomaticWorld->DestroyWorld(false);
    if (bHadPrior) FFileHelper::SaveStringToFile(Prior, *Path, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
