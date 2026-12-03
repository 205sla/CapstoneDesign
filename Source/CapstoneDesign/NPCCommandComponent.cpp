#include "NPCCommandComponent.h"
#include "CommandTargetComponent.h"
#include "NPCCommandWidget.h"
#include "AIController.h"
#include "NavigationSystem.h"
#include "NavigationPath.h"
#include "Navigation/PathFollowingComponent.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "Components/InputComponent.h"
#include "EngineUtils.h"
#include "Kismet/GameplayStatics.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonSerializer.h"
#include "UObject/UnrealType.h"
#include "UObject/StructOnScope.h"

UNPCCommandComponent::UNPCCommandComponent()
{
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.TickInterval = 0.2f;
}

void UNPCCommandComponent::BeginPlay()
{
    Super::BeginPlay();
    Model = GetOwner()->FindComponentByClass<ULLMActionComponent>();
    if (!Model)
    {
        Model = NewObject<ULLMActionComponent>(GetOwner(), TEXT("LocalActionModel"));
        Model->RegisterComponent();
    }
    Model->OnActionReceived.AddDynamic(this, &ThisClass::ExecuteAction);
    Model->OnRequestFailed.AddDynamic(this, &ThisClass::HandleModelError);
    RefreshTargets();
    SetStatus(TEXT("준비 완료 · Tab: 명령창 · 발판으로 이동하거나 기다리도록 명령하세요."));
}

void UNPCCommandComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    if (Model)
    {
        Model->CancelRequest();
        Model->OnActionReceived.RemoveAll(this);
        Model->OnRequestFailed.RemoveAll(this);
    }
    if (BoundController.IsValid() && BoundController->GetPathFollowingComponent())
        BoundController->GetPathFollowingComponent()->OnRequestFinished.Remove(MoveHandle);
    if (CommandWidget) { CommandWidget->CloseInput(); CommandWidget->RemoveFromParent(); }
    if (CommandInput)
    {
        if (APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0)) PC->PopInputComponent(CommandInput);
        CommandInput->DestroyComponent();
    }
    Super::EndPlay(Reason);
}

void UNPCCommandComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* TickFunction)
{
    Super::TickComponent(DeltaTime, TickType, TickFunction);
    if (bMoving && (!ActiveTarget.IsValid() || !ActiveTarget->bEnabled))
    {
        CancelMovement();
        FinishMove(false, TEXT("이동 대상이 사라졌거나 비활성화되었습니다."));
    }
    // Observe BP-owned puzzle states; do not ask the model to invent completion.
    if (const FByteProperty* State = FindFProperty<FByteProperty>(GetOwner()->GetClass(), TEXT("AIState")))
    {
        const int64 Value = State->GetPropertyValue_InContainer(GetOwner());
        if (Value != LastCoopState)
        {
            LastCoopState = Value;
            static const TCHAR* Labels[] = {TEXT("발판으로 이동"), TEXT("대기"), TEXT("발판 점유"), TEXT("문 열림 · 플레이어 통과 대기"), TEXT("협동 완료"), TEXT("이동 실패")};
            CooperativeStatus = Value >= 0 && Value < UE_ARRAY_COUNT(Labels) ? Labels[Value] : TEXT("알 수 없는 상태");
        }
    }
    if (bShowCommandUI && !CommandWidget && GetWorld()->IsGameWorld())
    {
        if (APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0); PC && PC->IsLocalController())
        {
            CommandWidget = CreateWidget<UNPCCommandWidget>(PC);
            if (CommandWidget)
            {
                CommandWidget->CommandSource = this;
                CommandWidget->AddToViewport(20);
                CommandInput = NewObject<UInputComponent>(PC, TEXT("NPCCommandInput"));
                CommandInput->RegisterComponent();
                CommandInput->Priority = 10;
                CommandInput->BindKey(EKeys::Tab, IE_Pressed, this, &ThisClass::ToggleCommandUI);
                PC->PushInputComponent(CommandInput);
            }
        }
    }
}

void UNPCCommandComponent::RefreshTargets()
{
    Targets.Reset();
    for (TActorIterator<AActor> It(GetWorld()); It; ++It)
    {
        TInlineComponentArray<UCommandTargetComponent*> Components(*It);
        for (UCommandTargetComponent* Target : Components)
            if (Target->bEnabled) Targets.Add(Target->GetTargetId(), Target);
    }
}

TArray<FString> UNPCCommandComponent::GetTargetIds() const
{
    TArray<FString> Ids;
    Targets.GetKeys(Ids);
    Ids.Sort();
    return Ids;
}

FString UNPCCommandComponent::BuildSceneContext() const
{
    TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
    Root->SetStringField(TEXT("npc_state"), CooperativeStatus);
    Root->SetBoolField(TEXT("moving"), bMoving);
    Root->SetBoolField(TEXT("waiting"), bWaiting);
    const APawn* Player = UGameplayStatics::GetPlayerPawn(this, 0);
    const APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0);
    FVector ViewLocation = Player ? Player->GetActorLocation() : GetOwner()->GetActorLocation();
    FRotator ViewRotation = Player ? Player->GetActorRotation() : GetOwner()->GetActorRotation();
    if (PC) PC->GetPlayerViewPoint(ViewLocation, ViewRotation);
    const FVector Right = FRotationMatrix(ViewRotation).GetUnitAxis(EAxis::Y);
    const FVector Forward = ViewRotation.Vector();
    TArray<TSharedPtr<FJsonValue>> Entries;
    for (const FString& Id : GetTargetIds())
    {
        const UCommandTargetComponent* Target = Targets.FindChecked(Id).Get();
        if (!Target) continue;
        const FVector Point = Target->GetApproachLocation();
        const FVector ToTarget = Point - ViewLocation;
        TSharedRef<FJsonObject> Entry = MakeShared<FJsonObject>();
        Entry->SetStringField(TEXT("id"), Id);
        Entry->SetStringField(TEXT("name"), Target->DisplayName);
        Entry->SetStringField(TEXT("description"), Target->Description);
        Entry->SetStringField(TEXT("role"), Target->Role.ToString());
        Entry->SetNumberField(TEXT("npc_distance_m"), FVector::Dist(GetOwner()->GetActorLocation(), Point) / 100.0);
        Entry->SetNumberField(TEXT("player_distance_m"), Player ? FVector::Dist(Player->GetActorLocation(), Point) / 100.0 : -1);
        Entry->SetNumberField(TEXT("player_right_m"), FVector::DotProduct(Right, ToTarget) / 100.0);
        Entry->SetNumberField(TEXT("player_forward_m"), FVector::DotProduct(Forward, ToTarget) / 100.0);
        Entry->SetStringField(TEXT("position_cm"), Point.ToString());
        Entry->SetBoolField(TEXT("npc_on_target"), Target->GetOwner()->IsOverlappingActor(GetOwner()));
        FHitResult Hit;
        FCollisionQueryParams Query(SCENE_QUERY_STAT(CommandSight), false, GetOwner());
        if (Player) Query.AddIgnoredActor(Player);
        const bool bBlocked = GetWorld()->LineTraceSingleByChannel(Hit, ViewLocation, Point, ECC_Visibility, Query);
        Entry->SetBoolField(TEXT("near_crosshair"), FVector::DotProduct(Forward, ToTarget.GetSafeNormal()) > 0.985f && (!bBlocked || Hit.GetActor() == Target->GetOwner()));
        Entries.Add(MakeShared<FJsonValueObject>(Entry));
    }
    Root->SetArrayField(TEXT("targets"), Entries);
    FString Result;
    FJsonSerializer::Serialize(Root, TJsonWriterFactory<>::Create(&Result));
    return Result;
}

void UNPCCommandComponent::SubmitCommand(const FString& Command)
{
    const FString Text = Command.TrimStartAndEnd();
    if (Text.IsEmpty()) { SetStatus(TEXT("명령을 입력하세요.")); return; }
    if (Text == TEXT("멈춰") || Text == TEXT("정지") || Text.Equals(TEXT("stop"), ESearchCase::IgnoreCase))
    { StopCommand(); return; }
    if (CommandInterceptor.IsBound() && CommandInterceptor.Execute(Text, nullptr)) return;
    if (!Model) { SetStatus(TEXT("모델 컴포넌트가 없습니다.")); return; }
    Model->CancelRequest(); // Latest explicit command wins; stale responses are invalidated.
    RefreshTargets();
    LastUtterance = ClarificationCommand.IsEmpty() ? Text : ClarificationCommand + TEXT("\n사용자의 보충 답변: ") + Text;
    LastUtterance = LastUtterance.Left(2000);
    ClarificationCommand.Reset();
    SetStatus(TEXT("로컬 AI가 명령을 해석 중입니다. 기존 행동은 유지됩니다."));
    Model->SendContextualCommand(LastUtterance, GetTargetIds(), BuildSceneContext());
}

void UNPCCommandComponent::ExecuteAction(FLLMAction Action)
{
    LastDecision = Action.Action + (Action.TargetId.IsEmpty() ? TEXT("") : TEXT(" → ") + Action.TargetId);
    if (Action.Action == TEXT("stop")) { StopCommand(); return; }
    if (Action.Action == TEXT("wait"))
    {
        if (Model) Model->CancelRequest();
        CancelMovement();
        bWaiting = true;
        if (!IsOnAIPlate()) SetCoopState(1);
        SetStatus(TEXT("현재 위치에서 기다립니다. 새 명령을 입력하면 다시 움직입니다."));
        return;
    }
    if (Action.Action == TEXT("clarify"))
    {
        ClarificationCommand = LastUtterance;
        SetStatus(Action.Question.IsEmpty() ? TEXT("어느 발판인가요? 가까운 발판, 왼쪽 발판처럼 알려주세요.") : Action.Question.Left(300));
        return;
    }
    if (Action.Action != TEXT("move_to")) { SetStatus(TEXT("지원하지 않는 행동입니다.")); return; }
    const TWeakObjectPtr<UCommandTargetComponent>* Found = Targets.Find(Action.TargetId);
    if (!Found || !Found->IsValid() || !Found->Get()->bEnabled)
    { SetStatus(TEXT("대상이 없어졌습니다. 다시 명령해주세요.")); return; }
    MoveToTarget(Found->Get());
}

void UNPCCommandComponent::CancelMovement()
{
    bMoving = false;
    bWaiting = false;
    MoveId = FAIRequestID::InvalidRequest;
    ActiveTarget.Reset();
    if (APawn* Pawn = Cast<APawn>(GetOwner()))
        if (AAIController* AI = Cast<AAIController>(Pawn->GetController())) AI->StopMovement();
    if (ACharacter* Character = Cast<ACharacter>(GetOwner())) Character->GetCharacterMovement()->StopMovementImmediately();
}

void UNPCCommandComponent::StopForStageRespawn()
{
    TGuardValue<bool> Guard(bStoppingForStageRespawn, true);
    StopCommand();
}

void UNPCCommandComponent::StopCommand()
{
    // An owning coordinator must finish its cancellation protocol first. Its
    // interceptor falls through for local movement or a disconnected bridge.
    if (CommandInterceptor.IsBound() && CommandInterceptor.Execute(TEXT("stop"), nullptr)) return;
    if (Model) Model->CancelRequest();
    ClarificationCommand.Reset();
    CancelMovement();
    if (!IsOnAIPlate()) SetCoopState(1);
    SetStatus(TEXT("정지했습니다. 발판 위에 있다면 점유는 유지됩니다."));
}

bool UNPCCommandComponent::IsOnAIPlate() const
{
    for (const auto& Pair : Targets)
        if (Pair.Value.IsValid() && Pair.Value->Role == TEXT("ai_plate") && Pair.Value->GetOwner()->IsOverlappingActor(GetOwner())) return true;
    return false;
}

FPathFollowingRequestResult UNPCCommandComponent::StartCoordinatedMove(UCommandTargetComponent* Target)
{
    if (!IsValid(Target) || !Target->bEnabled || Target->GetWorld() != GetWorld()) return {};
    if (Model) Model->CancelRequest();
    ClarificationCommand.Reset();
    RefreshTargets();
    LastDecision = TEXT("coordinator → move_to → ") + Target->GetTargetId();
    return MoveToTarget(Target);
}

bool UNPCCommandComponent::IsCoordinatedMoveInMotion(FAIRequestID RequestId) const
{
    if (!RequestId.IsValid() || RequestId != MoveId || !bMoving || !BoundController.IsValid()) return false;
    const APawn* Pawn = BoundController->GetPawn();
    const auto* Following = BoundController->GetPathFollowingComponent();
    return Pawn && Pawn == GetOwner() && Following && Following->GetCurrentRequestId() == RequestId &&
        Following->GetStatus() == EPathFollowingStatus::Moving && Pawn->GetVelocity().SizeSquared2D() > 1.0;
}

void UNPCCommandComponent::CancelCoordinatedMove(FAIRequestID RequestId)
{
    if (!RequestId.IsValid() || RequestId != MoveId || !bMoving || !BoundController.IsValid()) return;
    const auto* Following = BoundController->GetPathFollowingComponent();
    if (!Following || Following->GetCurrentRequestId() != RequestId) return;
    CancelMovement();
    if (!IsOnAIPlate()) SetCoopState(1);
    SetStatus(TEXT("조정기가 현재 이동을 중지했습니다. 물리적인 발판 점유는 유지됩니다."));
}

FPathFollowingRequestResult UNPCCommandComponent::MoveToTarget(UCommandTargetComponent* Target)
{
    LastMoveFailure.Reset();
    APawn* Pawn = Cast<APawn>(GetOwner());
    if (!Pawn || !IsValid(Target)) { LastMoveFailure = TEXT("executor_or_target_unavailable"); SetStatus(TEXT("명령 대상 Pawn이나 목적지가 없습니다.")); return {}; }
    if (!Pawn->GetController()) Pawn->SpawnDefaultController();
    AAIController* AI = Cast<AAIController>(Pawn->GetController());
    UNavigationSystemV1* Nav = FNavigationSystem::GetCurrent<UNavigationSystemV1>(GetWorld());
    FNavLocation Projected;
    if (!AI || !AI->GetPathFollowingComponent() || !Nav || !Nav->ProjectPointToNavigation(Target->GetApproachLocation(), Projected, FVector(40, 40, 200)))
    {
        LastMoveFailure = TEXT("nav_projection_failed");
        UE_LOG(LogTemp, Display, TEXT("NPC navigation: %s start=%s requested=%s controller=%d nav=%d"),
            *LastMoveFailure, *Pawn->GetNavAgentLocation().ToString(), *Target->GetApproachLocation().ToString(), AI != nullptr, Nav != nullptr);
        SetStatus(TEXT("대상 근처에 이동 가능한 NavMesh가 없습니다. 기존 행동을 유지합니다.")); return {};
    }
    FAIMoveRequest Request(Projected.Location);
    Request.SetAcceptanceRadius(FMath::Max(1.0f, Target->AcceptanceRadius));
    Request.SetReachTestIncludesAgentRadius(false);
    Request.SetReachTestIncludesGoalRadius(false);
    Request.SetAllowPartialPath(false);
    Request.SetUsePathfinding(true);
    // Use exactly the same reach test as AIController::MoveTo. Recast may
    // return a one-point path at the goal, which fails Path::IsValid (>1 point).
    const bool bAlreadyAtGoal = AI->GetPathFollowingComponent()->HasReached(Request);
    if (!bAlreadyAtGoal)
    {
        UNavigationPath* Path = UNavigationSystemV1::FindPathToLocationSynchronously(this, Pawn->GetNavAgentLocation(), Projected.Location, Pawn);
        if (!Path || !Path->IsValid() || Path->IsPartial())
        {
            LastMoveFailure = Path && Path->IsPartial() ? TEXT("path_partial") : TEXT("path_invalid");
            UE_LOG(LogTemp, Display, TEXT("NPC navigation: %s start=%s projected=%s points=%d valid=%d partial=%d"),
                *LastMoveFailure, *Pawn->GetNavAgentLocation().ToString(), *Projected.Location.ToString(), Path ? Path->PathPoints.Num() : 0,
                Path && Path->IsValid(), Path && Path->IsPartial());
            SetStatus(TEXT("대상까지 완전한 경로가 없습니다. 기존 행동을 유지합니다.")); return {};
        }
    }
    else UE_LOG(LogTemp, Display, TEXT("NPC navigation: already_at_goal start=%s projected=%s"),
        *Pawn->GetNavAgentLocation().ToString(), *Projected.Location.ToString());
    if (BoundController.Get() != AI)
    {
        if (BoundController.IsValid()) BoundController->GetPathFollowingComponent()->OnRequestFinished.Remove(MoveHandle);
        BoundController = AI;
        MoveHandle = AI->GetPathFollowingComponent()->OnRequestFinished.AddUObject(this, &ThisClass::HandleMoveFinished);
    }
    CancelMovement();
    ActiveTarget = Target;
    bMoving = true;
    SetCoopState(0);
    const FPathFollowingRequestResult Result = AI->MoveTo(Request);
    MoveId = Result.MoveId;
    SetStatus(Target->DisplayName + TEXT("(으)로 이동 중입니다."));
    if (Result.Code == EPathFollowingRequestResult::AlreadyAtGoal) FinishMove(true, TEXT("이미 목적지에 있습니다."));
    else if (Result.Code == EPathFollowingRequestResult::Failed) { LastMoveFailure = TEXT("move_to_failed"); FinishMove(false, TEXT("이동 요청이 실패했습니다.")); }
    return Result;
}

void UNPCCommandComponent::HandleMoveFinished(FAIRequestID RequestId, const FPathFollowingResult& Result)
{
    if (!bMoving || RequestId != MoveId) return;
    FinishMove(Result.IsSuccess(), Result.IsSuccess() ? TEXT("도착했습니다. 이 위치를 유지합니다.") : TEXT("이동이 중단되었거나 경로가 막혔습니다."));
}

void UNPCCommandComponent::FinishMove(bool bSucceeded, const FString& Reason)
{
    bMoving = false;
    if (bSucceeded && ActiveTarget.IsValid() && ActiveTarget->bRequireOverlap && !ActiveTarget->GetOwner()->IsOverlappingActor(GetOwner()))
    { bSucceeded = false; SetStatus(TEXT("이동은 끝났지만 발판 진입이 확인되지 않았습니다. 목표 지점을 확인하세요.")); }
    else SetStatus(Reason);
    bWaiting = bSucceeded;
    if (!bSucceeded) SetCoopState(5);
    else if (!IsOnAIPlate()) SetCoopState(1);
    ActiveTarget.Reset();
}

void UNPCCommandComponent::SetCoopState(int64 State)
{
    // Adapter for the audited E_AIState values. Setup validates the enum before modifying assets.
    UFunction* Update = GetOwner()->FindFunction(TEXT("UpdateAIState"));
    if (!Update) return;
    FByteProperty* Parameter = FindFProperty<FByteProperty>(Update, TEXT("NewState"));
    if (!Parameter || !Parameter->Enum || !Parameter->Enum->IsValidEnumValue(State)) return;
    FStructOnScope Parameters(Update);
    Parameter->SetPropertyValue_InContainer(Parameters.GetStructMemory(), static_cast<uint8>(State));
    GetOwner()->ProcessEvent(Update, Parameters.GetStructMemory());
}

void UNPCCommandComponent::MoveCooperativeNPC(AActor* NPC, AActor* Target)
{
    if (!NPC || !Target) return;
    if (UNPCCommandComponent* Commands = NPC->FindComponentByClass<UNPCCommandComponent>())
    {
        if (Commands->CommandInterceptor.IsBound() && Commands->CommandInterceptor.Execute(TEXT(""), Target)) return;
        if (Commands->Model) Commands->Model->CancelRequest();
        Commands->ClarificationCommand.Reset();
        Commands->RefreshTargets();
        if (UCommandTargetComponent* Destination = Target->FindComponentByClass<UCommandTargetComponent>(); Destination && Destination->bEnabled)
            Commands->MoveToTarget(Destination);
    }
}

void UNPCCommandComponent::CompleteCooperativeTask(AActor* NPC)
{
    if (NPC)
        if (UNPCCommandComponent* Commands = NPC->FindComponentByClass<UNPCCommandComponent>())
        { Commands->SetCoopState(4); Commands->SetStatus(TEXT("플레이어의 문 통과를 확인했습니다. 협동 완료.")); }
}

void UNPCCommandComponent::ObserveCooperativePassage(AActor* NPC, AActor* OtherActor, AActor* Door)
{
    if (!IsValid(NPC) || !IsValid(Door) || !IsValid(OtherActor)
        || Door->GetWorld() != NPC->GetWorld()
        || OtherActor != UGameplayStatics::GetPlayerPawn(NPC, 0)) return;
    const FBoolProperty* Open = FindFProperty<FBoolProperty>(Door->GetClass(), TEXT("bDoorOpen"));
    UNPCCommandComponent* Commands = NPC->FindComponentByClass<UNPCCommandComponent>();
    if (Open && Open->GetPropertyValue_InContainer(Door) && Commands && Commands->IsOnAIPlate())
        CompleteCooperativeTask(NPC);
}

void UNPCCommandComponent::ToggleCommandUI() { if (CommandWidget) CommandWidget->ToggleInput(); }
void UNPCCommandComponent::HandleModelError(FString Error) { SetStatus(TEXT("로컬 AI 오류: ") + Error); }
void UNPCCommandComponent::SetStatus(const FString& Status)
{
    LastStatus = Status;
    UE_LOG(LogTemp, Log, TEXT("NPCCommand [%s] %s"), *GetNameSafe(GetOwner()), *Status);
}
