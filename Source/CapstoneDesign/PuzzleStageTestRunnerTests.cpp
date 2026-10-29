#include "PuzzleStageTestRunner.h"
#include "PuzzleAgentMemoryComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleObservationSubsystem.h"
#include "AIController.h"
#include "Components/BoxComponent.h"
#include "Engine/Engine.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerState.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FPuzzleStageTestRunnerTest, "Capstone.Puzzle.ScriptedStageTest",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FPuzzleStageTestRunnerTest::RunTest(const FString& Parameters)
{
    // Isolated guards/state test. Arrival is simulated; no BeginPlay, nav build, model or disk I/O.
    auto* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    auto* Observer = World->GetSubsystem<UPuzzleObservationSubsystem>(); Observer->bWriteOutputFiles = false;
    auto* RoomA = World->SpawnActor<APuzzleContextVolume>(); RoomA->PuzzleId = TEXT("stage_a");
    auto* RoomB = World->SpawnActor<APuzzleContextVolume>(); RoomB->PuzzleId = TEXT("stage_b");
    RoomB->SetActorLocation(FVector(2000, 0, 0));
    FActorSpawnParameters Spawn; Spawn.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
    auto* Pawn = World->SpawnActor<ACharacter>(FVector(0, 0, 100), FRotator::ZeroRotator, Spawn);
    auto* Player = World->SpawnActor<ACharacter>(FVector(0, 300, 100), FRotator::ZeroRotator, Spawn);
    auto* AI = World->SpawnActor<AAIController>(); AI->Possess(Pawn);
    // No GameMode/BeginPlay runs in this fixture. Supply the PlayerState normally
    // created there so IsPlayerControlled exercises the real runtime guard.
    auto* PC = World->SpawnActor<APlayerController>();
    PC->PlayerState = World->SpawnActor<APlayerState>();
    PC->Possess(Player);
    TestTrue(TEXT("Fixture represents a human-controlled pawn"), Player->IsPlayerControlled());
    auto* Memory = NewObject<UPuzzleAgentMemoryComponent>(Pawn); Memory->bWriteFiles = false;
    Pawn->AddInstanceComponent(Memory); Memory->RegisterComponent(); Memory->InitializeObservation();
    auto MakeLever = [&](FVector Location, const TCHAR* Color, const TCHAR* User)
    {
        auto* Lever = World->SpawnActor<AStaticMeshActor>(); Lever->SetActorLocation(Location);
        Lever->Tags = { TEXT("Observation.Kind.Lever"), FName(Color), FName(User) };
        auto* Device = NewObject<UPuzzleDeviceComponent>(Lever); Device->Mode = EPuzzleDeviceMode::Toggle;
        Lever->AddInstanceComponent(Device); Device->RegisterComponent();
        return Lever;
    };
    auto* Runner = World->SpawnActor<APuzzleStageTestRunner>();
    Runner->SetActorLocation(FVector(1800, 0, 0)); Runner->ExitZone->SetRelativeLocation(FVector(400, 0, 100));
    Runner->Companion = Pawn; Runner->Player = Player; Runner->FirstVolume = RoomA; Runner->SecondVolume = RoomB;
    Runner->FirstAILever = MakeLever(FVector(150, 0, 100), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.AI"));
    Runner->FirstPlayerLever = MakeLever(FVector(150, 300, 100), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.Player"));
    Runner->BrownAI1 = MakeLever(FVector(1900, 0, 100), TEXT("Observation.Color.Brown"), TEXT("Observation.Use.AI"));
    Runner->BrownPlayer = MakeLever(FVector(2000, 0, 100), TEXT("Observation.Color.Brown"), TEXT("Observation.Use.Player"));
    Runner->BrownAI3 = MakeLever(FVector(2100, 0, 100), TEXT("Observation.Color.Brown"), TEXT("Observation.Use.AI"));
    Runner->FinalAILever = MakeLever(FVector(2200, 0, 100), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.AI"));
    Runner->FinalPlayerLever = MakeLever(FVector(2200, 200, 100), TEXT("Observation.Color.Yellow"), TEXT("Observation.Use.Player"));
    TestTrue(TEXT("Valid route starts"), Runner->StartTest());
    TestTrue(TEXT("Current AI lever permitted"), Runner->HasInteractionAccess(Runner->FirstAILever));
    TestFalse(TEXT("Player lever never gains AI access"), Runner->HasInteractionAccess(Runner->FirstPlayerLever));
    TestFalse(TEXT("Known authored reference does not reveal next room"), Runner->HasInteractionAccess(Runner->BrownAI1));
    // Simulate path success, retaining actual distance and visibility guards.
    Runner->bArrived = true; Runner->MoveDestination = Pawn->GetActorLocation();
    TestTrue(TEXT("Near AI lever activates after arrival"), Runner->Activate(Runner->FirstAILever));
    TestTrue(TEXT("Repeated activation does not toggle it off"), Runner->Activate(Runner->FirstAILever));
    TestTrue(TEXT("AI lever stays active"), Runner->FirstAILever->FindComponentByClass<UPuzzleDeviceComponent>()->bDeviceActive);
    Runner->SetPhase(EPuzzleStageTestPhase::FirstPlayerLever, TEXT("test player wait")); Runner->Tick(.1f);
    TestTrue(TEXT("Waits for the human"), Runner->Phase == EPuzzleStageTestPhase::FirstPlayerLever);
    TestFalse(TEXT("Never operates player lever"), Runner->FirstPlayerLever->FindComponentByClass<UPuzzleDeviceComponent>()->bDeviceActive);
    Runner->FirstPlayerLever->FindComponentByClass<UPuzzleDeviceComponent>()->Interact(Player); Runner->Tick(.1f);
    TestTrue(TEXT("Manual input releases first-room wait"), Runner->Phase == EPuzzleStageTestPhase::EnterSecondVolume);
    Pawn->SetActorLocation(FVector(1800, 0, 100)); Memory->RefreshObservation();
    TestFalse(TEXT("Past room is not current interaction scope"), Runner->HasInteractionAccess(Runner->FirstAILever));
    TestTrue(TEXT("Entry reveals second room"), Runner->HasInteractionAccess(Runner->BrownAI1));
    Runner->SetPhase(EPuzzleStageTestPhase::WaitPlayerEntry, TEXT("test entry")); Runner->Tick(.1f);
    TestTrue(TEXT("AI waits for physical player entry"), Runner->Phase == EPuzzleStageTestPhase::WaitPlayerEntry);
    Player->SetActorLocation(FVector(1800, 300, 100)); Runner->Tick(.1f);
    TestTrue(TEXT("Both entered before brown interaction phase"), Runner->Phase == EPuzzleStageTestPhase::BrownAI1);
    Runner->SetPhase(EPuzzleStageTestPhase::BrownPlayer, TEXT("test brown wait")); Runner->Tick(.1f);
    TestTrue(TEXT("Player brown is not automatic"), Runner->Phase == EPuzzleStageTestPhase::BrownPlayer);
    Runner->BrownPlayer->FindComponentByClass<UPuzzleDeviceComponent>()->Interact(Player); Runner->Tick(.1f);
    TestTrue(TEXT("Manual brown releases AI third lever"), Runner->Phase == EPuzzleStageTestPhase::BrownAI3);
    // Even a forged/stale arrival cannot operate a distant device.
    Runner->bArrived = true; Runner->MoveDestination = Pawn->GetActorLocation();
    TestFalse(TEXT("Remote interaction rejected"), Runner->Activate(Runner->FinalAILever));
    TestFalse(TEXT("Remote target remains off"), Runner->FinalAILever->FindComponentByClass<UPuzzleDeviceComponent>()->bDeviceActive);
    TestTrue(TEXT("Failed interaction stops route"), Runner->Phase == EPuzzleStageTestPhase::Failed && !Runner->bRunning);
    const FVector Exit = Runner->ExitZone->GetComponentLocation();
    Pawn->SetActorLocation(Exit);
    TestFalse(TEXT("AI alone at exit is not clear"), Runner->BothAtExit());
    Player->SetActorLocation(Exit + FVector(0, 100, 0));
    TestTrue(TEXT("Both at exit satisfies geometry"), Runner->BothAtExit());
    Runner->Controller = AI; Runner->bRunning = true;
    Runner->SetPhase(EPuzzleStageTestPhase::WaitBothAtExit, TEXT("test clear")); Runner->Tick(.1f);
    TestTrue(TEXT("Clear reported only at exit"), Runner->Phase == EPuzzleStageTestPhase::Completed && !Runner->bRunning);
    // Stop/resume and request callbacks cannot accidentally consume another system's completion.
    Runner->Controller = AI; Runner->bRunning = true; Runner->MoveId = FAIRequestID(42); Runner->bArrived = false;
    Runner->MoveFinished(FAIRequestID(43), FPathFollowingResult(EPathFollowingResult::Success, 0));
    TestFalse(TEXT("Unrelated completion ignored"), Runner->bArrived);
    Runner->MoveFinished(FAIRequestID(42), FPathFollowingResult(EPathFollowingResult::Aborted, 0));
    TestTrue(TEXT("Aborted owned move fails route"), !Runner->bRunning && Runner->Phase == EPuzzleStageTestPhase::Failed);
    TestTrue(TEXT("Stop does not reset previous device state"), Runner->FirstAILever->FindComponentByClass<UPuzzleDeviceComponent>()->bDeviceActive);
    Runner->Controller = AI; Runner->bRunning = true; Runner->bArrived = false;
    Runner->PhaseStarted = World->GetTimeSeconds() - Runner->MovementTimeoutSeconds - 1.;
    TestFalse(TEXT("Unreachable movement expires"), Runner->MoveToPoint(FVector(10000, 0, 0)));
    TestTrue(TEXT("Timeout stops the route"), !Runner->bRunning && Runner->Phase == EPuzzleStageTestPhase::Failed);
    Observer->StopRecording();
    Runner->Controller = AI; Runner->bRunning = true; Runner->Tick(.1f);
    TestTrue(TEXT("Stopped observation cannot drive actions"), !Runner->bRunning && Runner->Phase == EPuzzleStageTestPhase::Failed);
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
