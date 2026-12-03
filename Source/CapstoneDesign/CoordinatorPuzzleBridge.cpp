#include "CoordinatorPuzzleBridge.h"

#include "AIController.h"
#include "CommandTargetComponent.h"
#include "NPCCommandComponent.h"
#include "GPTLiveVoiceComponent.h"
#include "Components/InputComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/TriggerBox.h"
#include "EngineUtils.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "InitialLevelStateExporterSubsystem.h"
#include "Misc/CommandLine.h"
#include "Misc/DateTime.h"
#include "Misc/Parse.h"
#include "PuzzleContextComponent.h"
#include "PuzzleContextVolume.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "UObject/UnrealType.h"

namespace CoordinatorPuzzle
{
    const FString PuzzleId = TEXT("two_plate_door");
    FString Field(const TSharedPtr<FJsonObject>& Object, const TCHAR* Key)
    { FString Value; if (Object) Object->TryGetStringField(Key, Value); return Value; }
    TSharedPtr<FJsonObject> Parse(const FString& Text)
    { TSharedPtr<FJsonObject> Object; FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Object); return Object; }
    FString Json(const TSharedPtr<FJsonObject>& Object)
    { FString Text; if (Object) FJsonSerializer::Serialize(Object.ToSharedRef(), TJsonWriterFactory<>::Create(&Text)); return Text; }
    TSharedPtr<FJsonObject> ExecutionObject(const TSharedPtr<FJsonObject>& Object)
    {
        auto Result = MakeShared<FJsonObject>(); Result->Values = Object->Values;
        Result->RemoveField(TEXT("view_context")); // Input-time target reference, not an execution precondition.
        return Result;
    }
    bool Bool(const UObject* Object, const FName Name, bool& Value)
    {
        const FBoolProperty* Property = Object ? FindFProperty<FBoolProperty>(Object->GetClass(), Name) : nullptr;
        if (!Property) return false;
        Value = Property->GetPropertyValue_InContainer(Object); return true;
    }
    int64 EnumValue(const UObject* Object, const FName Name)
    {
        if (!Object) return -1;
        const FProperty* Property = Object->GetClass()->FindPropertyByName(Name);
        if (const auto* Enum = CastField<FEnumProperty>(Property))
            return Enum->GetUnderlyingProperty()->GetSignedIntPropertyValue(Enum->ContainerPtrToValuePtr<void>(Object));
        if (const auto* Byte = CastField<FByteProperty>(Property)) return Byte->GetPropertyValue_InContainer(Object);
        return -1;
    }
    AActor* ActorProperty(const UObject* Object, const FName Name)
    {
        const auto* Property = Object ? FindFProperty<FObjectPropertyBase>(Object->GetClass(), Name) : nullptr;
        return Property ? Cast<AActor>(Property->GetObjectPropertyValue_InContainer(Object)) : nullptr;
    }
    TSharedPtr<FJsonObject> Graph(const TSharedPtr<FJsonObject>& Scene)
    {
        const TArray<TSharedPtr<FJsonValue>>* Puzzles;
        if (!Scene || !Scene->TryGetArrayField(TEXT("puzzles"), Puzzles)) return nullptr;
        TSharedPtr<FJsonObject> Found;
        for (const auto& Item : *Puzzles) if (Field(Item->AsObject(), TEXT("id")) == PuzzleId)
        { if (Found) return nullptr; Found = Item->AsObject(); }
        return Found;
    }
    bool InScope(const UWorld* World, const AActor* Actor)
    {
        if (!IsValid(Actor) || Actor->ActorHasTag(TEXT("IgnoreInitialState"))) return false;
        for (TActorIterator<APuzzleContextVolume> It(World); It; ++It)
            if (It->PuzzleId.ToString() == PuzzleId && !It->IgnoredActors.Contains(Actor) && It->ContainsActor(*Actor)) return true;
        return false;
    }
    bool ValidId(const FString& Id)
    {
        if (Id.IsEmpty() || Id.Len() > 100) return false;
        for (TCHAR C : Id) if (C > 127 || !(FChar::IsAlnum(C) || C == '_' || C == '.' || C == ':' || C == '-')) return false;
        return true;
    }
    TArray<TSharedPtr<FJsonValue>> Point(const FVector& Value)
    { return { MakeShared<FJsonValueNumber>(Value.X), MakeShared<FJsonValueNumber>(Value.Y), MakeShared<FJsonValueNumber>(Value.Z) }; }
    TSharedPtr<FJsonObject> Action(const TSharedPtr<FJsonObject>& Candidate)
    {
        auto Result = MakeShared<FJsonObject>();
        for (const TCHAR* Key : { TEXT("action"), TEXT("target_id"), TEXT("arguments") }) Result->SetField(Key, Candidate->Values[Key]);
        return Result;
    }
}
// Keep helpers qualified: Unreal unity builds can combine this file with other bridges.

UCoordinatorPuzzleComponent::UCoordinatorPuzzleComponent()
{
    bEnabled = true;
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.TickGroup = TG_PostPhysics;
}

void UCoordinatorPuzzleComponent::BeginPlay()
{
    Super::BeginPlay();
    BindCommands();
    // Verified LV_Kyungmin actor: TriggerBox_6, editor label Trigger_DoorExit.
    // Runtime actor names work in packaged builds, unlike editor-only labels.
    for (TActorIterator<ATriggerBox> It(GetWorld()); It; ++It) if (It->GetFName() == TEXT("TriggerBox_6"))
    {
        PassageTrigger = *It;
        It->OnActorBeginOverlap.AddUniqueDynamic(this, &UCoordinatorPuzzleComponent::PlayerEnteredExit);
    }
}

void UCoordinatorPuzzleComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    if (PassageTrigger.IsValid()) PassageTrigger->OnActorBeginOverlap.RemoveDynamic(this, &UCoordinatorPuzzleComponent::PlayerEnteredExit);
    Super::EndPlay(Reason); // Cancels owned operations before clearing the base operation ledger.
    if (BoundCommands.IsValid() && BoundCommands->CommandInterceptor.IsBoundToObject(this)) BoundCommands->CommandInterceptor.Unbind();
}

TSharedPtr<FJsonObject> UCoordinatorPuzzleComponent::InitialScene() const
{
    if (!GetWorld() || !GetWorld()->GetMapName().EndsWith(TEXT("LV_Kyungmin"))) return nullptr;
    const auto* Exporter = GetWorld() ? GetWorld()->GetSubsystem<UInitialLevelStateExporterSubsystem>() : nullptr;
    return Exporter ? CoordinatorPuzzle::Parse(Exporter->GetInitialStateJson()) : nullptr;
}

TSharedPtr<FJsonObject> UCoordinatorPuzzleComponent::Hello() const
{
    auto Result = Super::Hello();
    const auto Scene = InitialScene();
    if (!Result || !CoordinatorPuzzle::Graph(Scene)) return nullptr;
    Result->SetObjectField(TEXT("initial_scene"), Scene);
    Result->SetArrayField(TEXT("initial_scene_puzzle_ids"), { MakeShared<FJsonValueString>(CoordinatorPuzzle::PuzzleId) });
    if (const auto* NPC = Commands())
        if (const auto* Model = NPC->GetOwner()->FindComponentByClass<ULLMActionComponent>())
        {
            auto Settings = MakeShared<FJsonObject>();
            Settings->SetStringField(TEXT("protocol"), TEXT("chat_completions"));
            Settings->SetStringField(TEXT("url"), Model->ServerUrl);
            Settings->SetStringField(TEXT("model"), Model->ModelId);
            Result->SetObjectField(TEXT("action_model"), Settings);
        }
    return Result;
}

UNPCCommandComponent* UCoordinatorPuzzleComponent::Commands() const
{
    const auto* AI = Controller();
    return AI && AI->GetPawn() ? AI->GetPawn()->FindComponentByClass<UNPCCommandComponent>() : nullptr;
}

void UCoordinatorPuzzleComponent::BindCommands()
{
    auto* NPC = Commands();
    if (!NPC || BoundCommands.Get() == NPC) return;
    if (BoundCommands.IsValid() && BoundCommands->CommandInterceptor.IsBoundToObject(this)) BoundCommands->CommandInterceptor.Unbind();
    if (NPC->CommandInterceptor.IsBound()) return;
    BoundCommands = NPC;
    if (NPC->Model) NPC->Model->CancelRequest();
    NPC->CommandInterceptor.BindUObject(this, &ThisClass::RouteCommand);
    NPC->LastStatus = TEXT("조정기 연결 대기 중 · Tab 명령도 조정기를 통해 처리합니다.");
}

bool UCoordinatorPuzzleComponent::RouteCommand(const FString& Text, AActor* Target)
{
    auto* NPC = BoundCommands.Get();
    const auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner());
    FString Command = Text.TrimStartAndEnd();
    const bool bStop = !Target && (Command == TEXT("멈춰") || Command == TEXT("정지") || Command.Equals(TEXT("stop"), ESearchCase::IgnoreCase));
    if (!NPC) return !bStop;
    if (!InputContext || !Bridge || !Bridge->IsGameConnected())
    { NPC->LastStatus = TEXT("조정기 서버에 연결되지 않았습니다. 연결 후 다시 입력하세요."); return !bStop; }
    if (Target)
    {
        // The level's numeric-1 shortcut still goes through observation and preflight.
        if (Target != ResolveEntity(TEXT("ai_plate")) || !CoordinatorPuzzle::InScope(GetWorld(), Target))
        { NPC->LastStatus = TEXT("현재 조정기에 공개된 단축키 대상이 아닙니다."); return true; }
        Command = TEXT("AI 발판(ai_plate)으로 이동해.");
    }
    if (Command.IsEmpty() || Command.Len() > 4000)
    { NPC->LastStatus = TEXT("명령은 1~4000자로 입력하세요."); return true; }
    auto Message = MakeShared<FJsonObject>();
    for (const TCHAR* Key : { TEXT("schema_version"), TEXT("session_id"), TEXT("map_instance_id"), TEXT("observer_id") })
        Message->SetField(Key, InputContext->Values[Key]);
    PendingInput = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);
    Message->SetStringField(TEXT("type"), TEXT("game.input.request"));
    Message->SetStringField(TEXT("command_id"), PendingInput);
    Message->SetStringField(TEXT("kind"), bStop ? TEXT("cancel") : TEXT("submit"));
    if (bStop && NPC->IsStoppingForStageRespawn()) Message->SetStringField(TEXT("cancel_reason"), TEXT("stage_respawn"));
    Message->SetStringField(TEXT("text"), Command);
    NPC->LastStatus = bStop ? TEXT("조정기에 취소를 요청했습니다.") : TEXT("조정기에 명령을 전달했습니다.");
    Send(Message);
    return !bStop || !ActiveOperation.IsEmpty();
}

void UCoordinatorPuzzleComponent::HandleMessage(const TSharedPtr<FJsonObject>& Message)
{
    if (CoordinatorPuzzle::Field(Message, TEXT("type")) != TEXT("game.coordinator.status")) { Super::HandleMessage(Message); return; }
    const auto Own = Super::Hello();
    double Version = 0;
    if (!Own || !Message->TryGetNumberField(TEXT("schema_version"), Version) || Version != 1 ||
        CoordinatorPuzzle::Field(Message, TEXT("map_instance_id")) != CoordinatorPuzzle::Field(Own, TEXT("map_instance_id")) ||
        CoordinatorPuzzle::Field(Message, TEXT("observer_id")) != ObserverId || !CoordinatorPuzzle::ValidId(CoordinatorPuzzle::Field(Message, TEXT("session_id")))) return;
    BindCommands();
    const bool bNewSession = !InputContext || CoordinatorPuzzle::Field(InputContext, TEXT("session_id")) != CoordinatorPuzzle::Field(Message, TEXT("session_id"));
    if (bNewSession) PendingInput.Reset();
    InputContext = Message;
    auto* NPC = BoundCommands.Get();
    bool bClosed = false; Message->TryGetBoolField(TEXT("closed"), bClosed);
    if (bClosed)
    {
        InputContext.Reset(); PendingInput.Reset();
        if (NPC) NPC->LastStatus = TEXT("조정기 세션이 종료되었습니다. 조정기 세션을 다시 시작하세요.");
        return;
    }
    if (!NPC || (!PendingInput.IsEmpty() && CoordinatorPuzzle::Field(Message, TEXT("command_id")) != PendingInput)) return;
    const FString State = CoordinatorPuzzle::Field(Message, TEXT("state")), Phase = CoordinatorPuzzle::Field(Message, TEXT("phase"));
    if (State == TEXT("completed") || State == TEXT("cancelled") || State == TEXT("failed") ||
        !CoordinatorPuzzle::Field(Message, TEXT("error")).IsEmpty()) PendingInput.Reset();
    FString Status = TEXT("조정기: ") + State;
    if (State == TEXT("ready")) Status = TEXT("조정기 준비 완료 · Tab 명령 / 숫자 1 이동");
    else if (State == TEXT("deciding")) Status = TEXT("행동 AI가 대화·기억·현재 게임 상태로 판단 중입니다.");
    else if (State == TEXT("asking")) Status = CoordinatorPuzzle::Field(Message, TEXT("question")).Left(300);
    else if (State == TEXT("cancelled")) Status = TEXT("조정기 작업이 취소되었습니다. 발판 위의 물리적 점유는 유지됩니다.");
    else if (State == TEXT("completed")) Status = TEXT("게임 실행 결과를 확인했습니다. 작업 완료.");
    else if (Phase == TEXT("moving")) Status = TEXT("준영님 실행기로 이동 중입니다.");
    else if (Phase == TEXT("holding") || Phase == TEXT("waiting_for_player")) Status = TEXT("AI 발판 점유 확인 · 플레이어 문 통과를 기다립니다.");
    const FString Error = CoordinatorPuzzle::Field(Message, TEXT("error"));
    if (!Error.IsEmpty()) Status += TEXT(" · ") + Error.Left(100);
    NPC->LastStatus = Status;
}

AActor* UCoordinatorPuzzleComponent::ResolveEntity(const FString& Id) const
{
    AActor* Found = nullptr;
    for (TActorIterator<AActor> It(GetWorld()); It; ++It)
    {
        const auto* Context = It->FindComponentByClass<UPuzzleContextComponent>();
        const FString ActorId = Context && !Context->EntityId.IsNone() ? Context->EntityId.ToString() : It->GetName();
        if (ActorId == Id) { if (Found) return nullptr; Found = *It; }
    }
    return Found;
}

AAIController* UCoordinatorPuzzleComponent::Controller() const
{
    const auto Puzzle = CoordinatorPuzzle::Graph(InitialScene());
    if (!Puzzle) return nullptr;
    AAIController* Found = nullptr;
    for (const auto& Item : Puzzle->GetArrayField(TEXT("entities"))) if (CoordinatorPuzzle::Field(Item->AsObject(), TEXT("role")) == TEXT("agent"))
    {
        const auto* Pawn = Cast<APawn>(ResolveEntity(CoordinatorPuzzle::Field(Item->AsObject(), TEXT("id"))));
        if (!Pawn || !CoordinatorPuzzle::InScope(GetWorld(), Pawn) || Found) return nullptr;
        Found = Cast<AAIController>(Pawn->GetController());
        if (!Found) return nullptr;
    }
    return Found;
}

bool UCoordinatorPuzzleComponent::PlayerPassed(bool& bPassed) const
{
    if (!PassageTrigger.IsValid() || !CoordinatorPuzzle::InScope(GetWorld(), PassageTrigger.Get())) return false;
    bPassed = bPlayerPassed;
    return true;
}

void UCoordinatorPuzzleComponent::PlayerEnteredExit(AActor* Trigger, AActor* OtherActor)
{
    const auto* Player = GetWorld()->GetFirstPlayerController();
    if (!Player || OtherActor != Player->GetPawn() || Trigger != PassageTrigger.Get()) return;
    bool Open = false; CoordinatorPuzzle::Bool(ResolveEntity(TEXT("door_01")), TEXT("bDoorOpen"), Open);
    bPlayerPassed = true;
    bHeldThroughPassage = bHolding && PlateHeld() && CoordinatorPuzzle::InScope(GetWorld(), Trigger) && CoordinatorPuzzle::InScope(GetWorld(), ActivePlate.Get()) &&
        ActiveController->GetMoveStatus() == EPathFollowingStatus::Idle && (bDoorOpenedDuringHold || Open);
    // Finish at the actual passage event: releasing the plate afterwards must not undo success.
    if (bHeldThroughPassage) Finish(TEXT("completed"), TEXT("Door-exit overlap confirmed passage while AI held the plate after door opening"));
}

void UCoordinatorPuzzleComponent::PlateActorLeft(AActor* Plate, AActor* OtherActor)
{
    // Catch even contact loss and re-entry between two ticks; sampled pressed alone is insufficient.
    if (bHolding && ActiveController.IsValid() && OtherActor == ActiveController->GetPawn() && Plate == ActivePlate.Get())
        Finish(TEXT("failed"), TEXT("AI left the held plate"), TEXT("hold_interrupted"));
}

TSharedPtr<FJsonObject> UCoordinatorPuzzleComponent::Observe(const TSharedPtr<FJsonObject>& Context)
{
    const auto Puzzle = CoordinatorPuzzle::Graph(InitialScene());
    if (!Context || !Puzzle) return nullptr;
    auto Observation = MakeShared<FJsonObject>();
    for (const TCHAR* Key : { TEXT("schema_version"), TEXT("session_id"), TEXT("map_instance_id"), TEXT("observer_id") })
    { if (!Context->HasField(Key)) return nullptr; Observation->SetField(Key, Context->Values[Key]); }
    Observation->SetNumberField(TEXT("observation_revision"), ++Revision);
    Observation->SetStringField(TEXT("observed_at"), FDateTime::UtcNow().ToIso8601());
    Observation->SetStringField(TEXT("map_id"), GetWorld()->GetMapName());
    auto Frame = MakeShared<FJsonObject>();
    Frame->SetStringField(TEXT("kind"), TEXT("world")); Frame->SetStringField(TEXT("unit"), TEXT("cm"));
    Frame->SetArrayField(TEXT("origin"), CoordinatorPuzzle::Point(FVector::ZeroVector)); Frame->SetStringField(TEXT("handedness"), TEXT("left"));
    auto Axes = MakeShared<FJsonObject>();
    Axes->SetStringField(TEXT("x"), TEXT("forward")); Axes->SetStringField(TEXT("y"), TEXT("right")); Axes->SetStringField(TEXT("z"), TEXT("up"));
    Frame->SetObjectField(TEXT("axes"), Axes); Observation->SetObjectField(TEXT("coordinate_frame"), Frame);

    TMap<FString, TSharedPtr<FJsonObject>> Objects;
    TArray<TSharedPtr<FJsonValue>> Known;
    for (const auto& Item : Puzzle->GetArrayField(TEXT("entities")))
    {
        const auto Entity = Item->AsObject(); const FString Id = CoordinatorPuzzle::Field(Entity, TEXT("id")), Role = CoordinatorPuzzle::Field(Entity, TEXT("role"));
        AActor* Actor = ResolveEntity(Id);
        if (!CoordinatorPuzzle::ValidId(Id) || !CoordinatorPuzzle::InScope(GetWorld(), Actor)) continue;
        if (Objects.Contains(Id)) continue;
        auto Object = MakeShared<FJsonObject>(), State = MakeShared<FJsonObject>();
        Object->SetStringField(TEXT("id"), Id); Object->SetStringField(TEXT("kind"), Role); Object->SetStringField(TEXT("label"), Id);
        Object->SetStringField(TEXT("visibility"), TEXT("visible")); Object->SetArrayField(TEXT("position"), CoordinatorPuzzle::Point(Actor->GetActorLocation()));
        // "visible" means presently disclosed by the authored PuzzleContextVolume, not a camera-ray claim.
        State->SetStringField(TEXT("observation_scope"), TEXT("authored_puzzle_volume"));
        if (const auto* Target = Actor->FindComponentByClass<UCommandTargetComponent>())
        {
            if (!Target->DisplayName.IsEmpty()) Object->SetStringField(TEXT("label"), Target->DisplayName.Left(100));
            State->SetBoolField(TEXT("command_target_enabled"), Target->bEnabled);
            State->SetStringField(TEXT("command_role"), Target->Role.ToString().Left(100));
            if (!Target->Description.IsEmpty()) State->SetStringField(TEXT("description"), Target->Description.Left(300));
            State->SetStringField(TEXT("approach_position_cm"), Target->GetApproachLocation().ToString());
            State->SetNumberField(TEXT("acceptance_radius_cm"), Target->AcceptanceRadius);
            State->SetBoolField(TEXT("require_overlap"), Target->bRequireOverlap);
            if (const auto* AI = Controller(); AI && AI->GetPawn())
                State->SetNumberField(TEXT("npc_distance_m"), FVector::Dist(AI->GetPawn()->GetActorLocation(), Target->GetApproachLocation()) / 100.0);
            if (const auto* Player = GetWorld()->GetFirstPlayerController(); Player && Player->GetPawn())
            {
                FVector Eye; FRotator Rotation; Player->GetPlayerViewPoint(Eye, Rotation);
                const FVector ToTarget = Target->GetApproachLocation() - Eye;
                auto View = MakeShared<FJsonObject>();
                View->SetNumberField(TEXT("player_distance_m"), FVector::Dist(Player->GetPawn()->GetActorLocation(), Target->GetApproachLocation()) / 100.0);
                View->SetNumberField(TEXT("player_right_m"), FVector::DotProduct(FRotationMatrix(Rotation).GetUnitAxis(EAxis::Y), ToTarget) / 100.0);
                View->SetNumberField(TEXT("player_forward_m"), FVector::DotProduct(Rotation.Vector(), ToTarget) / 100.0);
                Object->SetObjectField(TEXT("view_context"), View);
            }
        }
        bool Value;
        if (Role == TEXT("pressure_plate"))
        {
            if (CoordinatorPuzzle::Bool(Actor, TEXT("bIsPressed"), Value)) State->SetBoolField(TEXT("pressed"), Value);
            const int64 Type = CoordinatorPuzzle::EnumValue(Actor, TEXT("PlateType"));
            if (Type == 0 || Type == 1) State->SetStringField(TEXT("required_actor"), Type == 1 ? TEXT("ai") : TEXT("player"));
        }
        if (Role == TEXT("door"))
        {
            if (CoordinatorPuzzle::Bool(Actor, TEXT("bDoorOpen"), Value)) State->SetBoolField(TEXT("open"), Value);
            if (CoordinatorPuzzle::Bool(Actor, TEXT("bAIOnPlate"), Value)) State->SetBoolField(TEXT("ai_on_plate"), Value);
            if (CoordinatorPuzzle::Bool(Actor, TEXT("bPlayerOnPlate"), Value)) State->SetBoolField(TEXT("player_on_plate"), Value);
            if (Id == TEXT("door_01") && PlayerPassed(Value))
            {
                State->SetBoolField(TEXT("player_passed"), Value);
                State->SetStringField(TEXT("passage_source"), TEXT("Trigger_DoorExit.player_overlap"));
            }
        }
        if (Role == TEXT("agent"))
        {
            State->SetBoolField(TEXT("moving"), !Actor->GetVelocity().IsNearlyZero());
            const int64 AIState = CoordinatorPuzzle::EnumValue(Actor, TEXT("AIState"));
            if (AIState >= 0) State->SetNumberField(TEXT("blueprint_ai_state"), AIState);
        }
        Object->SetObjectField(TEXT("state"), State); Objects.Add(Id, Object); Known.Add(MakeShared<FJsonValueObject>(Object));
    }
    Observation->SetArrayField(TEXT("known_objects"), Known);
    AAIController* AI = Controller();
    const bool bIdle = ActiveOperation.IsEmpty() && BoundCommands.IsValid() && AI && AI->GetMoveStatus() == EPathFollowingStatus::Idle && AI->GetPawn() && AI->GetPawn()->GetVelocity().IsNearlyZero();
    Observation->SetBoolField(TEXT("execution_idle"), bIdle);
    TArray<TSharedPtr<FJsonValue>> Candidates;
    TSet<FString> CurrentCandidates;
    const auto AddCandidate = [&](const FString& Id, const FString& Name, const FString& Target, const TSharedPtr<FJsonObject>& Args, const TArray<FString>& Dependencies)
    {
        auto Candidate = MakeShared<FJsonObject>();
        Candidate->SetStringField(TEXT("candidate_id"), Id); Candidate->SetStringField(TEXT("action"), Name);
        if (Target.IsEmpty()) Candidate->SetField(TEXT("target_id"), MakeShared<FJsonValueNull>()); else Candidate->SetStringField(TEXT("target_id"), Target);
        Candidate->SetObjectField(TEXT("arguments"), Args);
        TArray<TSharedPtr<FJsonValue>> Depends; FString Fingerprint = CoordinatorPuzzle::Json(Candidate);
        for (const FString& Dependency : Dependencies)
        { Depends.Add(MakeShared<FJsonValueString>(Dependency)); Fingerprint += CoordinatorPuzzle::Json(CoordinatorPuzzle::ExecutionObject(Objects.FindChecked(Dependency))); }
        Candidate->SetArrayField(TEXT("depends_on"), Depends);
        // Preserve a token while conditions are equal; invalidate after a candidate disappears.
        if (CandidateFingerprints.FindRef(Id) != Fingerprint || !CandidateTokens.Contains(Id))
        { CandidateFingerprints.Add(Id, Fingerprint); CandidateTokens.Add(Id, FGuid::NewGuid().ToString(EGuidFormats::Digits)); }
        Candidate->SetStringField(TEXT("guard_token"), CandidateTokens.FindChecked(Id));
        CurrentCandidates.Add(Id); Candidates.Add(MakeShared<FJsonValueObject>(Candidate));
    };
    if (bIdle)
    {
        auto WaitArgs = MakeShared<FJsonObject>(); WaitArgs->SetNumberField(TEXT("duration_ms"), 1000);
        AddCandidate(TEXT("wait_1s"), TEXT("wait"), TEXT(""), WaitArgs, {});
        for (const auto& Pair : Objects)
        {
            const auto* Target = ResolveEntity(Pair.Key)->FindComponentByClass<UCommandTargetComponent>();
            if (!Target || !Target->bEnabled) continue;
            AddCandidate(TEXT("move:") + Pair.Key, TEXT("move_to"), Pair.Key, MakeShared<FJsonObject>(), { Pair.Key });
            // A player plate is a valid movement destination, but only the AI plate can be held for the door.
            if (CoordinatorPuzzle::Field(Pair.Value, TEXT("kind")) != TEXT("pressure_plate") || CoordinatorPuzzle::EnumValue(ResolveEntity(Pair.Key), TEXT("PlateType")) != 1) continue;
            bool Pressed;
            if (!CoordinatorPuzzle::Bool(ResolveEntity(Pair.Key), TEXT("bIsPressed"), Pressed)) continue;
            bool Passed;
            if (Objects.Contains(TEXT("door_01")) && CoordinatorPuzzle::ActorProperty(ResolveEntity(Pair.Key), TEXT("TargetDoor")) == ResolveEntity(TEXT("door_01")) && PlayerPassed(Passed) && !Passed)
            {
                auto Args = MakeShared<FJsonObject>(); Args->SetStringField(TEXT("until"), TEXT("player_passed")); Args->SetStringField(TEXT("exit_id"), TEXT("door_01"));
                AddCandidate(TEXT("hold:") + Pair.Key, TEXT("hold_plate"), Pair.Key, Args, { Pair.Key, TEXT("door_01") });
            }
        }
    }
    for (auto It = CandidateTokens.CreateIterator(); It; ++It) if (!CurrentCandidates.Contains(It.Key()))
    { CandidateFingerprints.Remove(It.Key()); It.RemoveCurrent(); }
    Observation->SetArrayField(TEXT("available_actions"), Candidates);
    return Observation;
}

FString UCoordinatorPuzzleComponent::BuildGameObservation_Implementation(const FString& ContextJson)
{
    LastContext = CoordinatorPuzzle::Parse(ContextJson);
    return CoordinatorPuzzle::Json(Observe(LastContext));
}

bool UCoordinatorPuzzleComponent::CanExecuteGameAction_Implementation(const FString& CommandJson)
{
    const auto Command = CoordinatorPuzzle::Parse(CommandJson), Current = Observe(LastContext);
    if (!Command || !Current || !Current->GetBoolField(TEXT("execution_idle"))) return false;
    const TSharedPtr<FJsonObject>* Requested;
    if (!Command->TryGetObjectField(TEXT("action"), Requested)) return false;
    for (const auto& Item : Current->GetArrayField(TEXT("available_actions")))
    {
        const auto Candidate = Item->AsObject();
        if (CoordinatorPuzzle::Field(Candidate, TEXT("candidate_id")) != CoordinatorPuzzle::Field(Command, TEXT("candidate_id")) ||
            CoordinatorPuzzle::Field(Candidate, TEXT("guard_token")) != CoordinatorPuzzle::Field(Command, TEXT("guard_token"))) continue;
        const auto Expected = CoordinatorPuzzle::Action(Candidate);
        // JSON object property order is irrelevant to the exact allowlisted action match.
        return FJsonValue::CompareEqual(FJsonValueObject(Expected), FJsonValueObject(*Requested));
    }
    return false;
}

void UCoordinatorPuzzleComponent::ExecuteGameAction_Implementation(const FString& OperationId, const FString& CommandJson)
{
    const auto Command = CoordinatorPuzzle::Parse(CommandJson);
    const auto Requested = Command->GetObjectField(TEXT("action"));
    ActiveOperation = OperationId; ActiveAction = CoordinatorPuzzle::Field(Requested, TEXT("action"));
    StartedAt = FPlatformTime::Seconds(); Deadline = StartedAt + 115; NextHeartbeat = StartedAt + 1;
    bHolding = false; bHeldThroughPassage = false; bDoorOpenedDuringHold = false; MoveRequest = FAIRequestID::InvalidRequest;
    bReportedMotion = false;
    ActiveController = Controller(); ActivePlate = ResolveEntity(CoordinatorPuzzle::Field(Requested, TEXT("target_id")));
    if (ActiveAction == TEXT("wait"))
    {
        Deadline = StartedAt + Requested->GetObjectField(TEXT("arguments"))->GetNumberField(TEXT("duration_ms")) / 1000;
        ReportGameAction(OperationId, TEXT("running"), TEXT("waiting"), TEXT(""), TEXT("")); return;
    }
    if (!ActiveController.IsValid() || !ActivePlate.IsValid()) { Finish(TEXT("failed"), TEXT("Target or controller disappeared"), TEXT("target_unavailable")); return; }
    ActivePlate->OnActorEndOverlap.AddUniqueDynamic(this, &UCoordinatorPuzzleComponent::PlateActorLeft);
    ActiveController->ReceiveMoveCompleted.AddUniqueDynamic(this, &UCoordinatorPuzzleComponent::MoveCompleted);
    auto* NPC = BoundCommands.Get();
    auto* Target = ActivePlate->FindComponentByClass<UCommandTargetComponent>();
    if (!NPC || NPC->GetOwner() != ActiveController->GetPawn()) { Finish(TEXT("failed"), TEXT("NPC executor unavailable"), TEXT("executor_unavailable")); return; }
    const auto Result = NPC->StartCoordinatedMove(Target);
    MoveRequest = Result.MoveId;
    if (Result.Code == EPathFollowingRequestResult::Failed) { Finish(TEXT("failed"), TEXT("AIController could not start a complete navigation path"), TEXT("move_request_failed")); return; }
    if (Result.Code == EPathFollowingRequestResult::AlreadyAtGoal) MoveCompleted(MoveRequest, EPathFollowingResult::Success);
}

bool UCoordinatorPuzzleComponent::PlateHeld() const
{
    bool Pressed = false;
    if (!ActivePlate.IsValid() || !ActiveController.IsValid() || !CoordinatorPuzzle::Bool(ActivePlate.Get(), TEXT("bIsPressed"), Pressed) || !Pressed) return false;
    const auto* Property = FindFProperty<FArrayProperty>(ActivePlate->GetClass(), TEXT("ActorsOnPlate"));
    const auto* Element = Property ? CastField<FObjectPropertyBase>(Property->Inner) : nullptr;
    if (!Element) return false;
    FScriptArrayHelper Array(Property, Property->ContainerPtrToValuePtr<void>(ActivePlate.Get()));
    for (int32 Index = 0; Index < Array.Num(); ++Index)
        if (Element->GetObjectPropertyValue(Array.GetRawPtr(Index)) == ActiveController->GetPawn()) return true;
    return false;
}

void UCoordinatorPuzzleComponent::MoveCompleted(FAIRequestID RequestId, EPathFollowingResult::Type Result)
{
    if (ActiveOperation.IsEmpty() || RequestId != MoveRequest) return;
    if (Result != EPathFollowingResult::Success) { Finish(TEXT("failed"), TEXT("Owned movement ended without arrival"), TEXT("move_not_completed")); return; }
    const auto* Target = ActivePlate.IsValid() ? ActivePlate->FindComponentByClass<UCommandTargetComponent>() : nullptr;
    if (!Target || (Target->bRequireOverlap && (!ActiveController.IsValid() || !ActivePlate->IsOverlappingActor(ActiveController->GetPawn()))))
    { Finish(TEXT("failed"), TEXT("NPC target requires overlap but contact was not confirmed"), TEXT("target_contact_missing")); return; }
    if (ActiveAction == TEXT("move_to")) { Finish(TEXT("completed"), TEXT("Junyoung NPC executor confirmed arrival and required contact")); return; }
    // Check contact after physics/Blueprint overlap updates, never equate arrival with holding.
    MoveRequest = FAIRequestID::InvalidRequest;
}

void UCoordinatorPuzzleComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function)
{
    Super::TickComponent(DeltaTime, TickType, Function);
    BindCommands();
    const auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner());
    if (InputContext && (!Bridge || !Bridge->IsGameConnected()))
    {
        InputContext.Reset(); PendingInput.Reset();
        Finish(TEXT("failed"), TEXT("Coordinator connection lost; owned execution stopped"), TEXT("coordinator_disconnected"));
        if (BoundCommands.IsValid()) BoundCommands->LastStatus = TEXT("조정기 연결이 끊겼습니다. 재연결 후 다시 입력하세요.");
    }
    if (ActiveOperation.IsEmpty()) return;
    const double Now = FPlatformTime::Seconds();
    if (ActiveAction == TEXT("wait"))
    {
        if (!ActiveController.IsValid() || ActiveController->GetMoveStatus() != EPathFollowingStatus::Idle)
            Finish(TEXT("failed"), TEXT("Another game behavior took control during wait"), TEXT("external_movement"));
        else if (Now >= Deadline) Finish(TEXT("completed"), TEXT("Requested wait elapsed in the live world"));
        return;
    }
    const auto* Target = ActivePlate.IsValid() ? ActivePlate->FindComponentByClass<UCommandTargetComponent>() : nullptr;
    if (!ActiveController.IsValid() || !ActivePlate.IsValid() || !CoordinatorPuzzle::InScope(GetWorld(), ActivePlate.Get()) || !Target || !Target->bEnabled)
    { Finish(TEXT("failed"), TEXT("Execution target left the disclosed puzzle scope"), TEXT("target_unavailable")); return; }
    if (Now >= Deadline) { Finish(TEXT("failed"), TEXT("Engine execution deadline elapsed"), TEXT("engine_execution_timeout")); return; }
    if (!bHolding)
    {
        const bool bInMotion = BoundCommands.IsValid() && BoundCommands->IsCoordinatedMoveInMotion(MoveRequest);
        if (bInMotion != bReportedMotion || Now >= NextHeartbeat)
        {
            bReportedMotion = bInMotion;
            ReportGameAction(ActiveOperation, TEXT("running"), bInMotion ? TEXT("moving") : TEXT(""),
                bInMotion ? TEXT("{\"confirmed\":true,\"detail\":\"Pawn moving on the owned path\"}") : TEXT(""), TEXT(""));
            NextHeartbeat = Now + 1.;
        }
    }
    if (ActiveAction != TEXT("hold_plate")) return;
    const bool bContact = PlateHeld();
    bool Passed = false;
    if (!PlayerPassed(Passed)) { Finish(TEXT("failed"), TEXT("Door-exit signal is unavailable"), TEXT("passage_unavailable")); return; }
    if (bHolding && (!bContact || ActiveController->GetMoveStatus() != EPathFollowingStatus::Idle))
    { Finish(TEXT("failed"), TEXT("Plate contact was lost or another movement took control"), TEXT("hold_interrupted")); return; }
    if (!bHolding && Passed) { Finish(TEXT("failed"), TEXT("Passage happened before confirmed holding"), TEXT("passage_before_hold")); return; }
    if (!bHolding && bContact && ActiveController->GetMoveStatus() == EPathFollowingStatus::Idle)
    {
        bHolding = true;
        ReportGameAction(ActiveOperation, TEXT("running"), TEXT("holding"), TEXT("{\"confirmed\":true,\"detail\":\"Blueprint confirms AI contact on its plate\",\"plate_held\":true}"), TEXT(""));
    }
    bool Open = false;
    if (bHolding && CoordinatorPuzzle::Bool(ResolveEntity(TEXT("door_01")), TEXT("bDoorOpen"), Open) && Open) bDoorOpenedDuringHold = true;
    if (bHolding && Passed)
    {
        if (bHeldThroughPassage) Finish(TEXT("completed"), TEXT("Door-exit overlap confirmed passage while AI held the plate after door opening"));
        else Finish(TEXT("failed"), TEXT("Exit overlap lacked confirmed door opening and continuous holding"), TEXT("passage_not_confirmed"));
        return;
    }
    if (bHolding && Now >= NextHeartbeat)
    {
        NextHeartbeat = Now + 1;
        ReportGameAction(ActiveOperation, TEXT("running"), TEXT("waiting_for_player"), TEXT("{\"confirmed\":true,\"detail\":\"Plate remains held; waiting for door-exit signal\",\"plate_held\":true}"), TEXT(""));
    }
}

void UCoordinatorPuzzleComponent::Finish(const FString& Status, const FString& Detail, const FString& Error)
{
    if (ActiveOperation.IsEmpty()) return;
    auto Result = MakeShared<FJsonObject>(); Result->SetBoolField(TEXT("confirmed"), true); Result->SetStringField(TEXT("detail"), Detail);
    if (Status == TEXT("completed") && ActiveAction == TEXT("move_to")) Result->SetBoolField(TEXT("arrived"), true);
    if (Status == TEXT("completed") && ActiveAction == TEXT("hold_plate"))
    { Result->SetBoolField(TEXT("plate_held"), true); Result->SetBoolField(TEXT("player_passed"), true); Result->SetBoolField(TEXT("held_until_passage"), true); }
    if (ActivePlate.IsValid()) ActivePlate->OnActorEndOverlap.RemoveDynamic(this, &UCoordinatorPuzzleComponent::PlateActorLeft);
    if (ActiveController.IsValid())
    {
        ActiveController->ReceiveMoveCompleted.RemoveDynamic(this, &UCoordinatorPuzzleComponent::MoveCompleted);
        // Reuse the teammate's executor cleanup, scoped to this exact request.
        if (BoundCommands.IsValid()) BoundCommands->CancelCoordinatedMove(MoveRequest);
    }
    ReportGameAction(ActiveOperation, Status, TEXT(""), CoordinatorPuzzle::Json(Result), Error);
    ActiveOperation.Empty(); ActiveAction.Empty(); ActivePlate.Reset(); ActiveController.Reset(); bHolding = false; MoveRequest = FAIRequestID::InvalidRequest;
}

void UCoordinatorPuzzleComponent::CancelGameAction_Implementation(const FString& OperationId)
{
    if (OperationId != ActiveOperation || ActiveOperation.IsEmpty()) return;
    Finish(TEXT("cancelled"), TEXT("Owned movement and hold monitoring stopped; physical plate contact is unchanged"));
}

ACoordinatorPuzzleBridge::ACoordinatorPuzzleBridge()
{
    Puzzle = CreateDefaultSubobject<UCoordinatorPuzzleComponent>(TEXT("CoordinatorPuzzle"));
    Voice->bAllowPanelToggle = true;
}

bool UCoordinatorPuzzleBridgeSubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
    const auto* World = Cast<UWorld>(Outer);
    return World && (World->WorldType == EWorldType::Game || World->WorldType == EWorldType::PIE) &&
        !IsRunningDedicatedServer() && !IsRunningCommandlet() && Super::ShouldCreateSubsystem(Outer);
}

void UCoordinatorPuzzleBridgeSubsystem::OnWorldBeginPlay(UWorld& InWorld)
{
    Super::OnWorldBeginPlay(InWorld);
    bSupportedWorld = InWorld.GetMapName().EndsWith(TEXT("LV_Kyungmin")) && InWorld.GetNetMode() != NM_DedicatedServer;
    if (bSupportedWorld && FParse::Param(FCommandLine::Get(), TEXT("GPTLiveCoordinator"))) FindOrCreateBridge();
}

AGPTLivePrintBridge* UCoordinatorPuzzleBridgeSubsystem::FindOrCreateBridge()
{
    // Reuse an authored/existing bridge. A second one would contend for the socket.
    for (TActorIterator<AGPTLivePrintBridge> It(GetWorld()); It; ++It) return *It;
    return GetWorld()->SpawnActor<ACoordinatorPuzzleBridge>();
}

void UCoordinatorPuzzleBridgeSubsystem::Tick(float DeltaTime)
{
    Super::Tick(DeltaTime);
    if (!bSupportedWorld || FParse::Param(FCommandLine::Get(), TEXT("GPTLiveNoVoice"))) return;
    APlayerController* PC = GetWorld()->GetFirstPlayerController();
    if (PC == InputController.Get() && PanelInput) return;
    ReleaseInput();
    if (!PC || !PC->IsLocalController()) return;
    InputController = PC;
    PanelInput = NewObject<UInputComponent>(PC, TEXT("CoordinatorPanelInput"));
    PanelInput->RegisterComponent();
    PanelInput->Priority = 20;
    PanelInput->BindKey(EKeys::I, IE_Pressed, this, &ThisClass::TogglePanel).bExecuteWhenPaused = true;
    PC->PushInputComponent(PanelInput);
    UE_LOG(LogTemp, Display, TEXT("Coordinator panel shortcut ready: I (LV_Kyungmin)."));
}

void UCoordinatorPuzzleBridgeSubsystem::TogglePanel()
{
    if (!bSupportedWorld) return;
    // GameAndUI normally lets text widgets consume I. Keep that protection even
    // if a controller forwards the key while an editable widget owns focus.
    if (FSlateApplication::IsInitialized())
    {
        const auto Focused = FSlateApplication::Get().GetKeyboardFocusedWidget();
        if (Focused && Focused->GetTypeAsString().Contains(TEXT("EditableText"))) return;
    }
    for (TActorIterator<AGPTLivePrintBridge> It(GetWorld()); It; ++It)
    {
        if (It->Voice)
        {
            It->Voice->bAllowPanelToggle = true;
            It->Voice->SetPanelVisible(!It->Voice->IsPanelVisible());
        }
        return;
    }
    // First I is the opt-in. Before this, the teammate's normal command route remains intact.
    if (auto* Bridge = FindOrCreateBridge(); Bridge && Bridge->Voice) Bridge->Voice->SetPanelVisible(true);
}

void UCoordinatorPuzzleBridgeSubsystem::ReleaseInput()
{
    if (PanelInput)
    {
        if (InputController.IsValid()) InputController->PopInputComponent(PanelInput);
        PanelInput->DestroyComponent();
        PanelInput = nullptr;
    }
    InputController.Reset();
}

void UCoordinatorPuzzleBridgeSubsystem::OnWorldEndPlay(UWorld& InWorld)
{
    bSupportedWorld = false;
    ReleaseInput();
    Super::OnWorldEndPlay(InWorld);
}

void UCoordinatorPuzzleBridgeSubsystem::Deinitialize()
{
    ReleaseInput();
    Super::Deinitialize();
}

TStatId UCoordinatorPuzzleBridgeSubsystem::GetStatId() const
{
    RETURN_QUICK_DECLARE_CYCLE_STAT(UCoordinatorPuzzleBridgeSubsystem, STATGROUP_Tickables);
}
