#include "PuzzleDebugStage.h"
#include "PuzzleStageRespawnManager.h"
#include "PuzzleContextVolume.h"
#include "PuzzleLabAIBridge.h"
#include "GPTLiveVoiceComponent.h"
#include "Engine/TargetPoint.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Styling/CoreStyle.h"
#include "Widgets/SCompoundWidget.h"
#include "Widgets/SNullWidget.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SComboBox.h"
#include "Widgets/Text/STextBlock.h"

namespace PuzzleDebugStage
{
    bool HasMarkers(const APuzzleContextVolume* Stage)
    {
        return IsValid(Stage) && !Stage->PuzzleId.IsNone() &&
            IsValid(Stage->PlayerRespawnPoint) && IsValid(Stage->AIRespawnPoint) &&
            Stage->PlayerRespawnPoint != Stage->AIRespawnPoint &&
            Stage->PlayerRespawnPoint->GetWorld() == Stage->GetWorld() &&
            Stage->AIRespawnPoint->GetWorld() == Stage->GetWorld() &&
            !Stage->PlayerRespawnPoint->GetActorLocation().ContainsNaN() &&
            !Stage->AIRespawnPoint->GetActorLocation().ContainsNaN();
    }

    FText Label(FName Id)
    {
        const FString Name = Id.ToString();
        if (Name.StartsWith(TEXT("Stage_")) && Name.Mid(6).IsNumeric())
            return FText::FromString(FString::Printf(TEXT("%d 스테이지"), FCString::Atoi(*Name.Mid(6))));
        return FText::FromName(Id);
    }
}

TArray<FName> APuzzleStageRespawnManager::GetDebugStartStageIds() const
{
    TArray<FName> Result;
#if !UE_BUILD_SHIPPING
    if (!GetWorld()) return Result;
    TMap<FName, int32> Counts;
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It) ++Counts.FindOrAdd(It->PuzzleId);
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It)
        if (PuzzleDebugStage::HasMarkers(*It) && Counts.FindRef(It->PuzzleId) == 1) Result.Add(It->PuzzleId);
    Result.Sort(FNameLexicalLess());
#endif
    return Result;
}

bool APuzzleStageRespawnManager::CanSetDebugStartStage() const
{
#if UE_BUILD_SHIPPING
    return false;
#else
    if (!GetWorld() || !GetWorld()->IsGameWorld() || bRespawning || !IsValid(Companion)) return false;
    const auto* Player = UGameplayStatics::GetPlayerCharacter(this, 0);
    if (!IsValid(Player) || Player == Companion) return false;
    // Check at the mutation boundary too, not just in the disabled UI.
    for (TActorIterator<AGPTLivePrintBridge> It(GetWorld()); It; ++It)
        if (It->Voice && !It->Voice->CanConfigureBeforeVoice()) return false;
    return true;
#endif
}

bool APuzzleStageRespawnManager::TrySetDebugStartStage(FName StageId, FString& Result)
{
    if (!CanSetDebugStartStage())
    {
        Result = TEXT("음성 연결 전, 플레이어와 동료가 준비된 상태에서만 적용할 수 있습니다. Play를 다시 시작하세요.");
        return false;
    }
    APuzzleContextVolume* Selected = nullptr;
    int32 Matches = 0;
    for (TActorIterator<APuzzleContextVolume> It(GetWorld()); It; ++It)
        if (It->PuzzleId == StageId) { Selected = *It; ++Matches; }
    if (Matches != 1 || !PuzzleDebugStage::HasMarkers(Selected))
    {
        Result = TEXT("해당 스테이지의 플레이어·AI 시작 지점을 확인할 수 없습니다.");
        return false;
    }
    auto* Player = UGameplayStatics::GetPlayerCharacter(this, 0);
    const FTransform PlayerBefore = Player->GetActorTransform(), AIBefore = Companion->GetActorTransform();
    if (!RespawnAt(Selected))
    {
        Player->SetActorTransform(PlayerBefore, false, nullptr, ETeleportType::TeleportPhysics);
        Companion->SetActorTransform(AIBefore, false, nullptr, ETeleportType::TeleportPhysics);
        Result = TEXT("시작 위치를 적용하지 못했습니다.");
        return false;
    }
    CurrentStage = Selected;
    const FRotator PlayerFacing(0.f, Selected->PlayerRespawnPoint->GetActorRotation().Yaw, 0.f);
    const FRotator AIFacing(0.f, Selected->AIRespawnPoint->GetActorRotation().Yaw, 0.f);
    Player->SetActorRotation(PlayerFacing, ETeleportType::TeleportPhysics);
    Companion->SetActorRotation(AIFacing, ETeleportType::TeleportPhysics);
    if (Player->GetController()) Player->GetController()->SetControlRotation(PlayerFacing);
    if (Companion->GetController()) Companion->GetController()->SetControlRotation(AIFacing);
    Result = PuzzleDebugStage::Label(StageId).ToString() + TEXT(" 시작 위치 적용 완료. 음성을 연결하세요.");
    UE_LOG(LogTemp, Display, TEXT("PuzzleDebugStart: stage=%s player=%s companion=%s voice_started=0 puzzle_state=unchanged"),
        *StageId.ToString(), *Player->GetActorLocation().ToString(), *Companion->GetActorLocation().ToString());
    return true;
}

class SPuzzleDebugStagePanel final : public SCompoundWidget
{
public:
    SLATE_BEGIN_ARGS(SPuzzleDebugStagePanel) {}
        SLATE_ARGUMENT(APuzzleStageRespawnManager*, Manager)
    SLATE_END_ARGS()

    void Construct(const FArguments& Args)
    {
        Manager = Args._Manager;
        for (FName Id : Manager->GetDebugStartStageIds()) Options.Add(MakeShared<FName>(Id));
        const auto Font = FCoreStyle::GetDefaultFontStyle("Regular", 17);
        ChildSlot
        [ SNew(SVerticalBox)
            + SVerticalBox::Slot().AutoHeight()
            [ SNew(STextBlock).Font(Font).Text(FText::FromString(TEXT("디버그 시작 스테이지"))) ]
            + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
            [ SNew(SHorizontalBox)
                + SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 5, 0)
                [ SNew(SComboBox<TSharedPtr<FName>>).OptionsSource(&Options)
                    .OnGenerateWidget_Lambda([Font](TSharedPtr<FName> Id)
                        { return SNew(STextBlock).Font(Font).Text(PuzzleDebugStage::Label(*Id)); })
                    .OnSelectionChanged_Lambda([this](TSharedPtr<FName> Id, ESelectInfo::Type) { Selected = Id; })
                    [ SNew(STextBlock).Font(Font).Text_Lambda([this]
                        { return Selected ? PuzzleDebugStage::Label(*Selected) : FText::FromString(TEXT("선택하세요 · 기본 시작 유지")); }) ] ]
                + SHorizontalBox::Slot().AutoWidth()
                [ SNew(SButton)
                    .IsEnabled_Lambda([this] { return Selected && Manager.IsValid() && Manager->CanSetDebugStartStage(); })
                    .OnClicked_Lambda([this]
                    {
                        if (Selected && Manager.IsValid()) Manager->TrySetDebugStartStage(*Selected, Status);
                        return FReply::Handled();
                    })
                    [ SNew(STextBlock).Font(Font).Text(FText::FromString(TEXT("적용"))) ] ] ]
            + SVerticalBox::Slot().AutoHeight()
            [ SNew(STextBlock).Font(FCoreStyle::GetDefaultFontStyle("Regular", 14)).AutoWrapText(true)
                .Text_Lambda([this] { return FText::FromString(Status.IsEmpty()
                    ? TEXT("둘의 시작 위치만 변경합니다. 음성 연결 후에는 Play를 다시 시작해야 변경할 수 있습니다.") : Status); }) ] ];
    }
private:
    TWeakObjectPtr<APuzzleStageRespawnManager> Manager;
    TArray<TSharedPtr<FName>> Options;
    TSharedPtr<FName> Selected;
    FString Status;
};

TSharedRef<SWidget> MakePuzzleDebugStagePanel(APuzzleLabAIBridge* Bridge)
{
#if !UE_BUILD_SHIPPING
    if (IsValid(Bridge) && Bridge->GetWorld())
        for (TActorIterator<APuzzleStageRespawnManager> It(Bridge->GetWorld()); It; ++It)
            if (It->Companion == Bridge->Companion && !It->GetDebugStartStageIds().IsEmpty())
                return SNew(SPuzzleDebugStagePanel).Manager(*It);
#endif
    return SNullWidget::NullWidget;
}
