#pragma once
#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "TVHeadComponent.generated.h"
class ACharacter;
class UGPTLiveVoiceComponent;
class USkeletalMeshComponent;
class UStaticMeshComponent;
class UMaterialInstanceDynamic;
class UTexture2D;
class FJsonObject;

/** Presentation only; explicitly bound to the existing companion and voice source. */
UCLASS(ClassGroup=(Presentation), meta=(BlueprintSpawnableComponent))
class TVHEADEXPRESSIONS_API UTVHeadComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UTVHeadComponent();
    UFUNCTION(BlueprintCallable, Category="TV Head")
    bool InitializeHead(ACharacter* Character, UGPTLiveVoiceComponent* Voice);
    UFUNCTION(BlueprintCallable, Category="TV Head")
    void PreviewExpression(FName Expression, float Mouth = 0.f);
    UFUNCTION(BlueprintCallable, Category="TV Head")
    void ResumeSpeech();
    UPROPERTY(EditAnywhere, Category="TV Head") FName AttachmentBone = TEXT("neck_02");
    UPROPERTY(EditAnywhere, Category="TV Head") FName HiddenBone = TEXT("head");
    UPROPERTY(EditAnywhere, Category="TV Head") float HeadScale = .8f;
    UPROPERTY(EditAnywhere, Category="TV Head") FVector AttachmentOffset = FVector(0,0,1);
    UPROPERTY(EditAnywhere, Category="TV Head") float MeshYawOffset = -90.f;
    UPROPERTY(BlueprintReadOnly, Category="TV Head") FString CurrentExpression = TEXT("neutral");
    UPROPERTY(BlueprintReadOnly, Category="TV Head") FString ExpressionStatus = TEXT("idle");
    UPROPERTY(BlueprintReadOnly, Category="TV Head") FString CurrentExpressionSource = TEXT("idle");
    UPROPERTY(BlueprintReadOnly, Category="TV Head") float MouthOpen = 0.f;
    virtual void TickComponent(float Delta, ELevelTick TickType, FActorComponentTickFunction* Function) override;
protected:
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    friend class FTVHeadLifecycleTest;
    struct FEnvelope { FString Id; int64 Start=0,End=0; float Level=0; };
    struct FFace { FString Name; int32 Revision=0; float Intensity=1; double ReceivedAt=0; };
    void Message(const TSharedPtr<FJsonObject>& Object);
    void Playback(int64 ConsumedSamples, bool bPlaying);
    void ResetSpeech();
    void SelectFace(const FString& Name, float Intensity);
    void ReleaseHead();
    UPROPERTY(Transient) TObjectPtr<USkeletalMeshComponent> Body;
    UPROPERTY(Transient) TObjectPtr<UGPTLiveVoiceComponent> Source;
    UPROPERTY(Transient) TObjectPtr<UStaticMeshComponent> Shell;
    UPROPERTY(Transient) TObjectPtr<UStaticMeshComponent> Screen;
    UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> Display;
    UPROPERTY(Transient) TArray<TObjectPtr<UTexture2D>> Masks;
    UPROPERTY(Transient) TArray<TObjectPtr<UTexture2D>> Blinks;
    TArray<FString> Names;
    TArray<FEnvelope> Envelopes;
    TMap<FString, FFace> Faces;
    TSet<FString> Cancelled;
    FString StreamId;
    FString ListenerId, LastAIId;
    FFace ListenerFace;
    int32 ListenerRevision=0;
    int64 Cursor=0;
    double LastProgress=0, TransitionAt=0, BlinkClock=0, LastAudibleAt=0;
    bool bAudioPlaying=false,bWasHeadHidden=false,bHiddenByUs=false,bPreview=false;
};
