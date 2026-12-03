#include "PuzzleLabAIBridge.h"
#include "PuzzleDebugStage.h"
#include "RainbowPuzzleMechanism.h"
#include "RainbowCoopDoorComponent.h"
#include "PuzzleContextVolume.h"
#include "Components/BoxComponent.h"
#include "Components/StaticMeshComponent.h"
#include "NavigationSystem.h"
#include "NavigationPath.h"
#include "NavMesh/NavMeshPath.h"
#include "NavMesh/RecastNavMesh.h"
#include "UObject/UnrealType.h"
#include "PlayerLocationSharingVolume.h"

#include "AIController.h"
#include "CommandTargetComponent.h"
#include "NPCCommandComponent.h"
#include "GPTLiveVoiceComponent.h"
#include "TVHeadComponent.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleConditionComponent.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationPolicy.h"
#include "PuzzleObservationMetadata.h"
#include "PuzzleAgentMemoryComponent.h"
#include "SpatialObservation.h"
#include "ProceduralCoop.h"
#include "Dom/JsonObject.h"
#include "EngineUtils.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "Misc/DateTime.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

DEFINE_LOG_CATEGORY_STATIC(LogTest1016Route, Log, All);

namespace PuzzleLabAI
{
    constexpr float ApproachDistance = 120.f;
    constexpr float InteractionDistance = 220.f;
    FString Field(const TSharedPtr<FJsonObject>& O, const TCHAR* Key)
    { FString S; if (O) O->TryGetStringField(Key, S); return S; }
    TSharedPtr<FJsonObject> Parse(const FString& S)
    { TSharedPtr<FJsonObject> O; FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(S), O); return O; }
    FString Json(const TSharedPtr<FJsonObject>& O)
    {
        FString S;
        if (O) FJsonSerializer::Serialize(O.ToSharedRef(), TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&S));
        return S;
    }
    FString ShortText(const FString& S, int32 Limit)
    {
        int32 Count = FMath::Min(S.Len(), Limit);
        if (Count > 0 && S[Count - 1] >= 0xd800 && S[Count - 1] <= 0xdbff) --Count;
        return S.Left(Count);
    }
    bool ValidId(const FString& S)
    {
        if (S.IsEmpty() || S.Len() > 100) return false;
        for (TCHAR C : S) if (C > 127 || !(FChar::IsAlnum(C) || C == '_' || C == '-' || C == '.' || C == ':')) return false;
        return true;
    }
    TArray<TSharedPtr<FJsonValue>> Point(const FVector& V)
    { return { MakeShared<FJsonValueNumber>(V.X), MakeShared<FJsonValueNumber>(V.Y), MakeShared<FJsonValueNumber>(V.Z) }; }
    TSharedPtr<FJsonObject> Action(const TSharedPtr<FJsonObject>& C)
    {
        auto O = MakeShared<FJsonObject>();
        for (const TCHAR* Key : { TEXT("action"), TEXT("target_id"), TEXT("arguments") }) O->SetField(Key, C->Values[Key]);
        return O;
    }
    UPuzzleDeviceComponent* Device(AActor* Actor)
    {
        TArray<UPuzzleDeviceComponent*> Devices;
        if (IsValid(Actor)) Actor->GetComponents(Devices);
        return Devices.Num() == 1 ? Devices[0] : nullptr;
    }
    bool AllowsAI(const AActor* Actor)
    {
        if (!IsValid(Actor)) return false;
        const auto Metadata = PuzzleObservationMetadata::Read(*Actor);
        // Untagged legacy devices retain their existing behavior. Explicit restrictions fail closed.
        return Metadata.InteractionActor != TEXT("player") && Metadata.InteractionActor != TEXT("none") &&
            !Metadata.Issues.Contains(TEXT("invalid_interaction_actor")) &&
            !Metadata.Issues.Contains(TEXT("conflicting_interaction_actors"));
    }
}
// Keep helpers qualified: Unreal unity builds can combine this file with other bridges.

UPuzzleLabAIComponent::UPuzzleLabAIComponent()
{
    bEnabled = true;
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.TickGroup = TG_PostPhysics;
}

APuzzleLabAIBridge::APuzzleLabAIBridge()
{
    TVHead = CreateDefaultSubobject<UTVHeadComponent>(TEXT("TVHead"));
    PuzzleAI = CreateDefaultSubobject<UPuzzleLabAIComponent>(TEXT("PuzzleLabAI"));
    // Placed bridge shows the existing panel on Play. Unlike the old map it needs no I-key subsystem.
    Voice->bAllowPanelToggle = false;
}

void APuzzleLabAIBridge::BeginPlay()
{
    Super::BeginPlay();
    if (Voice) Voice->SetPreVoiceSetupWidget(MakePuzzleDebugStagePanel(this));
    if(bUseTVHead && TVHead)TVHead->InitializeHead(Cast<ACharacter>(Companion),Voice);
    TVHeadCompanion = Companion; bTVHeadEnabled = bUseTVHead;
}
void APuzzleLabAIBridge::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    // Procedural maps assign Companion after SpawnActor has already called BeginPlay.
    if (TVHeadCompanion.Get() != Companion || bTVHeadEnabled != bUseTVHead)
    {
        TVHead->InitializeHead(bUseTVHead ? Cast<ACharacter>(Companion) : nullptr, Voice);
        TVHeadCompanion = Companion; bTVHeadEnabled = bUseTVHead;
    }
}

APawn* UPuzzleLabAIComponent::Companion() const
{
    const auto* Bridge = Cast<APuzzleLabAIBridge>(GetOwner());
    return Bridge && IsValid(Bridge->Companion) && Bridge->Companion->GetWorld() == GetWorld()
        ? Bridge->Companion.Get() : nullptr;
}
AAIController* UPuzzleLabAIComponent::Controller() const
{ return Companion() ? Cast<AAIController>(Companion()->GetController()) : nullptr; }
APawn* UPuzzleLabAIComponent::PlayerPawn() const
{
    const auto* PC = GetWorld() ? GetWorld()->GetFirstPlayerController() : nullptr;
    APawn* Pawn = PC ? PC->GetPawn().Get() : nullptr;
    return IsValid(Pawn) && Pawn != Companion() && Pawn->GetWorld() == GetWorld() &&
        Pawn->IsPlayerControlled() && !Pawn->IsHidden() &&
        APlayerLocationSharingVolume::AllowsSharing(Companion(), Pawn) ? Pawn : nullptr;
}
UNPCCommandComponent* UPuzzleLabAIComponent::Commands() const
{ return Companion() ? Companion()->FindComponentByClass<UNPCCommandComponent>() : nullptr; }
UPuzzleAgentMemoryComponent* UPuzzleLabAIComponent::AgentMemory() const
{ return Companion() ? Companion()->FindComponentByClass<UPuzzleAgentMemoryComponent>() : nullptr; }

void UPuzzleLabAIComponent::BeginPlay()
{
    Super::BeginPlay();
    BindCommands();
}
void UPuzzleLabAIComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    // Do not start a new release path while the world is tearing down. The map
    // instance ends; unresolved physical release must never be reported as success.
    if (!ActiveOperation.IsEmpty()) Finish(TEXT("failed"),TEXT("Map ended; movement stopped, release is not inferred"),TEXT("map_ended"));
    Super::EndPlay(Reason); // Base cancels active operations while their ledger still exists.
    if (BoundCommands.IsValid() && BoundCommands->CommandInterceptor.IsBoundToObject(this))
        BoundCommands->CommandInterceptor.Unbind();
}
void UPuzzleLabAIComponent::BindCommands()
{
    if (Companion())
    {
        auto* Memory = AgentMemory();
        if (!Memory)
        {
            Memory = NewObject<UPuzzleAgentMemoryComponent>(Companion());
            Companion()->AddInstanceComponent(Memory); Memory->RegisterComponent();
        }
        Memory->InitializeObservation();
    }
    auto* NPC = Commands();
    if (BoundCommands.Get() == NPC && NPC && NPC->CommandInterceptor.IsBoundToObject(this)) return;
    if (BoundCommands.IsValid() && BoundCommands->CommandInterceptor.IsBoundToObject(this))
        BoundCommands->CommandInterceptor.Unbind();
    BoundCommands.Reset();
    if (!NPC || NPC->CommandInterceptor.IsBound()) return;
    BoundCommands = NPC;
    if (NPC->Model) NPC->Model->CancelRequest();
    NPC->CommandInterceptor.BindUObject(this, &ThisClass::RouteCommand);
    NPC->LastStatus = TEXT("Puzzle Lab AI 연결 대기 · Tab 텍스트 명령 / 음성 패널");
}
TSharedPtr<FJsonObject> UPuzzleLabAIComponent::Hello() const
{
    auto O = Super::Hello();
    if (!O) return nullptr;
    if (const auto* NPC = Commands())
        if (const auto* Model = NPC->GetOwner()->FindComponentByClass<ULLMActionComponent>())
        {
            auto Settings = MakeShared<FJsonObject>();
            Settings->SetStringField(TEXT("protocol"), TEXT("chat_completions"));
            Settings->SetStringField(TEXT("url"), Model->ServerUrl);
            Settings->SetStringField(TEXT("model"), Model->ModelId);
            O->SetObjectField(TEXT("action_model"), Settings);
        }
    // Deliberately no InitialGameState authored relationship graph.
    return O;
}

bool UPuzzleLabAIComponent::RouteCommand(const FString& Text, AActor* Target)
{
    auto* NPC = BoundCommands.Get();
    const auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner());
    const FString Command = Text.TrimStartAndEnd();
    const bool bStop = !Target && (Command == TEXT("멈춰") || Command == TEXT("정지") || Command.Equals(TEXT("stop"), ESearchCase::IgnoreCase));
    if (!NPC) return !bStop;
    if (!InputContext || !Bridge || !Bridge->IsGameConnected())
    { NPC->LastStatus = TEXT("조정기 연결 후 다시 입력하세요."); return !bStop; }
    // Old numeric-1 shortcuts have a map-specific target. Do not silently redirect them.
    if (Target) { NPC->LastStatus = TEXT("Puzzle Lab에서는 Tab 또는 음성으로 장치 이름을 지정하세요."); return true; }
    if (Command.IsEmpty() || Command.Len() > 4000) return true;
    auto Message = MakeShared<FJsonObject>();
    for (const TCHAR* Key : { TEXT("schema_version"), TEXT("session_id"), TEXT("map_instance_id"), TEXT("observer_id") })
        Message->SetField(Key, InputContext->Values[Key]);
    PendingInput = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);
    Message->SetStringField(TEXT("type"), TEXT("game.input.request"));
    Message->SetStringField(TEXT("command_id"), PendingInput);
    Message->SetStringField(TEXT("kind"), bStop ? TEXT("cancel") : TEXT("submit"));
    if (bStop && NPC->IsStoppingForStageRespawn()) Message->SetStringField(TEXT("cancel_reason"), TEXT("stage_respawn"));
    Message->SetStringField(TEXT("text"), Command);
    NPC->LastStatus = TEXT("조정기에 요청 전달 중");
    Send(Message);
    return !bStop || !ActiveOperation.IsEmpty();
}

void UPuzzleLabAIComponent::HandleMessage(const TSharedPtr<FJsonObject>& Message)
{
    if (PuzzleLabAI::Field(Message, TEXT("type")) != TEXT("game.coordinator.status")) { Super::HandleMessage(Message); return; }
    const auto Own = Super::Hello(); double Version = 0;
    if (!Own || !Message->TryGetNumberField(TEXT("schema_version"), Version) || Version != 1 ||
        PuzzleLabAI::Field(Message, TEXT("map_instance_id")) != PuzzleLabAI::Field(Own, TEXT("map_instance_id")) ||
        PuzzleLabAI::Field(Message, TEXT("observer_id")) != ObserverId || !PuzzleLabAI::ValidId(PuzzleLabAI::Field(Message, TEXT("session_id")))) return;
    if (!InputContext || PuzzleLabAI::Field(InputContext, TEXT("session_id")) != PuzzleLabAI::Field(Message, TEXT("session_id"))) PendingInput.Reset();
    InputContext = Message;
    bool bClosed = false; Message->TryGetBoolField(TEXT("closed"), bClosed);
    if (bClosed) { InputContext.Reset(); PendingInput.Reset(); }
    BindCommands();
    if (auto* NPC = BoundCommands.Get(); NPC && (PendingInput.IsEmpty() || PendingInput == PuzzleLabAI::Field(Message, TEXT("command_id"))))
    {
        const FString Question = PuzzleLabAI::Field(Message, TEXT("question")), Error = PuzzleLabAI::Field(Message, TEXT("error"));
        NPC->LastStatus = !Question.IsEmpty() ? PuzzleLabAI::ShortText(Question, 300) : TEXT("Puzzle Lab: ") + PuzzleLabAI::Field(Message, TEXT("state"));
        if (!Error.IsEmpty()) NPC->LastStatus += TEXT(" · ") + PuzzleLabAI::ShortText(Error, 100);
    }
}

AActor* UPuzzleLabAIComponent::Resolve(const FString& Id) const
{
    // Only the current player pawn bypasses volume membership. No nearby actors are disclosed.
    if (auto* Player = PlayerPawn(); Player && Id == PuzzleObservationPolicy::AutomaticId(*Player, TEXT("entity-"))) return Player;
    const auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>();
    auto* Actor = Observer ? Observer->ResolveObservedActor(Id) : nullptr;
    return AgentMemory() && AgentMemory()->CanCurrentlyObserve(Actor) ? Actor : nullptr;
}

bool UPuzzleLabAIComponent::ActiveTargetValid() const
{
    if (const auto* Memory = AgentMemory(); Memory && Memory->GetRespawnEpoch() != ActiveRespawnEpoch) return false;
    if (bCrossingPassage)
    {
        // The destination is across the observation boundary. Keep only this
        // owned door and recheck its real state while the pawn crosses.
        const AActor* Door = ActiveTarget.Get();
        const auto* Open = Door ? FindFProperty<FBoolProperty>(Door->GetClass(), TEXT("bDoorOpen")) : nullptr;
        return Open && Open->GetPropertyValue_InContainer(Door) && !Door->IsHidden()
            && FVector::DistSquared(TargetAtDispatch, Door->GetActorLocation()) <= FMath::Square(10.f);
    }
    if (!ActiveTarget.IsValid() || Resolve(ActiveEntityId) != ActiveTarget.Get() || ActiveTarget->IsHidden()) return false;
    if (bPlayerLocationMove) return ActiveAction == TEXT("move_to") && ActiveTarget.Get() == PlayerPawn();
    return FVector::DistSquared(TargetAtDispatch, ActiveTarget->GetActorLocation()) <= FMath::Square(10.f);
}

bool UPuzzleLabAIComponent::IsTest1016() const
{
    return GetWorld()->GetMapName().EndsWith(TEXT("LV_Test1016"));
}

FVector UPuzzleLabAIComponent::ApproachDestination(AActor* Target) const
{
    FVector Point = Target->GetActorLocation();
    const auto* Device = PuzzleLabAI::Device(Target);
    if (!Device || Device->Mode != EPuzzleDeviceMode::Hold)
    {
        FVector TowardPawn = (Companion()->GetActorLocation() - Point).GetSafeNormal2D();
        Point += (TowardPawn.IsNearlyZero() ? FVector::ForwardVector : TowardPawn) * PuzzleLabAI::ApproachDistance;
    }
    return Point;
}

bool UPuzzleLabAIComponent::FindInteractionApproach(AActor* Target, FVector& Destination, FString* Failure) const
{
    if (Failure) Failure->Reset();
    auto* Pawn = Companion();
    auto* Nav = FNavigationSystem::GetCurrent<UNavigationSystemV1>(GetWorld());
    if (!IsValid(Target) || !Pawn || !Nav)
    {
        if (Failure) *Failure = TEXT("route_projection_failed");
        return false;
    }
    const FVector Center = Target->GetActorLocation();
    FVector TowardPawn = (Pawn->GetActorLocation() - Center).GetSafeNormal2D();
    if (TowardPawn.IsNearlyZero()) TowardPawn = FVector::ForwardVector;
    const float Radius = Pawn->GetSimpleCollisionRadius(), HalfHeight = Pawn->GetSimpleCollisionHalfHeight();
    FCollisionQueryParams Params(SCENE_QUERY_STAT(PuzzleLabApproachClearance), false, Pawn);
    TArray<FVector, TInlineAllocator<16>> Tried;
    FString FirstFailure;
    // Keep the ordinary approach first. Search both sides and a second radius
    // only when it fails; no target names, room coordinates or collision edits.
    for (float Distance : {PuzzleLabAI::ApproachDistance, 180.f})
    {
        for (float Angle : {0.f, 45.f, -45.f, 90.f, -90.f, 135.f, -135.f, 180.f})
        {
            const FVector Requested = Center + Distance * TowardPawn.RotateAngleAxis(Angle, FVector::UpVector);
            FNavLocation Goal;
            FString Reason;
            if (!Nav->ProjectPointToNavigation(Requested, Goal, FVector(40,40,200))) Reason = TEXT("route_projection_failed");
            else
            {
                if (Tried.ContainsByPredicate([&](const FVector& P) { return P.Equals(Goal.Location, 5.f); })) continue;
                Tried.Add(Goal.Location);
                const FVector Body = Goal.Location + FVector(0,0,HalfHeight);
                if (!CanReachInteractionFrom(Target, Body)) Reason = TEXT("route_interaction_unreachable");
                else if (GetWorld()->OverlapBlockingTestByChannel(Body, FQuat::Identity, ECC_Pawn,
                    FCollisionShape::MakeCapsule(Radius, HalfHeight), Params)) Reason = TEXT("route_destination_blocked");
                else if (HasWalkableRoute(Goal.Location, &Reason))
                {
                    // The executor receives this validated nav point, not the
                    // unprojected offset that could land across a wall or gap.
                    Destination = Goal.Location;
                    return true;
                }
            }
            if (FirstFailure.IsEmpty()) FirstFailure = Reason;
        }
    }
    if (Failure) *Failure = FirstFailure.IsEmpty() ? TEXT("route_no_interaction_approach") : FirstFailure;
    return false;
}

bool UPuzzleLabAIComponent::OpenPassageDestination(AActor* Door, FVector& Destination) const
{
    const auto* Pair = Door->FindComponentByClass<URainbowCoopDoorComponent>();
    const auto* Open = FindFProperty<FBoolProperty>(Door->GetClass(), TEXT("bDoorOpen"));
    if (!Open || !Open->GetPropertyValue_InContainer(Door)) return false;
    const FVector Center = Door->GetActorLocation();
    FVector Out = ObservedDoorExits.FindRef(Door);
    if (Pair && IsValid(Pair->PlayerLever) && IsValid(Pair->AILever))
    {
        const FVector Entrance = (Pair->PlayerLever->GetActorLocation() + Pair->AILever->GetActorLocation()) * 0.5;
        Out = (Center - Entrance).GetSafeNormal2D();
    }
    if (Out.IsNearlyZero() || FVector::DotProduct(Companion()->GetActorLocation() - Center, Out) > 100.f) return false;
    const ACharacter* Pawn = Cast<ACharacter>(Companion());
    if (!Pawn || !Pawn->GetCharacterMovement()) return false;
    // A few exits lead through a long shared hallway. Use the first authored
    // room entrance beyond the threshold, without reading its puzzle state.
    double NearestEntry = TNumericLimits<double>::Max();
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It)
    {
        const UBoxComponent* Box = It->bUseSeparateObserverBounds ? It->ObserverBounds.Get() : It->Bounds.Get();
        if (!It->bAutomaticObservation || !Box || FVector::DotProduct(Box->GetComponentLocation()-Center,Out)<=0) continue;
        const FTransform Transform = Box->GetComponentTransform();
        const FBox LocalBox(-Box->GetUnscaledBoxExtent(), Box->GetUnscaledBoxExtent());
        const FVector From = Transform.InverseTransformPosition(Center);
        if (LocalBox.IsInsideOrOn(From)) { NearestEntry = 0; break; }
        const double Length = FVector::Dist(Center, Box->GetComponentLocation()) + Box->Bounds.SphereRadius;
        FVector Hit, Normal;
        float Time = 0;
        if (FMath::LineExtentBoxIntersection(LocalBox,From,Transform.InverseTransformPosition(Center+Length*Out),
            FVector::ZeroVector,Hit,Normal,Time)) NearestEntry = FMath::Min(NearestEntry, Length*Time);
    }
    const double Distance = NearestEntry==TNumericLimits<double>::Max() ? 520. : FMath::Max(520.,NearestEntry+350.);
    const FVector Exit = Center + Distance * Out;
    const FVector Lateral = FVector::CrossProduct(FVector::UpVector, Out);
    const double Radius = Pawn->GetSimpleCollisionRadius();
    FCollisionQueryParams Params(SCENE_QUERY_STAT(Test1016PassageFloor), false, Companion());
    Params.AddIgnoredActor(PlayerPawn());
    // The centre of the authored connector can be the bevel of a floor tile.
    // Pick an actual landing under the capsule, on the exit side of the door.
    for (const FVector& Offset : {FVector::ZeroVector, Radius*Lateral, -Radius*Lateral, Radius*Out, -Radius*Out})
    {
        const FVector Sample = Exit + Offset;
        FHitResult Floor;
        if (GetWorld()->LineTraceSingleByChannel(Floor, Sample+FVector(0,0,200), Sample-FVector(0,0,1200), ECC_Pawn, Params)
            && Pawn->GetCharacterMovement()->IsWalkable(Floor) && HasWalkableRoute(Floor.ImpactPoint))
        {
            Destination = Floor.ImpactPoint;
            return true;
        }
    }
    return false;
}

bool UPuzzleLabAIComponent::HasWalkableRoute(const FVector& Destination, FString* Failure) const
{
    if (Failure) Failure->Reset();
    auto Reject = [Failure](const TCHAR* Code) { if (Failure) *Failure = Code; return false; };
    auto* Pawn = Companion();
    auto* Nav = FNavigationSystem::GetCurrent<UNavigationSystemV1>(GetWorld());
    FNavLocation Goal;
    if (!Pawn || !Nav || !Nav->ProjectPointToNavigation(Destination, Goal, FVector(40,40,200)))
    {
        UE_LOG(LogTest1016Route, Verbose, TEXT("No projection at %s"), *Destination.ToString()); return Reject(TEXT("route_projection_failed"));
    }
    const FVector Start = Pawn->GetNavAgentLocation();
    if (FVector::DistSquared(Start, Goal.Location) <= FMath::Square(12.f)) return true;
    auto* Path = UNavigationSystemV1::FindPathToLocationSynchronously(Pawn, Start, Goal.Location, Pawn);
    if (!Path || !Path->IsValid() || Path->IsPartial())
    {
        UE_LOG(LogTest1016Route, Verbose, TEXT("No complete path %s -> %s"),*Start.ToString(),*Goal.Location.ToString()); return Reject(TEXT("route_path_incomplete"));
    }
    // A baked nav polygon can span a retracted bridge. Check current floor
    // collision along the actual polyline, including bends and the destination.
    FCollisionQueryParams Params(SCENE_QUERY_STAT(Test1016RouteFloor), false, Pawn);
    Params.AddIgnoredActor(PlayerPawn());
    const float FootRadius = FMath::Clamp(Pawn->GetSimpleCollisionRadius() * 0.8f, 10.f, 40.f);
    TArray<TPair<FTransform, FVector>> RunningHazards;
    for (TActorIterator<ARainbowPuzzleMechanism> It(GetWorld()); It; ++It)
        if (It->bHazardRunning && IsValid(It->SafetyVolume) && AgentMemory() && AgentMemory()->CanCurrentlyObserve(*It))
        {
            const FTransform Shape = It->SafetyVolume->GetComponentTransform();
            const FVector Scale = Shape.GetScale3D().GetAbs();
            if (Scale.GetMin() > SMALL_NUMBER)
                RunningHazards.Emplace(Shape, It->SafetyVolume->GetUnscaledBoxExtent() +
                    FVector(Pawn->GetSimpleCollisionRadius(), Pawn->GetSimpleCollisionRadius(), Pawn->GetSimpleCollisionHalfHeight()) / Scale);
        }
    const auto HasSupport = [&](const FVector& P)
    {
        const FVector Body = P + FVector(0, 0, Pawn->GetSimpleCollisionHalfHeight());
        for (const auto& Hazard : RunningHazards)
            if (FBox(-Hazard.Value, Hazard.Value).IsInsideOrOn(Hazard.Key.InverseTransformPosition(Body)))
            {
                UE_LOG(LogTest1016Route, Verbose, TEXT("Route crosses observed running hazard at %s"), *P.ToString());
                return Reject(TEXT("route_running_hazard"));
            }
        // Recast already validated slope and step height. The extra query is
        // for an absent floor. A walkable stair mesh can present a steep bevel
        // to a centre ray while supporting the actual capsule on either side.
        for (const FVector& Offset : {FVector::ZeroVector, FVector(FootRadius,0,0), FVector(-FootRadius,0,0),
                                      FVector(0,FootRadius,0), FVector(0,-FootRadius,0)})
        {
            FHitResult Floor;
            if (GetWorld()->LineTraceSingleByChannel(Floor,P+Offset+FVector(0,0,55),P+Offset-FVector(0,0,85),ECC_Pawn,Params)
                && Floor.ImpactNormal.Z > 0.1f) return true;
        }
        return Reject(TEXT("route_floor_missing"));
    };
    // A string-pulled path keeps turning points, not the elevation changes
    // between them. Sample the surface of the polygons this path traverses.
    const auto NativePath = Path->GetPath();
    const auto* Corridor = NativePath.IsValid() ? NativePath->CastPath<FNavMeshPath>() : nullptr;
    const auto* Mesh = Corridor ? Cast<ARecastNavMesh>(NativePath->GetNavigationDataUsed()) : nullptr;
    int32 PolyIndex = 0;
    for (int32 I = 1; I < Path->PathPoints.Num(); ++I)
    {
        const FVector A = Path->PathPoints[I-1], B = Path->PathPoints[I];
        const int32 Samples = FMath::Max(1, FMath::CeilToInt(FVector::Dist2D(A,B) / 70.f));
        for (int32 J = 1; J <= Samples; ++J)
        {
            FVector P = FMath::Lerp(A,B,double(J)/Samples);
            if (Mesh)
            {
                for (int32 K = PolyIndex; K < Corridor->PathCorridor.Num(); ++K)
                {
                    FVector Surface;
                    if (Mesh->GetClosestPointOnPoly(Corridor->PathCorridor[K], P, Surface)
                        && FVector::DistSquared2D(P, Surface) < 1.)
                    {
                        P.Z = Surface.Z;
                        PolyIndex = K;
                        break;
                    }
                }
            }
            if (!HasSupport(P))
            {
                UE_LOG(LogTest1016Route, Verbose, TEXT("Unsupported path %s -> %s at %s"),
                    *Start.ToString(), *Goal.Location.ToString(), *P.ToString());
                return false;
            }
        }
    }
    return true;
}

TSharedPtr<FJsonObject> UPuzzleLabAIComponent::Observe(const TSharedPtr<FJsonObject>& Context)
{
    auto Reject = [this](const TCHAR* Error) -> TSharedPtr<FJsonObject>
    {
        if (LastBridgeError != Error) UE_LOG(LogTemp, Warning, TEXT("PuzzleLabAI: %s"), Error);
        LastBridgeError = Error; Fingerprints.Reset(); Tokens.Reset(); return nullptr;
    };
    BindCommands();
    if (!Context || !Controller() || !BoundCommands.IsValid() || !BoundCommands->CommandInterceptor.IsBoundToObject(this))
        return Reject(TEXT("companion_controller_or_command_component_missing"));
    int32 Bridges = 0;
    for (TActorIterator<AGPTLivePrintBridge> It(GetWorld()); It; ++It) ++Bridges;
    if (Bridges != 1) return Reject(TEXT("place_exactly_one_live_bridge"));
    auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>();
    if (!Observer || !Observer->IsRecording()) return Reject(TEXT("automatic_volume_not_recording"));
    auto* Memory = AgentMemory();
    if (!Memory) return Reject(TEXT("agent_memory_missing"));
    Memory->RefreshObservation();
    const auto Snapshot = Memory->GetView();
    bool bValid = false;
    const TSharedPtr<FJsonObject>* Entities = nullptr;
    if (!Snapshot || !Snapshot->TryGetBoolField(TEXT("sample_valid"), bValid) || !bValid ||
        !Snapshot->TryGetObjectField(TEXT("entities"), Entities)) return Reject(TEXT("invalid_observation_sample"));
    auto O = MakeShared<FJsonObject>();
    for (const TCHAR* Key : { TEXT("schema_version"), TEXT("session_id"), TEXT("map_instance_id"), TEXT("observer_id") })
    { if (!Context->HasField(Key)) return Reject(TEXT("invalid_context")); O->SetField(Key, Context->Values[Key]); }
    O->SetNumberField(TEXT("observation_revision"), ++Revision);
    O->SetStringField(TEXT("observed_at"), FDateTime::UtcNow().ToIso8601());
    // ASCII ID independent of translated map labels / PIE prefix.
    O->SetStringField(TEXT("map_id"), TEXT("puzzle_lab"));
    auto Frame = MakeShared<FJsonObject>(), Axes = MakeShared<FJsonObject>();
    Frame->SetStringField(TEXT("kind"), TEXT("world")); Frame->SetStringField(TEXT("unit"), TEXT("cm"));
    Frame->SetArrayField(TEXT("origin"), PuzzleLabAI::Point(FVector::ZeroVector)); Frame->SetStringField(TEXT("handedness"), TEXT("left"));
    Axes->SetStringField(TEXT("x"), TEXT("forward")); Axes->SetStringField(TEXT("y"), TEXT("right")); Axes->SetStringField(TEXT("z"), TEXT("up"));
    Frame->SetObjectField(TEXT("axes"), Axes); O->SetObjectField(TEXT("coordinate_frame"), Frame);
    TMap<FString, TSharedPtr<FJsonObject>> Objects;
    TArray<TSharedPtr<FJsonValue>> Known, Candidates;
    auto* PlayerTarget = PlayerPawn();
    const FString PlayerId = PlayerTarget ? PuzzleObservationPolicy::AutomaticId(*PlayerTarget, TEXT("entity-")) : FString();
    // UE 5.8 JSON keys use TSharedString, not FString. Copy explicitly before sorting.
    TArray<FString> Keys;
    Keys.Reserve((*Entities)->Values.Num());
    for (const auto& Pair : (*Entities)->Values) Keys.Emplace(*Pair.Key);
    Keys.Sort();
    for (const FString& Id : Keys)
    {
        if (Id == PlayerId) continue; // Publish one minimal player record, independent of room membership.
        const auto Entity = (*Entities)->GetObjectField(Id);
        AActor* Actor = Resolve(Id);
        if (!IsValid(Actor) || Actor == GetOwner() || Actor->IsHidden() ||
            PuzzleLabAI::Field(Entity, TEXT("collection_mode")) != TEXT("automatic")) continue;
        // Full evidence remains in CurrentState/Observations. The action input excludes decorative world geometry.
        auto* D = PuzzleLabAI::Device(Actor);
        if (!Entity->GetBoolField(TEXT("ai_relevant"))) continue;
        if (!PuzzleLabAI::ValidId(Id)) return Reject(TEXT("invalid_automatic_entity_id"));
        auto Object = MakeShared<FJsonObject>(), State = MakeShared<FJsonObject>();
        Object->SetStringField(TEXT("id"), Id);
        Object->SetStringField(TEXT("kind"), Actor == Companion() ? TEXT("agent") : Actor->IsA<APawn>() ? TEXT("character") :
            D ? (D->Mode == EPuzzleDeviceMode::Hold ? TEXT("pressure_plate") : TEXT("interactable")) : TEXT("observed_object"));
        Object->SetStringField(TEXT("label"), PuzzleLabAI::ShortText(Actor->GetActorNameOrLabel(), 100));
        Object->SetStringField(TEXT("visibility"), TEXT("visible"));
        const auto& SampledPoint = Entity->GetArrayField(TEXT("position"));
        const FVector ObservedPosition(SampledPoint[0]->AsNumber(), SampledPoint[1]->AsNumber(), SampledPoint[2]->AsNumber());
        Object->SetArrayField(TEXT("position"), SampledPoint);
        State->SetStringField(TEXT("observation_scope"), TEXT("volume_disclosed_not_camera_visibility"));
        State->SetStringField(TEXT("observation_session"), PuzzleLabAI::Field(Snapshot, TEXT("session_id")));
        State->SetStringField(TEXT("last_seen_scope"), PuzzleLabAI::ShortText(Entity->GetStringField(TEXT("puzzle_id")), 300));
        if (Entity->HasField(TEXT("lift_route"))) State->SetStringField(TEXT("lift_route"), Entity->GetStringField(TEXT("lift_route")));
        const auto Metadata = Entity->GetObjectField(TEXT("public_metadata"));
        for (const TCHAR* Key : { TEXT("color"), TEXT("kind"), TEXT("interaction_actor") })
            State->SetStringField(Key, Metadata->GetStringField(Key));
        // Reserve state slots for provenance and metadata.
        const auto Raw = Entity->GetObjectField(TEXT("state"));
        TArray<FString> Properties;
        Properties.Reserve(Raw->Values.Num());
        for (const auto& Pair : Raw->Values) Properties.Emplace(*Pair.Key);
        Properties.Sort();
        int32 Retained = 0, Omitted = 0;
        for (const FString& Key : Properties)
        {
            if (!Key.StartsWith(TEXT("property.")) && !Key.Contains(TEXT(".property."))) continue;
            const FString Value = PuzzleLabAI::Field(Raw, *Key);
            if (Retained >= 20 || Key.Len() > 160 || Value.Len() > 300 || Value.IsEmpty()) { ++Omitted; continue; }
            State->SetStringField(Key, Value); ++Retained;
        }
        State->SetNumberField(TEXT("omitted_state_fields"), Omitted);
        if (D) State->SetBoolField(TEXT("device_active"), D->bDeviceActive);
        if (const auto* Lift = Cast<ARainbowPuzzleMechanism>(Actor); Lift && Lift->MechanismMesh &&
            PuzzleLabAI::Field(State,TEXT("kind")) == TEXT("platform"))
        {
            State->SetBoolField(TEXT("ai_aboard"), Companion() && Companion()->GetMovementBaseObject() == Lift->MechanismMesh.Get());
            if (PlayerTarget && Memory->CanCurrentlyObserve(PlayerTarget))
                State->SetBoolField(TEXT("player_aboard"), PlayerTarget->GetMovementBaseObject() == Lift->MechanismMesh.Get());
        }
        if (IsTest1016() && PuzzleLabAI::Field(State,TEXT("kind")) == TEXT("lever"))
        {
            const bool InReach = CanReachInteraction(Actor);
            FString Failure;
            FVector Approach;
            const bool Walkable = InReach || (D && D->Mode != EPuzzleDeviceMode::Hold
                ? FindInteractionApproach(Actor, Approach, &Failure) : HasWalkableRoute(ApproachDestination(Actor), &Failure));
            State->SetStringField(TEXT("approach_route"), InReach ? TEXT("in_reach") : Walkable ? TEXT("walkable") : TEXT("blocked"));
            if (!Walkable) State->SetStringField(TEXT("route_reason"), Failure);
        }
        if (IsTest1016() && PuzzleLabAI::Field(State,TEXT("kind")) == TEXT("door"))
        {
            if (const auto* Open = FindFProperty<FBoolProperty>(Actor->GetClass(), TEXT("bDoorOpen")))
            {
                const bool IsOpen = Open->GetPropertyValue_InContainer(Actor);
                // Test1016 double-door panels span local X. Record the observed
                // entrance side before opening, including rotated instances.
                const FVector Across = Actor->GetActorRightVector().GetSafeNormal2D();
                const double Side = FVector::DotProduct(Companion()->GetActorLocation() - Actor->GetActorLocation(), Across);
                if (!IsOpen && !ObservedDoorExits.Contains(Actor) && FMath::Abs(Side)>100.f)
                    ObservedDoorExits.Add(Actor, Side>0 ? -Across : Across);
                FVector Exit;
                State->SetStringField(TEXT("property.bDoorOpen"), IsOpen ? TEXT("True") : TEXT("False"));
                State->SetBoolField(TEXT("passage_walkable"), IsOpen && OpenPassageDestination(Actor,Exit));
            }
        }
        Object->SetObjectField(TEXT("state"), State);
        if (auto* Player = GetWorld()->GetFirstPlayerController(); Player && Memory->CanCurrentlyObserve(Player->GetPawn()))
        {
            FVector Eye; FRotator Rotation; Player->GetPlayerViewPoint(Eye, Rotation);
            const FVector Offset = ObservedPosition - Eye;
            auto View = MakeShared<FJsonObject>();
            View->SetNumberField(TEXT("player_distance_m"), FVector::Dist(Player->GetPawn()->GetActorLocation(), ObservedPosition) / 100.);
            View->SetNumberField(TEXT("player_right_m"), FVector::DotProduct(FRotationMatrix(Rotation).GetUnitAxis(EAxis::Y), Offset) / 100.);
            View->SetNumberField(TEXT("player_forward_m"), FVector::DotProduct(Rotation.Vector(), Offset) / 100.);
            Object->SetObjectField(TEXT("view_context"), View);
        }
        Objects.Add(Id, Object); Known.Add(MakeShared<FJsonValueObject>(Object));
    }
    if (PlayerTarget)
    {
        auto Object = MakeShared<FJsonObject>(), State = MakeShared<FJsonObject>();
        Object->SetStringField(TEXT("id"), PlayerId);
        Object->SetStringField(TEXT("kind"), TEXT("character"));
        Object->SetStringField(TEXT("label"), PuzzleLabAI::ShortText(PlayerTarget->GetActorNameOrLabel(), 100));
        // 'visible' means currently disclosed in v1; provenance below explicitly excludes room/camera visibility.
        Object->SetStringField(TEXT("visibility"), TEXT("visible"));
        Object->SetArrayField(TEXT("position"), PuzzleLabAI::Point(PlayerTarget->GetActorLocation()));
        State->SetStringField(TEXT("role"), TEXT("player"));
        State->SetStringField(TEXT("observation_scope"), TEXT("player_location_exception"));
        State->SetStringField(TEXT("movement_mode"), TEXT("recheck_on_arrival"));
        Object->SetObjectField(TEXT("state"), State);
        Objects.Add(PlayerId, Object); Known.Add(MakeShared<FJsonValueObject>(Object)); Keys.AddUnique(PlayerId);
    }
    if (Known.Num() > 60) return Reject(TEXT("too_many_action_observation_objects"));
    // Remembered objects use immutable last-seen snapshots and never generate candidates.
    const auto Remembered = Snapshot->GetObjectField(TEXT("remembered_entities"));
    TArray<FString> RememberedKeys;
    for (const auto& Pair : Remembered->Values) RememberedKeys.Emplace(*Pair.Key);
    RememberedKeys.Sort([&](const FString& A, const FString& B)
    {
        const double TA = Remembered->GetObjectField(A)->GetNumberField(TEXT("last_seen_game_time"));
        const double TB = Remembered->GetObjectField(B)->GetNumberField(TEXT("last_seen_game_time"));
        return TA == TB ? A < B : TA > TB;
    });
    int32 OmittedMemories = 0;
    for (const FString& Id : RememberedKeys)
    {
        if (Id == PlayerId) continue; // Never duplicate the live player with a last-seen record.
        const auto Entity = Remembered->GetObjectField(Id);
        if (!Entity->GetBoolField(TEXT("ai_relevant"))) continue;
        if (Known.Num() >= 70) { ++OmittedMemories; continue; }
        auto Object = MakeShared<FJsonObject>(), State = MakeShared<FJsonObject>();
        Object->SetStringField(TEXT("id"), Id);
        Object->SetStringField(TEXT("kind"), Entity->GetStringField(TEXT("model_kind")));
        Object->SetStringField(TEXT("label"), PuzzleLabAI::ShortText(Entity->GetStringField(TEXT("name")), 100));
        Object->SetStringField(TEXT("visibility"), TEXT("remembered"));
        Object->SetArrayField(TEXT("position"), Entity->GetArrayField(TEXT("position")));
        State->SetStringField(TEXT("observation_scope"), TEXT("last_seen_not_current_state"));
        State->SetStringField(TEXT("observation_session"), Snapshot->GetStringField(TEXT("session_id")));
        State->SetStringField(TEXT("last_seen_scope"), PuzzleLabAI::ShortText(Entity->GetStringField(TEXT("puzzle_id")), 300));
        State->SetNumberField(TEXT("last_seen_game_time"), Entity->GetNumberField(TEXT("last_seen_game_time")));
        if (Entity->HasField(TEXT("lift_route"))) State->SetStringField(TEXT("lift_route"), Entity->GetStringField(TEXT("lift_route")));
        const auto Metadata = Entity->GetObjectField(TEXT("public_metadata"));
        for (const TCHAR* Key : { TEXT("color"), TEXT("kind"), TEXT("interaction_actor") }) State->SetStringField(Key, Metadata->GetStringField(Key));
        if (Entity->HasField(TEXT("device_active"))) State->SetBoolField(TEXT("device_active"), Entity->GetBoolField(TEXT("device_active")));
        int32 Retained = 0;
        for (const auto& Pair : Entity->GetObjectField(TEXT("state"))->Values)
        {
            const FString Key(*Pair.Key), Value = Pair.Value->AsString();
            if (Retained < 20 && Key.Len() <= 160 && Value.Len() <= 300 && !Value.IsEmpty() &&
                (Key.StartsWith(TEXT("property.")) || Key.Contains(TEXT(".property."))))
            { State->SetStringField(Key, Value); ++Retained; }
        }
        Object->SetObjectField(TEXT("state"), State); Known.Add(MakeShared<FJsonValueObject>(Object));
    }
    auto AgentContext = Memory->GetModelContext();
    AgentContext->SetBoolField(TEXT("shared_object_session"), true);
    TArray<TSharedPtr<FJsonValue>> PastRoutes;
    for (const FString& Id : RememberedKeys)
    {
        const auto Entity = Remembered->GetObjectField(Id);
        if (!Entity->HasField(TEXT("lift_route"))) continue;
        auto Note = MakeShared<FJsonObject>();
        Note->SetStringField(TEXT("id"), Id);
        Note->SetStringField(TEXT("label"), PuzzleLabAI::ShortText(Entity->GetStringField(TEXT("name")), 100));
        Note->SetStringField(TEXT("scope"), PuzzleLabAI::ShortText(Entity->GetStringField(TEXT("puzzle_id")), 200));
        Note->SetStringField(TEXT("route"), Entity->GetStringField(TEXT("lift_route")));
        PastRoutes.Add(MakeShared<FJsonValueObject>(Note));
        if (PastRoutes.Num() == 8) break;
    }
    if (!PastRoutes.IsEmpty()) AgentContext->SetArrayField(TEXT("past_lift_routes"), PastRoutes);
    AgentContext->SetNumberField(TEXT("omitted_remembered_objects"), OmittedMemories);
    O->SetObjectField(TEXT("agent_context"), AgentContext);
    // Self pose is proprioception; human heading retains the existing disclosure gate.
    // These facts are outside object state/fingerprints and never retarget actions.
    TArray<TSharedPtr<FJsonValue>> Subjects;
    Subjects.Add(MakeShared<FJsonValueObject>(SpatialObservation::Subject(*Companion(),AgentContext->GetStringField(TEXT("agent_id")),false,true)));
    if(PlayerTarget) Subjects.Add(MakeShared<FJsonValueObject>(SpatialObservation::Subject(*PlayerTarget,PlayerId,true,Memory->CanCurrentlyObserve(PlayerTarget))));
    O->SetArrayField(TEXT("spatial_subjects"),Subjects);
    O->SetArrayField(TEXT("known_objects"), Known);
    const bool bIdle = ActiveOperation.IsEmpty() && Controller()->GetMoveStatus() == EPathFollowingStatus::Idle && Companion()->GetVelocity().IsNearlyZero();
    O->SetBoolField(TEXT("execution_idle"), bIdle);
    TSet<FString> Current;
    auto Add = [&](const FString& Name, const FString& Id, const FString& Destination = FString(), const FString& Party = FString())
    {
        auto C = MakeShared<FJsonObject>(), Args = MakeShared<FJsonObject>();
        FString CandidateId = Name + TEXT(":") + (Id.IsEmpty() ? TEXT("1s") : Id);
        if (!Destination.IsEmpty())
        {
            CandidateId += TEXT(":") + Destination + TEXT(":") + Party;
            Args->SetStringField(TEXT("destination"), Destination); Args->SetStringField(TEXT("party"), Party);
        }
        C->SetStringField(TEXT("candidate_id"), CandidateId); C->SetStringField(TEXT("action"), Name);
        if (Id.IsEmpty()) { C->SetField(TEXT("target_id"), MakeShared<FJsonValueNull>()); Args->SetNumberField(TEXT("duration_ms"), 1000); }
        else C->SetStringField(TEXT("target_id"), Id);
        if (Name == TEXT("hold_plate")) Args->SetStringField(TEXT("until"), TEXT("cancelled"));
        C->SetObjectField(TEXT("arguments"), Args);
        TArray<TSharedPtr<FJsonValue>> Depends;
        const bool bPlayerMove = PlayerTarget && Id == PlayerId && Name == TEXT("move_to");
        FString Fingerprint = PuzzleLabAI::Json(C) + PuzzleLabAI::Field(Snapshot, TEXT("session_id")) +
            FString::Printf(TEXT(":respawn:%d"), Memory->GetRespawnEpoch()) +
            (bPlayerMove ? FString::Printf(TEXT(":player:%u"), PlayerTarget->GetUniqueID()) :
                FString::Printf(TEXT(":scope:%d"), static_cast<int32>(Snapshot->GetNumberField(TEXT("scope_revision")))));
        if (!Id.IsEmpty())
        {
            Depends.Add(MakeShared<FJsonValueString>(Id));
            if (Name == TEXT("ride_lift"))
            {
                // The local boarding check runs again at dispatch. Cabin
                // motion alone cannot change the selected observed dock.
                Fingerprint += Resolve(Id)->GetActorTransform().ToString() + Objects[Id]->GetObjectField(TEXT("state"))->GetStringField(TEXT("lift_route"));
            }
            else
            {
                auto ExecutionObject = MakeShared<FJsonObject>(); ExecutionObject->Values = Objects[Id]->Values;
                if (bPlayerMove) ExecutionObject->RemoveField(TEXT("position"));
                ExecutionObject->RemoveField(TEXT("view_context")); Fingerprint += PuzzleLabAI::Json(ExecutionObject);
            }
        }
        C->SetArrayField(TEXT("depends_on"), Depends);
        if (Fingerprints.FindRef(CandidateId) != Fingerprint || !Tokens.Contains(CandidateId))
        { Fingerprints.Add(CandidateId, Fingerprint); Tokens.Add(CandidateId, FGuid::NewGuid().ToString(EGuidFormats::Digits)); }
        C->SetStringField(TEXT("guard_token"), Tokens[CandidateId]); Current.Add(CandidateId);
        Candidates.Add(MakeShared<FJsonValueObject>(C));
    };
    if (bIdle)
    {
        Add(TEXT("wait"), TEXT(""));
        for (const FString& Id : Keys) if (Objects.Contains(Id))
        {
            if (PlayerTarget && Id == PlayerId)
            {
                FString Failure;
                const bool Walkable = !IsTest1016() || HasWalkableRoute(ApproachDestination(PlayerTarget), &Failure);
                const auto PlayerState = Objects[Id]->GetObjectField(TEXT("state"));
                if (IsTest1016()) PlayerState->SetStringField(TEXT("approach_route"), Walkable ? TEXT("walkable") : TEXT("blocked"));
                if (Walkable) Add(TEXT("move_to"), Id);
                else PlayerState->SetStringField(TEXT("route_reason"), Failure);
                continue;
            }
            auto* Actor = Resolve(Id); auto* D = PuzzleLabAI::Device(Actor);
            const auto CurrentState = Objects[Id]->GetObjectField(TEXT("state"));
            bool Passage = false;
            if (CurrentState->TryGetBoolField(TEXT("passage_walkable"), Passage))
            {
                if (Passage) Add(TEXT("move_to"), Id);
                continue;
            }
            if (PuzzleLabAI::Field(CurrentState, TEXT("approach_route")) == TEXT("blocked")) continue;
            if (auto* Lift = Cast<ARainbowPuzzleMechanism>(Actor))
            {
                for (bool bUpper : {false, true})
                    if (CanBoardLift(Lift, Id, bUpper))
                        for (const TCHAR* Party : {TEXT("solo"), TEXT("together")})
                            Add(TEXT("ride_lift"), Id, bUpper ? TEXT("upper") : TEXT("lower"), Party);
                if (Lift->EffectColor == ERainbowPuzzleColor::Purple)
                {
                    FString Failure;
                    const bool CanBoard = CanStandOnLift(Lift, &Failure);
                    CurrentState->SetStringField(TEXT("movement_goal"), TEXT("stand_on_platform"));
                    CurrentState->SetBoolField(TEXT("ai_aboard"), Companion() && Companion()->GetMovementBaseObject() == Lift->MechanismMesh.Get());
                    CurrentState->SetStringField(TEXT("approach_route"), CanBoard ? TEXT("walkable") : TEXT("blocked"));
                    if (CanBoard) Add(TEXT("move_to"), Id);
                    else CurrentState->SetStringField(TEXT("route_reason"), Failure);
                    continue;
                }
            }
            if (Actor && PuzzleObservationMetadata::Read(*Actor).bNavigationTarget) { Add(TEXT("move_to"), Id); continue; }
            const auto* Pawn = Cast<APawn>(Actor);
            if (Actor == Companion() || (!D && !(Pawn && Pawn->IsPlayerControlled()))) continue;
            // A Hold device's destination is its trigger center: even a plain
            // move physically occupies it. Publish one entry action so the
            // model cannot omit the real-contact check by choosing move_to.
            FVector Approach;
            const bool bInteractionApproach = IsTest1016() && PuzzleObservationMetadata::Read(*Actor).Kind == TEXT("lever");
            if ((!D || D->Mode != EPuzzleDeviceMode::Hold) && (PuzzleLabAI::Field(CurrentState, TEXT("approach_route")) != TEXT("in_reach")
                || (bInteractionApproach ? FindInteractionApproach(Actor, Approach) : HasWalkableRoute(ApproachDestination(Actor))))) Add(TEXT("move_to"), Id);
            if (D && PuzzleLabAI::AllowsAI(Actor)) Add(D->Mode == EPuzzleDeviceMode::Hold ?
                (Actor->IsA<AProceduralCoopDevice>() ? TEXT("hold_plate") : TEXT("occupy_plate")) : TEXT("interact"), Id);
        }
    }
    for (auto It = Tokens.CreateIterator(); It; ++It) if (!Current.Contains(It.Key()))
    { Fingerprints.Remove(It.Key()); It.RemoveCurrent(); }
    if (Candidates.Num() > 100) return Reject(TEXT("too_many_action_candidates"));
    O->SetArrayField(TEXT("available_actions"), Candidates);
    // Node's default observation limit is 32 KiB (the complete model input has
    // a separate 64 KiB limit). Count UTF-8 bytes, including Korean labels.
    auto FitsTransport = [&]()
    {
        const FString Encoded = PuzzleLabAI::Json(O); FTCHARToUTF8 Bytes(*Encoded);
        return Encoded.Len() <= 30000 && Bytes.Length() <= 30000;
    };
    while (!FitsTransport() && !Known.IsEmpty() && Known.Last()->AsObject()->GetStringField(TEXT("visibility")) == TEXT("remembered"))
    {
        Known.Pop(); ++OmittedMemories;
        AgentContext->SetNumberField(TEXT("omitted_remembered_objects"), OmittedMemories);
        O->SetArrayField(TEXT("known_objects"), Known);
    }
    auto Experiences = AgentContext->GetArrayField(TEXT("recent_experiences"));
    while (!FitsTransport() && !Experiences.IsEmpty())
    {
        Experiences.RemoveAt(0);
        AgentContext->SetArrayField(TEXT("recent_experiences"), Experiences);
        AgentContext->SetNumberField(TEXT("omitted_experiences"), AgentContext->GetNumberField(TEXT("experience_sequence")) - Experiences.Num());
    }
    auto Episodes = AgentContext->GetArrayField(TEXT("related_episodes"));
    while (!FitsTransport() && !Episodes.IsEmpty())
    {
        Episodes.Pop(); // Lowest relevance first; keep the retrieval's ranking stable.
        AgentContext->SetArrayField(TEXT("related_episodes"), Episodes);
        AgentContext->SetNumberField(TEXT("omitted_episodes"), AgentContext->GetNumberField(TEXT("omitted_episodes")) + 1);
    }
    if (!FitsTransport())
    {
        // The session is already present in agent_context. Keep every current
        // object, capability and guard, including devices on opposite sides of a door.
        for (const auto& Value : Known)
        {
            const auto State = Value->AsObject()->GetObjectField(TEXT("state"));
            State->RemoveField(TEXT("observation_session"));
            if (State->HasField(TEXT("device_active")) && State->HasField(TEXT("component.Device.property.bDeviceActive")))
            {
                State->RemoveField(TEXT("component.Device.property.bDeviceActive"));
                State->SetNumberField(TEXT("omitted_state_fields"), State->GetNumberField(TEXT("omitted_state_fields")) + 1);
            }
        }
    }
    if (!FitsTransport())
    {
        for (const auto& Value : Known)
        {
            const auto State = Value->AsObject()->GetObjectField(TEXT("state"));
            // Only the normal per-volume default is implicit. Keep player exceptions and remembered provenance.
            if (PuzzleLabAI::Field(State, TEXT("observation_scope")) == TEXT("volume_disclosed_not_camera_visibility"))
                State->RemoveField(TEXT("observation_scope"));
        }
    }
    if (!FitsTransport() && PlayerTarget && Memory->CanCurrentlyObserve(PlayerTarget))
    {
        // Both the camera origin/heading and every measured object position
        // remain in this packet. Live and Terra reconstruct relative bearings.
        for (const auto& Value : Known) Value->AsObject()->RemoveField(TEXT("view_context"));
    }
    while (!FitsTransport() && !PastRoutes.IsEmpty())
    {
        PastRoutes.Pop();
        AgentContext->SetArrayField(TEXT("past_lift_routes"), PastRoutes);
    }
    if (!FitsTransport()) return Reject(TEXT("action_observation_too_large"));
    LastBridgeError.Reset();
    return O;
}

FString UPuzzleLabAIComponent::BuildGameObservation_Implementation(const FString& ContextJson)
{ LastContext = PuzzleLabAI::Parse(ContextJson); return PuzzleLabAI::Json(Observe(LastContext)); }

bool UPuzzleLabAIComponent::CanExecuteGameAction_Implementation(const FString& CommandJson)
{
    const auto Command = PuzzleLabAI::Parse(CommandJson), O = Observe(LastContext);
    if (!Command || !O || !O->GetBoolField(TEXT("execution_idle"))) return false;
    const TSharedPtr<FJsonObject>* Requested = nullptr;
    if (!Command->TryGetObjectField(TEXT("action"), Requested)) return false;
    for (const auto& V : O->GetArrayField(TEXT("available_actions")))
    {
        const auto C = V->AsObject();
        if (PuzzleLabAI::Field(C, TEXT("candidate_id")) == PuzzleLabAI::Field(Command, TEXT("candidate_id")) && PuzzleLabAI::Field(C, TEXT("guard_token")) == PuzzleLabAI::Field(Command, TEXT("guard_token")))
            return FJsonValue::CompareEqual(FJsonValueObject(PuzzleLabAI::Action(C)), FJsonValueObject(*Requested));
    }
    return false;
}

void UPuzzleLabAIComponent::ExecuteGameAction_Implementation(const FString& OperationId, const FString& CommandJson)
{
    const auto C = PuzzleLabAI::Parse(CommandJson), A = C ? C->GetObjectField(TEXT("action")) : nullptr;
    ActiveOperation = OperationId;
    if (const auto* Memory = AgentMemory()) ActiveRespawnEpoch = Memory->GetRespawnEpoch();
    if (!A) { Finish(TEXT("failed"), TEXT("Invalid action"), TEXT("invalid_action")); return; }
    ActiveAction = PuzzleLabAI::Field(A, TEXT("action")); ActiveEntityId = PuzzleLabAI::Field(A, TEXT("target_id"));
    ActivePawn = Companion(); ActiveController = Controller(); ActiveTarget = Resolve(ActiveEntityId);
    bCrossingPassage = IsTest1016() && ActiveAction == TEXT("move_to") && ActiveTarget.IsValid()
        && PuzzleObservationMetadata::Read(*ActiveTarget.Get()).Kind == TEXT("door")
        && FindFProperty<FBoolProperty>(ActiveTarget->GetClass(),TEXT("bDoorOpen"));
    bPlayerLocationMove = ActiveAction == TEXT("move_to") && ActiveTarget.IsValid() && ActiveTarget.Get() == PlayerPawn();
    const auto* LiftTarget = Cast<ARainbowPuzzleMechanism>(ActiveTarget.Get());
    bBoardLiftOnly = ActiveAction == TEXT("move_to") && LiftTarget && LiftTarget->EffectColor == ERainbowPuzzleColor::Purple;
    MoveRequest = FAIRequestID::InvalidRequest; bAwaitingContact = false;
    bReportedMotion = false;
    bPersistentHold = ActiveAction == TEXT("hold_plate") && A->GetObjectField(TEXT("arguments"))->GetStringField(TEXT("until")) == TEXT("cancelled") && ActiveTarget.IsValid() && ActiveTarget->IsA<AProceduralCoopDevice>();
    bHolding = bReleasing = false;
    Deadline = FPlatformTime::Seconds() + 60; NextHeartbeat = FPlatformTime::Seconds() + 1;
    if (ActiveAction == TEXT("ride_lift") || bBoardLiftOnly)
    {
        const auto Args = A->GetObjectField(TEXT("arguments"));
        bRideUpper = bBoardLiftOnly ? LiftTarget->bAtStart : PuzzleLabAI::Field(Args, TEXT("destination")) == TEXT("upper");
        bRideTogether = !bBoardLiftOnly && PuzzleLabAI::Field(Args, TEXT("party")) == TEXT("together");
        bRideBoarded = bRidePairBoarded = bRideAtDestination = bRideHumanAtDestination = false;
        RidePartner = PlayerPawn(); LiftExit.Reset(); LastRidePhase.Reset(); RideContactLostAt = 0;
        bBoardingJumpUsed = false; BoardingProgressAt = FPlatformTime::Seconds();
        BoardingProgressPosition = ActivePawn.IsValid() ? ActivePawn->GetActorLocation() : FVector::ZeroVector;
        if (!(bBoardLiftOnly ? CanStandOnLift(LiftTarget) : CanBoardLift(LiftTarget, ActiveEntityId, bRideUpper)))
        { Finish(TEXT("failed"), TEXT("No local boarding point for this observed stop"), TEXT("lift_unavailable")); return; }
        TargetAtDispatch = ActiveTarget->GetActorLocation();
        TickLiftRide(FPlatformTime::Seconds()); return;
    }
    if (ActiveAction == TEXT("wait"))
    {
        Deadline = FPlatformTime::Seconds() + A->GetObjectField(TEXT("arguments"))->GetNumberField(TEXT("duration_ms")) / 1000.;
        ReportGameAction(OperationId, TEXT("running"), TEXT("waiting"), TEXT(""), TEXT("")); return;
    }
    if (!ActiveController.IsValid() || !ActiveTarget.IsValid() || !BoundCommands.IsValid())
    { Finish(TEXT("failed"), TEXT("Executor or target unavailable"), TEXT("target_unavailable")); return; }
    TargetAtDispatch = ActiveTarget->GetActorLocation();
    FVector Destination = TargetAtDispatch;
    auto* D = PuzzleLabAI::Device(ActiveTarget.Get());
    bDeviceActiveAtDispatch = D && D->bDeviceActive;
    DeviceModeAtDispatch = D ? static_cast<int32>(D->Mode) : -1;
    if (ActiveAction == TEXT("interact") && D && D->Mode != EPuzzleDeviceMode::Hold && CanReachInteraction(ActiveTarget.Get()))
    {
        UE_LOG(LogTemp, Display, TEXT("PuzzleLabAI: interact within reach; no approach move"));
        // Arrived rechecks observation, permission, device state and reach,
        // then invokes the device exactly once. Occupancy still requires contact.
        Arrived(); return;
    }
    Destination = ApproachDestination(ActiveTarget.Get());
    if (bCrossingPassage && !OpenPassageDestination(ActiveTarget.Get(), Destination))
    {
        Finish(TEXT("failed"), TEXT("Open passage has no supported route"), TEXT("passage_unavailable")); return;
    }
    FString RouteFailure;
    const bool bInteractionApproach = IsTest1016() && D && D->Mode != EPuzzleDeviceMode::Hold &&
        PuzzleObservationMetadata::Read(*ActiveTarget.Get()).Kind == TEXT("lever");
    if (IsTest1016() && !(bInteractionApproach ? FindInteractionApproach(ActiveTarget.Get(), Destination, &RouteFailure)
        : HasWalkableRoute(Destination, &RouteFailure)))
    {
        UE_LOG(LogTest1016Route, Display, TEXT("Rejected operation=%s reason=%s start=%s destination=%s"),
            *ActiveOperation, *RouteFailure, *ActivePawn->GetActorLocation().ToString(), *Destination.ToString());
        Finish(TEXT("failed"), RouteFailure, TEXT("route_unavailable")); return;
    }
    MoveTarget = NewObject<UCommandTargetComponent>(ActiveTarget.Get(), NAME_None, RF_Transient);
    // Component construction can add it to OwnedComponents. Keep it out of observation/RefreshTargets.
    ActiveTarget->RemoveOwnedComponent(MoveTarget);
    MoveTarget->DisplayName = ActiveTarget->GetActorNameOrLabel();
    MoveTarget->LocalApproachOffset = ActiveTarget->GetActorTransform().InverseTransformPosition(Destination);
    MoveTarget->AcceptanceRadius = 5.f; MoveTarget->bRequireOverlap = false;
    UE_LOG(LogTemp, Display, TEXT("PuzzleLabAI move: operation=%s action=%s pawn=%s target=%s destination=%s player_move=%d"),
        *ActiveOperation, *ActiveAction, *ActivePawn->GetActorLocation().ToString(),
        *ActiveTarget->GetActorLocation().ToString(), *Destination.ToString(), bPlayerLocationMove);
    ActiveController->ReceiveMoveCompleted.AddUniqueDynamic(this, &ThisClass::MoveCompleted);
    const auto Result = BoundCommands->StartCoordinatedMove(MoveTarget);
    MoveRequest = Result.MoveId;
    if (Result.Code == EPathFollowingRequestResult::Failed)
    { Finish(TEXT("failed"), TEXT("Approach failed: ") + BoundCommands->LastMoveFailure, TEXT("move_request_failed")); return; }
    if (Result.Code == EPathFollowingRequestResult::AlreadyAtGoal) { Arrived(); return; }
    // The bridge already acknowledged the command. Tick reports actual pawn motion.
}

void UPuzzleLabAIComponent::MoveCompleted(FAIRequestID RequestId, EPathFollowingResult::Type Result)
{
    if (ActiveOperation.IsEmpty() || !MoveRequest.IsValid() || RequestId != MoveRequest) return;
    if (bReleasing)
    {
        if (Result != EPathFollowingResult::Success) Finish(TEXT("failed"), TEXT("Safe release movement failed; contact may remain"), TEXT("release_failed"));
        return; // Tick checks real contact after physics, never path completion alone.
    }
    if (Result != EPathFollowingResult::Success)
    { Finish(TEXT("failed"), TEXT("Movement interrupted or blocked"), TEXT("movement_failed")); return; }
    Arrived();
}

bool UPuzzleLabAIComponent::CanReachInteraction(AActor* Target) const
{
    auto* Pawn = Companion();
    return Pawn && CanReachInteractionFrom(Target, Pawn->GetActorLocation());
}

bool UPuzzleLabAIComponent::CanReachInteractionFrom(AActor* Target, const FVector& PawnLocation) const
{
    auto* Pawn = Companion();
    if (!IsValid(Target) || !Pawn) return false;
    const FVector Delta = Target->GetActorLocation() - PawnLocation;
    if (Delta.Size2D() > PuzzleLabAI::InteractionDistance || FMath::Abs(Delta.Z) > 180.f) return false;
    FVector Eye; FRotator Rotation; Pawn->GetActorEyesViewPoint(Eye, Rotation);
    Eye += PawnLocation - Pawn->GetActorLocation();
    FVector Center, Extent; Target->GetActorBounds(true, Center, Extent);
    FHitResult Hit; FCollisionQueryParams Params(SCENE_QUERY_STAT(PuzzleLabInteraction), false, Pawn);
    // A transparent collision wall must not enable reaching through it merely
    // because no approach movement is needed. Apply the same rule after a move.
    for (const ECollisionChannel Channel : { ECC_Visibility, ECC_Pawn })
        if (GetWorld()->LineTraceSingleByChannel(Hit, Eye, Center, Channel, Params) && Hit.GetActor() != Target) return false;
    return true;
}

void UPuzzleLabAIComponent::Arrived()
{
    if (ActiveOperation.IsEmpty()) return;
    auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>();
    if (Observer) Observer->SampleNow();
    if (!ActiveTargetValid())
    { Finish(TEXT("failed"), TEXT("Target moved or left the observation scope"), TEXT("target_changed")); return; }
    if (ActiveAction == TEXT("move_to"))
    {
        const FVector Actual = ActivePawn.IsValid() ? ActivePawn->GetActorLocation() : FVector::ZeroVector;
        const FVector Goal = bPlayerLocationMove ? ActiveTarget->GetActorLocation() :
            (IsValid(MoveTarget) ? MoveTarget->GetApproachLocation() : TargetAtDispatch);
        if (bPlayerLocationMove && ActivePawn.IsValid() && IsValid(MoveTarget) &&
            (FVector::Dist2D(Actual, Goal) > 300.f || FMath::Abs(Actual.Z - Goal.Z) > 200.f) &&
            FVector::DistSquared(Goal, TargetAtDispatch) > FMath::Square(50.f) && FPlatformTime::Seconds() < Deadline)
        {
            const FVector Destination = ApproachDestination(ActiveTarget.Get());
            if (!HasWalkableRoute(Destination))
            { Finish(TEXT("failed"), TEXT("Player moved beyond a supported route"), TEXT("route_unavailable")); return; }
            TargetAtDispatch = Goal;
            MoveTarget->LocalApproachOffset = ActiveTarget->GetActorTransform().InverseTransformPosition(Destination);
            const auto Result = BoundCommands->StartCoordinatedMove(MoveTarget);
            MoveRequest = Result.MoveId;
            if (Result.Code == EPathFollowingRequestResult::RequestSuccessful) return;
        }
        UE_LOG(LogTemp, Display, TEXT("PuzzleLabAI arrival: operation=%s pawn=%s goal=%s distance=%.1f player_move=%d"),
            *ActiveOperation, *Actual.ToString(), *Goal.ToString(), FVector::Dist(Actual, Goal), bPlayerLocationMove);
        if (!ActivePawn.IsValid() || FVector::Dist2D(Actual, Goal) > (bPlayerLocationMove ? 300.f : 150.f) ||
            FMath::Abs(Actual.Z - Goal.Z) > 200.f)
        {
            Finish(TEXT("failed"), TEXT("Path completion did not confirm current physical arrival"), TEXT("arrival_not_confirmed"));
            return;
        }
        Finish(TEXT("completed"), bPlayerLocationMove ? TEXT("Arrived near the current player position") :
            TEXT("Arrived at approach point; no interaction was invoked")); return;
    }
    auto* D = PuzzleLabAI::Device(ActiveTarget.Get());
    if (!D) { Finish(TEXT("failed"), TEXT("Unique device component missing"), TEXT("device_unavailable")); return; }
    if (!PuzzleLabAI::AllowsAI(ActiveTarget.Get()))
    { Finish(TEXT("failed"), TEXT("Device is not available to AI interaction"), TEXT("interaction_not_allowed")); return; }
    if (static_cast<int32>(D->Mode) != DeviceModeAtDispatch ||
        (ActiveAction == TEXT("interact") && D->bDeviceActive != bDeviceActiveAtDispatch))
    { Finish(TEXT("failed"), TEXT("Device changed during approach; request a fresh decision"), TEXT("device_changed")); return; }
    if (ActiveAction == TEXT("occupy_plate") || bPersistentHold)
    {
        if (D->Mode != EPuzzleDeviceMode::Hold) { Finish(TEXT("failed"), TEXT("Device no longer supports occupancy"), TEXT("device_changed")); return; }
        // Give genuine capsule overlap a few frames. Never fake occupancy with SetOccupant.
        bAwaitingContact = true; ContactDeadline = FPlatformTime::Seconds() + 1.; return;
    }
    if (ActiveAction != TEXT("interact") || D->Mode == EPuzzleDeviceMode::Hold || !CanReachInteraction(ActiveTarget.Get()))
    { Finish(TEXT("failed"), TEXT("Interaction distance, visibility, or capability check failed"), TEXT("interaction_precondition_failed")); return; }
    // Exactly one API call. No retries and no inferred target-door writes.
    const bool bApplied = D->Interact(ActivePawn.Get());
    Finish(bApplied ? TEXT("completed") : TEXT("failed"),
        bApplied ? TEXT("Device accepted one interaction; this is not proof of a door effect") : TEXT("Device rejected interaction"),
        bApplied ? TEXT("") : TEXT("interaction_rejected"));
}

void UPuzzleLabAIComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function)
{
    Super::TickComponent(DeltaTime, TickType, Function);
    BindCommands();
    const auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner());
    if ((!Bridge || !Bridge->IsGameConnected()) && !bReleasing)
    {
        InputContext.Reset(); PendingInput.Reset();
        if (bPersistentHold && !ActiveOperation.IsEmpty())
        { ReleaseHold(TEXT("failed"), TEXT("Connection lost; releasing physical contact"), TEXT("game_disconnected")); return; }
        if (!ActiveOperation.IsEmpty()) Finish(TEXT("failed"), TEXT("Game connection lost; owned movement stopped"), TEXT("game_disconnected"));
        return;
    }
    if (ActiveOperation.IsEmpty()) return;
    if (!ActiveController.IsValid() || !ActivePawn.IsValid() || ActiveController->GetPawn() != ActivePawn.Get() ||
        Companion() != ActivePawn.Get() || !BoundCommands.IsValid() || BoundCommands->GetOwner() != ActivePawn.Get() ||
        !BoundCommands->CommandInterceptor.IsBoundToObject(this))
    { Finish(TEXT("failed"), TEXT("Companion executor changed"), TEXT("executor_changed")); return; }
    if (const auto* Memory = AgentMemory(); Memory && Memory->GetRespawnEpoch() != ActiveRespawnEpoch)
    {
        const bool bExchanged = Memory->IsPositionExchangeEpoch() && Memory->GetRespawnEpoch() == ActiveRespawnEpoch + 1;
        Finish(TEXT("failed"), TEXT("Physical location reset invalidated the previous operation"),
            bExchanged ? TEXT("position_exchange") : TEXT("stage_respawn"));
        return;
    }
    const double Now = FPlatformTime::Seconds();
    if (ActiveAction == TEXT("ride_lift") || bBoardLiftOnly) { TickLiftRide(Now); return; }
    if (bReleasing)
    {
        auto* D = PuzzleLabAI::Device(ActiveTarget.Get());
        if (D && !D->IsOccupiedBy(ActivePawn.Get()) && !ActiveTarget->IsOverlappingActor(ActivePawn.Get()))
        { Finish(ReleaseStatus, ReleaseDetail, ReleaseError); return; }
        if (Now >= ContactDeadline) Finish(TEXT("failed"), TEXT("Physical release not confirmed"), TEXT("release_timeout"));
        return;
    }
    if (ActiveAction == TEXT("wait"))
    {
        if (ActiveController->GetMoveStatus() != EPathFollowingStatus::Idle || !ActivePawn->GetVelocity().IsNearlyZero())
        { Finish(TEXT("failed"), TEXT("Another movement interrupted waiting"), TEXT("external_movement")); return; }
        if (Now >= Deadline) Finish(TEXT("completed"), TEXT("Wait duration elapsed at rest"));
        return;
    }
    if (!ActiveTargetValid())
    { Finish(TEXT("failed"), TEXT("Target unavailable or moved during approach"), TEXT("target_changed")); return; }
    if (bAwaitingContact)
    {
        if (!PuzzleLabAI::AllowsAI(ActiveTarget.Get()))
        { Finish(TEXT("failed"), TEXT("Interaction permission changed"), TEXT("interaction_not_allowed")); return; }
        auto* D = PuzzleLabAI::Device(ActiveTarget.Get());
        if (ActiveController->GetMoveStatus() != EPathFollowingStatus::Idle)
        { Finish(TEXT("failed"), TEXT("External movement replaced plate entry"), TEXT("external_movement")); return; }
        if (D && D->IsOccupiedBy(ActivePawn.Get()) && ActiveTarget->IsOverlappingActor(ActivePawn.Get()))
        {
            if (bPersistentHold) { bAwaitingContact=false; bHolding=true; NextHeartbeat=0; }
            else { Finish(TEXT("completed"), TEXT("AI occupancy confirmed now; remains here until another movement. Passage not verified")); return; }
        }
        if (bAwaitingContact && Now >= ContactDeadline)
        { Finish(TEXT("failed"), TEXT("Arrived but actual AI capsule occupancy was not confirmed"), TEXT("plate_contact_missing")); return; }
    }
    if (bHolding)
    {
        auto* D=PuzzleLabAI::Device(ActiveTarget.Get());
        if (!D || !D->IsOccupiedBy(ActivePawn.Get()) || !ActiveTarget->IsOverlappingActor(ActivePawn.Get()) || !PuzzleLabAI::AllowsAI(ActiveTarget.Get()))
        { ReleaseHold(TEXT("failed"), TEXT("Hold contact or permission lost"), TEXT("hold_interrupted")); return; }
        if (Now>=NextHeartbeat)
        {
            ReportGameAction(ActiveOperation,TEXT("running"),TEXT("holding"),TEXT("{\"confirmed\":true,\"plate_held\":true,\"detail\":\"Actual capsule contact maintained until cancellation\"}"),TEXT(""));
            NextHeartbeat=Now+1;
        }
        return;
    }
    if (Now >= Deadline) { Finish(TEXT("failed"), TEXT("Movement deadline exceeded"), TEXT("movement_timeout")); return; }
    const bool bInMotion = BoundCommands->IsCoordinatedMoveInMotion(MoveRequest);
    if (bInMotion != bReportedMotion || Now >= NextHeartbeat)
    {
        bReportedMotion = bInMotion;
        ReportGameAction(ActiveOperation, TEXT("running"), bInMotion ? TEXT("moving") : TEXT(""),
            bInMotion ? TEXT("{\"confirmed\":true,\"detail\":\"Pawn moving on the owned path\"}") : TEXT(""), TEXT(""));
        NextHeartbeat = Now + 1.;
    }
}

void UPuzzleLabAIComponent::Finish(const FString& Status, const FString& Detail, const FString& Error)
{
    if (ActiveOperation.IsEmpty()) return;
    const FString Operation = ActiveOperation;
    const bool bOccupied = Status == TEXT("completed") && ActiveAction == TEXT("occupy_plate");
    const bool bInteracted = Status == TEXT("completed") && ActiveAction == TEXT("interact");
    const bool bArrived = Status == TEXT("completed") && ActiveAction != TEXT("wait");
    ActiveOperation.Reset(); // Guard synchronous movement cancellation callbacks.
    if (ActiveController.IsValid()) ActiveController->ReceiveMoveCompleted.RemoveDynamic(this, &ThisClass::MoveCompleted);
    if (ActivePawn.IsValid())
        if (auto* NPC = ActivePawn->FindComponentByClass<UNPCCommandComponent>()) NPC->CancelCoordinatedMove(MoveRequest);
    auto Result = MakeShared<FJsonObject>(); Result->SetBoolField(TEXT("confirmed"), true); Result->SetStringField(TEXT("detail"), Detail);
    if (bPersistentHold)
    {
        const auto* D=PuzzleLabAI::Device(ActiveTarget.Get());
        Result->SetBoolField(TEXT("released"), D && ActivePawn.IsValid() && !D->IsOccupiedBy(ActivePawn.Get()) && !ActiveTarget->IsOverlappingActor(ActivePawn.Get()));
        Result->SetBoolField(TEXT("stopped"), ActiveController.IsValid() && ActiveController->GetMoveStatus()==EPathFollowingStatus::Idle);
    }
    if (bArrived) Result->SetBoolField(TEXT("arrived"), true);
    if (ActiveAction == TEXT("ride_lift") || bBoardLiftOnly)
    {
        Result->SetBoolField(TEXT("ai_boarded"), bRideBoarded);
        Result->SetBoolField(TEXT("ai_disembarked"), !bBoardLiftOnly && Status == TEXT("completed"));
        Result->SetBoolField(TEXT("pair_boarded"), bRidePairBoarded);
        Result->SetBoolField(TEXT("pair_at_stop"), bRideHumanAtDestination);
        if (auto* Rider = Cast<ACharacter>(ActivePawn.Get()))
        {
            Rider->ConsumeMovementInputVector();
            Rider->StopJumping();
            if (bBoardLiftOnly || Status == TEXT("cancelled") || Status == TEXT("failed"))
            {
                Rider->GetCharacterMovement()->StopMovementImmediately();
                Result->SetBoolField(TEXT("stopped"), true);
            }
        }
    }
    if (bOccupied) Result->SetBoolField(TEXT("plate_held"), true);
    if (bInteracted)
    {
        Result->SetBoolField(TEXT("interaction_applied"), true);
        // Observe() samples on the game thread. Only a later revision can prove the effect.
        Result->SetNumberField(TEXT("observation_revision_floor"), Revision);
    }
    ReportGameAction(Operation, Status, TEXT(""), PuzzleLabAI::Json(Result), Error);
    ActiveAction.Reset(); ActiveEntityId.Reset(); ActiveTarget.Reset(); ActiveController.Reset(); ActivePawn.Reset();
    if (IsValid(MoveTarget)) MoveTarget->DestroyComponent();
    MoveTarget = nullptr; MoveRequest = FAIRequestID::InvalidRequest; bAwaitingContact = false; bPlayerLocationMove = false;
    bPersistentHold=bHolding=bReleasing=false;
    bBoardLiftOnly=false;
    if (auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>()) Observer->SampleNow();
}
void UPuzzleLabAIComponent::CancelGameAction_Implementation(const FString& OperationId)
{
    if (OperationId == ActiveOperation && bPersistentHold)
    { if (!bReleasing) ReleaseHold(TEXT("cancelled"), TEXT("Movement stopped and actual plate contact released")); return; }
    if (OperationId == ActiveOperation) Finish(TEXT("cancelled"), TEXT("Owned movement cancelled; physical occupancy and applied device state are not undone"));
}

void UPuzzleLabAIComponent::ReleaseHold(const FString& Status,const FString& Detail,const FString& Error)
{
    auto* Target=Cast<AProceduralCoopDevice>(ActiveTarget.Get());
    if (!Target || !ActiveController.IsValid() || !ActivePawn.IsValid() || !BoundCommands.IsValid())
    { Finish(TEXT("failed"),TEXT("Release executor unavailable"),TEXT("release_unavailable")); return; }
    bReleasing=true; bAwaitingContact=false; bHolding=false;
    ReleaseStatus=Status; ReleaseDetail=Detail; ReleaseError=Error; ContactDeadline=FPlatformTime::Seconds()+5;
    const auto Previous=MoveRequest; MoveRequest=FAIRequestID::InvalidRequest;
    BoundCommands->CancelCoordinatedMove(Previous);
    if (!Target->Device->IsOccupiedBy(ActivePawn.Get()) && !Target->IsOverlappingActor(ActivePawn.Get()))
    { Finish(Status,Detail,Error); return; }
    if (IsValid(MoveTarget)) MoveTarget->DestroyComponent();
    MoveTarget=NewObject<UCommandTargetComponent>(Target,NAME_None,RF_Transient); Target->RemoveOwnedComponent(MoveTarget);
    MoveTarget->LocalApproachOffset=Target->GetActorTransform().InverseTransformPosition(Target->ReleasePoint());
    MoveTarget->AcceptanceRadius=5; MoveTarget->bRequireOverlap=false;
    ActiveController->ReceiveMoveCompleted.AddUniqueDynamic(this,&ThisClass::MoveCompleted);
    const auto Result=BoundCommands->StartCoordinatedMove(MoveTarget); MoveRequest=Result.MoveId;
    if (Result.Code==EPathFollowingRequestResult::Failed)
        Finish(TEXT("failed"),TEXT("Safe release path unavailable; contact not assumed released"),TEXT("release_path_failed"));
}
