#include "CoordinatorPuzzleBridge.h"

#include "AIController.h"
#include "Dom/JsonObject.h"
#include "Engine/TriggerBox.h"
#include "EngineUtils.h"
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
using namespace CoordinatorPuzzle;

UCoordinatorPuzzleComponent::UCoordinatorPuzzleComponent()
{
    bEnabled = true;
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.TickGroup = TG_PostPhysics;
}

void UCoordinatorPuzzleComponent::BeginPlay()
{
    Super::BeginPlay();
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
}

TSharedPtr<FJsonObject> UCoordinatorPuzzleComponent::InitialScene() const
{
    if (!GetWorld() || !GetWorld()->GetMapName().EndsWith(TEXT("LV_Kyungmin"))) return nullptr;
    const auto* Exporter = GetWorld() ? GetWorld()->GetSubsystem<UInitialLevelStateExporterSubsystem>() : nullptr;
    return Exporter ? Parse(Exporter->GetInitialStateJson()) : nullptr;
}

TSharedPtr<FJsonObject> UCoordinatorPuzzleComponent::Hello() const
{
    auto Result = Super::Hello();
    const auto Scene = InitialScene();
    if (!Result || !Graph(Scene)) return nullptr;
    Result->SetObjectField(TEXT("initial_scene"), Scene);
    Result->SetArrayField(TEXT("initial_scene_puzzle_ids"), { MakeShared<FJsonValueString>(PuzzleId) });
    return Result;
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
    const auto Puzzle = Graph(InitialScene());
    if (!Puzzle) return nullptr;
    AAIController* Found = nullptr;
    for (const auto& Item : Puzzle->GetArrayField(TEXT("entities"))) if (Field(Item->AsObject(), TEXT("role")) == TEXT("agent"))
    {
        const auto* Pawn = Cast<APawn>(ResolveEntity(Field(Item->AsObject(), TEXT("id"))));
        if (!Pawn || !InScope(GetWorld(), Pawn) || Found) return nullptr;
        Found = Cast<AAIController>(Pawn->GetController());
        if (!Found) return nullptr;
    }
    return Found;
}

bool UCoordinatorPuzzleComponent::PlayerPassed(bool& bPassed) const
{
    if (!PassageTrigger.IsValid() || !InScope(GetWorld(), PassageTrigger.Get())) return false;
    bPassed = bPlayerPassed;
    return true;
}

void UCoordinatorPuzzleComponent::PlayerEnteredExit(AActor* Trigger, AActor* OtherActor)
{
    const auto* Player = GetWorld()->GetFirstPlayerController();
    if (!Player || OtherActor != Player->GetPawn() || Trigger != PassageTrigger.Get()) return;
    bool Open = false; Bool(ResolveEntity(TEXT("door_01")), TEXT("bDoorOpen"), Open);
    bPlayerPassed = true;
    bHeldThroughPassage = bHolding && PlateHeld() && InScope(GetWorld(), Trigger) && InScope(GetWorld(), ActivePlate.Get()) &&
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
    const auto Puzzle = Graph(InitialScene());
    if (!Context || !Puzzle) return nullptr;
    auto Observation = MakeShared<FJsonObject>();
    for (const TCHAR* Key : { TEXT("schema_version"), TEXT("session_id"), TEXT("map_instance_id"), TEXT("observer_id") })
    { if (!Context->HasField(Key)) return nullptr; Observation->SetField(Key, Context->Values[Key]); }
    Observation->SetNumberField(TEXT("observation_revision"), ++Revision);
    Observation->SetStringField(TEXT("observed_at"), FDateTime::UtcNow().ToIso8601());
    Observation->SetStringField(TEXT("map_id"), GetWorld()->GetMapName());
    auto Frame = MakeShared<FJsonObject>();
    Frame->SetStringField(TEXT("kind"), TEXT("world")); Frame->SetStringField(TEXT("unit"), TEXT("cm"));
    Frame->SetArrayField(TEXT("origin"), Point(FVector::ZeroVector)); Frame->SetStringField(TEXT("handedness"), TEXT("left"));
    auto Axes = MakeShared<FJsonObject>();
    Axes->SetStringField(TEXT("x"), TEXT("forward")); Axes->SetStringField(TEXT("y"), TEXT("right")); Axes->SetStringField(TEXT("z"), TEXT("up"));
    Frame->SetObjectField(TEXT("axes"), Axes); Observation->SetObjectField(TEXT("coordinate_frame"), Frame);

    TMap<FString, TSharedPtr<FJsonObject>> Objects;
    TArray<TSharedPtr<FJsonValue>> Known;
    for (const auto& Item : Puzzle->GetArrayField(TEXT("entities")))
    {
        const auto Entity = Item->AsObject(); const FString Id = Field(Entity, TEXT("id")), Role = Field(Entity, TEXT("role"));
        AActor* Actor = ResolveEntity(Id);
        if (!ValidId(Id) || !InScope(GetWorld(), Actor)) continue;
        if (Objects.Contains(Id)) continue;
        auto Object = MakeShared<FJsonObject>(), State = MakeShared<FJsonObject>();
        Object->SetStringField(TEXT("id"), Id); Object->SetStringField(TEXT("kind"), Role); Object->SetStringField(TEXT("label"), Id);
        Object->SetStringField(TEXT("visibility"), TEXT("visible")); Object->SetArrayField(TEXT("position"), Point(Actor->GetActorLocation()));
        // "visible" means presently disclosed by the authored PuzzleContextVolume, not a camera-ray claim.
        State->SetStringField(TEXT("observation_scope"), TEXT("authored_puzzle_volume"));
        bool Value;
        if (Role == TEXT("pressure_plate"))
        {
            if (Bool(Actor, TEXT("bIsPressed"), Value)) State->SetBoolField(TEXT("pressed"), Value);
            const int64 Type = EnumValue(Actor, TEXT("PlateType"));
            if (Type == 0 || Type == 1) State->SetStringField(TEXT("required_actor"), Type == 1 ? TEXT("ai") : TEXT("player"));
        }
        if (Role == TEXT("door"))
        {
            if (Bool(Actor, TEXT("bDoorOpen"), Value)) State->SetBoolField(TEXT("open"), Value);
            if (Bool(Actor, TEXT("bAIOnPlate"), Value)) State->SetBoolField(TEXT("ai_on_plate"), Value);
            if (Bool(Actor, TEXT("bPlayerOnPlate"), Value)) State->SetBoolField(TEXT("player_on_plate"), Value);
            if (Id == TEXT("door_01") && PlayerPassed(Value))
            {
                State->SetBoolField(TEXT("player_passed"), Value);
                State->SetStringField(TEXT("passage_source"), TEXT("Trigger_DoorExit.player_overlap"));
            }
        }
        if (Role == TEXT("agent"))
        {
            State->SetBoolField(TEXT("moving"), !Actor->GetVelocity().IsNearlyZero());
            const int64 AIState = EnumValue(Actor, TEXT("AIState"));
            if (AIState >= 0) State->SetNumberField(TEXT("blueprint_ai_state"), AIState);
        }
        Object->SetObjectField(TEXT("state"), State); Objects.Add(Id, Object); Known.Add(MakeShared<FJsonValueObject>(Object));
    }
    Observation->SetArrayField(TEXT("known_objects"), Known);
    AAIController* AI = Controller();
    const bool bIdle = ActiveOperation.IsEmpty() && AI && AI->GetMoveStatus() == EPathFollowingStatus::Idle && AI->GetPawn() && AI->GetPawn()->GetVelocity().IsNearlyZero();
    Observation->SetBoolField(TEXT("execution_idle"), bIdle);
    TArray<TSharedPtr<FJsonValue>> Candidates;
    TSet<FString> CurrentCandidates;
    const auto AddCandidate = [&](const FString& Id, const FString& Name, const FString& Target, const TSharedPtr<FJsonObject>& Args, const TArray<FString>& Dependencies)
    {
        auto Candidate = MakeShared<FJsonObject>();
        Candidate->SetStringField(TEXT("candidate_id"), Id); Candidate->SetStringField(TEXT("action"), Name);
        if (Target.IsEmpty()) Candidate->SetField(TEXT("target_id"), MakeShared<FJsonValueNull>()); else Candidate->SetStringField(TEXT("target_id"), Target);
        Candidate->SetObjectField(TEXT("arguments"), Args);
        TArray<TSharedPtr<FJsonValue>> Depends; FString Fingerprint = Json(Candidate);
        for (const FString& Dependency : Dependencies)
        { Depends.Add(MakeShared<FJsonValueString>(Dependency)); Fingerprint += Json(Objects.FindChecked(Dependency)); }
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
            // Only the AI plate is a supported destination. Never send the AI to a player-only plate.
            if (Field(Pair.Value, TEXT("kind")) != TEXT("pressure_plate") || EnumValue(ResolveEntity(Pair.Key), TEXT("PlateType")) != 1) continue;
            bool Pressed;
            if (!Bool(ResolveEntity(Pair.Key), TEXT("bIsPressed"), Pressed)) continue;
            AddCandidate(TEXT("move:") + Pair.Key, TEXT("move_to"), Pair.Key, MakeShared<FJsonObject>(), { Pair.Key });
            bool Passed;
            if (Objects.Contains(TEXT("door_01")) && ActorProperty(ResolveEntity(Pair.Key), TEXT("TargetDoor")) == ResolveEntity(TEXT("door_01")) && PlayerPassed(Passed) && !Passed)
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
    LastContext = Parse(ContextJson);
    return Json(Observe(LastContext));
}

bool UCoordinatorPuzzleComponent::CanExecuteGameAction_Implementation(const FString& CommandJson)
{
    const auto Command = Parse(CommandJson), Current = Observe(LastContext);
    if (!Command || !Current || !Current->GetBoolField(TEXT("execution_idle"))) return false;
    const TSharedPtr<FJsonObject>* Requested;
    if (!Command->TryGetObjectField(TEXT("action"), Requested)) return false;
    for (const auto& Item : Current->GetArrayField(TEXT("available_actions")))
    {
        const auto Candidate = Item->AsObject();
        if (Field(Candidate, TEXT("candidate_id")) != Field(Command, TEXT("candidate_id")) ||
            Field(Candidate, TEXT("guard_token")) != Field(Command, TEXT("guard_token"))) continue;
        const auto Expected = Action(Candidate);
        // JSON object property order is irrelevant to the exact allowlisted action match.
        return FJsonValue::CompareEqual(FJsonValueObject(Expected), FJsonValueObject(*Requested));
    }
    return false;
}

void UCoordinatorPuzzleComponent::ExecuteGameAction_Implementation(const FString& OperationId, const FString& CommandJson)
{
    const auto Command = Parse(CommandJson);
    const auto Requested = Command->GetObjectField(TEXT("action"));
    ActiveOperation = OperationId; ActiveAction = Field(Requested, TEXT("action"));
    StartedAt = FPlatformTime::Seconds(); Deadline = StartedAt + 115; NextHeartbeat = StartedAt + 1;
    bHolding = false; bHeldThroughPassage = false; bDoorOpenedDuringHold = false; MoveRequest = FAIRequestID::InvalidRequest;
    ActiveController = Controller(); ActivePlate = ResolveEntity(Field(Requested, TEXT("target_id")));
    if (ActiveAction == TEXT("wait"))
    {
        Deadline = StartedAt + Requested->GetObjectField(TEXT("arguments"))->GetNumberField(TEXT("duration_ms")) / 1000;
        ReportGameAction(OperationId, TEXT("running"), TEXT("waiting"), TEXT(""), TEXT("")); return;
    }
    if (!ActiveController.IsValid() || !ActivePlate.IsValid()) { Finish(TEXT("failed"), TEXT("Target or controller disappeared"), TEXT("target_unavailable")); return; }
    ActivePlate->OnActorEndOverlap.AddUniqueDynamic(this, &UCoordinatorPuzzleComponent::PlateActorLeft);
    ActiveController->ReceiveMoveCompleted.AddUniqueDynamic(this, &UCoordinatorPuzzleComponent::MoveCompleted);
    FAIMoveRequest Request(ActivePlate->GetActorLocation());
    Request.SetAcceptanceRadius(5); Request.SetReachTestIncludesAgentRadius(false); Request.SetReachTestIncludesGoalRadius(false);
    Request.SetAllowPartialPath(false); Request.SetUsePathfinding(true); Request.SetProjectGoalLocation(true);
    const auto Result = ActiveController->MoveTo(Request);
    MoveRequest = Result.MoveId;
    if (Result.Code == EPathFollowingRequestResult::Failed) { Finish(TEXT("failed"), TEXT("AIController could not start a complete navigation path"), TEXT("move_request_failed")); return; }
    ReportGameAction(OperationId, TEXT("running"), TEXT("moving"), TEXT(""), TEXT(""));
    if (Result.Code == EPathFollowingRequestResult::AlreadyAtGoal) MoveCompleted(MoveRequest, EPathFollowingResult::Success);
}

bool UCoordinatorPuzzleComponent::PlateHeld() const
{
    bool Pressed = false;
    if (!ActivePlate.IsValid() || !ActiveController.IsValid() || !Bool(ActivePlate.Get(), TEXT("bIsPressed"), Pressed) || !Pressed) return false;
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
    if (ActiveAction == TEXT("move_to")) { Finish(TEXT("completed"), TEXT("AIController confirmed arrival")); return; }
    // Check contact after physics/Blueprint overlap updates, never equate arrival with holding.
    MoveRequest = FAIRequestID::InvalidRequest;
}

void UCoordinatorPuzzleComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function)
{
    Super::TickComponent(DeltaTime, TickType, Function);
    if (ActiveOperation.IsEmpty()) return;
    const double Now = FPlatformTime::Seconds();
    if (ActiveAction == TEXT("wait"))
    {
        if (!ActiveController.IsValid() || ActiveController->GetMoveStatus() != EPathFollowingStatus::Idle)
            Finish(TEXT("failed"), TEXT("Another game behavior took control during wait"), TEXT("external_movement"));
        else if (Now >= Deadline) Finish(TEXT("completed"), TEXT("Requested wait elapsed in the live world"));
        return;
    }
    if (!ActiveController.IsValid() || !ActivePlate.IsValid() || !InScope(GetWorld(), ActivePlate.Get()))
    { Finish(TEXT("failed"), TEXT("Execution target left the disclosed puzzle scope"), TEXT("target_unavailable")); return; }
    if (Now >= Deadline) { Finish(TEXT("failed"), TEXT("Engine execution deadline elapsed"), TEXT("engine_execution_timeout")); return; }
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
    if (bHolding && Bool(ResolveEntity(TEXT("door_01")), TEXT("bDoorOpen"), Open) && Open) bDoorOpenedDuringHold = true;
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
        // Never leave an owned move running after a terminal result, or abort a Blueprint's replacement request.
        auto* Following = ActiveController->GetPathFollowingComponent();
        if (Following && MoveRequest.IsValid() && Following->GetCurrentRequestId() == MoveRequest &&
            ActiveController->GetMoveStatus() != EPathFollowingStatus::Idle)
        {
            Following->AbortMove(*this, FPathFollowingResultFlags::ForcedScript, MoveRequest);
            if (auto* Character = Cast<ACharacter>(ActiveController->GetPawn())) Character->GetCharacterMovement()->StopMovementImmediately();
        }
    }
    ReportGameAction(ActiveOperation, Status, TEXT(""), Json(Result), Error);
    ActiveOperation.Empty(); ActiveAction.Empty(); ActivePlate.Reset(); ActiveController.Reset(); bHolding = false; MoveRequest = FAIRequestID::InvalidRequest;
}

void UCoordinatorPuzzleComponent::CancelGameAction_Implementation(const FString& OperationId)
{
    if (OperationId != ActiveOperation || ActiveOperation.IsEmpty()) return;
    Finish(TEXT("cancelled"), TEXT("Owned movement and hold monitoring stopped; physical plate contact is unchanged"));
}

ACoordinatorPuzzleBridge::ACoordinatorPuzzleBridge()
{ Puzzle = CreateDefaultSubobject<UCoordinatorPuzzleComponent>(TEXT("CoordinatorPuzzle")); }

bool UCoordinatorPuzzleBridgeSubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
    const auto* World = Cast<UWorld>(Outer);
    return World && (World->WorldType == EWorldType::Game || World->WorldType == EWorldType::PIE) &&
        FParse::Param(FCommandLine::Get(), TEXT("GPTLiveCoordinator")) && Super::ShouldCreateSubsystem(Outer);
}

void UCoordinatorPuzzleBridgeSubsystem::OnWorldBeginPlay(UWorld& InWorld)
{
    Super::OnWorldBeginPlay(InWorld);
    if (!InWorld.GetMapName().EndsWith(TEXT("LV_Kyungmin"))) return;
    // A second bridge would contend for the same local socket; do not create one over an authored bridge.
    for (TActorIterator<AGPTLivePrintBridge> It(&InWorld); It; ++It) return;
    InWorld.SpawnActor<ACoordinatorPuzzleBridge>();
}
