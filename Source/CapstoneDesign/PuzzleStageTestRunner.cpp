#include "PuzzleStageTestRunner.h"
#include "PuzzleAgentMemoryComponent.h"
#include "PuzzleContextVolume.h"
#include "PuzzleDeviceComponent.h"
#include "PuzzleObservationSubsystem.h"
#include "PuzzleObservationMetadata.h"
#include "NPCCommandComponent.h"
#include "PuzzleLabAIBridge.h"
#include "AIController.h"
#include "BrainComponent.h"
#include "Components/BoxComponent.h"
#include "Components/SceneComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Dom/JsonObject.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "NavigationSystem.h"
#include "NavigationPath.h"
#include "TimerManager.h"

namespace PuzzleStageTest
{
    UPuzzleDeviceComponent* Device(AActor* Actor)
    {
        TInlineComponentArray<UPuzzleDeviceComponent*> Items;
        if (IsValid(Actor)) Actor->GetComponents(Items);
        return Items.Num() == 1 ? Items[0] : nullptr;
    }

    FString OutsideVolume(const TCHAR* PointName, const FVector& Point, const APuzzleContextVolume& Volume)
    {
        const FVector Local = Volume.Bounds->GetComponentTransform().InverseTransformPosition(Point);
        const FVector Extent = Volume.Bounds->GetUnscaledBoxExtent();
        return FString::Printf(TEXT("%s이(가) Volume '%s' 밖입니다. 월드=(%s), Box 기준=(%s), Box Extent=(%s). Box 기준 각 좌표의 절댓값이 Extent 이하여야 합니다"),
            PointName, *Volume.GetName(), *Point.ToString(), *Local.ToString(), *Extent.ToString());
    }
}

APuzzleStageTestRunner::APuzzleStageTestRunner()
{
    PrimaryActorTick.bCanEverTick = true;
    PrimaryActorTick.TickInterval = 0.1f;
    SetRootComponent(CreateDefaultSubobject<USceneComponent>(TEXT("SecondStageEntry")));
    ExitZone = CreateDefaultSubobject<UBoxComponent>(TEXT("ExitZone"));
    ExitZone->SetupAttachment(GetRootComponent());
    ExitZone->SetBoxExtent(FVector(160, 200, 200));
    ExitZone->SetRelativeLocation(FVector(3000, 0, 100));
    ExitZone->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    ExitZone->SetGenerateOverlapEvents(false);
    ExitZone->SetCanEverAffectNavigation(false);
    ExitZone->ShapeColor = FColor::Green;
    Tags.Add(TEXT("IgnoreCausalDiscovery")); // Never disclose authored route references as AI knowledge.
}
void APuzzleStageTestRunner::BeginPlay()
{
    Super::BeginPlay();
    if (bAutoStart) GetWorldTimerManager().SetTimerForNextTick(FTimerDelegate::CreateWeakLambda(this, [this]() { StartTest(); }));
}
void APuzzleStageTestRunner::EndPlay(const EEndPlayReason::Type Reason)
{
    bRunning = false; ReleaseExecutor(); Super::EndPlay(Reason);
}
void APuzzleStageTestRunner::SetStatus(const FString& Status)
{
    if (LastStatus == Status) return;
    LastStatus = Status;
    UE_LOG(LogTemp, Display, TEXT("[ScriptedStageTest] %s"), *Status);
    if (GEngine) GEngine->AddOnScreenDebugMessage(static_cast<uint64>(GetUniqueID()), 3600.f, FColor::Cyan, TEXT("[순서 고정 시험] ") + Status);
    if (Commands.IsValid()) Commands->LastStatus = Status;
}
void APuzzleStageTestRunner::SetPhase(EPuzzleStageTestPhase Next, const FString& Status)
{
    Phase = Next; PhaseStarted = GetWorld()->GetTimeSeconds(); NextMoveAttempt = 0;
    bArrived = false; bMoveHasTarget = false; MoveTarget.Reset(); SetStatus(Status);
}
bool APuzzleStageTestRunner::StartTest()
{
    if (bRunning) return false;
    if (!Player && GetWorld()->GetFirstPlayerController()) Player = GetWorld()->GetFirstPlayerController()->GetPawn();
    auto Reject = [this](const FString& Why) { Phase = EPuzzleStageTestPhase::Failed; SetStatus(Why); return false; };
    if (!IsValid(Companion) || !IsValid(Player) || Companion == Player || Companion->GetWorld() != GetWorld() ||
        Player->GetWorld() != GetWorld() || !Player->IsPlayerControlled()) return Reject(TEXT("AI/플레이어 Pawn 지정 확인"));
    auto* AI = Cast<AAIController>(Companion->GetController());
    if (!AI || !AI->GetPathFollowingComponent() || AI->GetMoveStatus() != EPathFollowingStatus::Idle ||
        (AI->GetBrainComponent() && AI->GetBrainComponent()->IsRunning())) return Reject(TEXT("AIController와 대기 상태 확인; Behavior Tree/다른 이동 시험 중지"));
    if (!IsValid(FirstVolume)) return Reject(TEXT("First Volume이 지정되지 않았거나 유효하지 않습니다. 실행기 인스턴스의 참조를 확인하세요"));
    if (!IsValid(SecondVolume)) return Reject(TEXT("Second Volume이 지정되지 않았거나 유효하지 않습니다. 실행기 인스턴스의 참조를 확인하세요"));
    if (FirstVolume == SecondVolume) return Reject(TEXT("First Volume과 Second Volume에 같은 Actor가 지정됐습니다. 서로 다른 방의 Volume을 지정하세요"));
    if (FirstVolume->GetWorld() != GetWorld() || SecondVolume->GetWorld() != GetWorld())
        return Reject(TEXT("지정된 Volume이 실행기와 같은 World에 없습니다"));
    if (!FirstVolume->bAutomaticObservation) return Reject(TEXT("First Volume의 Automatic Observation이 꺼져 있습니다"));
    if (!SecondVolume->bAutomaticObservation) return Reject(TEXT("Second Volume의 Automatic Observation이 꺼져 있습니다"));
    if (!IsValid(FirstVolume->Bounds) || !IsValid(SecondVolume->Bounds)) return Reject(TEXT("관찰 Volume의 PuzzleBounds 컴포넌트가 유효하지 않습니다"));
    if (!IsValid(ExitZone)) return Reject(TEXT("실행기의 ExitZone 컴포넌트가 유효하지 않습니다"));
    TArray<FString> PlacementErrors;
    if (!FirstVolume->ContainsPoint(Companion->GetActorLocation()))
        PlacementErrors.Add(PuzzleStageTest::OutsideVolume(TEXT("AI 원점"), Companion->GetActorLocation(), *FirstVolume));
    if (!SecondVolume->ContainsPoint(GetActorLocation()))
        PlacementErrors.Add(PuzzleStageTest::OutsideVolume(TEXT("실행기 원점(SecondStageEntry)"), GetActorLocation(), *SecondVolume));
    if (!SecondVolume->ContainsPoint(ExitZone->GetComponentLocation()))
        PlacementErrors.Add(PuzzleStageTest::OutsideVolume(TEXT("ExitZone 중심"), ExitZone->GetComponentLocation(), *SecondVolume));
    if (!PlacementErrors.IsEmpty()) return Reject(FString::Join(PlacementErrors, TEXT("\n")));
    if (!FMath::IsFinite(MovementTimeoutSeconds) || MovementTimeoutSeconds < 5) return Reject(TEXT("이동 제한 시간 설정 확인"));
    // Validate authored test configuration, not future live state; nothing here is sent to a model.
    TSet<AActor*> Seen;
    const TArray<AActor*> Levers { FirstAILever.Get(), FirstPlayerLever.Get(), BrownAI1.Get(), BrownPlayer.Get(), BrownAI3.Get(), FinalAILever.Get(), FinalPlayerLever.Get() };
    for (int32 I = 0; I < Levers.Num(); ++I)
    {
        auto* Lever = Levers[I]; auto* D = PuzzleStageTest::Device(Lever);
        if (!IsValid(Lever) || Lever->GetWorld() != GetWorld() || !D || D->Mode != EPuzzleDeviceMode::Toggle || Seen.Contains(Lever))
            return Reject(TEXT("서로 다른 레버 7개와 각 레버의 Device 하나/Toggle 모드를 지정하세요"));
        Seen.Add(Lever);
        const auto Meta = PuzzleObservationMetadata::Read(*Lever);
        const bool bAI = I == 0 || I == 2 || I == 4 || I == 5;
        if (!Meta.Issues.IsEmpty() || Meta.Kind != TEXT("lever") || Meta.Color != (I >= 2 && I <= 4 ? TEXT("brown") : TEXT("yellow")) ||
            (Meta.InteractionActor != TEXT("both") && Meta.InteractionActor != (bAI ? TEXT("ai") : TEXT("player"))))
            return Reject(FString::Printf(TEXT("레버 %d의 Kind/Color/Use 태그 확인"), I + 1));
        if (!(I < 2 ? FirstVolume : SecondVolume)->ContainsPoint(Lever->GetActorLocation()))
            return Reject(TEXT("각 레버 원점을 해당 스테이지 Volume 안에 배치하세요"));
    }
    auto* NPC = Companion->FindComponentByClass<UNPCCommandComponent>();
    if (NPC && NPC->CommandInterceptor.IsBound()) return Reject(TEXT("다른 조정기가 AI를 소유 중입니다. 이 시험에서는 Live 브리지를 제거하고 실행하세요"));
    for (TActorIterator<APuzzleStageTestRunner> It(GetWorld()); It; ++It)
        if (*It != this && It->bRunning && It->Companion == Companion) return Reject(TEXT("같은 AI로 이미 순서 고정 시험을 진행 중입니다"));
    // Check placed bridges too: their BeginPlay binding may happen after ours.
    for (TActorIterator<APuzzleLabAIBridge> It(GetWorld()); It; ++It)
        if (It->Companion == Companion) return Reject(TEXT("같은 AI에 연결된 PuzzleLabAIBridge를 시험 맵에서 제외하세요"));
    auto* Observer = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>();
    if (!Observer || (!Observer->IsRecording() && !Observer->StartRecording())) return Reject(TEXT("Volume 관찰 기록을 시작하지 못했습니다"));
    auto* Agent = Companion->FindComponentByClass<UPuzzleAgentMemoryComponent>();
    if (!Agent) { Agent = NewObject<UPuzzleAgentMemoryComponent>(Companion); Companion->AddInstanceComponent(Agent); Agent->RegisterComponent(); }
    Memory = Agent; Agent->RefreshObservation();
    bool bSampleValid = false;
    if (!Agent->GetView() || !Agent->GetView()->TryGetBoolField(TEXT("sample_valid"), bSampleValid) || !bSampleValid)
        return Reject(TEXT("AI의 현재 관찰 표본을 만들지 못했습니다"));
    Controller = AI; Commands = NPC;
    if (NPC)
    {
        if (NPC->Model) NPC->Model->CancelRequest();
        NPC->CommandInterceptor.BindUObject(this, &ThisClass::BlockCommand);
    }
    MoveHandle = AI->GetPathFollowingComponent()->OnRequestFinished.AddUObject(this, &ThisClass::MoveFinished);
    bRunning = true; MoveId = FAIRequestID::InvalidRequest;
    Observer->RecordStageEvent(TEXT("scripted_stage_01"), false);
    SetPhase(EPuzzleStageTestPhase::FirstAILever, TEXT("첫 방: AI 노란 레버로 이동·조작")); return true;
}
bool APuzzleStageTestRunner::BlockCommand(const FString& Text, AActor* Target)
{ SetStatus(TEXT("순서 고정 시험 진행 중: 다른 AI 명령은 실행하지 않습니다")); return true; }
void APuzzleStageTestRunner::ReleaseExecutor()
{
    if (Controller.IsValid())
    {
        auto* Following = Controller->GetPathFollowingComponent();
        if (Following)
        {
            Following->OnRequestFinished.Remove(MoveHandle);
            if (MoveId.IsValid() && Following->GetCurrentRequestId() == MoveId) Controller->StopMovement();
        }
    }
    MoveId = FAIRequestID::InvalidRequest;
    if (Commands.IsValid() && Commands->CommandInterceptor.IsBoundToObject(this)) Commands->CommandInterceptor.Unbind();
    Commands.Reset(); Controller.Reset();
}
void APuzzleStageTestRunner::Finish(bool bSuccess, const FString& Reason)
{
    bRunning = false; Phase = bSuccess ? EPuzzleStageTestPhase::Completed : EPuzzleStageTestPhase::Failed;
    SetStatus(Reason); ReleaseExecutor(); OnFinished.Broadcast(bSuccess, Reason);
}
void APuzzleStageTestRunner::StopTest() { if (bRunning) Finish(false, TEXT("시험 중지. 이미 조작한 레버·다리는 초기화하지 않습니다")); }
void APuzzleStageTestRunner::MoveFinished(FAIRequestID RequestId, const FPathFollowingResult& Result)
{
    if (!bRunning || !MoveId.IsValid() || RequestId != MoveId) return;
    MoveId = FAIRequestID::InvalidRequest;
    if (Result.Code != EPathFollowingResult::Success) { Finish(false, TEXT("이동 실패/중단. 경로 또는 다른 이동 명령을 확인하세요")); return; }
    bArrived = true;
}
bool APuzzleStageTestRunner::MoveToPoint(const FVector& Destination, AActor* Target)
{
    if (bArrived)
    {
        if (FVector::Dist2D(Companion->GetActorLocation(), MoveDestination) > 80 || FMath::Abs(Companion->GetActorLocation().Z - MoveDestination.Z) > 200)
        { Finish(false, TEXT("이동 완료 후 실제 도착 위치가 일치하지 않습니다")); return false; }
        return true;
    }
    if (MoveId.IsValid()) return false;
    const double Now = GetWorld()->GetTimeSeconds();
    if (Now - PhaseStarted > MovementTimeoutSeconds) { Finish(false, TEXT("이동 시간 초과. 마지막 상태: ") + LastStatus); return false; }
    if (Now < NextMoveAttempt) return false;
    NextMoveAttempt = Now + 1.;
    const auto Waiting = [this](const FString& Reason) { SetStatus(TEXT("이동 대기: ") + Reason); return false; };
    auto* Nav = FNavigationSystem::GetCurrent<UNavigationSystemV1>(GetWorld());
    FNavLocation Projected;
    if (!Nav) return Waiting(TEXT("NavigationSystem 없음. World의 내비게이션 설정을 확인하세요"));
    if (!Nav->GetDefaultNavDataInstance(FNavigationSystem::DontCreate))
        return Waiting(TEXT("NavMesh 데이터 없음. NavMeshBoundsVolume으로 이동할 바닥을 덮고 P로 경로를 확인하세요"));
    if (UNavigationSystemV1::IsNavigationBeingBuiltOrLocked(GetWorld()))
        return Waiting(TEXT("NavMesh 생성/갱신 중이거나 잠겨 있습니다"));
    if (!Nav->ProjectPointToNavigation(Destination, Projected, FVector(60, 60, 200)))
        return Waiting(FString::Printf(TEXT("목적지 근처에 NavMesh가 없습니다. 목적지=(%s), 주변 바닥·레버 피벗 높이 확인"), *Destination.ToString()));
    auto* Path = UNavigationSystemV1::FindPathToLocationSynchronously(this, Companion->GetNavAgentLocation(), Projected.Location, Companion);
    if (!Path || !Path->IsValid()) return Waiting(TEXT("AI 위치에서 목적지까지 경로를 찾지 못했습니다. AI 발밑 NavMesh·에이전트 설정 확인"));
    if (Path->IsPartial()) return Waiting(TEXT("경로가 중간에 끊깁니다. 문·다리 충돌과 NavMesh 연결 확인"));
    MoveDestination = Projected.Location; MoveTarget = Target; bMoveHasTarget = Target != nullptr;
    if (Target) TargetAtStart = Target->GetActorLocation();
    FAIMoveRequest Request(MoveDestination);
    Request.SetAcceptanceRadius(30.f); Request.SetReachTestIncludesAgentRadius(false); Request.SetReachTestIncludesGoalRadius(false);
    Request.SetAllowPartialPath(false); Request.SetUsePathfinding(true);
    const auto Result = Controller->MoveTo(Request);
    if (Result.Code == EPathFollowingRequestResult::RequestSuccessful)
    {
        MoveId = Result.MoveId;
        SetStatus(TEXT("AI 이동 중: ") + (Target ? Target->GetName() : TEXT("스테이지 이동 지점")));
    }
    else if (Result.Code == EPathFollowingRequestResult::AlreadyAtGoal)
    { bArrived = true; SetStatus(TEXT("목적지 도착 판정 확인 중")); }
    else return Waiting(TEXT("AIController가 이동 요청을 거절했습니다. Pawn 이동 컴포넌트와 NavMesh 설정 확인"));
    return false; // Recheck actual arrival on the next tick before interacting.
}
bool APuzzleStageTestRunner::ObservedActive(AActor* Lever) const
{
    if (!Memory.IsValid() || !Memory->CanCurrentlyObserve(Lever)) return false;
    auto* D = PuzzleStageTest::Device(Lever); return D && D->bDeviceActive;
}
bool APuzzleStageTestRunner::HasInteractionAccess(AActor* Lever) const
{
    if (!Memory.IsValid() || !Memory->CanCurrentlyObserve(Lever)) return false;
    auto* D = PuzzleStageTest::Device(Lever); if (!D || D->Mode != EPuzzleDeviceMode::Toggle) return false;
    const auto Meta = PuzzleObservationMetadata::Read(*Lever);
    return Meta.Issues.IsEmpty() && Meta.Kind == TEXT("lever") && (Meta.InteractionActor == TEXT("ai") || Meta.InteractionActor == TEXT("both"));
}
bool APuzzleStageTestRunner::Approach(AActor* Lever)
{
    if (!Memory.IsValid() || !Memory->CanCurrentlyObserve(Lever)) { Finish(false, TEXT("목표 레버가 현재 관찰 Volume에 없습니다")); return false; }
    FVector Direction = (Companion->GetActorLocation() - Lever->GetActorLocation()).GetSafeNormal2D();
    if (Direction.IsNearlyZero()) Direction = Lever->GetActorForwardVector();
    return MoveToPoint(Lever->GetActorLocation() + Direction * 150.f, Lever);
}
bool APuzzleStageTestRunner::Activate(AActor* Lever)
{
    if (!HasInteractionAccess(Lever)) { Finish(false, TEXT("AI 레버의 관찰 범위·조작 권한·Device 설정을 확인하세요")); return false; }
    if (ObservedActive(Lever)) return true; // Never toggle an already activated device off.
    if (!Approach(Lever)) return false;
    const FVector Delta = Lever->GetActorLocation() - Companion->GetActorLocation();
    FVector Eye, Center, Extent; FRotator Rotation; Companion->GetActorEyesViewPoint(Eye, Rotation); Lever->GetActorBounds(true, Center, Extent);
    FHitResult Hit; FCollisionQueryParams Params(SCENE_QUERY_STAT(PuzzleStageTestInteraction), false, Companion);
    const bool bBlocked = GetWorld()->LineTraceSingleByChannel(Hit, Eye, Center, ECC_Visibility, Params) && Hit.GetActor() != Lever;
    if (Delta.Size2D() > 220 || FMath::Abs(Delta.Z) > 180 || bBlocked)
    { Finish(false, TEXT("도착했지만 조작 거리/가림 검사 실패. 레버 주변 공간을 확인하세요")); return false; }
    if (!PuzzleStageTest::Device(Lever)->Interact(Companion)) { Finish(false, TEXT("레버가 조작을 거절했습니다")); return false; }
    return ObservedActive(Lever);
}
bool APuzzleStageTestRunner::BothAtExit() const
{
    if (!IsValid(Companion) || !IsValid(Player) || !IsValid(ExitZone)) return false;
    const FVector Extent = ExitZone->GetUnscaledBoxExtent();
    for (APawn* Pawn : { Companion.Get(), Player.Get() })
    {
        const FVector Local = ExitZone->GetComponentTransform().InverseTransformPosition(Pawn->GetActorLocation());
        if (FMath::Abs(Local.X) > Extent.X || FMath::Abs(Local.Y) > Extent.Y || FMath::Abs(Local.Z) > Extent.Z) return false;
    }
    return true;
}
void APuzzleStageTestRunner::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds); if (!bRunning) return;
    if (!Controller.IsValid() || !IsValid(Companion) || !IsValid(Player) || !Memory.IsValid() ||
        !IsValid(FirstVolume) || !IsValid(SecondVolume) || !IsValid(ExitZone) ||
        Controller->GetPawn() != Companion || (Commands.IsValid() && !Commands->CommandInterceptor.IsBoundToObject(this)))
    { Finish(false, TEXT("AI/플레이어 또는 실행기 소유 상태가 변경됐습니다")); return; }
    for (AActor* Lever : { FirstAILever.Get(), FirstPlayerLever.Get(), BrownAI1.Get(), BrownPlayer.Get(),
        BrownAI3.Get(), FinalAILever.Get(), FinalPlayerLever.Get() })
        if (!IsValid(Lever) || !PuzzleStageTest::Device(Lever))
        { Finish(false, TEXT("시험에 지정한 레버 또는 Device가 제거됐습니다")); return; }
    Memory->RefreshObservation();
    bool bSampleValid = false;
    if (!Memory->GetView() || !Memory->GetView()->TryGetBoolField(TEXT("sample_valid"), bSampleValid) || !bSampleValid)
    { Finish(false, TEXT("AI 관찰 기록이 중지되었거나 표본이 유효하지 않습니다")); return; }
    if (!MoveId.IsValid() && Controller->GetMoveStatus() != EPathFollowingStatus::Idle)
    { Finish(false, TEXT("다른 시스템이 AI를 이동시키고 있습니다")); return; }
    if (MoveId.IsValid())
    {
        if (!Controller->GetPathFollowingComponent() || Controller->GetPathFollowingComponent()->GetCurrentRequestId() != MoveId)
        { Finish(false, TEXT("진행 중인 AI 이동 요청이 다른 요청으로 바뀌었습니다")); return; }
        if (GetWorld()->GetTimeSeconds() - PhaseStarted > MovementTimeoutSeconds)
        { Finish(false, TEXT("진행 중 이동 시간 초과")); return; }
        if (bMoveHasTarget && (!MoveTarget.IsValid() || !Memory->CanCurrentlyObserve(MoveTarget.Get()) ||
            FVector::DistSquared(TargetAtStart, MoveTarget->GetActorLocation()) > FMath::Square(10.f)))
        { Finish(false, TEXT("이동 중 목표가 관찰 범위를 벗어나거나 이동했습니다")); return; }
        return; // Never advance a phase while its move is still in flight.
    }
    switch (Phase)
    {
    case EPuzzleStageTestPhase::FirstAILever:
        if (Activate(FirstAILever)) SetPhase(EPuzzleStageTestPhase::FirstPlayerLever, TEXT("첫 방: 플레이어 노란 레버를 E로 켜 주세요")); break;
    case EPuzzleStageTestPhase::FirstPlayerLever:
        if (ObservedActive(FirstAILever) && ObservedActive(FirstPlayerLever)) SetPhase(EPuzzleStageTestPhase::EnterSecondVolume, TEXT("첫 문 통과 → 두 번째 Volume 진입 중; 경로 갱신 대기 포함")); break;
    case EPuzzleStageTestPhase::EnterSecondVolume:
        if (MoveToPoint(GetActorLocation()))
        {
            if (!SecondVolume->ContainsPoint(Companion->GetActorLocation())) Finish(false, TEXT("도착 지점이 두 번째 Volume 밖입니다. 실행기 원점을 더 안쪽에 배치하세요"));
            else SetPhase(EPuzzleStageTestPhase::WaitPlayerEntry, TEXT("플레이어도 두 번째 방으로 들어와 주세요"));
        } break;
    case EPuzzleStageTestPhase::WaitPlayerEntry:
        if (SecondVolume->ContainsPoint(Companion->GetActorLocation()) && SecondVolume->ContainsPoint(Player->GetActorLocation()))
        {
            if (auto* O = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>()) { O->RecordStageEvent(TEXT("scripted_stage_01"), true); O->RecordStageEvent(TEXT("scripted_stage_02"), false); }
            SetPhase(EPuzzleStageTestPhase::BrownAI1, TEXT("두 번째 방: AI 갈색 ① 조작"));
        } break;
    case EPuzzleStageTestPhase::BrownAI1:
        if (Activate(BrownAI1)) SetPhase(EPuzzleStageTestPhase::ApproachBrownPlayer, TEXT("다리 ①을 건너 플레이어 갈색 ② 근처로 이동; 경로 갱신 대기 포함")); break;
    case EPuzzleStageTestPhase::ApproachBrownPlayer:
        if (Approach(BrownPlayer)) SetPhase(EPuzzleStageTestPhase::BrownPlayer, TEXT("플레이어 갈색 ②를 E로 켜 주세요")); break;
    case EPuzzleStageTestPhase::BrownPlayer:
        if (ObservedActive(BrownPlayer)) SetPhase(EPuzzleStageTestPhase::BrownAI3, TEXT("다리 ②를 건너 AI 갈색 ③ 조작; 경로 갱신 대기 포함")); break;
    case EPuzzleStageTestPhase::BrownAI3:
        if (Activate(BrownAI3)) SetPhase(EPuzzleStageTestPhase::FinalAILever, TEXT("다리 ③을 건너 AI 노란 레버 조작; 경로 갱신 대기 포함")); break;
    case EPuzzleStageTestPhase::FinalAILever:
        if (Activate(FinalAILever)) SetPhase(EPuzzleStageTestPhase::FinalPlayerLever, TEXT("마지막 플레이어 노란 레버를 E로 켜 주세요")); break;
    case EPuzzleStageTestPhase::FinalPlayerLever:
        if (ObservedActive(FinalAILever) && ObservedActive(FinalPlayerLever)) SetPhase(EPuzzleStageTestPhase::MoveToExit, TEXT("마지막 문 뒤 ExitZone으로 AI 이동; 경로 갱신 대기 포함")); break;
    case EPuzzleStageTestPhase::MoveToExit:
        if (MoveToPoint(ExitZone->GetComponentLocation())) SetPhase(EPuzzleStageTestPhase::WaitBothAtExit, TEXT("플레이어도 마지막 문 뒤 초록 출구 구역으로 이동하세요")); break;
    case EPuzzleStageTestPhase::WaitBothAtExit:
        if (BothAtExit())
        {
            if (auto* O = GetWorld()->GetSubsystem<UPuzzleObservationSubsystem>()) O->RecordStageEvent(TEXT("scripted_stage_02"), true);
            Finish(true, TEXT("두 캐릭터 출구 도착 — 스테이지 순서 고정 시험 완료"));
        } break;
    default: break;
    }
}
