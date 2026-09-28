#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "LLMActionComponent.h"
#include "BasicLLMNPC.generated.h"

class UStaticMeshComponent;

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
	FOnNPCStatusChanged,
	FString,
	StatusMessage
);

/**
 * Minimal NavMesh-driven NPC that turns natural-language commands into
 * validated movement actions through ULLMActionComponent.
 */
UCLASS(Blueprintable)
class CAPSTONEDESIGN_API ABasicLLMNPC : public ACharacter
{
	GENERATED_BODY()

public:
	ABasicLLMNPC();

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "LLM")
	TObjectPtr<ULLMActionComponent> LLMActionComponent;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "NPC")
	TObjectPtr<UStaticMeshComponent> VisualMesh;

	/** Actor tags that the model is allowed to return as target_id. */
	UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category = "LLM")
	TArray<FName> AvailableTargetIds;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "NPC|Movement", meta = (ClampMin = "0.0"))
	float AcceptanceRadius = 120.0f;

	UPROPERTY(BlueprintReadOnly, Category = "NPC")
	FString LastStatus;

	UPROPERTY(BlueprintAssignable, Category = "NPC")
	FOnNPCStatusChanged OnStatusChanged;

	/** Sends a player utterance to the local LM Studio action model. */
	UFUNCTION(BlueprintCallable, Category = "LLM")
	void SendNaturalLanguageCommand(const FString& PlayerCommand);

protected:
	virtual void BeginPlay() override;

private:
	UFUNCTION()
	void HandleLLMAction(FLLMAction ActionData);

	UFUNCTION()
	void HandleLLMError(FString ErrorMessage);

	AActor* FindTargetActor(const FString& TargetId) const;
	void SetStatus(const FString& NewStatus);
};
