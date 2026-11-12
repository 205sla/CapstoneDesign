#include "NPCCommandWidget.h"
#include "NPCCommandComponent.h"
#include "Blueprint/WidgetTree.h"
#include "Blueprint/WidgetBlueprintLibrary.h"
#include "Components/CanvasPanel.h"
#include "Components/CanvasPanelSlot.h"
#include "Components/VerticalBox.h"
#include "Components/Border.h"
#include "Components/TextBlock.h"
#include "Components/EditableTextBox.h"
#include "Components/Button.h"
#include "Components/HorizontalBox.h"
#include "Components/Image.h"
#include "Brushes/SlateColorBrush.h"
#include "GameFramework/PlayerController.h"
#include "Input/Reply.h"

TSharedRef<SWidget> UNPCCommandWidget::RebuildWidget()
{
    if (!WidgetTree) WidgetTree = NewObject<UWidgetTree>(this);
    if (!WidgetTree->RootWidget)
    {
        UCanvasPanel* Canvas = WidgetTree->ConstructWidget<UCanvasPanel>();
        Canvas->SetVisibility(ESlateVisibility::SelfHitTestInvisible);
        WidgetTree->RootWidget = Canvas;
        // Center anchors keep the crosshair aligned when the viewport or DPI scale changes.
        // These decorative images must never intercept gameplay/UI mouse input.
        const auto AddCrosshairBar = [this, Canvas](const TCHAR* Name, const FVector2D& Size,
            const FLinearColor& Color, int32 ZOrder)
        {
            UImage* Bar = WidgetTree->ConstructWidget<UImage>(UImage::StaticClass(), FName(Name));
            Bar->SetBrush(FSlateColorBrush(Color));
            Bar->SetVisibility(ESlateVisibility::HitTestInvisible);
            UCanvasPanelSlot* Slot = Canvas->AddChildToCanvas(Bar);
            Slot->SetAnchors(FAnchors(0.5f, 0.5f));
            Slot->SetAlignment(FVector2D(0.5f, 0.5f));
            Slot->SetPosition(FVector2D::ZeroVector);
            Slot->SetSize(Size);
            Slot->SetZOrder(ZOrder);
        };
        AddCrosshairBar(TEXT("CrosshairOutlineHorizontal"), FVector2D(22, 4), FLinearColor::Black, 0);
        AddCrosshairBar(TEXT("CrosshairOutlineVertical"), FVector2D(4, 22), FLinearColor::Black, 0);
        AddCrosshairBar(TEXT("CrosshairHorizontal"), FVector2D(20, 2), FLinearColor::White, 1);
        AddCrosshairBar(TEXT("CrosshairVertical"), FVector2D(2, 20), FLinearColor::White, 1);
        UBorder* Background = WidgetTree->ConstructWidget<UBorder>();
        Background->SetBrushColor(FLinearColor(0.015f, 0.025f, 0.05f, 0.94f));
        Background->SetPadding(FMargin(14));
        UCanvasPanelSlot* CanvasSlot = Canvas->AddChildToCanvas(Background);
        CanvasSlot->SetAnchors(FAnchors(0, 1));
        CanvasSlot->SetAlignment(FVector2D(0, 1));
        CanvasSlot->SetPosition(FVector2D(20, -20));
        CanvasSlot->SetSize(FVector2D(620, 240));
        UVerticalBox* Body = WidgetTree->ConstructWidget<UVerticalBox>();
        Background->SetContent(Body);
        UTextBlock* Title = WidgetTree->ConstructWidget<UTextBlock>();
        Title->SetText(FText::FromString(TEXT("협동 AI · Tab으로 명령창 열기 / 닫기")));
        Body->AddChildToVerticalBox(Title);
        Status = WidgetTree->ConstructWidget<UTextBlock>();
        Status->SetAutoWrapText(true);
        Body->AddChildToVerticalBox(Status);
        Controls = WidgetTree->ConstructWidget<UVerticalBox>();
        Body->AddChildToVerticalBox(Controls);
        Input = WidgetTree->ConstructWidget<UEditableTextBox>();
        Input->SetHintText(FText::FromString(TEXT("예: 가까운 발판으로 가 / AI 발판에서 기다려")));
        Input->OnTextCommitted.AddDynamic(this, &ThisClass::Committed);
        Controls->AddChildToVerticalBox(Input);
        UHorizontalBox* Buttons = WidgetTree->ConstructWidget<UHorizontalBox>();
        Controls->AddChildToVerticalBox(Buttons);
        UButton* SendButton = WidgetTree->ConstructWidget<UButton>();
        UTextBlock* SendText = WidgetTree->ConstructWidget<UTextBlock>();
        SendText->SetText(FText::FromString(TEXT("  전송 (Enter)  ")));
        SendButton->SetContent(SendText);
        SendButton->OnClicked.AddDynamic(this, &ThisClass::Send);
        Buttons->AddChildToHorizontalBox(SendButton);
        UButton* StopButton = WidgetTree->ConstructWidget<UButton>();
        UTextBlock* StopText = WidgetTree->ConstructWidget<UTextBlock>();
        StopText->SetText(FText::FromString(TEXT("  즉시 정지  ")));
        StopButton->SetContent(StopText);
        StopButton->OnClicked.AddDynamic(this, &ThisClass::Stop);
        Buttons->AddChildToHorizontalBox(StopButton);
        UButton* CloseButton = WidgetTree->ConstructWidget<UButton>();
        UTextBlock* CloseText = WidgetTree->ConstructWidget<UTextBlock>();
        CloseText->SetText(FText::FromString(TEXT("  닫고 게임으로  ")));
        CloseButton->SetContent(CloseText);
        CloseButton->OnClicked.AddDynamic(this, &ThisClass::CloseInput);
        Buttons->AddChildToHorizontalBox(CloseButton);
        Controls->SetVisibility(ESlateVisibility::Collapsed);
    }
    return Super::RebuildWidget();
}

void UNPCCommandWidget::NativeTick(const FGeometry& Geometry, float DeltaTime)
{
    Super::NativeTick(Geometry, DeltaTime);
    if (Status && CommandSource)
        Status->SetText(FText::FromString(CommandSource->CooperativeStatus + TEXT("\n") + CommandSource->LastStatus + TEXT("\n") + CommandSource->LastDecision));
}

void UNPCCommandWidget::ToggleInput()
{
    if (bInputOpen) { CloseInput(); return; }
    APlayerController* PC = GetOwningPlayer();
    if (!PC || !Input) return;
    bInputOpen = true;
    bPreviousCursor = PC->bShowMouseCursor;
    Controls->SetVisibility(ESlateVisibility::Visible);
    PC->bShowMouseCursor = true;
    FInputModeUIOnly Mode;
    Mode.SetWidgetToFocus(Input->TakeWidget());
    Mode.SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock);
    PC->SetInputMode(Mode);
    PC->FlushPressedKeys();
    Input->SetKeyboardFocus();
}

void UNPCCommandWidget::CloseInput()
{
    if (!bInputOpen) return;
    bInputOpen = false;
    if (Controls) Controls->SetVisibility(ESlateVisibility::Collapsed);
    if (APlayerController* PC = GetOwningPlayer())
    {
        PC->bShowMouseCursor = bPreviousCursor;
        PC->SetInputMode(FInputModeGameOnly());
        PC->FlushPressedKeys();
        UWidgetBlueprintLibrary::SetFocusToGameViewport();
    }
}

FReply UNPCCommandWidget::NativeOnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
    if (bInputOpen && Event.GetKey() == EKeys::Tab)
    { CloseInput(); return FReply::Handled(); }
    return Super::NativeOnPreviewKeyDown(Geometry, Event);
}

void UNPCCommandWidget::Send()
{
    if (!Input) return;
    const FString Text = Input->GetText().ToString().TrimStartAndEnd();
    Input->SetText(FText::GetEmpty());
    CloseInput();
    if (CommandSource && !Text.IsEmpty()) CommandSource->SubmitCommand(Text);
}
void UNPCCommandWidget::Stop() { if (CommandSource) CommandSource->StopCommand(); }
void UNPCCommandWidget::Committed(const FText& Text, ETextCommit::Type Method) { if (Method == ETextCommit::OnEnter) Send(); }
