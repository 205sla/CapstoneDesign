#pragma once
#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "PuzzleDeviceComponent.generated.h"

UENUM(BlueprintType)
enum class EPuzzleDeviceMode : uint8 { Hold, Toggle, TimedPulse };
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FPuzzleDeviceStateChanged, bool, bActive);

/** Gameplay device, NOT the inference module. Mode/timer settings are not exported as learned rules. */
UCLASS(ClassGroup=(Puzzle), meta=(BlueprintSpawnableComponent))
class CAPSTONEDESIGN_API UPuzzleDeviceComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UPuzzleDeviceComponent();
    UPROPERTY(EditAnywhere, Category="Puzzle|Device")
    EPuzzleDeviceMode Mode = EPuzzleDeviceMode::Toggle;
    /** TimedPulse re-interaction restarts this timer. World game seconds, paused with the game. */
    UPROPERTY(EditAnywhere, Category="Puzzle|Device", meta=(ClampMin="0.1"))
    float PulseSeconds = 5.f;
    UPROPERTY(BlueprintReadOnly, Category="Puzzle|Device")
    bool bDeviceActive = false;
    UPROPERTY(BlueprintAssignable, Category="Puzzle|Device")
    FPuzzleDeviceStateChanged OnStateChanged;
    UFUNCTION(BlueprintCallable, Category="Puzzle|Device")
    bool Interact(AActor* InstigatorActor);
    /** Hold mode: pair first entry/last exit per character, not per overlapping mesh component. */
    UFUNCTION(BlueprintCallable, Category="Puzzle|Device")
    bool SetOccupant(AActor* Occupant, bool bPresent);
    /** Read-only execution evidence. The bridge must not manufacture overlap by calling SetOccupant. */
    bool IsOccupiedBy(AActor* Occupant) const;
    UFUNCTION(BlueprintCallable, Category="Puzzle|Device")
    void ResetDevice();
protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    TSet<TWeakObjectPtr<AActor>> Occupants;
    FTimerHandle PulseTimer, OccupantTimer;
    FString ActivationActionId;
    void SetDeviceState(bool bValue);
    void ExpirePulse();
    void PruneOccupants();
    FString Notify(FName Action, AActor* InstigatorActor, FName Origin, const FString& Related = TEXT(""));
    void FlushObservation();
};
