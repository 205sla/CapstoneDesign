#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "GPTLiveVoiceComponent.generated.h"

class IWebSocket;
class SWidget;
class SEditableTextBox;
class SScrollBox;
class UAudioComponent;
class USoundWaveProcedural;
class FJsonObject;
class APlayerController;
struct FGPTLiveCaptureState;
namespace Audio { class FAudioCapture; }

/** Native UI/audio frontend. Credentials are never UPROPERTYs or saved settings. */
UCLASS(ClassGroup = (GPTLive), meta = (BlueprintSpawnableComponent))
class GPTLIVEBRIDGE_API UGPTLiveVoiceComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UGPTLiveVoiceComponent();

    UPROPERTY(EditAnywhere, Category = "GPT Live")
    bool bShowVoicePanel = true;

    UPROPERTY(EditAnywhere, Category = "GPT Live")
    bool bAutoStartLocalServer = true;

    /** Empty: use the normal Windows Node.js install location. Never a shell command. */
    UPROPERTY(EditAnywhere, Category = "GPT Live")
    FString NodeExecutable;

    /** -1 uses the Windows default recording device. */
    UPROPERTY(EditAnywhere, Category = "GPT Live")
    int32 MicrophoneDeviceIndex = -1;

    /** Visibility only: hiding never stops the microphone, session or game task. */
    void SetPanelVisible(bool bVisible);
    bool IsPanelVisible() const;
    /** Set by the game only when it supplies an I-key binding to reopen the panel. */
    bool bAllowPanelToggle = false;

    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTick) override;

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
    friend class FGPTLiveVoiceStatusTest;
    friend class FCoordinatorPanelScenario;
    void BuildPanel();
    void ConnectControl();
    void ResetControl();
    void TryStartServer();
    void HandleMessage(const FString& Message);
    void Send(const TSharedRef<FJsonObject>& Message);
    void SendCommand(const TCHAR* Type);
    void StartVoice();
    void StopVoice();
    void ToggleMute();
    void PrintText();
    void ToggleOutputLock(bool bScreen);
    bool StartMicrophone();
    void StopMicrophone();
    void StopPlayback();
    bool IsVoiceBusy() const;
    FString StatusText() const;

    TSharedPtr<IWebSocket> Control;
    TSharedPtr<SWidget> Panel;
    TSharedPtr<SEditableTextBox> KeyInput, PrintInput;
    TSharedPtr<SScrollBox> TranscriptScroll;
    TSharedPtr<Audio::FAudioCapture> Capture;
    TSharedPtr<FGPTLiveCaptureState, ESPMode::ThreadSafe> CaptureState;
    TWeakObjectPtr<APlayerController> LocalController;

    UPROPERTY(Transient) TObjectPtr<USoundWaveProcedural> VoiceWave;
    UPROPERTY(Transient) TObjectPtr<UAudioComponent> VoicePlayer;

    FString LiveState = TEXT("idle"), UnrealState = TEXT("disconnected"), Notice, Transcript, LastSpeaker, Recent;
    FString DeviceName;
    FString GameStatus, GameDraft, GameDraftId;
    FString LocalFailure;
    int32 Port = 3000;
    double NextConnectAt = 0, LastAudioAt = 0;
    bool bEnding = false, bServerLaunchAttempted = false, bStartRequested = false, bMuted = false;
    bool bAwaitingStartStatus = false;
    bool bWasMouseVisible = false, bSmokePrinted = false;
    bool bEnabled = false;
    bool bPanelVisible = true;
    float MicLevel = 0, OutputVolume = 1.25f;
    int64 CapturedBytes = 0, PlayedBytes = 0;
};
