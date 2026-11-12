#include "RainbowPuzzleLever.h"
#include "RainbowPuzzleMechanism.h"
#include "RainbowCoopDoorComponent.h"
#include "PuzzleConditionComponent.h"
#include "PuzzleObservationMetadata.h"
#include "PuzzleObservationPolicy.h"
#include "AIController.h"
#include "Components/StaticMeshComponent.h"
#include "Components/BoxComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerState.h"
#include "Misc/AutomationTest.h"
#include "UObject/Script.h"
#include "UObject/UnrealType.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRainbowPuzzleGameplayTest, "Capstone.Puzzle.Rainbow.Gameplay",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FRainbowPuzzleGameplayTest::RunTest(const FString& Parameters)
{
    // Explicit native fixture only: no BeginPlay, sockets, model, recording or navigation build.
    // This test is supplied for the user's next build; writing it is not a passing engine test.
    FEditorScriptExecutionGuard ScriptExecution;
    UWorld* World = UWorld::CreateWorld(EWorldType::Game, false);
    if (!TestNotNull(TEXT("world"), World)) return false;
    GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
    FActorSpawnParameters Spawn;
    Spawn.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
    auto* Player = World->SpawnActor<ACharacter>(FVector(0, 0, 100), FRotator::ZeroRotator, Spawn);
    auto* Agent = World->SpawnActor<ACharacter>(FVector(0, 100, 100), FRotator::ZeroRotator, Spawn);
    auto* PC = World->SpawnActor<APlayerController>();
    PC->PlayerState = World->SpawnActor<APlayerState>(); // Isolated world has no GameMode to create it.
    PC->Possess(Player);
    auto* AC = World->SpawnActor<AAIController>(); AC->Possess(Agent);
    auto NewLever = [&](ERainbowPuzzleColor Color, ERainbowLeverUser User)
    {
        auto* Lever = World->SpawnActor<ARainbowPuzzleLever>(FVector(100, 50, 100), FRotator::ZeroRotator, Spawn);
        Lever->Color = Color; Lever->AllowedUser = User; Lever->bRequireLineOfSight = false;
        Lever->RefreshObservationTags();
        return Lever;
    };
    auto* PlayerLever = NewLever(ERainbowPuzzleColor::Yellow, ERainbowLeverUser::Player);
    auto* AILever = NewLever(ERainbowPuzzleColor::Yellow, ERainbowLeverUser::AI);
    // Critical: validate through the base pointer used by PuzzleLabAIBridge, not just TryInteract.
    UPuzzleDeviceComponent* DirectDevice = PlayerLever->Device;
    TestFalse(TEXT("AI cannot bypass Player permission via base Device"), DirectDevice->Interact(Agent));
    TestFalse(TEXT("Rejected interaction did not change state"), DirectDevice->bDeviceActive);
    TestTrue(TEXT("Player allowed"), PlayerLever->CanInteract(Player));
    TestFalse(TEXT("Player cannot operate AI lever"), AILever->TryInteract(Player));
    Agent->SetActorLocation(FVector(5000, 0, 100));
    TestFalse(TEXT("Direct AI request cannot bypass distance"), AILever->Device->Interact(Agent));
    Agent->SetActorLocation(FVector(0, 100, 100));
    AILever->Tags.Add(TEXT("Observation.Use.Both"));
    TestFalse(TEXT("Conflicting runtime tag fails closed"), AILever->TryInteract(Agent));
    AILever->RefreshObservationTags();

    int32 Index = 0;
    auto NewMechanism = [&](ERainbowPuzzleColor Color, AActor* Lever)
    {
        auto* M = World->SpawnActor<ARainbowPuzzleMechanism>(FVector(10000.f + 5000.f * Index++, 0, 0), FRotator::ZeroRotator, Spawn);
        M->EffectColor = Color; M->ControlLever = Lever;
        M->StartMeshTransform = M->MechanismMesh->GetRelativeTransform();
        M->StartSafetyTransform = M->SafetyVolume->GetRelativeTransform();
        M->bInitialized = true;
        M->SetSolid(Color != ERainbowPuzzleColor::Orange);
        return M;
    };
    auto* Door = NewMechanism(ERainbowPuzzleColor::Yellow, PlayerLever);
    FString Error;
    TestFalse(TEXT("Yellow without partner rejected"), Door->ValidateConfiguration(Error));
    Door->PartnerLever = PlayerLever;
    TestFalse(TEXT("Duplicate yellow reference rejected"), Door->ValidateConfiguration(Error));
    Door->PartnerLever = AILever;
    Door->RefreshMechanism();
    TestTrue(TEXT("Two distinct roles validate"), Door->bConfigurationValid);
    TestTrue(TEXT("Player can activate own yellow lever"), PlayerLever->TryInteract(Player));
    TestFalse(TEXT("One role never opens the door"), Door->bEffectActive);
    TestTrue(TEXT("AI can activate its yellow lever later"), AILever->TryInteract(Agent));
    TestTrue(TEXT("Both accepted roles open door"), Door->bEffectActive);
    TestTrue(TEXT("Open door loses blocking collision"), Door->MechanismMesh->GetCollisionEnabled() == ECollisionEnabled::NoCollision);
    PlayerLever->TryInteract(Player); AILever->TryInteract(Agent);
    TestTrue(TEXT("Door remains open during crossing"), Door->bEffectActive);
    TestTrue(TEXT("Explicit empty-door reset succeeds with both levers OFF"), Door->ResetMechanism());
    TestFalse(TEXT("Reset closes door"), Door->bEffectActive);

    // Existing Actor-based BP_LabLever contract: Actor Tags + one ordinary PuzzleDevice.
    // This fixture checks compatibility without loading or modifying the user's BP asset.
    auto NewLegacyLever = [&](const TCHAR* UseTag)
    {
        auto* Lever = World->SpawnActor<AActor>();
        Lever->Tags = { TEXT("Observation.Kind.Lever"), TEXT("Observation.Color.Yellow"), FName(UseTag) };
        auto* Device = NewObject<UPuzzleDeviceComponent>(Lever);
        Lever->AddInstanceComponent(Device); Device->RegisterComponent();
        return Lever;
    };
    auto* LegacyPlayer = NewLegacyLever(TEXT("Observation.Use.Player"));
    auto* LegacyAI = NewLegacyLever(TEXT("Observation.Use.AI"));
    auto* LegacyPlayerDevice = LegacyPlayer->FindComponentByClass<UPuzzleDeviceComponent>();
    auto* LegacyAIDevice = LegacyAI->FindComponentByClass<UPuzzleDeviceComponent>();
    auto* LegacyDoor = NewMechanism(ERainbowPuzzleColor::Yellow, LegacyPlayer);
    LegacyDoor->PartnerLever = LegacyAI; LegacyDoor->RefreshMechanism();
    TestTrue(TEXT("Existing Actor-based levers are accepted without reparenting"), LegacyDoor->bConfigurationValid);
    LegacyPlayerDevice->Interact(Player); LegacyAIDevice->Interact(Player);
    TestFalse(TEXT("Tags alone cannot let one player open both sides"), LegacyDoor->bEffectActive);
    LegacyPlayerDevice->ResetDevice(); LegacyAIDevice->ResetDevice();
    LegacyPlayerDevice->Interact(Player); LegacyAIDevice->Interact(Agent);
    TestTrue(TEXT("Existing Device callbacks open the new door with distinct actual roles"), LegacyDoor->bEffectActive);
    LegacyAI->Tags.Add(TEXT("Observation.Use.Player"));
    TestFalse(TEXT("Conflicting legacy permission tags fail configuration"), LegacyDoor->ValidateConfiguration(Error));
    LegacyAI->Tags.Remove(TEXT("Observation.Use.Player"));
    LegacyAI->Tags.Remove(TEXT("Observation.Color.Yellow")); LegacyAI->Tags.Add(TEXT("Observation.Color.Blue"));
    TestFalse(TEXT("Legacy lever of another color rejected"), LegacyDoor->ValidateConfiguration(Error));
    LegacyAI->Tags.Remove(TEXT("Observation.Color.Blue")); LegacyAI->Tags.Add(TEXT("Observation.Color.Yellow"));
    auto* Duplicate = NewObject<UPuzzleDeviceComponent>(LegacyAI);
    LegacyAI->AddInstanceComponent(Duplicate); Duplicate->RegisterComponent();
    TestFalse(TEXT("Duplicate legacy Device rejected"), LegacyDoor->ValidateConfiguration(Error));
    Duplicate->DestroyComponent();

    // An existing animated BP can keep ownership of its meshes and receive door commands.
    // No BP asset is loaded here; animation/event wiring still needs the user's PIE check.
    LegacyPlayerDevice->ResetDevice(); LegacyAIDevice->ResetDevice();
    auto* ExistingDoor = World->SpawnActor<AActor>();
    auto* OldCondition = NewObject<UPuzzleConditionComponent>(ExistingDoor);
    ExistingDoor->AddInstanceComponent(OldCondition); OldCondition->RegisterComponent();
    OldCondition->Inputs = { LegacyPlayer, LegacyAI };
    auto* CoopDoor = NewObject<URainbowCoopDoorComponent>(ExistingDoor);
    ExistingDoor->AddInstanceComponent(CoopDoor); CoopDoor->RegisterComponent();
    CoopDoor->PlayerLever = LegacyPlayer; CoopDoor->AILever = LegacyAI;
    TestFalse(TEXT("Enabled legacy condition prevents competing door controllers"), CoopDoor->ValidateConfiguration(Error));
    OldCondition->SetEvaluationEnabled(false);
    TestTrue(TEXT("Existing door accepts new controller when legacy evaluation is disabled"), CoopDoor->ValidateConfiguration(Error));
    CoopDoor->RefreshDoorState();
    TestFalse(TEXT("Existing door starts with no open request"), CoopDoor->bOpenRequested);
    LegacyPlayerDevice->Interact(Player); LegacyAIDevice->Interact(Player);
    TestFalse(TEXT("Attached controller rejects two human interactions despite AI tag"), CoopDoor->bOpenRequested);
    OldCondition->EvaluateCondition();
    TestFalse(TEXT("Disabled legacy condition ignores active devices"), OldCondition->bIsSatisfied);
    OldCondition->SetEvaluationEnabled(true); OldCondition->EvaluateCondition();
    TestTrue(TEXT("Reenabled legacy evaluator still supports its original All rule"), OldCondition->bIsSatisfied);
    OldCondition->SetEvaluationEnabled(false);
    LegacyPlayerDevice->ResetDevice(); LegacyAIDevice->ResetDevice();
    OldCondition->EvaluateCondition(); OldCondition->ResetCondition();
    TestTrue(TEXT("Disabled evaluation and reset preserve state without issuing close"), OldCondition->bIsSatisfied);
    LegacyAIDevice->Interact(Agent);
    TestFalse(TEXT("AI-first interaction alone keeps existing door closed"), CoopDoor->bOpenRequested);
    LegacyPlayerDevice->Interact(Player);
    TestTrue(TEXT("AI then player also opens attached controller via device callbacks"), CoopDoor->bOpenRequested);
    LegacyPlayerDevice->ResetDevice(); LegacyAIDevice->ResetDevice();
    TestTrue(TEXT("Attached controller latches open after lever reset"), CoopDoor->bOpenRequested);
    CoopDoor->AILever = nullptr; CoopDoor->RefreshDoorState();
    TestFalse(TEXT("Missing runtime reference is reported"), CoopDoor->bConfigurationValid);
    TestTrue(TEXT("Invalid runtime wiring does not close an opened door"), CoopDoor->bOpenRequested);
    for (const FName Name : { FName(TEXT("PlayerLever")), FName(TEXT("AILever")) })
    {
        const FProperty* Property = FindFProperty<FProperty>(URainbowCoopDoorComponent::StaticClass(), Name);
        TestTrue(TEXT("Attached door wiring is not automatically observed"), Property && !PuzzleObservationPolicy::IsAutomaticProperty(*Property));
    }

    auto* OrangeLever = NewLever(ERainbowPuzzleColor::Orange, ERainbowLeverUser::AI);
    auto* Bridge = NewMechanism(ERainbowPuzzleColor::Orange, OrangeLever);
    Bridge->RefreshMechanism();
    TestFalse(TEXT("Orange initially absent"), Bridge->bEffectActive);
    OrangeLever->TryInteract(Agent);
    TestTrue(TEXT("Orange creates solid floor"), Bridge->bEffectActive && Bridge->MechanismMesh->GetCollisionEnabled() == ECollisionEnabled::QueryAndPhysics);
    OrangeLever->TryInteract(Agent);
    TestFalse(TEXT("Empty bridge can retract"), Bridge->bEffectActive);
    Bridge->ControlLever = AILever;
    TestFalse(TEXT("Wrong-color wiring rejected"), Bridge->ValidateConfiguration(Error));

    auto* PowerLever = NewLever(ERainbowPuzzleColor::Indigo, ERainbowLeverUser::Player);
    auto* Power = NewMechanism(ERainbowPuzzleColor::Indigo, PowerLever); Power->RefreshMechanism();
    const auto Meta = PuzzleObservationMetadata::Read(*PowerLever);
    TestEqual(TEXT("Indigo is public color metadata"), Meta.Color, FString(TEXT("indigo")));
    TestTrue(TEXT("Indigo metadata valid"), Meta.Issues.IsEmpty());
    auto* GreenLever = NewLever(ERainbowPuzzleColor::Green, ERainbowLeverUser::AI);
    auto* Ferry = NewMechanism(ERainbowPuzzleColor::Green, GreenLever);
    Ferry->PowerSource = Power; Ferry->RefreshMechanism();
    GreenLever->TryInteract(Agent); Ferry->Advance(1.f);
    TestEqual(TEXT("No power means no platform movement"), Ferry->TravelAlpha, 0.f);
    PowerLever->TryInteract(Player); Ferry->Advance(2.f);
    TestTrue(TEXT("Green reaches halfway"), FMath::IsNearlyEqual(Ferry->TravelAlpha, .5f));
    TestTrue(TEXT("Green travels XY only"), FMath::IsNearlyEqual(Ferry->MechanismMesh->GetRelativeLocation().X, 600.f)
        && FMath::IsNearlyZero(Ferry->MechanismMesh->GetRelativeLocation().Z));
    PowerLever->TryInteract(Player); Ferry->Advance(2.f);
    TestTrue(TEXT("Power loss freezes halfway, retains requested destination"), FMath::IsNearlyEqual(Ferry->TravelAlpha, .5f) && !Ferry->bMoving);
    PowerLever->TryInteract(Player); Ferry->Advance(2.f);
    TestTrue(TEXT("Power restoration resumes to dock"), Ferry->bAtEnd && !Ferry->bMoving);
    TestFalse(TEXT("Reset rejects active source"), Ferry->ResetMechanism());
    Ferry->Advance(1.f);
    TestTrue(TEXT("ON automatically reverses from far dock"), FMath::IsNearlyEqual(Ferry->TravelAlpha, .75f));
    GreenLever->TryInteract(Agent); Ferry->Advance(4.f);
    TestTrue(TEXT("OFF pauses midway without returning"), FMath::IsNearlyEqual(Ferry->TravelAlpha, .75f) && !Ferry->bMoving && !Ferry->bBlocked);
    GreenLever->TryInteract(Agent); Ferry->Advance(1.f);
    TestTrue(TEXT("ON resumes previous return direction"), FMath::IsNearlyEqual(Ferry->TravelAlpha, .5f));
    Ferry->Advance(2.f);
    TestTrue(TEXT("Return reaches original start"), Ferry->bAtStart);
    Ferry->Advance(2.f);
    TestTrue(TEXT("ON repeats fixed original route"), FMath::IsNearlyEqual(Ferry->TravelAlpha, .5f));

    auto* BlueLever = NewLever(ERainbowPuzzleColor::Blue, ERainbowLeverUser::AI);
    auto* Rotation = NewMechanism(ERainbowPuzzleColor::Blue, BlueLever); Rotation->RefreshMechanism();
    BlueLever->TryInteract(Agent); Rotation->Advance(4.f);
    TestTrue(TEXT("Blue rotates exactly 90 degrees"), FMath::IsNearlyEqual(Rotation->MechanismMesh->GetRelativeRotation().Yaw, 90.f, .01f));
    TestTrue(TEXT("Blue does not translate"), Rotation->MechanismMesh->GetRelativeLocation().Equals(Rotation->StartMeshTransform.GetLocation()));
    BlueLever->TryInteract(Agent); Rotation->Advance(4.f);
    Rotation->StartMeshTransform.SetLocation(FVector(200, 0, 0));
    Rotation->MechanismMesh->SetRelativeTransform(Rotation->StartMeshTransform);
    BlueLever->TryInteract(Agent); Rotation->Advance(4.f);
    TestTrue(TEXT("Offset mesh rotates around SceneRoot pivot"), Rotation->MechanismMesh->GetRelativeLocation().Equals(FVector(0, 200, 0), .01f));
    BlueLever->TryInteract(Agent); Rotation->Advance(4.f);
    BlueLever->TryInteract(Agent);
    Rotation->MovePlatform(4.f, true, TArray<APawn*> { Agent });
    TestTrue(TEXT("A Pawn in rotation clearance defers motion"), Rotation->bBlocked && !Rotation->bMoving && Rotation->bAtStart);
    Rotation->MovePlatform(4.f, true, TArray<APawn*> {});
    TestTrue(TEXT("Clearing the rotation area resumes requested motion"), Rotation->bAtEnd && !Rotation->bBlocked);
    auto* PurpleLever = NewLever(ERainbowPuzzleColor::Purple, ERainbowLeverUser::AI);
    auto* Lift = NewMechanism(ERainbowPuzzleColor::Purple, PurpleLever); Lift->RefreshMechanism();
    PurpleLever->TryInteract(Agent); Lift->Advance(4.f);
    TestTrue(TEXT("Purple travels only vertically"), Lift->MechanismMesh->GetRelativeLocation().Equals(FVector(0, 0, 600.f), .01f));
    auto* RedLever = NewLever(ERainbowPuzzleColor::Red, ERainbowLeverUser::Player);
    auto* Hazard = NewMechanism(ERainbowPuzzleColor::Red, RedLever); Hazard->RefreshMechanism();
    TestTrue(TEXT("Red hazard runs before stop lever"), Hazard->bHazardRunning);
    RedLever->TryInteract(Player);
    TestFalse(TEXT("Red stops hazard"), Hazard->bHazardRunning);
    RedLever->TryInteract(Player);
    TestTrue(TEXT("Red resumes hazard"), Hazard->bHazardRunning);
    Hazard->PowerSource = Power; Hazard->RefreshMechanism(); PowerLever->TryInteract(Player);
    TestFalse(TEXT("Unpowered hazard cannot run"), Hazard->bHazardRunning);
    Power->PowerSource = Power;
    TestFalse(TEXT("Power cycles invalid"), Power->ValidateConfiguration(Error));

    for (const FName Name : { FName(TEXT("EffectColor")), FName(TEXT("ControlLever")), FName(TEXT("PartnerLever")), FName(TEXT("PowerSource")) })
    {
        const FProperty* Property = FindFProperty<FProperty>(ARainbowPuzzleMechanism::StaticClass(), Name);
        TestTrue(TEXT("Authored solution wiring is not automatically observed"), Property && !PuzzleObservationPolicy::IsAutomaticProperty(*Property));
    }
    GEngine->DestroyWorldContext(World); World->DestroyWorld(false);
    return true;
}
#endif
