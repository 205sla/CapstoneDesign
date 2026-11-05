#include "GPTLivePrintBridge.h"
#include "GPTLiveVoiceComponent.h"
#include "GPTLiveGameComponent.h"

#include "Async/Async.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "IWebSocket.h"
#include "Misc/App.h"
#include "Misc/CommandLine.h"
#include "Misc/DateTime.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "UnrealClient.h"
#include "TimerManager.h"
#include "WebSocketsModule.h"

DEFINE_LOG_CATEGORY_STATIC(LogGPTLiveBridge, Log, All);

namespace
{
    struct FCachedResult { FString Text; TSharedPtr<FJsonObject> Result; };
    // Game-thread-only, process-lifetime cache. Never evict and accidentally replay an old job.
    TMap<FString, FCachedResult> CompletedJobs;
    int32 NextScreenKey = 0x61000000;

    void SendJson(const TSharedPtr<IWebSocket>& Connection, const TSharedPtr<FJsonObject>& Object)
    {
        if (!Connection.IsValid() || !Connection->IsConnected()) return;
        FString Json;
        FJsonSerializer::Serialize(Object.ToSharedRef(), TJsonWriterFactory<>::Create(&Json));
        Connection->Send(Json);
    }

    bool ValidPrintJobId(const FString& Id)
    {
        if (Id.Len() < 8 || Id.Len() > 80) return false;
        for (TCHAR C : Id)
            if (!((C >= 'a' && C <= 'z') || (C >= 'A' && C <= 'Z') ||
                  (C >= '0' && C <= '9') || C == '-' || C == '_')) return false;
        return true;
    }

    bool ValidText(const FString& Text)
    {
        if (Text.TrimStartAndEnd().IsEmpty()) return false;
        int32 Count = 0;
        for (int32 I = 0; I < Text.Len(); ++I)
        {
            const uint32 C = Text[I];
            if (C == 0) return false;
            if (C >= 0xD800 && C <= 0xDBFF)
            {
                if (++I >= Text.Len() || Text[I] < 0xDC00 || Text[I] > 0xDFFF) return false;
            }
            else if (C >= 0xDC00 && C <= 0xDFFF) return false;
            if (++Count > 200) return false;
        }
        return true;
    }

    FString WrapForScreen(const FString& Text, int32 MaxColumns)
    {
        FString Wrapped;
        int32 Column = 0;
        for (int32 I = 0; I < Text.Len(); ++I)
        {
            const TCHAR C = Text[I];
            if (C == '\n' || C == '\r') { Wrapped.AppendChar(C); Column = 0; continue; }
            const int32 Width = C >= 0x1100 ? 2 : 1;
            if (Column + Width > MaxColumns) { Wrapped.AppendChar('\n'); Column = 0; }
            Wrapped.AppendChar(C);
            if (C >= 0xD800 && C <= 0xDBFF && I + 1 < Text.Len()) Wrapped.AppendChar(Text[++I]);
            Column += Width;
        }
        return Wrapped;
    }
}

AGPTLivePrintBridge::AGPTLivePrintBridge()
{
    PrimaryActorTick.bCanEverTick = true;
    bAllowTickBeforeBeginPlay = false;
    Voice = CreateDefaultSubobject<UGPTLiveVoiceComponent>(TEXT("GPTLiveVoice"));
}

void AGPTLivePrintBridge::BeginPlay()
{
    Super::BeginPlay();
    // Local configuration only; user/model text is never parsed as a command.
    FParse::Value(FCommandLine::Get(), TEXT("GPTLivePort="), ServerPort);
    ServerPort = FMath::Clamp(ServerPort, 1024, 65535);
    // Explicit launch-time QA options, not remotely writable settings.
    bScreenOutputLocked |= FParse::Param(FCommandLine::Get(), TEXT("GPTLiveLockScreen"));
    bConsoleOutputLocked |= FParse::Param(FCommandLine::Get(), TEXT("GPTLiveLockConsole"));
    Connect();
}

bool AGPTLivePrintBridge::CanPrintToScreen() const
{
#if UE_BUILD_SHIPPING || UE_BUILD_TEST
    return false;
#else
    return GEngine && GEngine->GameViewport && FApp::CanEverRender() && GAreScreenMessagesEnabled &&
        GEngine->bEnableOnScreenDebugMessages && GEngine->bEnableOnScreenDebugMessagesDisplay;
#endif
}

void AGPTLivePrintBridge::Connect()
{
    ResetSocket();
    const int32 Attempt = ++ConnectAttempt;
    bConnecting = true;
    ConnectDeadline = FPlatformTime::Seconds() + 15;
    UE_LOG(LogGPTLiveBridge, Display, TEXT("Local bridge attempt %d (port %d, deadline 15s)"), Attempt, ServerPort);
    TMap<FString, FString> Headers;
    Headers.Add(TEXT("X-GPTLive-Bridge"), TEXT("1"));
    Socket = FWebSocketsModule::Get().CreateWebSocket(
        FString::Printf(TEXT("ws://127.0.0.1:%d/unreal"), ServerPort), FString(), Headers);
    Socket->SetTextMessageMemoryLimit(131072);
    const TWeakObjectPtr<AGPTLivePrintBridge> WeakThis(this);
    const TWeakPtr<IWebSocket> WeakSocket(Socket);
    Socket->OnConnected().AddLambda([WeakThis, WeakSocket, Attempt]()
    {
        AsyncTask(ENamedThreads::GameThread, [WeakThis, WeakSocket, Attempt]()
        { if (WeakThis.IsValid()) WeakThis->Connected(WeakSocket, Attempt); });
    });
    Socket->OnConnectionError().AddLambda([WeakThis, WeakSocket, Attempt](const FString& Error)
    {
        AsyncTask(ENamedThreads::GameThread, [WeakThis, WeakSocket, Attempt, Error]()
        { if (WeakThis.IsValid()) WeakThis->ConnectionFailed(WeakSocket, Attempt, TEXT("error: ")+Error); });
    });
    Socket->OnClosed().AddLambda([WeakThis, WeakSocket, Attempt](int32 Code, const FString& Reason, bool bClean)
    {
        AsyncTask(ENamedThreads::GameThread, [WeakThis, WeakSocket, Attempt, Code, Reason, bClean]()
        { if (WeakThis.IsValid()) WeakThis->ConnectionFailed(WeakSocket, Attempt,
            FString::Printf(TEXT("closed code=%d clean=%d reason=%s"), Code, bClean, *Reason.Left(200))); });
    });
    Socket->OnMessage().AddLambda([WeakThis, WeakSocket](const FString& Message)
    {
        // All world/UI/log side effects and deduplication occur on the game thread.
        AsyncTask(ENamedThreads::GameThread, [WeakThis, WeakSocket, Message]()
        {
            if (WeakThis.IsValid()) WeakThis->HandleMessage(Message, WeakSocket);
        });
    });
    Socket->Connect();
}

void AGPTLivePrintBridge::Connected(TWeakPtr<IWebSocket> Source, int32 Attempt)
{
    check(IsInGameThread());
    const auto Connection = Source.Pin();
    if (!Connection.IsValid() || Connection != Socket || Attempt != ConnectAttempt || !bConnecting) return;
    bConnecting = false;
    ConnectFailures = 0;
    const auto Hello = MakeShared<FJsonObject>();
    Hello->SetStringField(TEXT("type"), TEXT("hello"));
    Hello->SetNumberField(TEXT("protocol"), 1);
    Hello->SetNumberField(TEXT("attempt"), Attempt);
    Hello->SetStringField(TEXT("engine"), TEXT("Unreal"));
    if (const auto* Game = FindComponentByClass<UGPTLiveGameComponent>())
        if (const auto GameHello = Game->Hello()) Hello->SetObjectField(TEXT("game"), GameHello);
    SendJson(Connection, Hello);
    UE_LOG(LogGPTLiveBridge, Display, TEXT("Local bridge connected (port %d, attempt %d)"), ServerPort, Attempt);
}

void AGPTLivePrintBridge::ConnectionFailed(TWeakPtr<IWebSocket> Source, int32 Attempt, const FString& Reason)
{
    check(IsInGameThread());
    const auto Connection = Source.Pin();
    if (!Connection.IsValid() || Connection != Socket || Attempt != ConnectAttempt) return;
    // A connecting socket owns its full deadline. A late callback from a
    // replaced socket cannot reset the active connection or retry clock.
    const double Delay = FMath::Min(8.0, 2.0 * (1 << FMath::Min(ConnectFailures++, 2)));
    NextConnectAt = FPlatformTime::Seconds() + Delay;
    UE_LOG(LogGPTLiveBridge, Warning, TEXT("Local bridge attempt %d failed (%s), retry %.1fs"),
        Attempt, *Reason.Left(200).Replace(TEXT("\n"), TEXT(" ")).Replace(TEXT("\r"), TEXT(" ")), Delay);
    ResetSocket();
}

void AGPTLivePrintBridge::HandleMessage(const FString& Message, TWeakPtr<IWebSocket> Source)
{
    check(IsInGameThread());
    const TSharedPtr<IWebSocket> Connection = Source.Pin();
    if (!Connection.IsValid() || Connection != Socket || !Connection->IsConnected()) return;
    TSharedPtr<FJsonObject> Request;
    if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Message), Request) || !Request.IsValid()) return;
    FString Type, JobId, Text;
    if (!Request->TryGetStringField(TEXT("type"), Type)) return;
    if (Type.StartsWith(TEXT("game.")))
    {
        if (auto* Game = FindComponentByClass<UGPTLiveGameComponent>()) Game->HandleMessage(Request);
        return;
    }
    if (Type != TEXT("print")) return;
    if (!Request->TryGetStringField(TEXT("job_id"), JobId) || !ValidPrintJobId(JobId)) return;

    auto Result = MakeShared<FJsonObject>();
    Result->SetStringField(TEXT("type"), TEXT("result"));
    Result->SetStringField(TEXT("job_id"), JobId);
    Result->SetBoolField(TEXT("ok"), false);
    Result->SetBoolField(TEXT("screen"), false);
    Result->SetBoolField(TEXT("logged"), false);
    Result->SetBoolField(TEXT("duplicate"), false);
    auto Fail = [&](const TCHAR* Error) { Result->SetStringField(TEXT("error"), Error); SendJson(Connection, Result); };
    if (!Request->TryGetStringField(TEXT("text"), Text) || !ValidText(Text)) { Fail(TEXT("invalid_text")); return; }
    if (const FCachedResult* Cached = CompletedJobs.Find(JobId))
    {
        if (Cached->Text != Text) { Fail(TEXT("job_id_conflict")); return; }
        auto Duplicate = MakeShared<FJsonObject>(*Cached->Result);
        Duplicate->SetBoolField(TEXT("duplicate"), true);
        SendJson(Connection, Duplicate);
        return;
    }
    double Deadline = 0;
    if (!Request->TryGetNumberField(TEXT("deadline_unix_ms"), Deadline) ||
        !FMath::IsFinite(Deadline) || static_cast<double>(FDateTime::UtcNow().ToUnixTimestampDecimal()) * 1000 >= Deadline)
    { Fail(TEXT("expired")); return; }
    if (CompletedJobs.Num() >= 10000) { Fail(TEXT("dedup_capacity")); return; }
    // Evaluate both channels at execution time on the game thread. Never infer
    // success from receiving the request; preserve partial outcomes honestly.
    const bool bScreen = !bScreenOutputLocked && CanPrintToScreen();
    const bool bLogged = !bConsoleOutputLocked && GLog && UE_LOG_ACTIVE(LogGPTLiveBridge, Display);
    if (bScreen)
    {
        const int32 ScreenKey = NextScreenKey++;
        VisibleLines.Add({ScreenKey, FPlatformTime::Seconds() + 10.0});
        FVector2D ViewSize;
        GEngine->GameViewport->GetViewportSize(ViewSize);
        const int32 Columns = FMath::Clamp(FMath::FloorToInt((ViewSize.X - 80.0) / 15.0), 12, 60);
        GEngine->AddOnScreenDebugMessage(ScreenKey, 10.0f, FColor::White, WrapForScreen(Text, Columns), false, FVector2D(2.0, 2.0));
    }
    if (bLogged) UE_LOG(LogGPTLiveBridge, Display, TEXT("[print job=%s] %s"), *JobId, *Text);
    Result->SetBoolField(TEXT("ok"), bScreen && bLogged);
    Result->SetBoolField(TEXT("screen"), bScreen);
    Result->SetBoolField(TEXT("logged"), bLogged);
    Result->SetBoolField(TEXT("execution_confirmed"), true);
    Result->SetStringField(TEXT("text"), Text);
    Result->SetNumberField(TEXT("display_seconds"), bScreen ? 10 : 0);
    if (!bScreen) Result->SetStringField(TEXT("screen_error"), bScreenOutputLocked ? TEXT("screen_output_locked") : TEXT("screen_output_unavailable"));
    if (!bLogged) Result->SetStringField(TEXT("console_error"), bConsoleOutputLocked ? TEXT("console_output_locked") : TEXT("console_output_unavailable"));
    if (!bScreen || !bLogged)
    {
        Result->SetStringField(TEXT("error"), bScreenOutputLocked && bConsoleOutputLocked ? TEXT("outputs_locked") :
            !bScreen ? (bScreenOutputLocked ? TEXT("screen_output_locked") : TEXT("screen_output_unavailable")) :
            bConsoleOutputLocked ? TEXT("console_output_locked") : TEXT("console_output_unavailable"));
    }
    // Cache failures too: unlocking must not turn a retransmission into a new action.
    CompletedJobs.Add(JobId, {Text, Result});
    SendJson(Connection, Result);

    // Opt-in local QA only. Never controlled by incoming text or JSON fields.
    if (FParse::Param(FCommandLine::Get(), TEXT("GPTLiveCapture")))
    {
        if (bScreen) LastCaptureJobId = JobId;
        const FString ImagePath = FPaths::ProjectSavedDir() / TEXT("GPTLiveDemo") / (JobId + TEXT(".png"));
        FTimerHandle CaptureTimer;
        // Allow the engine font atlas to finish its first upload before capturing.
        GetWorldTimerManager().SetTimer(CaptureTimer, FTimerDelegate::CreateWeakLambda(this, [ImagePath]()
        {
            FScreenshotRequest::RequestScreenshot(ImagePath, true, false);
        }), 0.5f, false);
    }
}

void AGPTLivePrintBridge::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    const double Now = FPlatformTime::Seconds();
    if (bConnecting && Now >= ConnectDeadline) ConnectionFailed(Socket, ConnectAttempt, TEXT("connect_timeout"));
    if (!bConnecting && (!Socket.IsValid() || !Socket->IsConnected()) && Now >= NextConnectAt) Connect();
    if (VisibleLines.RemoveAll([Now](const FVisibleLine& Line)
        {
            if (Line.ExpiresAt > Now) return false;
            if (GEngine) GEngine->RemoveOnScreenDebugMessage(Line.ScreenKey);
            return true;
        }) > 0)
    {
        if (VisibleLines.IsEmpty() && !LastCaptureJobId.IsEmpty())
            FScreenshotRequest::RequestScreenshot(FPaths::ProjectSavedDir() / TEXT("GPTLiveDemo") /
                (TEXT("cleared-") + LastCaptureJobId + TEXT(".png")), true, false);
    }
}

bool AGPTLivePrintBridge::IsGameConnected() const
{ return Socket.IsValid() && Socket->IsConnected(); }

void AGPTLivePrintBridge::SendGameMessage(const FString& Message)
{
    check(IsInGameThread());
    if (Message.Len() <= 65536 && Socket.IsValid() && Socket->IsConnected()) Socket->Send(Message);
}

void AGPTLivePrintBridge::ResetSocket()
{
    bConnecting = false;
    if (!Socket.IsValid()) return;
    Socket->OnConnected().Clear();
    Socket->OnConnectionError().Clear();
    Socket->OnClosed().Clear();
    Socket->OnMessage().Clear();
    Socket->Close();
    Socket.Reset();
}

void AGPTLivePrintBridge::EndPlay(const EEndPlayReason::Type Reason)
{
    ResetSocket();
    if (GEngine)
        for (const FVisibleLine& Line : VisibleLines) GEngine->RemoveOnScreenDebugMessage(Line.ScreenKey);
    VisibleLines.Reset();
    Super::EndPlay(Reason);
}
