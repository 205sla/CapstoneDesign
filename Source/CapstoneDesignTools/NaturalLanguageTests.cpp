#include "Misc/AutomationTest.h"
#include "LLMActionComponent.h"
#include "NPCCommandComponent.h"
#include "CommandTargetComponent.h"
#include "PuzzleContextComponent.h"
#include "Tests/AutomationEditorCommon.h"
#include "Editor.h"
#include "FileHelpers.h"
#include "EngineUtils.h"
#include "Engine/LevelScriptActor.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "NavigationSystem.h"
#include "UObject/UnrealType.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FNaturalActionValidation, "Capstone.NaturalLanguage.Validation", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FNaturalActionValidation::RunTest(const FString& Parameters)
{
    const TArray<FString> Targets = {TEXT("plate_a"), TEXT("plate_b")};
    FLLMAction Action;
    FString Error;
    TestTrue(TEXT("Registered target accepted"), ULLMActionComponent::ParseAction(TEXT("{\"action\":\"move_to\",\"target_id\":\"plate_b\"}"), Targets, Action, Error));
    TestEqual(TEXT("Selected instance preserved"), Action.TargetId, FString(TEXT("plate_b")));
    TestFalse(TEXT("Hallucinated target rejected"), ULLMActionComponent::ParseAction(TEXT("{\"action\":\"move_to\",\"target_id\":\"plate_c\"}"), Targets, Action, Error));
    TestFalse(TEXT("Missing target rejected"), ULLMActionComponent::ParseAction(TEXT("{\"action\":\"move_to\"}"), Targets, Action, Error));
    TestFalse(TEXT("Wrong target type rejected"), ULLMActionComponent::ParseAction(TEXT("{\"action\":\"move_to\",\"target_id\":3}"), Targets, Action, Error));
    TestFalse(TEXT("Unsupported action rejected"), ULLMActionComponent::ParseAction(TEXT("{\"action\":\"open_door\"}"), Targets, Action, Error));
    TestFalse(TEXT("Wrong action type rejected"), ULLMActionComponent::ParseAction(TEXT("{\"action\":false}"), Targets, Action, Error));
    TestFalse(TEXT("Malformed JSON rejected"), ULLMActionComponent::ParseAction(TEXT("hello"), Targets, Action, Error));
    TestTrue(TEXT("Fenced wait accepted"), ULLMActionComponent::ParseAction(TEXT("```json\n{\"action\":\"wait\"}\n```"), Targets, Action, Error));
    TestTrue(TEXT("Stop target ignored"), ULLMActionComponent::ParseAction(TEXT("{\"action\":\"stop\",\"target_id\":\"plate_a\"}"), Targets, Action, Error));
    TestTrue(TEXT("No stale target on stop"), Action.TargetId.IsEmpty());
    TestTrue(TEXT("Question retained"), ULLMActionComponent::ParseAction(TEXT("{\"action\":\"clarify\",\"question\":\"어느 발판인가요?\"}"), Targets, Action, Error));
    TestEqual(TEXT("Korean question"), Action.Question, FString(TEXT("어느 발판인가요?")));
    return true;
}

class FCooperativeCommandScenario : public IAutomationLatentCommand
{
public:
    explicit FCooperativeCommandScenario(FAutomationTestBase* InTest) : Test(InTest), Started(FPlatformTime::Seconds()) {}
    virtual bool Update() override
    {
        const double Now = FPlatformTime::Seconds();
        UWorld* World = GEditor ? GEditor->PlayWorld : nullptr;
        if (!World || !World->HasBegunPlay())
        {
            if (Now - Started > 30) { Test->AddError(TEXT("PIE did not start")); return true; }
            return false;
        }
        if (Stage == 0)
        {
            for (TActorIterator<AActor> It(World); It; ++It)
            {
                if (auto* Found = It->FindComponentByClass<UNPCCommandComponent>()) Commands = Found;
                if (auto* Context = It->FindComponentByClass<UPuzzleContextComponent>(); Context && Context->EntityId == TEXT("door_01")) Door = *It;
                if (It->GetActorLabel() == TEXT("Trigger_DoorExit")) Exit = *It;
                if (auto* Target = It->FindComponentByClass<UCommandTargetComponent>())
                {
                    if (Target->Role == TEXT("ai_plate")) AIPlate = Target;
                    if (Target->DisplayName == TEXT("입구 쪽 플레이어 발판")) PlayerPlate = Target;
                }
            }
            if (!Commands.IsValid() || !AIPlate.IsValid() || !PlayerPlate.IsValid() || !Door.IsValid() || !Exit.IsValid())
            { Test->AddError(TEXT("Configured NPC/targets missing in PIE")); return true; }
            Commands->RefreshTargets();
            Test->TestEqual(TEXT("Three uniquely identified plate instances"), Commands->GetTargetIds().Num(), 3);
            Test->TestTrue(TEXT("Shared Plate tag on AI instance"), AIPlate->GetOwner()->ActorHasTag(TEXT("Plate")));
            Test->TestTrue(TEXT("Shared Plate tag on player instance"), PlayerPlate->GetOwner()->ActorHasTag(TEXT("Plate")));
            Test->TestTrue(TEXT("Context includes spatial information"), Commands->BuildSceneContext().Contains(TEXT("player_right_m")));
            UNPCCommandComponent::ObserveCooperativePassage(Commands->GetOwner(), UGameplayStatics::GetPlayerPawn(World, 0), Door.Get());
            const FByteProperty* State = FindFProperty<FByteProperty>(Commands->GetOwner()->GetClass(), TEXT("AIState"));
            Test->TestTrue(TEXT("Closed door cannot complete the task"), State && State->GetPropertyValue_InContainer(Commands->GetOwner()) != 4);
            InitialPosition = Commands->GetOwner()->GetActorLocation();
            Move(PlayerPlate.Get());
            Next(1, Now);
        }
        else if (Stage == 1)
        {
            if (FVector::Dist(InitialPosition, Commands->GetOwner()->GetActorLocation()) > 15)
            {
                FLLMAction Wait; Wait.Action = TEXT("wait"); Commands->ExecuteAction(Wait);
                InitialPosition = Commands->GetOwner()->GetActorLocation();
                Next(2, Now);
            }
            else if (Now - StageStart > 12) return Fail(TEXT("NPC did not move to player plate"));
        }
        else if (Stage == 2 && Now - StageStart > 1)
        {
            Test->TestTrue(TEXT("Wait actually stops movement"), FVector::Dist(InitialPosition, Commands->GetOwner()->GetActorLocation()) < 3);
            Move(AIPlate.Get());
            Next(3, Now);
        }
        else if (Stage == 3)
        {
            if (AIPlate->GetOwner()->IsOverlappingActor(Commands->GetOwner()))
            {
                Commands->StopCommand();
                Next(4, Now);
            }
            else if (Now - StageStart > 25) return Fail(TEXT("NPC failed to reach AI plate"));
        }
        else if (Stage == 4 && Now - StageStart > 0.5)
        {
            Test->TestTrue(TEXT("Stop preserves actual plate occupancy"), AIPlate->GetOwner()->IsOverlappingActor(Commands->GetOwner()));
            APawn* Player = UGameplayStatics::GetPlayerPawn(World, 0);
            if (!Player) return Fail(TEXT("Player pawn missing"));
            Player->SetActorLocation(PlayerPlate->GetApproachLocation() + FVector(0, 0, 90), false, nullptr, ETeleportType::TeleportPhysics);
            Next(5, Now);
        }
        else if (Stage == 5 && Now - StageStart > 1)
        {
            const FBoolProperty* Open = FindFProperty<FBoolProperty>(Door->GetClass(), TEXT("bDoorOpen"));
            Test->TestTrue(TEXT("Both plates activate actual Blueprint door"), Open && Open->GetPropertyValue_InContainer(Door.Get()));
            UNPCCommandComponent::ObserveCooperativePassage(Commands->GetOwner(), Commands->GetOwner(), Door.Get());
            const FByteProperty* State = FindFProperty<FByteProperty>(Commands->GetOwner()->GetClass(), TEXT("AIState"));
            Test->TestTrue(TEXT("NPC exit cannot complete a player passage"), State && State->GetPropertyValue_InContainer(Commands->GetOwner()) != 4);
            APawn* Player = UGameplayStatics::GetPlayerPawn(World, 0);
            Player->SetActorLocation(FVector(240, 100, 120), false, nullptr, ETeleportType::TeleportPhysics);
            Next(6, Now);
        }
        else if (Stage == 6 && Now - StageStart > 1.5)
        {
            Test->TestTrue(TEXT("Player exit overlap detected"), Exit->IsOverlappingActor(UGameplayStatics::GetPlayerPawn(World, 0)));
            const FByteProperty* State = FindFProperty<FByteProperty>(Commands->GetOwner()->GetClass(), TEXT("AIState"));
            Test->TestTrue(TEXT("Actual passage sets Completed"), State && State->GetPropertyValue_InContainer(Commands->GetOwner()) == 4);
            Move(PlayerPlate.Get());
            Next(7, Now);
        }
        else if (Stage == 7)
        {
            if (PlayerPlate->GetOwner()->IsOverlappingActor(Commands->GetOwner()))
            {
                Test->TestFalse(TEXT("New command leaves AI plate without auto-return"), AIPlate->GetOwner()->IsOverlappingActor(Commands->GetOwner()));
                Commands->Model->ServerUrl = TEXT("http://127.0.0.1:1/v1/chat/completions");
                Commands->SubmitCommand(TEXT("발판으로 가"));
                Commands->StopCommand();
                Test->TestFalse(TEXT("Stop cancels outstanding model request"), Commands->Model->IsRequestInFlight());
                InitialPosition = Commands->GetOwner()->GetActorLocation();
                Next(8, Now);
            }
            else if (Now - StageStart > 25) return Fail(TEXT("NPC could not leave AI plate for new target"));
        }
        else if (Stage == 8 && Now - StageStart > 1)
        {
            Test->TestTrue(TEXT("Stopped NPC stays stopped after cancelled request"), FVector::Dist(InitialPosition, Commands->GetOwner()->GetActorLocation()) < 3);
            // Real PIE navigation regression: an already-reached target must
            // reach AIController::AlreadyAtGoal even if a zero-length path is invalid.
            APawn* Pawn = Cast<APawn>(Commands->GetOwner());
            auto* AtFeet = NewObject<UCommandTargetComponent>(Pawn, NAME_None, RF_Transient);
            AtFeet->LocalApproachOffset = Pawn->GetActorTransform().InverseTransformPosition(Pawn->GetNavAgentLocation());
            AtFeet->AcceptanceRadius = 5; AtFeet->bRequireOverlap = false;
            const auto Result = Commands->StartCoordinatedMove(AtFeet);
            Test->TestTrue(TEXT("At-goal move returns AlreadyAtGoal in PIE"), Result.Code == EPathFollowingRequestResult::AlreadyAtGoal);
            AtFeet->DestroyComponent();
            return true;
        }
        return false;
    }
private:
    FAutomationTestBase* Test;
    TWeakObjectPtr<UNPCCommandComponent> Commands;
    TWeakObjectPtr<UCommandTargetComponent> AIPlate, PlayerPlate;
    TWeakObjectPtr<AActor> Door, Exit;
    FVector InitialPosition;
    int32 Stage = 0;
    double Started, StageStart = 0;
    void Next(int32 Value, double Now) { Stage = Value; StageStart = Now; }
    bool Fail(const FString& Message) { Test->AddError(Message + TEXT("; ") + Commands->LastStatus); return true; }
    void Move(UCommandTargetComponent* Target)
    {
        FLLMAction Action; Action.Action = TEXT("move_to"); Action.TargetId = Target->GetTargetId();
        Commands->ExecuteAction(Action);
    }
};

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FNaturalCooperativePIE, "Capstone.NaturalLanguage.CooperativePIE", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FNaturalCooperativePIE::RunTest(const FString& Parameters)
{
    UWorld* World = UEditorLoadingAndSavingUtils::LoadMap(TEXT("/Game/Maps/LV_Kyungmin"));
    if (!TestNotNull(TEXT("Cooperative map loads"), World)) return false;
    if (UNavigationSystemV1* Nav = FNavigationSystem::GetCurrent<UNavigationSystemV1>(World)) Nav->Build();
    ADD_LATENT_AUTOMATION_COMMAND(FStartPIECommand(false));
    ADD_LATENT_AUTOMATION_COMMAND(FCooperativeCommandScenario(this));
    ADD_LATENT_AUTOMATION_COMMAND(FEndPlayMapCommand());
    return true;
}
#endif
