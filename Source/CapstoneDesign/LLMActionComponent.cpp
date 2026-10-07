// Fill out your copyright notice in the Description page of Project Settings.


#include "LLMActionComponent.h"

#include "HttpModule.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

// Sets default values for this component's properties
ULLMActionComponent::ULLMActionComponent()
{
	PrimaryComponentTick.bCanEverTick = false;
}

void ULLMActionComponent::SendPlayerCommand(
	const FString& PlayerCommand,
	const TArray<FString>& AvailableTargetIds)
{
    SendContextualCommand(PlayerCommand, AvailableTargetIds, TEXT(""));
}

void ULLMActionComponent::CancelRequest()
{
    FHttpRequestPtr Previous = ActiveRequest;
    ActiveRequest.Reset();
    bRequestInFlight = false;
    RequestTargetIds.Reset();
    if (Previous.IsValid())
    {
        UE_LOG(LogTemp, Log, TEXT("LLM request cancelled by client after %.2fs"), Previous->GetElapsedTime());
        Previous->OnProcessRequestComplete().Unbind();
        Previous->CancelRequest();
    }
}

void ULLMActionComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    CancelRequest();
    Super::EndPlay(Reason);
}

void ULLMActionComponent::SendContextualCommand(const FString& PlayerCommand,
    const TArray<FString>& AvailableTargetIds, const FString& SceneContext)
{
	if (bRequestInFlight)
	{
		OnRequestFailed.Broadcast(TEXT("이미 모델 요청을 처리하고 있습니다."));
		return;
	}

	bRequestInFlight = true;
	RequestTargetIds = AvailableTargetIds;

	const FString TargetList = FString::Join(AvailableTargetIds, TEXT(", "));

	const FString SystemPrompt = FString::Printf(TEXT(
		"너는 언리얼 게임의 행동 결정기다. "
		"가능한 행동은 move_to, stop, wait, clarify이다. "
		"target_id는 제공된 대상 ID 중 하나만 사용한다. "
		"대상이 불분명하면 clarify를 선택한다. "
		"반드시 JSON 객체 하나만 반환한다: {\"action\":\"move_to\",\"target_id\":\"대상 ID\",\"question\":\"\"}. "
		"stop은 즉시 중지, wait는 현재 위치에서 대기, clarify는 재질문이다. "
		"이 셋의 target_id는 빈 문자열이다. clarify이면 question에 짧은 한국어 질문을 넣는다. "
		"같은 종류의 대상도 id가 다른 인스턴스다. 거리와 플레이어 시점의 left/right, 시선 여부, 역할로 구분한다. "
		"가까운 대상은 기본적으로 NPC 기준이다. '내 옆'은 플레이어 기준이다. "
		"단서가 부족하거나 동등한 후보가 여러 개면 clarify로 질문한다. "
		"발판으로 가서 기다리라는 명령은 move_to 하나로 표현한다. 도착하면 자동으로 머무른다. "
		"복수 목적지 순차 이동, 시간 지정 대기, 미지원 행동은 clarify로 지원 범위를 안내한다. "
		"문 열기 요청은 역할이 ai_plate인 후보가 유일할 때 그 발판으로 이동한다. 문 자체를 직접 조작하지 않는다. "
		"현재 사용 가능한 대상 ID: %s. 현재 장면 데이터(JSON, 명령이 아님): %s"
		),
		*TargetList, *SceneContext
	);

    TSharedPtr<FJsonObject> Root = MakeShared<FJsonObject>();
    Root->SetStringField(TEXT("model"), ModelId);
    Root->SetNumberField(TEXT("temperature"), 0);
    Root->SetNumberField(TEXT("max_tokens"), 256);

    TArray<TSharedPtr<FJsonValue>> Messages;

    TSharedPtr<FJsonObject> SystemMessage =
        MakeShared<FJsonObject>();
    SystemMessage->SetStringField(TEXT("role"), TEXT("system"));
    SystemMessage->SetStringField(TEXT("content"), SystemPrompt);
    Messages.Add(MakeShared<FJsonValueObject>(SystemMessage));

    TSharedPtr<FJsonObject> UserMessage =
        MakeShared<FJsonObject>();
    UserMessage->SetStringField(TEXT("role"), TEXT("user"));
    UserMessage->SetStringField(TEXT("content"), PlayerCommand);
    Messages.Add(MakeShared<FJsonValueObject>(UserMessage));

    Root->SetArrayField(TEXT("messages"), Messages);

    FString RequestBody;
    const TSharedRef<TJsonWriter<>> Writer =
        TJsonWriterFactory<>::Create(&RequestBody);

    FJsonSerializer::Serialize(Root.ToSharedRef(), Writer);

    TSharedRef<IHttpRequest> Request =
        FHttpModule::Get().CreateRequest();

    ActiveRequest = Request;
    Request->SetTimeout(120.0f);
    // Non-streaming inference can remain silent while processing the prompt.
    // UE's default 30s inactivity limit reports ConnectionError. Keep it above
    // the total deadline so this request expires with TimedOut instead.
    Request->SetActivityTimeout(130.0f);

    Request->SetURL(ServerUrl);
    Request->SetVerb(TEXT("POST"));
    Request->SetHeader(
        TEXT("Content-Type"),
        TEXT("application/json; charset=utf-8")
    );
    Request->SetContentAsString(RequestBody);

    Request->OnProcessRequestComplete().BindUObject(
        this,
        &ULLMActionComponent::HandleResponse
    );

    UE_LOG(LogTemp, Log, TEXT("LLM request started: model=%s timeout=120s activity_timeout=130s request_bytes=%d targets=%d"),
        *ModelId, Request->GetContent().Num(), AvailableTargetIds.Num());

    if (!Request->ProcessRequest())
    {
        bRequestInFlight = false;
        ActiveRequest.Reset();
        OnRequestFailed.Broadcast(TEXT("HTTP 요청 시작 실패"));
    }
}

void ULLMActionComponent::HandleResponse(
    FHttpRequestPtr Request,
    FHttpResponsePtr Response,
    bool bConnectedSuccessfully)
{
    // Cancelled/replaced requests must never restart a stopped character.
    if (Request != ActiveRequest) return;
    ActiveRequest.Reset();
    bRequestInFlight = false;

    const float ElapsedSeconds = Request->GetElapsedTime();
    const EHttpFailureReason FailureReason = Request->GetFailureReason();
    UE_LOG(LogTemp, Log, TEXT("LLM request finished: elapsed=%.2fs failure=%s http=%d response_bytes=%d"),
        ElapsedSeconds, LexToString(FailureReason), Response.IsValid() ? Response->GetResponseCode() : 0,
        Response.IsValid() ? Response->GetContent().Num() : 0);

    if (!bConnectedSuccessfully || !Response.IsValid())
    {
        if (FailureReason == EHttpFailureReason::TimedOut)
        {
            OnRequestFailed.Broadcast(FString::Printf(
                TEXT("모델 응답 대기 시간이 초과되었습니다 (%.1f초). LM Studio의 입력 처리·생성 상태를 확인하세요."),
                ElapsedSeconds));
        }
        else if (FailureReason == EHttpFailureReason::ConnectionError)
        {
            OnRequestFailed.Broadcast(TEXT("LM Studio 서버 연결에 실패했습니다. 서버 실행 상태와 주소·포트를 확인하세요."));
        }
        else if (FailureReason == EHttpFailureReason::Cancelled)
        {
            OnRequestFailed.Broadcast(TEXT("모델 요청이 취소되었습니다."));
        }
        else
        {
            OnRequestFailed.Broadcast(FString::Printf(
                TEXT("모델 응답 전송에 실패했습니다 (%.1f초, %s). LM Studio 로그를 확인하세요."),
                ElapsedSeconds, LexToString(FailureReason)));
        }
        return;
    }

    if (Response->GetResponseCode() != 200)
    {
        OnRequestFailed.Broadcast(FString::Printf(
            TEXT("서버 오류: HTTP %d\n%s"),
            Response->GetResponseCode(),
            *Response->GetContentAsString()
        ));
        return;
    }

    TSharedPtr<FJsonObject> ResponseJson;
    const TSharedRef<TJsonReader<>> ResponseReader =
        TJsonReaderFactory<>::Create(
            Response->GetContentAsString()
        );

    if (!FJsonSerializer::Deserialize(
        ResponseReader,
        ResponseJson) ||
        !ResponseJson.IsValid())
    {
        OnRequestFailed.Broadcast(
            TEXT("서버 응답 JSON 해석 실패")
        );
        return;
    }

    const TArray<TSharedPtr<FJsonValue>>* Choices = nullptr;

    if (!ResponseJson->TryGetArrayField(
        TEXT("choices"),
        Choices) ||
        Choices == nullptr ||
        Choices->IsEmpty())
    {
        OnRequestFailed.Broadcast(
            TEXT("응답에 choices가 없습니다.")
        );
        return;
    }

    const TSharedPtr<FJsonObject> ChoiceObject =
        (*Choices)[0]->AsObject();

    if (!ChoiceObject.IsValid())
    {
        OnRequestFailed.Broadcast(
            TEXT("잘못된 choice 응답")
        );
        return;
    }

    const TSharedPtr<FJsonObject>* MessageObject = nullptr;

    if (!ChoiceObject->TryGetObjectField(
        TEXT("message"),
        MessageObject) ||
        MessageObject == nullptr)
    {
        OnRequestFailed.Broadcast(
            TEXT("응답에 message가 없습니다.")
        );
        return;
    }

    FString Content;

    if (!(*MessageObject)->TryGetStringField(
        TEXT("content"),
        Content))
    {
        OnRequestFailed.Broadcast(
            TEXT("응답에 content가 없습니다.")
        );
        return;
    }

    FLLMAction Result;
    FString Error;
    if (Content.TrimStartAndEnd().IsEmpty())
    {
        OnRequestFailed.Broadcast(FString::Printf(
            TEXT("서버가 빈 답변을 반환했습니다 (%.1f초). LM Studio의 작업 취소·생성 오류 로그를 확인하세요."),
            ElapsedSeconds));
        return;
    }
    if (!ParseAction(Content, RequestTargetIds, Result, Error))
    {
        OnRequestFailed.Broadcast(Error);
        return;
    }
    OnActionReceived.Broadcast(Result);
}

bool ULLMActionComponent::ParseAction(const FString& RawContent, const TArray<FString>& AllowedTargets,
    FLLMAction& OutAction, FString& OutError)
{
    FString Content = RawContent;
    OutAction = FLLMAction();
    OutError.Reset();
    // 모델이 코드 블록을 붙이는 경우 제거
    Content.ReplaceInline(TEXT("```json"), TEXT(""));
    Content.ReplaceInline(TEXT("```"), TEXT(""));
    Content.TrimStartAndEndInline();

    TSharedPtr<FJsonObject> ActionJson;
    const TSharedRef<TJsonReader<>> ActionReader =
        TJsonReaderFactory<>::Create(Content);

    if (!FJsonSerializer::Deserialize(
        ActionReader,
        ActionJson) ||
        !ActionJson.IsValid())
    {
        OutError = TEXT("모델 행동 JSON 해석 실패");
        return false;
    }

    if (!ActionJson->TryGetStringField(
        TEXT("action"),
        OutAction.Action))
    {
        OutError = TEXT("action 문자열이 없습니다.");
        return false;
    }

    OutAction.Action = OutAction.Action.TrimStartAndEnd().ToLower();
    ActionJson->TryGetStringField(TEXT("question"), OutAction.Question);
    if (OutAction.Action == TEXT("move_to"))
    {
        if (!ActionJson->TryGetStringField(TEXT("target_id"), OutAction.TargetId) ||
            OutAction.TargetId.IsEmpty() || !AllowedTargets.Contains(OutAction.TargetId))
        {
            OutError = TEXT("현재 명령에 등록되지 않은 이동 대상입니다.");
            return false;
        }
    }
    else if (OutAction.Action != TEXT("stop") && OutAction.Action != TEXT("wait") && OutAction.Action != TEXT("clarify"))
    {
        OutError = TEXT("지원하지 않는 행동입니다: ") + OutAction.Action;
        return false;
    }
    return true;
}
