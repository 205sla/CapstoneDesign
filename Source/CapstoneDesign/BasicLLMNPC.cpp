#include "BasicLLMNPC.h"

#include "AIController.h"
#include "Components/CapsuleComponent.h"
#include "Components/StaticMeshComponent.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "Navigation/PathFollowingComponent.h"
#include "UObject/ConstructorHelpers.h"

ABasicLLMNPC::ABasicLLMNPC()
{
	PrimaryActorTick.bCanEverTick = false;

	AIControllerClass = AAIController::StaticClass();
	AutoPossessAI = EAutoPossessAI::PlacedInWorldOrSpawned;

	bUseControllerRotationYaw = false;
	GetCharacterMovement()->bOrientRotationToMovement = true;
	GetCharacterMovement()->RotationRate = FRotator(0.0f, 360.0f, 0.0f);
	GetCharacterMovement()->MaxWalkSpeed = 300.0f;

	LLMActionComponent = CreateDefaultSubobject<ULLMActionComponent>(TEXT("LLMActionComponent"));

	VisualMesh = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("VisualMesh"));
	VisualMesh->SetupAttachment(GetCapsuleComponent());
	VisualMesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	VisualMesh->SetRelativeScale3D(FVector(0.68f, 0.68f, 0.88f));

	static ConstructorHelpers::FObjectFinder<UStaticMesh> CapsuleMesh(
		TEXT("/Engine/BasicShapes/Cylinder.Cylinder")
	);

	if (CapsuleMesh.Succeeded())
	{
		VisualMesh->SetStaticMesh(CapsuleMesh.Object);
	}
}

void ABasicLLMNPC::BeginPlay()
{
	Super::BeginPlay();

	if (GetController() == nullptr)
	{
		SpawnDefaultController();
	}

	LLMActionComponent->OnActionReceived.AddDynamic(this, &ABasicLLMNPC::HandleLLMAction);
	LLMActionComponent->OnRequestFailed.AddDynamic(this, &ABasicLLMNPC::HandleLLMError);

	SetStatus(TEXT("NPC ready"));
}

void ABasicLLMNPC::SendNaturalLanguageCommand(const FString& PlayerCommand)
{
	if (PlayerCommand.TrimStartAndEnd().IsEmpty())
	{
		SetStatus(TEXT("Command is empty"));
		return;
	}

	TArray<FString> TargetIds;
	TargetIds.Reserve(AvailableTargetIds.Num());

	for (const FName TargetId : AvailableTargetIds)
	{
		TargetIds.Add(TargetId.ToString());
	}

	SetStatus(TEXT("Waiting for action model"));
	LLMActionComponent->SendPlayerCommand(PlayerCommand, TargetIds);
}

void ABasicLLMNPC::HandleLLMAction(FLLMAction ActionData)
{
	if (ActionData.Action.Equals(TEXT("move_to"), ESearchCase::IgnoreCase))
	{
		const FName TargetName(*ActionData.TargetId);
		if (TargetName.IsNone() || !AvailableTargetIds.Contains(TargetName))
		{
			SetStatus(FString::Printf(TEXT("Rejected target: %s"), *ActionData.TargetId));
			return;
		}

		AActor* TargetActor = FindTargetActor(ActionData.TargetId);
		if (TargetActor == nullptr)
		{
			SetStatus(FString::Printf(TEXT("Target actor not found: %s"), *ActionData.TargetId));
			return;
		}

		AAIController* AIController = Cast<AAIController>(GetController());
		if (AIController == nullptr)
		{
			SetStatus(TEXT("NPC has no AIController"));
			return;
		}

		const EPathFollowingRequestResult::Type MoveResult = AIController->MoveToActor(
			TargetActor,
			AcceptanceRadius,
			true,
			true,
			true,
			nullptr,
			true
		);

		SetStatus(FString::Printf(
			TEXT("move_to %s (%d)"),
			*ActionData.TargetId,
			static_cast<int32>(MoveResult)
		));
		return;
	}

	if (ActionData.Action.Equals(TEXT("stop"), ESearchCase::IgnoreCase))
	{
		if (AAIController* AIController = Cast<AAIController>(GetController()))
		{
			AIController->StopMovement();
		}

		SetStatus(TEXT("Movement stopped"));
		return;
	}

	if (ActionData.Action.Equals(TEXT("wait"), ESearchCase::IgnoreCase))
	{
		if (AAIController* AIController = Cast<AAIController>(GetController())) AIController->StopMovement();
		SetStatus(TEXT("Waiting"));
		return;
	}

	if (ActionData.Action.Equals(TEXT("clarify"), ESearchCase::IgnoreCase))
	{
		SetStatus(TEXT("The command needs clarification"));
		return;
	}

	SetStatus(FString::Printf(TEXT("Rejected action: %s"), *ActionData.Action));
}

void ABasicLLMNPC::HandleLLMError(FString ErrorMessage)
{
	SetStatus(FString::Printf(TEXT("LLM error: %s"), *ErrorMessage));
}

AActor* ABasicLLMNPC::FindTargetActor(const FString& TargetId) const
{
	TArray<AActor*> MatchingActors;
	UGameplayStatics::GetAllActorsWithTag(this, FName(*TargetId), MatchingActors);
	return MatchingActors.IsEmpty() ? nullptr : MatchingActors[0];
}

void ABasicLLMNPC::SetStatus(const FString& NewStatus)
{
	LastStatus = NewStatus;
	UE_LOG(LogTemp, Log, TEXT("BasicLLMNPC: %s"), *LastStatus);
	OnStatusChanged.Broadcast(LastStatus);
}
