// Fill out your copyright notice in the Description page of Project Settings.

#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "LLMActionComponent.generated.h"

USTRUCT(BlueprintType)
struct FLLMAction
{
	GENERATED_BODY()

	UPROPERTY(BlueprintReadOnly)
	FString Action;

	UPROPERTY(BlueprintReadOnly)
	FString TargetId;
};

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
	FOnLLMActionReceived,
	FLLMAction,
	ActionData
);

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
	FOnLLMRequestFailed,
	FString,
	ErrorMessage
);

UCLASS( ClassGroup=(AI), meta=(BlueprintSpawnableComponent) )
class CAPSTONEDESIGN_API ULLMActionComponent : public UActorComponent
{
	GENERATED_BODY()

public:	
	// Sets default values for this component's properties
	ULLMActionComponent();

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "LLM")
	FString ServerUrl = TEXT("http://127.0.0.1:1234/v1/chat/completions");

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "LLM")
	FString ModelId = TEXT("qwen3-4b-instruct-2507");

	UPROPERTY(BlueprintAssignable, Category = "LLM")
	FOnLLMActionReceived OnActionReceived;

	UPROPERTY(BlueprintAssignable, Category = "LLM")
	FOnLLMRequestFailed OnRequestFailed;

	UFUNCTION(BlueprintCallable, Category = "LLM")
	void SendPlayerCommand(
		const FString& PlayerCommand,
		const TArray<FString>& AvailableTargetIds
	);

private:

	void HandleResponse(
		FHttpRequestPtr Request,
		FHttpResponsePtr Response,
		bool bConnectedSuccessfully);

	bool bRequestInFlight = false;
};
