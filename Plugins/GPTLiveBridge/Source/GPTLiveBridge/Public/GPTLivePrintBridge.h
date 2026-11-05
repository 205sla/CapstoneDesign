#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "GPTLivePrintBridge.generated.h"

class IWebSocket;
class UGPTLiveVoiceComponent;
class UGPTLiveGameComponent;

/** Local bridge; literal print demo and optional allowlisted game adapter share one connection. */
UCLASS(Blueprintable)
class GPTLIVEBRIDGE_API AGPTLivePrintBridge : public AActor
{
    GENERATED_BODY()

public:
    AGPTLivePrintBridge();

    UPROPERTY(EditAnywhere, Category = "GPT Live", meta = (ClampMin = "1024", ClampMax = "65535"))
    int32 ServerPort = 3000;

    UPROPERTY(VisibleAnywhere, Category = "GPT Live")
    TObjectPtr<UGPTLiveVoiceComponent> Voice;

    /** Add a Blueprint subclass of GPTLiveGameComponent to this actor to supply game functions. */
    void SendGameMessage(const FString& Message);
    bool IsGameConnected() const;

    /** Local execution gates only. They never mute engine diagnostics or accept model commands. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GPT Live|Output Locks")
    bool bScreenOutputLocked = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GPT Live|Output Locks")
    bool bConsoleOutputLocked = false;

    virtual void Tick(float DeltaSeconds) override;

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
    void Connect();
    void ResetSocket();
    void Connected(TWeakPtr<IWebSocket> Source, int32 Attempt);
    void ConnectionFailed(TWeakPtr<IWebSocket> Source, int32 Attempt, const FString& Reason);
    void HandleMessage(const FString& Message, TWeakPtr<IWebSocket> Source);
    bool CanPrintToScreen() const;
    TSharedPtr<IWebSocket> Socket;
    FString LastCaptureJobId;
    double NextConnectAt = 0;
    double ConnectDeadline = 0;
    int32 ConnectAttempt = 0;
    int32 ConnectFailures = 0;
    bool bConnecting = false;
    struct FVisibleLine { int32 ScreenKey; double ExpiresAt; };
    TArray<FVisibleLine> VisibleLines;
};
