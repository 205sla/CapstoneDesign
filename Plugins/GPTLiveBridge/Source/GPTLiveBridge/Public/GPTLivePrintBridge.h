#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "GPTLivePrintBridge.generated.h"

class IWebSocket;

/** Place one in the test map. Only literal text is ever processed. */
UCLASS(Blueprintable)
class GPTLIVEBRIDGE_API AGPTLivePrintBridge : public AActor
{
    GENERATED_BODY()

public:
    AGPTLivePrintBridge();

    UPROPERTY(EditAnywhere, Category = "GPT Live", meta = (ClampMin = "1024", ClampMax = "65535"))
    int32 ServerPort = 3000;

    virtual void Tick(float DeltaSeconds) override;

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
    void Connect();
    void ResetSocket();
    void HandleMessage(const FString& Message, TWeakPtr<IWebSocket> Source);
    bool CanPrintToScreen() const;
    TSharedPtr<IWebSocket> Socket;
    FString LastCaptureJobId;
    double NextConnectAt = 0;
    struct FVisibleLine { int32 ScreenKey; double ExpiresAt; };
    TArray<FVisibleLine> VisibleLines;
};
