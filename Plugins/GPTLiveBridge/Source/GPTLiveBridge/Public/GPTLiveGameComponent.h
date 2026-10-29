#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "GPTLiveGameComponent.generated.h"

class FJsonObject;

/** Provisional game contract adapter. Uses its owner's existing /unreal socket. */
UCLASS(Blueprintable, ClassGroup = (GPTLive), meta = (BlueprintSpawnableComponent))
class GPTLIVEBRIDGE_API UGPTLiveGameComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Game Contract") bool bEnabled = false;
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Game Contract") FString ObserverId = TEXT("companion");

    /** Kyungmin: return only observable game data, using the supplied session/map IDs.
     *  execution_idle must account for ALL existing engine operations, including a lost connection. */
    UFUNCTION(BlueprintNativeEvent, Category = "Game Contract")
    FString BuildGameObservation(const FString& ContextJson);

    /** Junyoung + Kyungmin: atomically recheck object mapping, candidate guard, and game conditions.
     *  Default false. Do not return true before the real executor is connected. No model/network waits. */
    UFUNCTION(BlueprintNativeEvent, Category = "Game Contract")
    bool CanExecuteGameAction(const FString& CommandJson);

    /** Junyoung: map an allowlisted command to the existing movement/interaction module. */
    UFUNCTION(BlueprintNativeEvent, Category = "Game Contract")
    void ExecuteGameAction(const FString& OperationId, const FString& CommandJson);

    UFUNCTION(BlueprintNativeEvent, Category = "Game Contract")
    void CancelGameAction(const FString& OperationId);

    /** Report actual engine evidence. Accepted is emitted separately; a hold completes only on passage. */
    UFUNCTION(BlueprintCallable, Category = "Game Contract")
    bool ReportGameAction(const FString& OperationId, const FString& Status, const FString& Phase,
        const FString& ResultJson, const FString& ErrorCode);

    virtual TSharedPtr<FJsonObject> Hello() const;
    virtual void HandleMessage(const TSharedPtr<FJsonObject>& Message);

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    void Send(const TSharedPtr<FJsonObject>& Message) const;

private:
    friend class FGPTLiveGameContractTest;
    FString MapInstanceId, SessionId;
    struct FOperation
    {
        TSharedPtr<FJsonObject> Command;
        int32 Sequence = 0;
        bool bTerminal = false, bCancelRequested = false;
    };
    // Bounded for this map instance; refuse new entries instead of evicting dedup IDs.
    TMap<FString, FOperation> Operations;
};
