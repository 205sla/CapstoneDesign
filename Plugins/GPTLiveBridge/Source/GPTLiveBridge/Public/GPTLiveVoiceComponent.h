#pragma once

#include "GPTLivePlaybackClock.h"
#include "GPTLiveBackgroundLease.h"

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "Serialization/Archive.h"
#include "GPTLiveVoiceComponent.generated.h"

class IWebSocket;
class SWidget;
class SEditableTextBox;
class SScrollBox;
class SBox;
class UAudioComponent;
class USoundWaveProcedural;
class FJsonObject;
class APlayerController;
struct FGPTLiveCaptureState;
struct FGPTLivePlaybackState;
namespace Audio { class FAudioCapture; }
DECLARE_MULTICAST_DELEGATE_OneParam(FGPTLivePresentationMessage, const TSharedPtr<FJsonObject>&);
DECLARE_MULTICAST_DELEGATE_TwoParams(FGPTLivePlaybackProgress, int64, bool);

/** Native UI/audio frontend. Credentials are never UPROPERTYs or saved settings. */
UCLASS(ClassGroup = (GPTLive), meta = (BlueprintSpawnableComponent))
class GPTLIVEBRIDGE_API UGPTLiveVoiceComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UGPTLiveVoiceComponent();
    // Read-only presentation observers. No observer participates in dialogue/game decisions.
    FGPTLivePresentationMessage OnPresentationMessage;
    FGPTLivePlaybackProgress OnPlaybackProgress;
    FSimpleMulticastDelegate OnPresentationReset;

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

    /** Optional accessibility input: text is synthesized to audio, never a game task. */
    UFUNCTION(BlueprintCallable, Category = "GPT Live")
    bool StartTypedVoice();
    UFUNCTION(BlueprintCallable, Category = "GPT Live")
    bool SendTypedVoiceText(const FString& Text);
    UFUNCTION(BlueprintCallable, Category = "GPT Live")
    void CancelTypedVoiceInput();

    /** Visibility only: hiding never stops the microphone, session or game task. */
    UFUNCTION(BlueprintCallable, Category="GPT Live")
    void SetPanelVisible(bool bVisible);
    bool IsPanelVisible() const;
    /** Optional game-owned setup, available only before this Play session starts voice. */
    void SetPreVoiceSetupWidget(const TSharedPtr<SWidget>& Widget);
    bool CanConfigureBeforeVoice() const;
    /** Set by the game only when it supplies an I-key binding to reopen the panel. */
    bool bAllowPanelToggle = false;

    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTick) override;

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    virtual void BeginDestroy() override;

private:
    friend class FGPTLiveVoiceStatusTest;
    friend class FGPTLiveTypedVoiceTest;
    friend class FGPTLivePlaybackTest;
    friend class FGPTLivePlaybackDeviceCommand;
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
    void SendTypedVoiceDraft();
    void ToggleOutputLock(bool bScreen);
    bool StartMicrophone();
    void StopMicrophone();
    void StopPlayback();
    void TickPlayback(double Now);
    bool PlaybackReady(double Now) const;
    double PlaybackReserveMs() const;
    bool PlaybackNeedsReserve() const;
    void LogPlayback(const TCHAR* Phase);
    void TracePlaybackPacket(double Now, int32 Bytes, int32 Peak);
    void StartAudioTrace();
    void StopAudioTrace();
    void TraceAudio(const TCHAR* Stream, const TArray<uint8>& Bytes);
    bool IsVoiceBusy() const;
    FString StatusText() const;

    TSharedPtr<IWebSocket> Control;
    TSharedPtr<SWidget> Panel;
    TSharedPtr<SWidget> PreVoiceSetupWidget;
    TSharedPtr<SBox> PreVoiceSetupBox;
    TSharedPtr<SEditableTextBox> KeyInput, PrintInput, TypedInput;
    TSharedPtr<SScrollBox> TranscriptScroll;
    TSharedPtr<Audio::FAudioCapture> Capture;
    TSharedPtr<FGPTLiveCaptureState, ESPMode::ThreadSafe> CaptureState;
    TSharedPtr<FGPTLivePlaybackState, ESPMode::ThreadSafe> PlaybackState;
    TWeakObjectPtr<APlayerController> LocalController;

    UPROPERTY(Transient) TObjectPtr<USoundWaveProcedural> VoiceWave;
    UPROPERTY(Transient) TObjectPtr<UAudioComponent> VoicePlayer;

    FString LiveState = TEXT("idle"), UnrealState = TEXT("disconnected"), Notice, Transcript, LastSpeaker, Recent;
    FString DeviceName;
    FString TypedState = TEXT("idle"), TypedNotice, TypedPendingId, TypedSubmittedText;
    // Optional developer/accessibility input; ordinary launches never expose it.
    bool bTypedVoiceAvailable = false, bTypedVoice = false, bTypedVoiceSupported = false;
    FString GameStatus, GameDraft;
    FString CommandTranscription = TEXT("확인 중");
    FString ActionModelStatus = TEXT("확인 중"), ActionModelTone = TEXT("pending"), ActionModelName;
    FString LocalFailure;
    int32 Port = 3000;
    double NextConnectAt = 0, LastAudioAt = 0;
    double FirstPlaybackPacketAt = 0, LastPlaybackPacketAt = 0, NextPlaybackLogAt = 0, MaxPlaybackGapMs = 0;
    bool bPlaybackStarted = false;
    FString OutputSource;
    bool bOutputEnded = false;
    bool bPlaybackPaused = false;
    int64 LastVoicedByte = 0;
    int32 PlaybackReserves = 0;
    int32 PlaybackStarvationReserves = 0;
    int32 LastLoggedEmptyCallbacks = 0;
    FGPTLivePlaybackClock PlaybackClock;
    FGPTLiveBackgroundLease BackgroundLease;
    TUniquePtr<FArchive> PlaybackTimingTrace;
    double PlaybackTimingStartedAt = 0;
    TUniquePtr<FArchive> InputAudioTrace, OutputAudioTrace, AudioTimingTrace;
    double AudioTraceStartedAt = 0;
    bool bEnding = false, bServerLaunchAttempted = false, bStartRequested = false, bMuted = false;
    bool bAwaitingStartStatus = false;
    bool bPreVoiceSetupLocked = false;
    bool bWasMouseVisible = false, bSmokePrinted = false;
    bool bEnabled = false;
    bool bPanelVisible = true;
    float MicLevel = 0, OutputVolume = 1.25f;
    int64 CapturedBytes = 0, PlayedBytes = 0;
};
