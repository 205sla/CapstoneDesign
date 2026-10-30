#include "GPTLiveBackgroundLease.h"
#include "Editor.h"
#include "Editor/EditorEngine.h"
#include "Misc/AutomationTest.h"
#include "Editor/EditorPerformanceSettings.h"
#include "Settings/LevelEditorMiscSettings.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLiveBackgroundTest, "GPTLive.Native.BackgroundPolicy",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FGPTLiveBackgroundTest::RunTest(const FString& Parameters)
{
    if (!TestNotNull(TEXT("Editor exists"), GEditor)) return false;
    const bool bOriginalPreference = GetDefault<UEditorPerformanceSettings>()->bThrottleCPUWhenNotForeground;
    const bool bOriginalAudioPreference = GetDefault<ULevelEditorMiscSettings>()->bAllowBackgroundAudio;
    TArray<int32> InactiveDelegates;
    const auto& Delegates = GEditor->ShouldDisableCPUThrottlingDelegates;
    for (int32 I = 0; I < Delegates.Num(); ++I)
        if (Delegates[I].IsBound() && !Delegates[I].Execute()) InactiveDelegates.Add(I);
    FGPTLiveBackgroundLease First, Second;
    First.Acquire(); Second.Acquire();
    TArray<int32> Activated;
    for (int32 I : InactiveDelegates) if (Delegates[I].Execute()) Activated.Add(I);
    TestEqual(TEXT("Our editor throttle exception activates during voice"), Activated.Num(), 1);
    TestEqual(TEXT("Editor performance preference is never changed"), GetDefault<UEditorPerformanceSettings>()->bThrottleCPUWhenNotForeground, bOriginalPreference);
    First.Release();
    for (int32 I : Activated) TestTrue(TEXT("Second session retains throttle exception"), Delegates[I].Execute());
    Second.Release();
    for (int32 I : Activated) TestFalse(TEXT("Final session releases throttle exception"), Delegates[I].Execute());
    TestEqual(TEXT("Preference remains original after shutdown"), GetDefault<UEditorPerformanceSettings>()->bThrottleCPUWhenNotForeground, bOriginalPreference);
    TestEqual(TEXT("Background audio preference is never changed"), GetDefault<ULevelEditorMiscSettings>()->bAllowBackgroundAudio, bOriginalAudioPreference);
    return true;
}
#endif
