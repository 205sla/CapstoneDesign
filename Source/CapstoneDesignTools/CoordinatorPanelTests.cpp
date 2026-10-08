#include "CoordinatorPuzzleBridge.h"
#include "GPTLiveVoiceComponent.h"
#include "NPCCommandComponent.h"
#include "Misc/AutomationTest.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Tests/AutomationEditorCommon.h"
#include "Editor.h"
#include "FileHelpers.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerController.h"
#include "InputKeyEventArgs.h"
#include "Framework/Application/SlateApplication.h"
#include "Widgets/Input/SEditableTextBox.h"

#if WITH_DEV_AUTOMATION_TESTS
// Runs only in an explicitly launched test editor. No API key/audio/assets are used.
class FCoordinatorPanelScenario : public IAutomationLatentCommand
{
public:
    explicit FCoordinatorPanelScenario(FAutomationTestBase* InTest) : Test(InTest), Started(FPlatformTime::Seconds()) {}
    virtual bool Update() override
    {
        if (FPlatformTime::Seconds() - Started > 35)
        { Test->AddError(TEXT("Timed out waiting for panel/owned relay")); return true; }
        UWorld* World = GEditor ? GEditor->PlayWorld : nullptr;
        APlayerController* PC = World ? World->GetFirstPlayerController() : nullptr;
        if (!PC || !World->HasBegunPlay() || FPlatformTime::Seconds() - Started < 2) return false;
        if (FPlatformTime::Seconds() < NextAt) return false;
        if (Stage == 0)
        {
            Test->TestEqual(TEXT("Normal launch starts without a coordinator actor"), Count(World), 0);
            bInitialCursor = PC->bShowMouseCursor;
            FSlateApplication::Get().SetAllUserFocusToGameViewport();
            Key(PC);
        }
        else if (Stage == 1)
        {
            for (TActorIterator<ACoordinatorPuzzleBridge> It(World); It; ++It) Bridge = *It;
            if (!Bridge.IsValid() || !Bridge->Voice->IsPanelVisible() || !Bridge->IsGameConnected()) return false;
            Voice = Bridge->Voice;
            Test->TestEqual(TEXT("I creates exactly one bridge"), Count(World), 1);
            Test->TestTrue(TEXT("I shows the native panel"), Voice->IsPanelVisible());
            Test->TestTrue(TEXT("Showing the panel exposes the cursor"), PC->bShowMouseCursor);
            Test->TestFalse(TEXT("Opening never starts microphone/voice"), Voice->bStartRequested);
            bool bCommandsBound = false;
            for (TActorIterator<AActor> It(World); It; ++It)
                if (auto* Commands = It->FindComponentByClass<UNPCCommandComponent>()) bCommandsBound |= Commands->CommandInterceptor.IsBound();
            Test->TestTrue(TEXT("Lazy activation connects the teammate command interceptor"), bCommandsBound);
            SavedPanel = Voice->Panel;
            Voice->Transcript = TEXT("Panel retention test");
            Key(PC);
        }
        else if (Stage == 2)
        {
            Test->TestFalse(TEXT("Second I hides the panel"), Voice->IsPanelVisible());
            Test->TestEqual(TEXT("Hiding restores the prior cursor"), PC->bShowMouseCursor, bInitialCursor);
            Test->TestTrue(TEXT("Hiding keeps the game connection"), Bridge->IsGameConnected());
            Test->TestTrue(TEXT("Hiding keeps the widget instance"), SavedPanel == Voice->Panel);
            Key(PC);
        }
        else if (Stage == 3)
        {
            Test->TestTrue(TEXT("Third I reopens the same panel"), Voice->IsPanelVisible());
            Test->TestEqual(TEXT("Reopening creates no duplicate bridge"), Count(World), 1);
            Test->TestEqual(TEXT("Reopening retains the transcript"), Voice->Transcript, FString(TEXT("Panel retention test")));
            // Forwarding I at the controller layer must not toggle while a text
            // field is focused, even if the normal Slate consumption is bypassed.
            FSlateApplication::Get().SetKeyboardFocus(Voice->PrintInput, EFocusCause::SetDirectly);
            Test->TestTrue(TEXT("Text field actually owns focus"), Voice->PrintInput->HasKeyboardFocus() || Voice->PrintInput->HasFocusedDescendants());
            Key(PC);
        }
        else if (Stage == 4)
        {
            Test->TestTrue(TEXT("I in a text field does not hide the panel"), Voice->IsPanelVisible());
            FSlateApplication::Get().SetAllUserFocusToGameViewport();
            Key(PC);
        }
        else if (Stage == 5)
        {
            Test->TestFalse(TEXT("I after leaving the text field hides normally"), Voice->IsPanelVisible());
            Test->TestTrue(TEXT("Repeated toggles preserve the connected bridge"), Bridge->IsGameConnected());
            return true;
        }
        ++Stage;
        NextAt = FPlatformTime::Seconds() + 0.3;
        return false;
    }
private:
    FAutomationTestBase* Test;
    TWeakObjectPtr<ACoordinatorPuzzleBridge> Bridge;
    UGPTLiveVoiceComponent* Voice = nullptr;
    TSharedPtr<SWidget> SavedPanel;
    int32 Stage = 0;
    double Started, NextAt = 0;
    bool bInitialCursor = false;
    static int32 Count(UWorld* World)
    {
        int32 Result = 0;
        for (TActorIterator<AGPTLivePrintBridge> It(World); It; ++It) ++Result;
        return Result;
    }
    static void Key(APlayerController* PC)
    {
        for (const auto Event : { IE_Pressed, IE_Released })
            PC->InputKey(FInputKeyEventArgs(nullptr, INPUTDEVICEID_NONE, EKeys::I, Event, FPlatformTime::Cycles64()));
    }
};

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FCoordinatorPanelPIE, "Capstone.Coordinator.PanelShortcutPIE",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FCoordinatorPanelPIE::RunTest(const FString& Parameters)
{
    if (!TestFalse(TEXT("Test must exercise a normal launch"), FParse::Param(FCommandLine::Get(), TEXT("GPTLiveCoordinator")))) return false;
    if (!TestFalse(TEXT("Panel must be enabled for this test"), FParse::Param(FCommandLine::Get(), TEXT("GPTLiveNoVoice")))) return false;
    if (!TestNotNull(TEXT("Actual cooperative map loads"), UEditorLoadingAndSavingUtils::LoadMap(TEXT("/Game/Maps/LV_Kyungmin")))) return false;
    ADD_LATENT_AUTOMATION_COMMAND(FStartPIECommand(false));
    ADD_LATENT_AUTOMATION_COMMAND(FCoordinatorPanelScenario(this));
    ADD_LATENT_AUTOMATION_COMMAND(FEndPlayMapCommand());
    return true;
}
#endif
