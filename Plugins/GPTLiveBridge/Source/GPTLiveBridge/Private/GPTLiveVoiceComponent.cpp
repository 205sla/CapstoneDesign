#include "GPTLiveVoiceComponent.h"
#include "GPTLivePrintBridge.h"
#include "GPTLiveGameComponent.h"
#include "GPTLivePCM.h"
#include "GPTLiveRuntimeKey.h"
#include "Async/Async.h"
#include "AudioCaptureCore.h"
#include "Components/AudioComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/PlayerController.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformProcess.h"
#include "HAL/ThreadSafeCounter.h"
#include "IWebSocket.h"
#include "Misc/Base64.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "Misc/FileHelper.h"
#include "Misc/ScopeLock.h"
#include "Misc/App.h"
#include "HAL/PlatformApplicationMisc.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Sound/SoundWaveProcedural.h"
#include "Styling/CoreStyle.h"
#include "WebSocketsModule.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SCheckBox.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/SNullWidget.h"
#include "Widgets/Text/STextBlock.h"

DEFINE_LOG_CATEGORY_STATIC(LogGPTLiveVoice, Log, All);

struct FGPTLiveCaptureState
{
    FCriticalSection Lock;
    FGPTLivePCM Converter;
    TArray<uint8> Pending;
    float Peak = 0;
    bool bOverflow = false;
};

struct FGPTLivePlaybackState
{
    FThreadSafeCounter EmptyQueueCallbacks;
};

namespace
{
    TSharedRef<FJsonObject> Command(const TCHAR* Type)
    {
        auto Object = MakeShared<FJsonObject>();
        Object->SetStringField(TEXT("type"), Type);
        return Object;
    }
    FText Text(const TCHAR* Value) { return FText::FromString(Value); }
    FString StringField(const TSharedPtr<FJsonObject>& Object, const TCHAR* Key)
    {
        FString Value;
        if (Object) Object->TryGetStringField(Key, Value);
        return Value;
    }
    FString OutputResultText(const TSharedPtr<FJsonObject>& Result)
    {
        bool bOK = false, bScreen = false, bLogged = false, bConfirmed = false;
        Result->TryGetBoolField(TEXT("ok"), bOK);
        Result->TryGetBoolField(TEXT("screen"), bScreen);
        Result->TryGetBoolField(TEXT("logged"), bLogged);
        Result->TryGetBoolField(TEXT("execution_confirmed"), bConfirmed);
        if (bOK && bScreen && bLogged) return TEXT("성공 | 화면: 출력 / 콘솔: 출력");
        const FString Error = StringField(Result, TEXT("error"));
        if (!bConfirmed) return TEXT("실패·결과 미확인: ") + Error;
        const auto Channel = [&](bool bSuccess, const TCHAR* Field)
        {
            if (bSuccess) return FString(TEXT("출력"));
            return StringField(Result, Field).EndsWith(TEXT("_locked")) ? FString(TEXT("잠김")) : FString(TEXT("출력 불가"));
        };
        return FString(bScreen || bLogged ? TEXT("부분 실패") : TEXT("실패")) + TEXT(" | 화면: ") +
            Channel(bScreen, TEXT("screen_error")) + TEXT(" / 콘솔: ") + Channel(bLogged, TEXT("console_error"));
    }
}

UGPTLiveVoiceComponent::UGPTLiveVoiceComponent()
{
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.bTickEvenWhenPaused = true;
}

void UGPTLiveVoiceComponent::BeginPlay()
{
    Super::BeginPlay();
    bEnabled = bShowVoicePanel && !IsRunningDedicatedServer() && !IsRunningCommandlet() &&
        !FParse::Param(FCommandLine::Get(), TEXT("GPTLiveNoVoice"));
    if (!bEnabled) { SetComponentTickEnabled(false); return; }
    if (const auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner())) Port = Bridge->ServerPort;
    FParse::Value(FCommandLine::Get(), TEXT("GPTLivePort="), Port);
    Port = FMath::Clamp(Port, 1024, 65535);
    bTypedVoiceAvailable = FParse::Param(FCommandLine::Get(), TEXT("GPTLiveTypedVoice"));
    bTypedVoice = bTypedVoiceAvailable;
    Notice = TEXT("음성 연결을 눌러 대화를 시작하세요.");
    BuildPanel();
    ConnectControl();
}

void UGPTLiveVoiceComponent::BuildPanel()
{
    if (Panel || !GEngine || !GEngine->GameViewport || !FSlateApplication::IsInitialized()) return;
    const FSlateFontInfo TitleFont = FCoreStyle::GetDefaultFontStyle("Bold", 23);
    const FSlateFontInfo BodyFont = FCoreStyle::GetDefaultFontStyle("Regular", 17);
    static const FTextBlockStyle ButtonText = FTextBlockStyle(FCoreStyle::Get().GetWidgetStyle<FTextBlockStyle>("NormalText"))
        .SetFont(FCoreStyle::GetDefaultFontStyle("Regular", 17));
    TSharedRef<SVerticalBox> Content = SNew(SVerticalBox)
        + SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 8)
        [ SNew(STextBlock).Text(Text(TEXT("GPT-Live | Unreal 음성 동반자"))).Font(TitleFont) ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 6)
        [ SNew(SHorizontalBox).Visibility_Lambda([this] { return bAllowPanelToggle ? EVisibility::Visible : EVisibility::Collapsed; })
            + SHorizontalBox::Slot().FillWidth(1)
            [ SNew(STextBlock).Font(BodyFont).AutoWrapText(true).Text(Text(TEXT("I: 패널 열기/숨기기 · 숨겨도 음성/행동 유지"))) ]
            + SHorizontalBox::Slot().AutoWidth()
            [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("숨기기")))
                .OnClicked_Lambda([this] { SetPanelVisible(false); return FReply::Handled(); }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
        [ SNew(STextBlock).Font(BodyFont).Text_Lambda([this] { return FText::FromString(StatusText()); }).AutoWrapText(true) ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
        [ SNew(STextBlock).Font(BodyFont).AutoWrapText(true)
            .Text_Lambda([this] { return FText::FromString(TEXT("로컬 행동 AI: ") + ActionModelStatus); })
            .ToolTipText_Lambda([this] { return FText::FromString(ActionModelName); })
            .ColorAndOpacity_Lambda([this] { return FSlateColor(ActionModelTone == TEXT("good") ? FLinearColor(0.35f, 0.9f, 0.6f) :
                ActionModelTone == TEXT("bad") ? FLinearColor(1.0f, 0.35f, 0.3f) : FLinearColor(1.0f, 0.8f, 0.3f)); }) ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 5)
        [ SNew(SHorizontalBox)
            + SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 5, 0)
            [ SAssignNew(KeyInput, SEditableTextBox).IsPassword(true).Font(BodyFont)
                .Text(FText::FromString(GetGPTLiveRuntimeKey().Get()))
                .HintText(Text(TEXT("API 키 (에디터 실행 중에만 유지)")))
                .OnTextChanged_Lambda([](const FText& Value) { GetGPTLiveRuntimeKey().Set(Value.ToString()); })
                .IsEnabled_Lambda([this] { return !IsVoiceBusy(); }) ]
            + SHorizontalBox::Slot().AutoWidth()
            [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("키 지우기")))
                .IsEnabled_Lambda([this] { return !IsVoiceBusy(); })
                .OnClicked_Lambda([this]
                {
                    GetGPTLiveRuntimeKey().Clear();
                    if (KeyInput) KeyInput->SetText(FText::GetEmpty());
                    Notice = TEXT("기억한 키를 지웠습니다. 다시 연결하려면 입력하세요.");
                    return FReply::Handled();
                }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
        [ SNew(SCheckBox)
            .Visibility_Lambda([this] { return bTypedVoiceAvailable ? EVisibility::Visible : EVisibility::Collapsed; })
            .IsChecked_Lambda([this] { return bTypedVoice ? ECheckBoxState::Checked : ECheckBoxState::Unchecked; })
            .IsEnabled_Lambda([this] { return !IsVoiceBusy(); })
            .OnCheckStateChanged_Lambda([this](ECheckBoxState State) { if (!IsVoiceBusy()) bTypedVoice = State == ECheckBoxState::Checked; })
            [ SNew(STextBlock).Font(BodyFont).Text(Text(TEXT("글로 말하기 (TTS · 마이크 사용 안 함)"))) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
        [ SNew(STextBlock).Font(BodyFont).AutoWrapText(true)
            .Visibility_Lambda([this] { return bTypedVoice ? EVisibility::Visible : EVisibility::Collapsed; })
            .Text(Text(TEXT("입력 문장을 Microsoft 온라인 TTS로 합성해 음성 AI에 보냅니다."))) ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
        [ SAssignNew(PreVoiceSetupBox, SBox)
            .Visibility_Lambda([this] { return PreVoiceSetupWidget ? EVisibility::Visible : EVisibility::Collapsed; })
            .IsEnabled_Lambda([this] { return CanConfigureBeforeVoice(); })
            [ PreVoiceSetupWidget ? PreVoiceSetupWidget.ToSharedRef() : SNullWidget::NullWidget ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
        [ SNew(SHorizontalBox)
            + SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 4, 0)
            [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("음성 연결")))
                .IsEnabled_Lambda([this] { return Control && Control->IsConnected() && !IsVoiceBusy(); })
                .OnClicked_Lambda([this] { StartVoice(); return FReply::Handled(); }) ]
            + SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 4, 0)
            [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("종료")))
                .IsEnabled_Lambda([this] { return bStartRequested; })
                .OnClicked_Lambda([this] { StopVoice(); return FReply::Handled(); }) ]
            + SHorizontalBox::Slot().FillWidth(1)
            [ SNew(SButton).TextStyle(&ButtonText).Text_Lambda([this] { return Text(bMuted ? TEXT("입력 켜기") : TEXT("입력 끄기")); })
                .IsEnabled_Lambda([this] { return bStartRequested && LiveState == TEXT("connected"); })
                .OnClicked_Lambda([this] { ToggleMute(); return FReply::Handled(); }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 5)
        [ SNew(SVerticalBox).Visibility_Lambda([this] { return bTypedVoice ? EVisibility::Visible : EVisibility::Collapsed; })
            + SVerticalBox::Slot().AutoHeight()
            [ SAssignNew(TypedInput, SEditableTextBox).Font(BodyFont)
                .HintText(Text(TEXT("말할 내용을 입력하고 Enter (최대 300자)")))
                .OnTextCommitted_Lambda([this](const FText&, ETextCommit::Type Commit) { if (Commit == ETextCommit::OnEnter) SendTypedVoiceDraft(); }) ]
            + SVerticalBox::Slot().AutoHeight().Padding(0, 4)
            [ SNew(SHorizontalBox)
                + SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 5, 0)
                [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("음성으로 보내기")))
                    .IsEnabled_Lambda([this] { return bStartRequested && LiveState == TEXT("connected") && !bMuted && TypedPendingId.IsEmpty(); })
                    .OnClicked_Lambda([this] { SendTypedVoiceDraft(); return FReply::Handled(); }) ]
                + SHorizontalBox::Slot().AutoWidth()
                [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("입력 음성 중단")))
                    .ToolTipText(Text(TEXT("아직 보내지 않은 음성을 중단합니다. 진행 중인 게임 행동은 아래 취소 버튼으로 멈춥니다.")))
                    .IsEnabled_Lambda([this] { return !TypedPendingId.IsEmpty(); })
                    .OnClicked_Lambda([this] { CancelTypedVoiceInput(); return FReply::Handled(); }) ] ]
            + SVerticalBox::Slot().AutoHeight()
            [ SNew(STextBlock).Font(BodyFont).AutoWrapText(true).Text_Lambda([this] { return FText::FromString(TypedNotice); }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 5)
        [ SNew(SHorizontalBox)
            + SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 8, 0)
            [ SNew(STextBlock).Font(BodyFont).Text_Lambda([this]
                { return FText::FromString(FString::Printf(TEXT("AI 음량 %d%%"), FMath::RoundToInt(OutputVolume * 100))); }) ]
            + SHorizontalBox::Slot().FillWidth(1)
            [ SNew(SSlider).Value(OutputVolume / 2.0f).OnValueChanged_Lambda([this](float Value)
                { OutputVolume = FMath::Clamp(Value * 2.0f, 0.0f, 2.0f); if (VoicePlayer) VoicePlayer->SetVolumeMultiplier(OutputVolume); }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 5)
        [ SNew(STextBlock).Font(BodyFont).Text_Lambda([this] { return FText::FromString(Notice); }).AutoWrapText(true)
            .ColorAndOpacity(FLinearColor(0.65f, 0.85f, 1.0f)) ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 5)
        [ SNew(SHorizontalBox)
            + SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 5, 0)
            [ SNew(SButton).TextStyle(&ButtonText).Text_Lambda([this]
                { const auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner());
                  return Text(Bridge && Bridge->bScreenOutputLocked ? TEXT("화면: 잠김 → 해제") : TEXT("화면: 허용 → 잠금")); })
                .OnClicked_Lambda([this] { ToggleOutputLock(true); return FReply::Handled(); }) ]
            + SHorizontalBox::Slot().FillWidth(1)
            [ SNew(SButton).TextStyle(&ButtonText).Text_Lambda([this]
                { const auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner());
                  return Text(Bridge && Bridge->bConsoleOutputLocked ? TEXT("콘솔: 잠김 → 해제") : TEXT("콘솔: 허용 → 잠금")); })
                .OnClicked_Lambda([this] { ToggleOutputLock(false); return FReply::Handled(); }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
        [ SNew(STextBlock).Font(BodyFont).Text(Text(TEXT("잠금은 새 출력 작업에 적용됩니다. 자막·요청 내역은 유지됩니다."))).AutoWrapText(true) ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 7, 0, 3)
        [ SNew(STextBlock).Font(BodyFont).Text(Text(TEXT("대화 자막"))) ]
        + SVerticalBox::Slot().AutoHeight()
        [ SNew(SBox).HeightOverride(120)
            [ SAssignNew(TranscriptScroll, SScrollBox)
                + SScrollBox::Slot()
                [ SNew(STextBlock).Font(BodyFont).Text_Lambda([this] { return FText::FromString(Transcript); }).AutoWrapText(true) ] ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 4)
        [ SNew(STextBlock).Font(BodyFont).Text_Lambda([this] { return FText::FromString(GameStatus + TEXT("\n") + GameDraft); }).AutoWrapText(true) ]
        + SVerticalBox::Slot().AutoHeight()
        [ SNew(STextBlock).Font(BodyFont).Text(Text(TEXT("할 일을 말하면 바로 행동합니다. 취소하려면 '멈춰'라고 말하세요."))).AutoWrapText(true) ]
        + SVerticalBox::Slot().AutoHeight()
        [ SNew(SHorizontalBox)
            + SHorizontalBox::Slot().FillWidth(1)
            [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("게임 행동 취소")))
                .OnClicked_Lambda([this] { SendCommand(TEXT("task.cancel")); return FReply::Handled(); }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 4)
        [ SNew(STextBlock).Font(BodyFont).Text(Text(TEXT("API 없이 문자 출력 테스트"))) ]
        + SVerticalBox::Slot().AutoHeight()
        [ SNew(SHorizontalBox)
            + SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 5, 0)
            [ SAssignNew(PrintInput, SEditableTextBox).Font(BodyFont).Text(Text(TEXT("안녕하세요"))) ]
            + SHorizontalBox::Slot().AutoWidth()
            [ SNew(SButton).TextStyle(&ButtonText).Text(Text(TEXT("출력")))
                .IsEnabled_Lambda([this] { return Control && Control->IsConnected(); })
                .OnClicked_Lambda([this] { PrintText(); return FReply::Handled(); }) ] ]
        + SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 3)
        [ SNew(STextBlock).Font(BodyFont).Text(Text(TEXT("최근 요청 / 실제 실행 결과 (최대 20개)"))) ]
        + SVerticalBox::Slot().AutoHeight()
        [ SNew(SBox).HeightOverride(110)
            [ SNew(SScrollBox) + SScrollBox::Slot()
                [ SNew(STextBlock).Font(BodyFont).Text_Lambda([this] { return FText::FromString(Recent); }).AutoWrapText(true) ] ] ];

    Panel = SNew(SOverlay)
        + SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Top).Padding(12)
        [ SNew(SBox).WidthOverride(600).MaxDesiredHeight(900)
            [ SNew(SBorder).Padding(14).BorderImage(FCoreStyle::Get().GetBrush("WhiteBrush"))
                .BorderBackgroundColor(FLinearColor(0.035f, 0.06f, 0.085f, 0.98f))
                [ SNew(SScrollBox) + SScrollBox::Slot()[Content] ] ] ];
    GEngine->GameViewport->AddViewportWidgetContent(Panel.ToSharedRef(), 50);
    SetPanelVisible(bPanelVisible);
    UE_LOG(LogGPTLiveVoice, Display, TEXT("Native voice panel ready (microphone is OFF)."));
}

bool UGPTLiveVoiceComponent::IsPanelVisible() const
{
    return bEnabled && Panel && bPanelVisible;
}

void UGPTLiveVoiceComponent::SetPanelVisible(bool bVisible)
{
    if (!bEnabled || bEnding) return;
    bPanelVisible = bVisible;
    if (!Panel) return; // BuildPanel retries once the game viewport is ready.
    Panel->SetVisibility(bVisible ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed);
    APlayerController* PC = GetWorld()->GetFirstPlayerController();
    if (!PC || !PC->IsLocalController()) return;
    if (bVisible)
    {
        if (!LocalController.IsValid())
        {
            LocalController = PC;
            bWasMouseVisible = PC->bShowMouseCursor;
        }
        PC->bShowMouseCursor = true;
        FInputModeGameAndUI Mode;
        Mode.SetHideCursorDuringCapture(false);
        Mode.SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock);
        PC->SetInputMode(Mode);
    }
    else if (LocalController.IsValid())
    {
        LocalController->bShowMouseCursor = bWasMouseVisible;
        LocalController->SetInputMode(FInputModeGameOnly());
        LocalController.Reset();
    }
    UE_LOG(LogGPTLiveVoice, Display, TEXT("Native voice panel %s (voice and game task unchanged)."), bVisible ? TEXT("shown") : TEXT("hidden"));
}

bool UGPTLiveVoiceComponent::IsVoiceBusy() const
{
    return bStartRequested || LiveState == TEXT("connecting") || LiveState == TEXT("connected") || LiveState == TEXT("closing");
}

bool UGPTLiveVoiceComponent::CanConfigureBeforeVoice() const
{
    return !bEnding && !bPreVoiceSetupLocked && !IsVoiceBusy();
}

void UGPTLiveVoiceComponent::SetPreVoiceSetupWidget(const TSharedPtr<SWidget>& Widget)
{
    PreVoiceSetupWidget = Widget;
    if (PreVoiceSetupBox)
        PreVoiceSetupBox->SetContent(Widget ? Widget.ToSharedRef() : SNullWidget::NullWidget);
}

FString UGPTLiveVoiceComponent::StatusText() const
{
    const bool bCapturing = Capture && Capture->IsCapturing();
    return FString::Printf(TEXT("서버: %s  |  Unreal: %s\nLive: %s  |  입력: %s (%d%%)\n명령 전사: %s\n입력 %lld B / AI 음성 수신 %lld B%s"),
        Control && Control->IsConnected() ? TEXT("connected") : TEXT("disconnected"), *UnrealState, *LiveState,
        bTypedVoice ? TEXT("TTS · 마이크 OFF") : bCapturing ? TEXT("마이크 ON") : TEXT("마이크 OFF"), FMath::RoundToInt(MicLevel * 100), *CommandTranscription, CapturedBytes, PlayedBytes,
        VoiceWave && VoiceWave->GetAvailableAudioByteCount() > 0 ? TEXT(" / 재생 중") : TEXT(""));
}

void UGPTLiveVoiceComponent::Send(const TSharedRef<FJsonObject>& Message)
{
    if (!Control || !Control->IsConnected()) return;
    FString Json;
    FJsonSerializer::Serialize(Message, TJsonWriterFactory<>::Create(&Json));
    Control->Send(Json);
    // Never log Json: voice.start contains the user's one-session key.
}
void UGPTLiveVoiceComponent::SendCommand(const TCHAR* Type) { Send(Command(Type)); }

void UGPTLiveVoiceComponent::ResetControl()
{
    if (!Control) return;
    Control->OnConnected().Clear(); Control->OnConnectionError().Clear();
    Control->OnClosed().Clear(); Control->OnMessage().Clear();
    Control->Close(); Control.Reset();
}

void UGPTLiveVoiceComponent::ConnectControl()
{
    ResetControl();
    TMap<FString, FString> Headers;
    Headers.Add(TEXT("X-GPTLive-Native"), TEXT("1"));
    Control = FWebSocketsModule::Get().CreateWebSocket(FString::Printf(TEXT("ws://127.0.0.1:%d/native"), Port), TEXT(""), Headers);
    Control->SetTextMessageMemoryLimit(262144);
    TWeakObjectPtr<UGPTLiveVoiceComponent> Self(this);
    TWeakPtr<IWebSocket> Source(Control);
    Control->OnConnected().AddLambda([Self, Source]
    {
        AsyncTask(ENamedThreads::GameThread, [Self, Source]
        {
            if (Self.IsValid() && Self->Control == Source.Pin())
                Self->Notice = TEXT("서버 연결됨. 키를 입력하고 음성 연결을 누르세요.");
        });
    });
    const auto Lost = [Self, Source]
    {
        AsyncTask(ENamedThreads::GameThread, [Self, Source]
        {
            if (!Self.IsValid() || Self->bEnding || Self->Control != Source.Pin()) return;
            Self->StopMicrophone(); Self->StopPlayback(); Self->bStartRequested = false; Self->bAwaitingStartStatus = false;
            Self->TypedPendingId.Empty(); Self->TypedState = TEXT("idle"); Self->TypedNotice = TEXT("연결이 끊겨 입력 음성을 중단했습니다. 다시 보내려면 재연결하세요.");
            Self->LiveState = TEXT("disconnected"); Self->UnrealState = TEXT("disconnected");
            Self->ActionModelStatus = TEXT("확인 불가 · 중계 서버 연결 끊김"); Self->ActionModelTone = TEXT("bad");
            Self->ActionModelName.Empty();
            Self->Notice = TEXT("로컬 서버 연결 끊김. 자동 재연결 중 (음성은 자동 시작하지 않음).");
            Self->NextConnectAt = FPlatformTime::Seconds() + 2;
            Self->TryStartServer();
        });
    };
    Control->OnConnectionError().AddLambda([Lost](const FString&) { Lost(); });
    Control->OnClosed().AddLambda([Lost](int32, const FString&, bool) { Lost(); });
    Control->OnMessage().AddLambda([Self, Source](const FString& Message)
    {
        AsyncTask(ENamedThreads::GameThread, [Self, Source, Message]
        {
            if (Self.IsValid() && !Self->bEnding && Self->Control == Source.Pin()) Self->HandleMessage(Message);
        });
    });
    NextConnectAt = FPlatformTime::Seconds() + 5;
    Control->Connect();
}

void UGPTLiveVoiceComponent::TryStartServer()
{
    if (!bAutoStartLocalServer || bServerLaunchAttempted || bEnding) return;
    bServerLaunchAttempted = true;
    const FString Folder = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir() / TEXT("LiveDemo"));
    const FString Script = Folder / TEXT("src/server.mjs");
    FString Node = NodeExecutable;
    if (Node.IsEmpty()) Node = FPlatformMisc::GetEnvironmentVariable(TEXT("ProgramFiles")) / TEXT("nodejs/node.exe");
    if (!FPaths::FileExists(Node) || !FPaths::FileExists(Script) || !FPaths::DirectoryExists(Folder / TEXT("node_modules")))
    {
        Notice = TEXT("서버 자동 시작 불가: Node.js / LiveDemo / npm ci 확인. 수동 npm start도 가능합니다.");
        return;
    }
    const auto* GameComponent = GetOwner()->FindComponentByClass<UGPTLiveGameComponent>();
    const bool bGameCoordinator = GameComponent && GameComponent->bEnabled;
    const FString Args = FString::Printf(TEXT("--env-file-if-exists=\"%s\" \"%s\" --native-owned --port=%d%s"),
        *(Folder / TEXT(".env")), *Script, Port, bGameCoordinator ? TEXT(" --coordinator-unreal") : TEXT(""));
    uint32 PID = 0;
    FProcHandle Handle = FPlatformProcess::CreateProc(*Node, *Args, true, true, true, &PID, 0, *Folder, nullptr);
    if (Handle.IsValid())
    {
        FPlatformProcess::CloseProc(Handle);
        Notice = TEXT("로컬 중계 서버 시작 중… 브라우저는 필요하지 않습니다.");
        UE_LOG(LogGPTLiveVoice, Display, TEXT("Started owned loopback relay (PID %u, port %d)."), PID, Port);
    }
    else Notice = TEXT("서버 프로세스 시작 실패. LiveDemo에서 npm start를 실행하세요.");
}

bool UGPTLiveVoiceComponent::StartMicrophone()
{
    StopMicrophone();
    Capture = MakeShared<Audio::FAudioCapture>();
    Audio::FCaptureDeviceInfo Info;
    if (!Capture->GetCaptureDeviceInfo(Info, MicrophoneDeviceIndex))
    {
        Notice = TEXT("마이크를 찾을 수 없습니다. Windows 기본 녹음 장치와 마이크 권한을 확인하세요.");
        Capture.Reset(); return false;
    }
    DeviceName = Info.DeviceName;
    CaptureState = MakeShared<FGPTLiveCaptureState, ESPMode::ThreadSafe>();
    auto State = CaptureState.ToSharedRef();
    Audio::FAudioCaptureDeviceParams Params;
    Params.DeviceIndex = MicrophoneDeviceIndex;
    Params.PCMAudioEncoding = Audio::EPCMAudioEncoding::FLOATING_POINT_32;
    Params.bUseHardwareAEC = Info.bSupportsHardwareAEC;
    // UE 5.8's binary SDK does not export OpenAudioCaptureStream; the exported
    // compatibility wrapper forwards to that same implementation with float PCM.
    PRAGMA_DISABLE_DEPRECATION_WARNINGS
    const bool bOpened = Capture->OpenCaptureStream(Params,
        [State](const float* Samples, int32 Frames, int32 Channels, int32 Rate, double, bool bOverflow)
        {
            FScopeLock Guard(&State->Lock);
            // Keep at most one second while the game thread is stalled. Fail closed;
            // do not send minutes of stale microphone audio after a debugger pause.
            if (State->Pending.Num() > 48000) { State->bOverflow = true; return; }
            // WASAPI also flags a discontinuity on the first captured packet. It
            // is not an application buffer overflow and must not kill a new call.
            if (bOverflow) State->Converter = FGPTLivePCM();
            State->Converter.Append(Samples, Frames, Channels, Rate, State->Pending);
            float Peak = 0;
            for (int32 I = 0; Samples && I < Frames * Channels; ++I) Peak = FMath::Max(Peak, FMath::Abs(Samples[I]));
            State->Peak = FMath::Clamp(Peak, 0.0f, 1.0f);
        }, 480);
    PRAGMA_ENABLE_DEPRECATION_WARNINGS
    if (!bOpened || !Capture->StartStream())
    {
        StopMicrophone();
        Notice = TEXT("마이크 시작 실패. Windows 설정 > 개인정보 > 마이크 > 데스크톱 앱 허용을 확인하세요.");
        return false;
    }
    LastAudioAt = FPlatformTime::Seconds();
    return true;
}

void UGPTLiveVoiceComponent::StopMicrophone()
{
    if (Capture)
    {
        if (Capture->IsCapturing()) Capture->StopStream();
        if (Capture->IsStreamOpen()) Capture->CloseStream();
        Capture.Reset();
    }
    CaptureState.Reset(); MicLevel = 0;
}

void UGPTLiveVoiceComponent::StopPlayback()
{
    OnPresentationReset.Broadcast();
    if (VoiceWave) LogPlayback(TEXT("stop"));
    if (VoicePlayer) { VoicePlayer->Stop(); VoicePlayer->DestroyComponent(); VoicePlayer = nullptr; }
    if (VoiceWave) { VoiceWave->ResetAudio(); VoiceWave = nullptr; }
    PlaybackState.Reset(); bPlaybackStarted = bPlaybackPaused = false;
    OutputSource.Reset(); bOutputEnded = false;
    LastVoicedByte = 0; PlaybackReserves = PlaybackStarvationReserves = 0;
    PlaybackClock = FGPTLivePlaybackClock(); LastLoggedEmptyCallbacks = 0;
    PlaybackTimingTrace.Reset(); PlaybackTimingStartedAt = 0;
    FirstPlaybackPacketAt = LastPlaybackPacketAt = NextPlaybackLogAt = MaxPlaybackGapMs = 0;
    StopAudioTrace();
    BackgroundLease.Release();
}

double UGPTLiveVoiceComponent::PlaybackReserveMs() const
{
    // Keep the startup reserve; after quiet PCM use measured jitter plus a
    // 100ms margin instead of adding a fixed half second to every pause.
    return bPlaybackPaused ? FMath::Clamp(MaxPlaybackGapMs + 100.0, 300.0, 500.0) : 500.0;
}

bool UGPTLiveVoiceComponent::PlaybackReady(double Now) const
{
    // Live's continuous 24 kHz mono PCM arrives in uneven packets. A 500 ms
    // reserve covers short network jitter without changing the microphone or
    // conversational interruption policy. Flush a short tail after 500 ms too:
    // Live has no output-audio-done event to wait for.
    const double ReserveMs = PlaybackReserveMs();
    return VoiceWave && VoiceWave->GetAvailableAudioByteCount() > 0 &&
        (bOutputEnded || VoiceWave->GetAvailableAudioByteCount() >= ReserveMs * 48.0 || (Now - FirstPlaybackPacketAt) * 1000 >= ReserveMs);
}

bool UGPTLiveVoiceComponent::PlaybackNeedsReserve() const
{
    if (!VoiceWave || !bPlaybackStarted || bOutputEnded) return false;
    const int32 Queued = VoiceWave->GetAvailableAudioByteCount();
    // Refill only after at least 200ms of quiet PCM has already been consumed,
    // with no voiced samples left in the FIFO. This moves accumulated network
    // waiting into a silent interval instead of a later word. Keep every sample.
    return Queued < 4800 && PlayedBytes - Queued - LastVoicedByte >= 9600;
}

void UGPTLiveVoiceComponent::LogPlayback(const TCHAR* Phase)
{
    UE_LOG(LogGPTLiveVoice, Display,
        TEXT("Playback %s: received_bytes=%lld queued_ms=%.1f max_packet_gap_ms=%.1f empty_queue_callbacks=%d quiet_refills=%d reserve_ms=%.1f rate=%.4f supply_rate=%.4f starvation_refills=%d focus=%d app_vol=%.2f unfocused_vol=%.2f dt_ms=%.1f background_lease=%d"),
        Phase, PlayedBytes, VoiceWave ? VoiceWave->GetAvailableAudioByteCount() / 48.0 : 0.0,
        MaxPlaybackGapMs, PlaybackState ? PlaybackState->EmptyQueueCallbacks.GetValue() : 0, PlaybackReserves, PlaybackReserveMs(),
        PlaybackClock.Rate, PlaybackClock.SupplyRate, PlaybackStarvationReserves,
        FPlatformApplicationMisc::IsThisApplicationForeground(), FApp::GetVolumeMultiplier(),
        FApp::GetUnfocusedVolumeMultiplier(), FApp::GetDeltaTime() * 1000, FGPTLiveBackgroundLease::IsActive());
    if (AudioTimingTrace)
    {
        const FString Line = FString::Printf(TEXT("{\"stream\":\"playback\",\"phase\":\"%s\",\"elapsed_ms\":%.3f,\"queued_bytes\":%d,\"received_bytes\":%lld}\n"),
            Phase, (FPlatformTime::Seconds() - AudioTraceStartedAt) * 1000, VoiceWave ? VoiceWave->GetAvailableAudioByteCount() : 0, PlayedBytes);
        FTCHARToUTF8 Utf8(*Line); AudioTimingTrace->Serialize(const_cast<ANSICHAR*>(Utf8.Get()), Utf8.Length());
    }
}

void UGPTLiveVoiceComponent::TracePlaybackPacket(double Now, int32 Bytes, int32 Peak)
{
    // Timing/size/peak only, never microphone or generated PCM. This permits
    // exact packet-clock replay without retaining the user's conversation.
    if (!PlaybackTimingTrace) return;
    if (Now - PlaybackTimingStartedAt > 600 || PlaybackTimingTrace->IsError())
    { PlaybackTimingTrace.Reset(); return; }
    const FString Line = FString::Printf(TEXT("{\"elapsed_ms\":%.3f,\"bytes\":%d,\"peak\":%d,\"queued_bytes\":%d,\"rate\":%.5f,\"supply_rate\":%.5f,\"empty_callbacks\":%d,\"last_voiced_byte\":%lld,\"focus\":%s,\"app_volume\":%.3f,\"unfocused_volume\":%.3f,\"dt_ms\":%.3f,\"background_lease\":%s}\n"),
        (Now - PlaybackTimingStartedAt) * 1000, Bytes, Peak, VoiceWave->GetAvailableAudioByteCount(),
        PlaybackClock.Rate, PlaybackClock.SupplyRate, PlaybackState ? PlaybackState->EmptyQueueCallbacks.GetValue() : 0, LastVoicedByte,
        FPlatformApplicationMisc::IsThisApplicationForeground() ? TEXT("true") : TEXT("false"), FApp::GetVolumeMultiplier(),
        FApp::GetUnfocusedVolumeMultiplier(), FApp::GetDeltaTime() * 1000, FGPTLiveBackgroundLease::IsActive() ? TEXT("true") : TEXT("false"));
    FTCHARToUTF8 Utf8(*Line); PlaybackTimingTrace->Serialize(const_cast<ANSICHAR*>(Utf8.Get()), Utf8.Length());
}

void UGPTLiveVoiceComponent::StartAudioTrace()
{
    StopAudioTrace();
    // Explicit debugging opt-in only. Normal sessions never retain microphone
    // or model audio. These local files contain no keys and are Git-ignored.
    if (!FParse::Param(FCommandLine::Get(), TEXT("GPTLiveAudioTrace"))) return;
    const FString Folder = FPaths::ProjectSavedDir() / TEXT("VoiceDiagnostics") / FGuid::NewGuid().ToString(EGuidFormats::Digits);
    if (!IFileManager::Get().MakeDirectory(*Folder, true)) return;
    InputAudioTrace.Reset(IFileManager::Get().CreateFileWriter(*(Folder / TEXT("input.pcm"))));
    OutputAudioTrace.Reset(IFileManager::Get().CreateFileWriter(*(Folder / TEXT("output.pcm"))));
    AudioTimingTrace.Reset(IFileManager::Get().CreateFileWriter(*(Folder / TEXT("timing.jsonl"))));
    if (!InputAudioTrace || !OutputAudioTrace || !AudioTimingTrace) { StopAudioTrace(); return; }
    AudioTraceStartedAt = FPlatformTime::Seconds();
    FFileHelper::SaveStringToFile(TEXT("{\"format\":\"pcm_s16le\",\"rate\":24000,\"channels\":1,\"input\":\"post_resample_sent_pcm\",\"output\":\"received_pcm_before_playback\",\"max_bytes_per_stream\":28800000}\n"),
        *(Folder / TEXT("format.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
    UE_LOG(LogGPTLiveVoice, Display, TEXT("Explicit audio trace enabled: %s (local PCM, maximum 10 minutes per stream)."), *Folder);
}

void UGPTLiveVoiceComponent::StopAudioTrace()
{
    InputAudioTrace.Reset(); OutputAudioTrace.Reset(); AudioTimingTrace.Reset();
}

void UGPTLiveVoiceComponent::TraceAudio(const TCHAR* Stream, const TArray<uint8>& Bytes)
{
    FArchive* Archive = FCString::Strcmp(Stream, TEXT("input")) == 0 ? InputAudioTrace.Get() : OutputAudioTrace.Get();
    if (!Archive || !AudioTimingTrace) return;
    const int64 Offset = Archive->Tell();
    if (Offset + Bytes.Num() > 48000LL * 600 || Archive->IsError() || AudioTimingTrace->IsError()) { StopAudioTrace(); return; }
    const FString Line = FString::Printf(TEXT("{\"stream\":\"%s\",\"elapsed_ms\":%.3f,\"offset\":%lld,\"bytes\":%d}\n"),
        Stream, (FPlatformTime::Seconds() - AudioTraceStartedAt) * 1000, Offset, Bytes.Num());
    Archive->Serialize(const_cast<uint8*>(Bytes.GetData()), Bytes.Num());
    FTCHARToUTF8 Utf8(*Line); AudioTimingTrace->Serialize(const_cast<ANSICHAR*>(Utf8.Get()), Utf8.Length());
}

void UGPTLiveVoiceComponent::TickPlayback(double Now)
{
    if (!VoiceWave || !VoicePlayer) return;
    const int32 EmptyCallbacks = PlaybackState ? PlaybackState->EmptyQueueCallbacks.GetValue() : 0;
    const bool bStarved = EmptyCallbacks > LastLoggedEmptyCallbacks;
    if (bStarved) { LastLoggedEmptyCallbacks = EmptyCallbacks; LogPlayback(TEXT("starved")); }
    // If a gap exceeds our bounded reserve, refill once instead of repeatedly
    // draining tiny packets in the middle of the same word. Preserve the FIFO.
    if (bPlaybackStarted && (bStarved || PlaybackNeedsReserve()))
    {
        VoicePlayer->SetPaused(true); bPlaybackPaused = true; bPlaybackStarted = false;
        FirstPlaybackPacketAt = Now;
        if (bStarved) PlaybackStarvationReserves++; else PlaybackReserves++;
        LogPlayback(bStarved ? TEXT("starvation_refill") : TEXT("quiet_refill"));
    }
    if (!bPlaybackStarted && PlaybackReady(Now))
    {
        bPlaybackStarted = true;
        if (bPlaybackPaused) VoicePlayer->SetPaused(false);
        else VoicePlayer->Play();
        bPlaybackPaused = false;
        UE_LOG(LogGPTLiveVoice, Display, TEXT("Playback start: buffered_ms=%.1f wait_ms=%.1f"),
            VoiceWave->GetAvailableAudioByteCount() / 48.0, (Now - FirstPlaybackPacketAt) * 1000);
        LogPlayback(TEXT("started"));
    }
    const double PreviousRate = PlaybackClock.Rate;
    const double Rate = PlaybackClock.Update(Now, VoiceWave->GetAvailableAudioByteCount(), bPlaybackStarted);
    if (!FMath::IsNearlyEqual(PreviousRate, Rate, 0.000001)) VoicePlayer->SetPitchMultiplier(static_cast<float>(Rate));
    OnPlaybackProgress.Broadcast((PlayedBytes - VoiceWave->GetAvailableAudioByteCount()) / 2,
        bPlaybackStarted && !bPlaybackPaused && VoicePlayer->IsPlaying());
    if (Now >= NextPlaybackLogAt)
    {
        LogPlayback(TEXT("progress")); NextPlaybackLogAt = Now + 5;
    }
}

void UGPTLiveVoiceComponent::StartVoice()
{
    if (!KeyInput || IsVoiceBusy() || !Control || !Control->IsConnected()) return;
    if (bTypedVoice && !bTypedVoiceSupported) { Notice = TEXT("중계 서버가 TTS 입력을 지원하지 않습니다. 에디터와 중계 서버를 종료한 뒤 다시 실행하세요."); return; }
    LocalFailure.Empty();
    FString Key = KeyInput->GetText().ToString().TrimStartAndEnd();
    if (Key.IsEmpty() || Key.Len() > 512) { Notice = TEXT("유효한 API 키를 입력하세요. 에디터 실행 중에는 다시 사용할 수 있습니다."); return; }
    for (TCHAR C : Key) if (C < 33 || C > 126) { Notice = TEXT("API 키 형식이 올바르지 않습니다."); return; }
    GetGPTLiveRuntimeKey().Set(Key);
    if (!bTypedVoice && !StartMicrophone()) return;
    if (bTypedVoice) StopMicrophone();
    TypedState = TEXT("idle"); TypedPendingId.Empty(); TypedNotice.Empty();
    StartAudioTrace();
    bPreVoiceSetupLocked = true;
    bStartRequested = true; bAwaitingStartStatus = true; bMuted = false;
    if (!FParse::Param(FCommandLine::Get(), TEXT("GPTLiveNoBackgroundPolicy"))) BackgroundLease.Acquire();
    CapturedBytes = PlayedBytes = 0; Transcript.Empty(); LastSpeaker.Empty();
    Notice = bTypedVoice ? TEXT("Live 연결 중… 글로 말하기 · 마이크 OFF") : TEXT("Live 연결 중… 마이크 장치: ") + DeviceName;
    auto Request = Command(TEXT("voice.start"));
    Request->SetStringField(TEXT("api_key"), Key);
    Request->SetStringField(TEXT("input_mode"), bTypedVoice ? TEXT("tts") : TEXT("microphone"));
    Send(Request);
    Request->RemoveField(TEXT("api_key"));
    // Drop this send copy; the masked field and module-owned key survive voice/PIE stop.
    Key.Empty();
}

void UGPTLiveVoiceComponent::StopVoice()
{
    StopMicrophone(); StopPlayback();
    bStartRequested = false; bAwaitingStartStatus = false; bMuted = false;
    TypedPendingId.Empty(); TypedState = TEXT("idle"); TypedNotice.Empty();
    SendCommand(TEXT("voice.stop"));
    Notice = TEXT("음성 입력과 재생 종료. Live 최종 종료 결과를 기다리는 중…");
}

void UGPTLiveVoiceComponent::ToggleMute()
{
    if (!bStartRequested || LiveState != TEXT("connected")) return;
    if (bMuted && !bTypedVoice && !StartMicrophone()) return;
    bMuted = !bMuted;
    if (bMuted) StopMicrophone();
    auto Request = Command(TEXT("voice.mute")); Request->SetBoolField(TEXT("muted"), bMuted); Send(Request);
    Notice = bMuted ? TEXT("음성 입력 꺼짐. AI 음성은 계속 재생됩니다.") : TEXT("음성 입력 켜짐.");
}

bool UGPTLiveVoiceComponent::StartTypedVoice()
{
    if (IsVoiceBusy()) return false;
    bTypedVoiceAvailable = true; bTypedVoice = true; StartVoice(); return bStartRequested;
}

bool UGPTLiveVoiceComponent::SendTypedVoiceText(const FString& Value)
{
    const FString Draft = Value.TrimStartAndEnd();
    if (!bTypedVoice || !bStartRequested || LiveState != TEXT("connected") || bMuted ||
        !Control || !Control->IsConnected() || !TypedPendingId.IsEmpty()) return false;
    if (Draft.IsEmpty() || Draft.Len() > 300) { TypedNotice = TEXT("1~300자로 입력하세요."); return false; }
    TypedPendingId = FGuid::NewGuid().ToString(EGuidFormats::Digits);
    TypedSubmittedText = Draft; TypedState = TEXT("submitting"); TypedNotice = TEXT("입력 음성을 준비하고 있습니다…");
    auto Request = Command(TEXT("tts.speak"));
    Request->SetStringField(TEXT("text"), Draft); Request->SetStringField(TEXT("utterance_id"), TypedPendingId);
    Send(Request); return true;
}

void UGPTLiveVoiceComponent::SendTypedVoiceDraft()
{
    if (TypedInput) SendTypedVoiceText(TypedInput->GetText().ToString());
}

void UGPTLiveVoiceComponent::CancelTypedVoiceInput()
{
    if (!TypedPendingId.IsEmpty()) SendCommand(TEXT("tts.cancel"));
}

void UGPTLiveVoiceComponent::PrintText()
{
    if (!PrintInput) return;
    auto Request = Command(TEXT("test.print")); Request->SetStringField(TEXT("text"), PrintInput->GetText().ToString()); Send(Request);
}

void UGPTLiveVoiceComponent::ToggleOutputLock(bool bScreen)
{
    check(IsInGameThread());
    if (auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner()))
    {
        if (bScreen) Bridge->bScreenOutputLocked = !Bridge->bScreenOutputLocked;
        else Bridge->bConsoleOutputLocked = !Bridge->bConsoleOutputLocked;
        const bool bLocked = bScreen ? Bridge->bScreenOutputLocked : Bridge->bConsoleOutputLocked;
        Notice = FString(bScreen ? TEXT("화면 출력") : TEXT("콘솔(Output Log) 출력")) +
            (bLocked ? TEXT("을 잠갔습니다. 다음 요청은 이 채널에서 실패합니다.") : TEXT(" 잠금 해제. 자동 재시도하지 않으므로 새로 요청하세요."));
    }
}

void UGPTLiveVoiceComponent::HandleMessage(const FString& Message)
{
    TSharedPtr<FJsonObject> Object;
    if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Message), Object) || !Object) return;
    const FString Type = StringField(Object, TEXT("type"));
    if (Type == TEXT("status"))
    {
        bTypedVoiceSupported = false; Object->TryGetBoolField(TEXT("typed_voice_supported"), bTypedVoiceSupported);
        UnrealState = StringField(Object, TEXT("unreal"));
        ActionModelStatus = TEXT("상태 미지원 · 중계 서버를 다시 시작하세요");
        ActionModelTone = TEXT("pending"); ActionModelName.Empty();
        const TSharedPtr<FJsonObject>* Game = nullptr;
        GameStatus.Empty(); GameDraft.Empty();
        if (Object->TryGetObjectField(TEXT("game"), Game) && StringField(*Game, TEXT("mode")) != TEXT("off"))
        {
            const TSharedPtr<FJsonObject>* ModelConnection = nullptr;
            if ((*Game)->TryGetObjectField(TEXT("model_connection"), ModelConnection))
            {
                ActionModelStatus = StringField(*ModelConnection, TEXT("label"));
                ActionModelTone = StringField(*ModelConnection, TEXT("tone"));
                ActionModelName = StringField(*ModelConnection, TEXT("model"));
            }
            GameStatus = TEXT("게임 조정기: ") + StringField(*Game, TEXT("mode"));
            const TSharedPtr<FJsonObject>* State = nullptr;
            const TSharedPtr<FJsonObject>* Task = nullptr;
            if ((*Game)->TryGetObjectField(TEXT("state"), State) && (*State)->TryGetObjectField(TEXT("task"), Task))
                GameStatus += TEXT(" | ") + StringField(*Task, TEXT("state")) + TEXT(" ") + StringField(*Task, TEXT("phase")) +
                    TEXT(" ") + StringField(*Task, TEXT("question")) + TEXT(" ") + StringField(*Task, TEXT("error"));
            const TSharedPtr<FJsonObject>* Dialogue = nullptr;
            const TSharedPtr<FJsonObject>* Draft = nullptr;
            if ((*Game)->TryGetObjectField(TEXT("dialogue"), Dialogue))
            {
                if ((*Dialogue)->TryGetObjectField(TEXT("draft"), Draft))
                    GameDraft = TEXT("듣고 있습니다: ") + StringField(*Draft, TEXT("text"));
                else if ((*Dialogue)->TryGetObjectField(TEXT("last_request"), Draft))
                    GameDraft = TEXT("전달한 지시: ") + StringField(*Draft, TEXT("text"));
            }
        }
        else if (const auto* GameComponent = GetOwner() ? GetOwner()->FindComponentByClass<UGPTLiveGameComponent>() : nullptr;
            GameComponent && GameComponent->bEnabled)
            GameStatus = TEXT("게임 조정기가 꺼진 서버입니다. 기존 LiveDemo 서버를 종료한 뒤 Play를 다시 시작하세요.");
        const TSharedPtr<FJsonObject>* Live = nullptr;
        if (Object->TryGetObjectField(TEXT("live"), Live) &&
            (!bAwaitingStartStatus || StringField(*Live, TEXT("state")) == TEXT("connecting")))
        {
            // The relay publishes connecting synchronously before any result of
            // voice.start. Earlier broadcasts on this ordered control socket
            // still belong to the previous session. Validation errors arrive
            // as explicit error messages and must still stop a failed start.
            bAwaitingStartStatus = false;
            const FString PreviousState = LiveState;
            LiveState = StringField(*Live, TEXT("state"));
            if (LiveState == TEXT("connecting") || LiveState == TEXT("connected")) bPreVoiceSetupLocked = true;
            const FString Transcription = StringField(*Live, TEXT("command_transcription"));
            CommandTranscription = Transcription == TEXT("gpt_live_transcribe") ? TEXT("온라인 한국어 확정 전사") :
                Transcription == TEXT("connecting") ? TEXT("전사 서비스 연결 중") :
                Transcription == TEXT("live") ? TEXT("Live 자막 · 게임 명령 전사 아님") : TEXT("전사 준비 안 됨");
            if (LiveState == TEXT("connected") && PreviousState != LiveState)
                Notice = bStartRequested ? (bTypedVoice ? TEXT("연결됨. 아래에 문장을 입력해 대화하세요. 마이크는 사용하지 않습니다.") :
                    TEXT("음성 연결됨. 한국어로 말씀하세요. 헤드폰을 권장합니다.")) : TEXT("다른 클라이언트에서 음성을 사용 중입니다.");
            const FString Error = StringField(*Live, TEXT("error"));
            if (!Error.IsEmpty()) Notice = TEXT("Live 오류: ") + Error;
            if (LiveState == TEXT("closed") || LiveState == TEXT("error") || LiveState == TEXT("disconnected"))
            {
                StopMicrophone(); StopPlayback(); bStartRequested = false; bMuted = false;
                TypedPendingId.Empty(); TypedState = TEXT("idle"); TypedNotice.Empty();
                bool bFinalized = false; (*Live)->TryGetBoolField(TEXT("finalized"), bFinalized);
                if (LiveState == TEXT("closed")) Notice = !LocalFailure.IsEmpty() ? LocalFailure :
                    bFinalized ? TEXT("Live 정상 종료됨. 마이크 OFF.") : TEXT("종료됨 (최종 사용량 미확인).");
            }
        }
        const TArray<TSharedPtr<FJsonValue>>* Jobs = nullptr;
        if (Object->TryGetArrayField(TEXT("recent"), Jobs))
        {
            Recent.Empty();
            for (int32 I = 0; I < FMath::Min(Jobs->Num(), 20); ++I)
            {
                auto Job = (*Jobs)[I]->AsObject();
                if (!Job) continue;
                const TSharedPtr<FJsonObject>* Result = nullptr;
                FString Outcome = StringField(Job, TEXT("state"));
                if (Job->TryGetObjectField(TEXT("result"), Result))
                {
                    Outcome = OutputResultText(*Result);
                    double Duration = 0;
                    if (Job->TryGetNumberField(TEXT("duration_ms"), Duration)) Outcome += FString::Printf(TEXT(" (실행 왕복 %.0f ms)"), Duration);
                }
                Recent += StringField(Job, TEXT("text")) + TEXT(" — ") + Outcome + TEXT("\n") +
                    StringField(Job, TEXT("job_id")) + TEXT("\n");
            }
        }
        // Explicit opt-in, API-free native UI smoke test. Never runs in a normal PIE session.
        if (!bSmokePrinted && UnrealState == TEXT("connected") && FParse::Param(FCommandLine::Get(), TEXT("GPTLiveNativeSmoke")))
        {
            bSmokePrinted = true; PrintText();
        }
    }
    else if (Type == TEXT("tts.status") && bTypedVoice && bStartRequested)
    {
        const FString Id = StringField(Object, TEXT("utterance_id"));
        if (Id != TypedPendingId) return; // Late synthesis/reconnect events never finish another draft.
        TypedState = StringField(Object, TEXT("state"));
        if (TypedState == TEXT("synthesizing"))
        {
            TypedNotice = TEXT("입력 문장을 음성으로 만드는 중…");
            if (TypedInput && TypedInput->GetText().ToString().TrimStartAndEnd() == TypedSubmittedText) TypedInput->SetText(FText::GetEmpty());
        }
        else if (TypedState == TEXT("speaking")) TypedNotice = TEXT("음성 AI에 말하는 중…");
        else if (TypedState == TEXT("idle") || TypedState == TEXT("cancelled") || TypedState == TEXT("error"))
        {
            double SentBytes = 0; Object->TryGetNumberField(TEXT("sent_bytes"), SentBytes); CapturedBytes += FMath::Max(0., SentBytes);
            TypedNotice = TypedState == TEXT("error") ? TEXT("음성 생성/전송 실패: ") + StringField(Object, TEXT("code")) :
                TypedState == TEXT("cancelled") ? TEXT("남은 입력 음성을 중단했습니다.") :
                Id.IsEmpty() ? TEXT("문장을 입력하고 Enter를 누르세요.") : TEXT("입력 음성을 보냈습니다. 계속 대화할 수 있습니다.");
            if ((TypedState == TEXT("error") || TypedState == TEXT("cancelled")) && TypedInput && TypedInput->GetText().IsEmpty())
                TypedInput->SetText(FText::FromString(TypedSubmittedText));
            TypedPendingId.Empty();
        }
    }
    else if ((Type.StartsWith(TEXT("speech.")) || Type.StartsWith(TEXT("expression."))) && bStartRequested)
    {
        OnPresentationMessage.Broadcast(Object);
    }
    else if (Type == TEXT("audio.output_end") && VoiceWave)
    {
        FString Source;
        if (Object->TryGetStringField(TEXT("source_id"), Source) && !Source.IsEmpty() && Source == OutputSource)
        {
            bOutputEnded = true;
            bool Cancelled = false;
            if (Object->TryGetBoolField(TEXT("cancelled"), Cancelled) && Cancelled) VoiceWave->ResetAudio();
            TickPlayback(FPlatformTime::Seconds());
        }
    }
    else if (Type == TEXT("audio.output") && bStartRequested && LiveState == TEXT("connected"))
    {
        OutputSource.Reset();
        Object->TryGetStringField(TEXT("source_id"), OutputSource);
        bOutputEnded = false;
        TArray<uint8> Bytes;
        const FString Encoded = StringField(Object, TEXT("audio"));
        if (Encoded.Len() > 64000 || !FBase64::Decode(Encoded, Bytes) || Bytes.IsEmpty() || Bytes.Num() % 2) return;
        if (!VoiceWave)
        {
            VoiceWave = NewObject<USoundWaveProcedural>(this);
            VoiceWave->SetSampleRate(24000); VoiceWave->NumChannels = 1;
            VoiceWave->Duration = INDEFINITELY_LOOPING_DURATION;
            VoiceWave->SoundGroup = SOUNDGROUP_Voice;
            PlaybackState = MakeShared<FGPTLivePlaybackState, ESPMode::ThreadSafe>();
            const auto State = PlaybackState.ToSharedRef();
            VoiceWave->OnSoundWaveProceduralUnderflow.BindLambda([State](USoundWaveProcedural* Wave, int32)
            {
                // UE can call this before pumping already-queued packets. Only
                // an empty total FIFO counts; the delegate alone is not proof
                // of starvation. No game-thread UObject state is touched here.
                if (Wave->GetAvailableAudioByteCount() == 0) State->EmptyQueueCallbacks.Increment();
            });
            FirstPlaybackPacketAt = FPlatformTime::Seconds();
            PlaybackTimingStartedAt = FirstPlaybackPacketAt;
            const FString TimingFolder = FPaths::ProjectSavedDir() / TEXT("VoiceDiagnostics") / FGuid::NewGuid().ToString(EGuidFormats::Digits);
            if (IFileManager::Get().MakeDirectory(*TimingFolder, true))
            {
                PlaybackTimingTrace.Reset(IFileManager::Get().CreateFileWriter(*(TimingFolder / TEXT("playback-timing.jsonl"))));
                if (PlaybackTimingTrace) UE_LOG(LogGPTLiveVoice, Display, TEXT("Playback timing only (no PCM): %s"), *TimingFolder);
            }
            NextPlaybackLogAt = FirstPlaybackPacketAt + 5;
            VoicePlayer = NewObject<UAudioComponent>(GetOwner());
            VoicePlayer->bAutoActivate = false; VoicePlayer->bIsUISound = true;
            VoicePlayer->bAllowSpatialization = false; VoicePlayer->SetVolumeMultiplier(OutputVolume);
            VoicePlayer->RegisterComponent(); VoicePlayer->SetSound(VoiceWave);
        }
        if (VoiceWave->GetAvailableAudioByteCount() + Bytes.Num() > 48000 * 5)
        {
            StopVoice(); LocalFailure = Notice = TEXT("음성 재생 지연이 5초를 넘어 연결을 종료했습니다."); return;
        }
        TraceAudio(TEXT("output"), Bytes);
        const double Now = FPlatformTime::Seconds();
        // A long outage must not consume the refill timeout before new PCM arrives.
        if (bPlaybackPaused && VoiceWave->GetAvailableAudioByteCount() == 0) FirstPlaybackPacketAt = Now;
        VoiceWave->QueueAudio(Bytes.GetData(), Bytes.Num()); PlayedBytes += Bytes.Num();
        OnPresentationMessage.Broadcast(Object);
        const int16* Samples = reinterpret_cast<const int16*>(Bytes.GetData());
        int32 Peak = 0;
        for (int32 I = Bytes.Num() / 2 - 1; I >= 0; --I)
        {
            const int32 Amplitude = FMath::Abs(static_cast<int32>(Samples[I]));
            Peak = FMath::Max(Peak, Amplitude);
            if (Amplitude > 128 && LastVoicedByte <= PlayedBytes - Bytes.Num())
                LastVoicedByte = PlayedBytes - Bytes.Num() + (I + 1) * 2;
        }
        PlaybackClock.Observe(Now, Bytes.Num());
        if (LastPlaybackPacketAt > 0) MaxPlaybackGapMs = FMath::Max(MaxPlaybackGapMs, (Now - LastPlaybackPacketAt) * 1000);
        LastPlaybackPacketAt = Now;
        TickPlayback(Now);
        TracePlaybackPacket(Now, Bytes.Num(), Peak);
    }
    else if (Type == TEXT("transcript") && bStartRequested)
    {
        const FString Speaker = StringField(Object, TEXT("speaker"));
        if (LastSpeaker != Speaker) Transcript += Speaker == TEXT("user") ? TEXT("\n나: ") : TEXT("\nAI: ");
        LastSpeaker = Speaker;
        Transcript += StringField(Object, TEXT("delta"));
        if (Transcript.Len() > 6000) Transcript = Transcript.Right(5000);
        if (TranscriptScroll) TranscriptScroll->ScrollToEnd();
    }
    else if (Type == TEXT("error"))
    {
        Notice = TEXT("요청 실패: ") + StringField(Object, TEXT("code"));
        if (StringField(Object, TEXT("code")).StartsWith(TEXT("tts_")))
        { TypedNotice = Notice; TypedPendingId.Empty(); TypedState = TEXT("error"); }
        if (LiveState != TEXT("connected") || StringField(Object, TEXT("code")) == TEXT("session_already_active"))
        { StopMicrophone(); StopPlayback(); bStartRequested = false; bAwaitingStartStatus = false; }
    }
    else if (Type == TEXT("print.result"))
    {
        const TSharedPtr<FJsonObject>* Result = nullptr;
        if (Object->TryGetObjectField(TEXT("result"), Result))
        {
            Notice = OutputResultText(*Result);
        }
    }
}

void UGPTLiveVoiceComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTick)
{
    Super::TickComponent(DeltaTime, TickType, ThisTick);
    if (!bEnabled || bEnding) return;
    if (!Panel) BuildPanel();
    const double Now = FPlatformTime::Seconds();
    if ((!Control || !Control->IsConnected()) && Now >= NextConnectAt) ConnectControl();
    TickPlayback(Now); // Output continues and short tails flush while the mic is muted.
    if (!CaptureState) return;
    TArray<uint8> Bytes;
    bool bOverflow;
    {
        FScopeLock Guard(&CaptureState->Lock);
        MicLevel = CaptureState->Peak;
        bOverflow = CaptureState->bOverflow;
        if (!CaptureState->Pending.IsEmpty()) LastAudioAt = Now;
        if (LiveState != TEXT("connected")) CaptureState->Pending.Reset();
        else if (CaptureState->Pending.Num() >= 960) Swap(Bytes, CaptureState->Pending); // >= 20 ms
    }
    if (bOverflow) { StopVoice(); LocalFailure = Notice = TEXT("마이크 버퍼 초과. 게임 일시정지/디버거 상태를 확인하고 다시 연결하세요."); return; }
    if (!Bytes.IsEmpty() && bStartRequested && !bMuted)
    {
        LastAudioAt = Now;
        CapturedBytes += Bytes.Num();
        TraceAudio(TEXT("input"), Bytes);
        auto Request = Command(TEXT("audio.input")); Request->SetStringField(TEXT("audio"), FBase64::Encode(Bytes)); Send(Request);
    }
    if (LiveState == TEXT("connected") && !bMuted && Now - LastAudioAt > 5)
    { StopVoice(); LocalFailure = Notice = TEXT("5초 동안 마이크 데이터가 없습니다. 장치를 확인하고 다시 연결하세요."); }
}

void UGPTLiveVoiceComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    bEnding = true;
    BackgroundLease.Release();
    if (bEnabled)
    {
        StopVoice(); ResetControl();
        if (GEngine && GEngine->GameViewport && Panel) GEngine->GameViewport->RemoveViewportWidgetContent(Panel.ToSharedRef());
        Panel.Reset(); KeyInput.Reset(); PrintInput.Reset(); TypedInput.Reset(); TranscriptScroll.Reset();
        PreVoiceSetupBox.Reset(); PreVoiceSetupWidget.Reset();
        if (LocalController.IsValid())
        {
            LocalController->bShowMouseCursor = bWasMouseVisible;
            LocalController->SetInputMode(FInputModeGameOnly());
        }
    }
    Super::EndPlay(Reason);
}

void UGPTLiveVoiceComponent::BeginDestroy()
{
    BackgroundLease.Release();
    Super::BeginDestroy();
}
