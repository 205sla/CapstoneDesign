#include "Misc/AutomationTest.h"
#include "Tests/AutomationEditorCommon.h"
#include "Editor.h"
#include "FileHelpers.h"
#include "EngineUtils.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "UObject/UnrealType.h"
#include "AdvancedPuzzleContextComponent.h"

#if WITH_DEV_AUTOMATION_TESTS
class FLegacyButtonScenario : public IAutomationLatentCommand
{
public:
    explicit FLegacyButtonScenario(FAutomationTestBase* InTest):Test(InTest),Started(FPlatformTime::Seconds()){}
    bool Update() override
    {
        UWorld* World=GEditor?GEditor->PlayWorld:nullptr;
        const double Now=FPlatformTime::Seconds();
        if(!World||!World->HasBegunPlay())
        {if(Now-Started>30){Test->AddError(TEXT("PIE did not start"));return true;}return false;}
        if(Stage==0)
        {
            for(TActorIterator<AActor> It(World);It;++It)
                if(It->FindFunction(TEXT("PressButton"))&&It->FindFunction(TEXT("ReleaseButton")))Button=*It;
            if(!Test->TestNotNull(TEXT("Azure button retained in expanded map"),Button.Get()))return true;
            auto* PC=World->GetFirstPlayerController();Player=PC?PC->GetPawn().Get():nullptr;
            if(!Test->TestNotNull(TEXT("PIE player"),Player.Get()))return true;
            Pressed=FindFProperty<FBoolProperty>(Button->GetClass(),TEXT("bIsPressed"));
            if(!Test->TestNotNull(TEXT("Authored button state"),Pressed))return true;
            Test->TestFalse(TEXT("Button initially released"),Pressed->GetPropertyValue_InContainer(Button.Get()));
            struct FInput { AActor* Interactor; } Input{Player.Get()};
            Button->ProcessEvent(Button->FindFunctionChecked(TEXT("PressButton")),&Input);
            Stage=1;StageAt=Now;return false;
        }
        if(Stage==1&&Now-StageAt>0.8)
        {
            Test->TestTrue(TEXT("Actual Blueprint press changes state"),Pressed->GetPropertyValue_InContainer(Button.Get()));
            struct FInput { AActor* Interactor; } Input{Player.Get()};
            Button->ProcessEvent(Button->FindFunctionChecked(TEXT("ReleaseButton")),&Input);
            Stage=2;StageAt=Now;return false;
        }
        if(Stage==2&&Now-StageAt>0.8)
        {
            Test->TestFalse(TEXT("Actual Blueprint release clears state"),Pressed->GetPropertyValue_InContainer(Button.Get()));
            int32 Count=0;TSet<FName> Ids;
            for(TActorIterator<AActor> It(World);It;++It)
                if(auto* C=It->FindComponentByClass<UAdvancedPuzzleContextComponent>();C&&C->EntityKind==TEXT("pressure_plate"))
                {++Count;Ids.Add(C->GetStableEntityId());FPuzzleValue V;Test->TestTrue(TEXT("Plate publishes pressed state"),C->GetState(TEXT("pressed"),V));
                 const auto* P=FindFProperty<FBoolProperty>(It->GetClass(),TEXT("bIsPressed"));
                 if(P)Test->TestEqual(TEXT("Published state matches actual plate"),V.BoolValue,P->GetPropertyValue_InContainer(*It));}
            Test->TestEqual(TEXT("Both original plates retained"),Count,2);
            Test->TestEqual(TEXT("Plate identities remain distinct"),Ids.Num(),2);
            return true;
        }
        return false;
    }
private:
    FAutomationTestBase* Test;double Started,StageAt=0;int32 Stage=0;
    TWeakObjectPtr<AActor> Button,Player;FBoolProperty* Pressed=nullptr;
};
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FLegacyButtonIntegration,"Capstone.Integration.LegacyButtonPIE",EAutomationTestFlags::EditorContext|EAutomationTestFlags::EngineFilter)
bool FLegacyButtonIntegration::RunTest(const FString& Parameters)
{
    if(!TestNotNull(TEXT("Merged map loads"),UEditorLoadingAndSavingUtils::LoadMap(TEXT("/Game/Maps/LV_Kyungmin"))))return false;
    ADD_LATENT_AUTOMATION_COMMAND(FStartPIECommand(false));
    ADD_LATENT_AUTOMATION_COMMAND(FLegacyButtonScenario(this));
    ADD_LATENT_AUTOMATION_COMMAND(FEndPlayMapCommand());
    return true;
}
#endif
