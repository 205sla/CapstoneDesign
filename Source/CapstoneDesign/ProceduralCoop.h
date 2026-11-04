#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "GameFramework/Character.h"
#include "GameFramework/GameModeBase.h"
#include "GameFramework/HUD.h"
#include "PuzzleDeviceComponent.h"
#include "ProceduralCoop.generated.h"

class UBoxComponent;
class UStaticMeshComponent;
class UTextRenderComponent;
class UCameraComponent;
class APuzzleLabAIBridge;

/** Native presentation and real capsule contact; wiring belongs to the arena/gate. */
UCLASS()
class CAPSTONEDESIGN_API AProceduralCoopDevice : public AActor
{
    GENERATED_BODY()
public:
    AProceduralCoopDevice();
    UPROPERTY(VisibleAnywhere) TObjectPtr<UPuzzleDeviceComponent> Device;
    UPROPERTY(VisibleAnywhere) TObjectPtr<UBoxComponent> Contact;
    UPROPERTY(VisibleAnywhere) TObjectPtr<UStaticMeshComponent> Mesh;
    UPROPERTY(VisibleAnywhere) TObjectPtr<UTextRenderComponent> Sign;
    void Configure(bool bHold, bool bAI, const FString& Label);
    FVector ReleasePoint() const { return GetActorLocation() + FVector(-210, 0, 0); }
    bool CanUse(AActor* User) const;
    UFUNCTION(BlueprintCallable) bool TryUse(AActor* User);
protected:
    virtual void BeginPlay() override;
    UFUNCTION() void Enter(UPrimitiveComponent* Overlapped, AActor* Other, UPrimitiveComponent* OtherComponent, int32 BodyIndex, bool bSweep, const FHitResult& Hit);
    UFUNCTION() void Leave(UPrimitiveComponent* Overlapped, AActor* Other, UPrimitiveComponent* OtherComponent, int32 BodyIndex);
    UFUNCTION() void DisplayState(bool bActive);
};

UCLASS()
class CAPSTONEDESIGN_API AProceduralCoopGate : public AActor
{
    GENERATED_BODY()
public:
    AProceduralCoopGate();
    UPROPERTY(VisibleAnywhere) TObjectPtr<UBoxComponent> Blocker;
    UPROPERTY(VisibleAnywhere) TObjectPtr<UBoxComponent> Safety;
    UPROPERTY(VisibleAnywhere) TObjectPtr<UStaticMeshComponent> Mesh;
    // Not BlueprintVisible: authored wiring is never an automatic public property.
    UPROPERTY() TArray<TObjectPtr<AProceduralCoopDevice>> Inputs;
    UPROPERTY() TObjectPtr<AProceduralCoopDevice> Relay;
    UPROPERTY() bool bLatchOnInputs = true;
    UPROPERTY(BlueprintReadOnly) bool bDoorOpen = false;
    UPROPERTY(BlueprintReadOnly) bool bPermanentlyUnlocked = false;
    virtual void Tick(float DeltaSeconds) override;
    void ResetGate();
};

UCLASS()
class CAPSTONEDESIGN_API AProceduralCoopArena : public AActor
{
    GENERATED_BODY()
public:
    AProceduralCoopArena();
    UPROPERTY(EditAnywhere, Category="Generation") int32 Seed = 17;
    UPROPERTY() TArray<TObjectPtr<AActor>> Generated;
    UPROPERTY() TArray<TObjectPtr<AProceduralCoopDevice>> Devices;
    UPROPERTY() TArray<TObjectPtr<AProceduralCoopGate>> Gates;
    UPROPERTY() TObjectPtr<APawn> Companion;
    UPROPERTY() TObjectPtr<APuzzleLabAIBridge> Bridge;
    UPROPERTY(BlueprintReadOnly) bool bBothFinished = false;
    bool Build(int32 NewSeed);
    FString Manifest() const;
    void InteractNearest();
    virtual void Tick(float DeltaSeconds) override;
protected:
    virtual void BeginPlay() override;
private:
    UPROPERTY() TArray<int32> Recipe;
};

UCLASS()
class CAPSTONEDESIGN_API AProceduralCoopPlayer : public ACharacter
{
    GENERATED_BODY()
public:
    AProceduralCoopPlayer();
    UPROPERTY(VisibleAnywhere) TObjectPtr<UCameraComponent> Camera;
    virtual void SetupPlayerInputComponent(UInputComponent* Input) override;
    void Forward(float Value);
    void Right(float Value);
    void Look(float Value);
    void Turn(float Value);
    void Use();
    void RestartExpedition();
    void Reroll();
};

UCLASS()
class CAPSTONEDESIGN_API AProceduralCoopHUD : public AHUD
{
    GENERATED_BODY()
public:
    virtual void DrawHUD() override;
};

UCLASS()
class CAPSTONEDESIGN_API AProceduralCoopGameMode : public AGameModeBase
{
    GENERATED_BODY()
public:
    AProceduralCoopGameMode();
    virtual void InitGame(const FString& MapName, const FString& Options, FString& ErrorMessage) override;
};
