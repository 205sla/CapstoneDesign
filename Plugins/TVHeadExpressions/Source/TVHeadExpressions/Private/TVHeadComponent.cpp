#include "TVHeadComponent.h"
#include "GPTLiveVoiceComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "GameFramework/Character.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Dom/JsonObject.h"

namespace TVHead
{
    FString Text(const TSharedPtr<FJsonObject>& O,const TCHAR* Key){FString S;if(O)O->TryGetStringField(Key,S);return S;}
    bool Id(const FString& S){if(S.IsEmpty()||S.Len()>100)return false;for(TCHAR C:S)if(C>127||!(FChar::IsAlnum(C)||C=='-'||C=='_'||C==':'||C=='.'))return false;return true;}
    bool Number(const TSharedPtr<FJsonObject>& O,const TCHAR* Key,double& N){return O&&O->TryGetNumberField(Key,N)&&FMath::IsFinite(N);}
}

UTVHeadComponent::UTVHeadComponent()
{
    PrimaryComponentTick.bCanEverTick=true;PrimaryComponentTick.TickGroup=TG_PostUpdateWork;
    Names={TEXT("neutral"),TEXT("happy"),TEXT("encouraging"),TEXT("curious"),TEXT("confused"),TEXT("surprised"),TEXT("concerned"),TEXT("apologetic")};
}
bool UTVHeadComponent::InitializeHead(ACharacter* Character,UGPTLiveVoiceComponent* Voice)
{
    ReleaseHead();
    if(!IsValid(Character)||!IsValid(Voice)||Character->GetWorld()!=GetWorld()||Voice->GetWorld()!=GetWorld())return false;
    Body=Character->GetMesh();
    if(!Body||!Body->DoesSocketExist(AttachmentBone)||Body->GetBoneIndex(HiddenBone)==INDEX_NONE){ExpressionStatus=TEXT("head_bone_missing");return false;}
    auto* ShellAsset=LoadObject<UStaticMesh>(nullptr,TEXT("/TVHeadExpressions/Meshes/SM_TVHead_Shell.SM_TVHead_Shell"));
    auto* ScreenAsset=LoadObject<UStaticMesh>(nullptr,TEXT("/TVHeadExpressions/Meshes/SM_TVHead_Screen.SM_TVHead_Screen"));
    auto* Material=LoadObject<UMaterialInterface>(nullptr,TEXT("/TVHeadExpressions/Materials/M_TVHead_Display.M_TVHead_Display"));
    for(const FString& Name:Names)
    {
        Masks.Add(LoadObject<UTexture2D>(nullptr,*FString::Printf(TEXT("/TVHeadExpressions/Expressions/T_%s_channels.T_%s_channels"),*Name,*Name)));
        Blinks.Add(LoadObject<UTexture2D>(nullptr,*FString::Printf(TEXT("/TVHeadExpressions/Expressions/T_%s_blink.T_%s_blink"),*Name,*Name)));
    }
    if(!ShellAsset||!ScreenAsset||!Material||Masks.Contains(nullptr)||Blinks.Contains(nullptr)){ExpressionStatus=TEXT("tv_assets_missing");ReleaseHead();return false;}
    auto MakeMesh=[&](const TCHAR* Name,UStaticMesh* Mesh)
    {
        auto* C=NewObject<UStaticMeshComponent>(Character,FName(Name));Character->AddInstanceComponent(C);
        C->SetStaticMesh(Mesh);C->SetCollisionEnabled(ECollisionEnabled::NoCollision);C->SetGenerateOverlapEvents(false);
        C->SetCanEverAffectNavigation(false);C->ComponentTags.Add(TEXT("Observation.Ignore"));
        C->RegisterComponent();C->AttachToComponent(Body,FAttachmentTransformRules::KeepWorldTransform,AttachmentBone);
        const FVector Position=Body->GetSocketLocation(AttachmentBone)+Character->GetActorTransform().TransformVectorNoScale(AttachmentOffset);
        C->SetWorldTransform(FTransform(FRotator(0,Character->GetActorRotation().Yaw+MeshYawOffset,0),Position,FVector(HeadScale)));
        return C;
    };
    Shell=MakeMesh(TEXT("TVHeadShell"),ShellAsset);Screen=MakeMesh(TEXT("TVHeadScreen"),ScreenAsset);
    Display=UMaterialInstanceDynamic::Create(Material,this);Screen->SetMaterial(0,Display);
    bWasHeadHidden=Body->IsBoneHiddenByName(HiddenBone);Body->HideBoneByName(HiddenBone,EPhysBodyOp::PBO_None);bHiddenByUs=true;
    Source=Voice;Source->OnPresentationMessage.AddUObject(this,&UTVHeadComponent::Message);
    Source->OnPlaybackProgress.AddUObject(this,&UTVHeadComponent::Playback);Source->OnPresentationReset.AddUObject(this,&UTVHeadComponent::ResetSpeech);
    CurrentExpression.Empty();SelectFace(TEXT("neutral"),1);Display->SetScalarParameterValue(TEXT("Transition"),1);
    ExpressionStatus=TEXT("ready");return true;
}
void UTVHeadComponent::ReleaseHead()
{
    if(Source){Source->OnPresentationMessage.RemoveAll(this);Source->OnPlaybackProgress.RemoveAll(this);Source->OnPresentationReset.RemoveAll(this);}Source=nullptr;
    if(Body&&bHiddenByUs&&!bWasHeadHidden)Body->UnHideBoneByName(HiddenBone);
    bHiddenByUs=false;Body=nullptr;
    if(Shell)Shell->DestroyComponent();if(Screen)Screen->DestroyComponent();Shell=nullptr;Screen=nullptr;Display=nullptr;
    Masks.Reset();Blinks.Reset();ResetSpeech();
}
void UTVHeadComponent::EndPlay(const EEndPlayReason::Type Reason){ReleaseHead();Super::EndPlay(Reason);}
void UTVHeadComponent::ResetSpeech()
{
    StreamId.Empty();Envelopes.Reset();Faces.Reset();Cancelled.Reset();Cursor=0;bAudioPlaying=false;MouthOpen=0;
    ListenerId.Empty();LastAIId.Empty();ListenerFace=FFace{};ListenerRevision=0;LastAudibleAt=0;CurrentExpressionSource=TEXT("idle");
    if(!bPreview)SelectFace(TEXT("neutral"),1);
}
void UTVHeadComponent::Message(const TSharedPtr<FJsonObject>& O)
{
    if(!O)return;const FString Type=TVHead::Text(O,TEXT("type"));
    if(Type==TEXT("audio.output"))
    {
        const TSharedPtr<FJsonObject>* Speech=nullptr;if(!O->TryGetObjectField(TEXT("speech"),Speech))return;
        const FString Id=TVHead::Text(*Speech,TEXT("stream_id"));if(!TVHead::Id(Id))return;
        if(StreamId.IsEmpty())StreamId=Id;if(StreamId!=Id)return;
        const TArray<TSharedPtr<FJsonValue>>* Spans=nullptr;if(!(*Speech)->TryGetArrayField(TEXT("spans"),Spans)||Spans->Num()>50)return;
        for(const auto& Value:*Spans)
        {
            const TSharedPtr<FJsonObject>* S=nullptr;if(!Value->TryGetObject(S))continue;
            const FString U=TVHead::Text(*S,TEXT("utterance_id"));double A,B,L;
            if(!TVHead::Id(U)||!TVHead::Number(*S,TEXT("start_sample"),A)||!TVHead::Number(*S,TEXT("end_sample"),B)||!TVHead::Number(*S,TEXT("level"),L)||A<0||B<=A||B-A>480||B>9e12||L<0||L>1)continue;
            if(!Envelopes.IsEmpty()&&A<Envelopes.Last().End)continue;
            Envelopes.Add({U,static_cast<int64>(A),static_cast<int64>(B),static_cast<float>(L)});
        }
        if(Envelopes.Num()>400)Envelopes.RemoveAt(0,Envelopes.Num()-400,EAllowShrinking::No);
        return;
    }
    const FString Id=TVHead::Text(O,TEXT("stream_id"));if(!TVHead::Id(Id))return;
    if(Type==TEXT("speech.stream")){ResetSpeech();StreamId=Id;ExpressionStatus=TEXT("analyzing");return;}
    if(Id!=StreamId)return;
    if(Type==TEXT("speech.reset")){ResetSpeech();return;}
    if(Type==TEXT("expression.status"))
    {
        ExpressionStatus=TVHead::Text(O,TEXT("code")).Left(64);
        // A failed revision must not retain the previous emotion on new speech.
        // PCM envelopes stay intact, so local mouth animation continues.
        const FString Scope=TVHead::Text(O,TEXT("source"));
        if(Scope!=TEXT("user"))Faces.Reset();
        if(Scope!=TEXT("ai"))ListenerFace=FFace{};
        return;
    }
    const FString U=TVHead::Text(O,TEXT("utterance_id"));if(!TVHead::Id(U))return;
    if(Type==TEXT("expression.user_start")){ListenerId=U;ListenerRevision=0;ListenerFace=FFace{};return;}
    if(Type==TEXT("expression.user_revision")){
        double R;if(U!=ListenerId||!TVHead::Number(O,TEXT("revision"),R)||R<1||R>1e7||R<ListenerRevision)return;
        ListenerRevision=static_cast<int32>(R);
        bool Final=false;O->TryGetBoolField(TEXT("final"),Final);if(Final)ListenerFace=FFace{};
        return;
    }
    if(Type==TEXT("speech.cancel")){Cancelled.Add(U);Faces.Remove(U);if(U==ListenerId){ListenerId.Empty();ListenerFace=FFace{};}if(U==LastAIId)LastAIId.Empty();return;}
    if(Type!=TEXT("expression.result")||Cancelled.Contains(U))return;
    double Revision,Intensity,Confidence;const FString Name=TVHead::Text(O,TEXT("expression_id"));
    if(!Names.Contains(Name)||!TVHead::Number(O,TEXT("revision"),Revision)||Revision<1||Revision>1e7||FMath::FloorToDouble(Revision)!=Revision||
       !TVHead::Number(O,TEXT("intensity"),Intensity)||Intensity<.65||Intensity>1.35||!TVHead::Number(O,TEXT("confidence"),Confidence)||Confidence<0||Confidence>1)return;
    const FString Scope=TVHead::Text(O,TEXT("source"));
    if(Scope==TEXT("user")){
        if(U!=ListenerId||Revision<ListenerRevision||Revision<=ListenerFace.Revision)return;
        ListenerFace={Confidence>=.35?Name:TEXT("neutral"),static_cast<int32>(Revision),static_cast<float>(Intensity),FPlatformTime::Seconds()};
        ExpressionStatus=TEXT("ready");return;
    }
    if(!Scope.IsEmpty()&&Scope!=TEXT("ai"))return;
    if(const FFace* Old=Faces.Find(U);Old&&Old->Revision>=Revision)return;
    if(Faces.Num()>=32&&!Faces.Contains(U))Faces.Reset();
    Faces.Add(U,{Confidence>=.35?Name:TEXT("neutral"),static_cast<int32>(Revision),static_cast<float>(Intensity),FPlatformTime::Seconds()});ExpressionStatus=TEXT("ready");
}
void UTVHeadComponent::Playback(int64 ConsumedSamples,bool bPlaying)
{Cursor=FMath::Max(Cursor,ConsumedSamples);bAudioPlaying=bPlaying;LastProgress=FPlatformTime::Seconds();}
void UTVHeadComponent::SelectFace(const FString& Name,float Intensity)
{
    const int32 Next=Names.IndexOfByKey(Name);if(Next==INDEX_NONE)return;
    if(Display&&Masks.IsValidIndex(Next))
    {
        if(Name!=CurrentExpression)
        {
            const int32 Previous=FMath::Max(0,Names.IndexOfByKey(CurrentExpression));
            Display->SetTextureParameterValue(TEXT("PreviousMask"),Masks[Previous]);Display->SetTextureParameterValue(TEXT("PreviousBlink"),Blinks[Previous]);
            Display->SetTextureParameterValue(TEXT("ExpressionMask"),Masks[Next]);Display->SetTextureParameterValue(TEXT("BlinkMask"),Blinks[Next]);
            TransitionAt=FPlatformTime::Seconds();
        }
        Display->SetScalarParameterValue(TEXT("Intensity"),Intensity);
    }
    CurrentExpression=Name;
}
void UTVHeadComponent::PreviewExpression(FName Expression,float Mouth)
{if(!Names.Contains(Expression.ToString()))return;bPreview=true;SelectFace(Expression.ToString(),1);MouthOpen=FMath::Clamp(Mouth,0.f,1.f);}
void UTVHeadComponent::ResumeSpeech(){bPreview=false;ResetSpeech();}
void UTVHeadComponent::TickComponent(float Delta,ELevelTick TickType,FActorComponentTickFunction* Function)
{
    Super::TickComponent(Delta,TickType,Function);const double Now=FPlatformTime::Seconds();BlinkClock+=Delta;
    if(!bPreview)
    {
        const FEnvelope* Active=nullptr;
        if(bAudioPlaying&&Now-LastProgress<.3)for(const auto& E:Envelopes)if(E.Start<=Cursor&&E.End>=Cursor){Active=&E;break;}
        float Target=0;FString Face=TEXT("neutral");float Intensity=1;
        if(Active&&!Cancelled.Contains(Active->Id))
        {
            Target=Active->Level;
            if(Target>.01f){LastAIId=Active->Id;LastAudibleAt=Now;}
        }
        const bool Speaking=!LastAIId.IsEmpty()&&Now-LastAudibleAt<.25&&bAudioPlaying&&Now-LastProgress<.3;
        CurrentExpressionSource=TEXT("idle");
        if(Speaking){
            CurrentExpressionSource=TEXT("ai");
            if(const FFace* F=Faces.Find(LastAIId);F&&Now-F->ReceivedAt<8){Face=F->Name;Intensity=F->Intensity;}
        }else if(!ListenerId.IsEmpty()&&!ListenerFace.Name.IsEmpty()&&Now-ListenerFace.ReceivedAt<4){
            Face=ListenerFace.Name;Intensity=ListenerFace.Intensity;CurrentExpressionSource=TEXT("user");
        }else if(!LastAIId.IsEmpty()&&Now-LastAudibleAt<1.6){
            if(const FFace* F=Faces.Find(LastAIId);F&&Now-F->ReceivedAt<8){Face=F->Name;Intensity=F->Intensity;CurrentExpressionSource=TEXT("ai_hold");}
        }
        MouthOpen=FMath::FInterpTo(MouthOpen,Target,Delta,20);SelectFace(Face,Intensity);
        Envelopes.RemoveAll([&](const FEnvelope& E){return E.End<Cursor-2400;});
        for(auto It=Faces.CreateIterator();It;++It)if(Now-It.Value().ReceivedAt>10)It.RemoveCurrent();
        if(Cancelled.Num()>128)Cancelled.Reset();
    }
    if(Display)
    {
        Display->SetScalarParameterValue(TEXT("MouthOpen"),MouthOpen);
        Display->SetScalarParameterValue(TEXT("Blink"),FMath::Fmod(BlinkClock,3.7)<.11?1.f:0.f);
        Display->SetScalarParameterValue(TEXT("Transition"),FMath::Clamp(static_cast<float>((Now-TransitionAt)/.15),0.f,1.f));
    }
}
