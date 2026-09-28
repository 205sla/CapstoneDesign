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
	if (bRequestInFlight)
	{
		OnRequestFailed.Broadcast(TEXT("이미 모델 요청을 처리하고 있습니다."));
		return;
	}

	bRequestInFlight = true;

	const FString TargetList = FString::Join(AvailableTargetIds, TEXT(", "));

	const FString SystemPrompt = FString::Printf(TEXT(
		"너는 언리얼 게임의 행동 결정기다. "
		"가능한 행동은 move_to, stop, wait, clarify이다. "
		"target_id는 제공된 대상 ID 중 하나만 사용한다. "
		"대상이 불분명하면 clarify를 선택한다. "
		"반드시 JSON만 반환한다. "
		"현재 사용 가능한 대상 ID: %s"
		),
		*TargetList
	);

    TSharedPtr<FJsonObject> Root = MakeShared<FJsonObject>();
    Root->SetStringField(TEXT("model"), ModelId);
    Root->SetNumberField(TEXT("temperature"), 0);
    Root->SetNumberField(TEXT("max_tokens"), 128);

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

    if (!Request->ProcessRequest())
    {
        bRequestInFlight = false;
        OnRequestFailed.Broadcast(TEXT("HTTP 요청 시작 실패"));
    }
}

void ULLMActionComponent::HandleResponse(
    FHttpRequestPtr Request,
    FHttpResponsePtr Response,
    bool bConnectedSuccessfully)
{
    bRequestInFlight = false;

    if (!bConnectedSuccessfully || !Response.IsValid())
    {
        OnRequestFailed.Broadcast(
            TEXT("LM Studio 서버에 연결할 수 없습니다.")
        );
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
        OnRequestFailed.Broadcast(
            TEXT("모델 행동 JSON 해석 실패: ") + Content
        );
        return;
    }

    FLLMAction Result;

    if (!ActionJson->TryGetStringField(
        TEXT("action"),
        Result.Action))
    {
        OnRequestFailed.Broadcast(
            TEXT("action 필드가 없습니다.")
        );
        return;
    }

    ActionJson->TryGetStringField(
        TEXT("target_id"),
        Result.TargetId
    );

    OnActionReceived.Broadcast(Result);
}
