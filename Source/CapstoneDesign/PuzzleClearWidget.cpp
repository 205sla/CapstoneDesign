#include "PuzzleClearWidget.h"
#include "Blueprint/WidgetTree.h"
#include "Components/Border.h"
#include "Components/CanvasPanel.h"
#include "Components/CanvasPanelSlot.h"
#include "Components/TextBlock.h"
#include "Styling/CoreStyle.h"

void UPuzzleClearWidget::Configure(const FText& Message, float Duration)
{
    ClearMessage = Message;
    DisplaySeconds = FMath::Max(1.f, Duration);
    if (MessageText) MessageText->SetText(ClearMessage);
}

TSharedRef<SWidget> UPuzzleClearWidget::RebuildWidget()
{
    if (!WidgetTree) WidgetTree = NewObject<UWidgetTree>(this);
    if (!WidgetTree->RootWidget)
    {
        auto* Canvas = WidgetTree->ConstructWidget<UCanvasPanel>();
        WidgetTree->RootWidget = Canvas;
        auto* Banner = WidgetTree->ConstructWidget<UBorder>();
        Banner->SetBrushColor(FLinearColor(0.015f, 0.035f, 0.06f, 0.9f));
        Banner->SetPadding(FMargin(32));
        Banner->SetHorizontalAlignment(HAlign_Center);
        Banner->SetVerticalAlignment(VAlign_Center);
        auto* BannerSlot = Canvas->AddChildToCanvas(Banner);
        BannerSlot->SetAnchors(FAnchors(0.5f, 0.42f));
        BannerSlot->SetAlignment(FVector2D(0.5f, 0.5f));
        BannerSlot->SetPosition(FVector2D::ZeroVector);
        BannerSlot->SetSize(FVector2D(760, 180));
        MessageText = WidgetTree->ConstructWidget<UTextBlock>();
        MessageText->SetText(ClearMessage);
        MessageText->SetFont(FCoreStyle::GetDefaultFontStyle("Bold", 48));
        MessageText->SetColorAndOpacity(FSlateColor(FLinearColor(0.7f, 1.f, 0.84f)));
        MessageText->SetJustification(ETextJustify::Center);
        MessageText->SetAutoWrapText(true);
        Banner->SetContent(MessageText);
    }
    return Super::RebuildWidget();
}

void UPuzzleClearWidget::NativeConstruct()
{
    Super::NativeConstruct();
    Elapsed = 0.f;
    SetVisibility(ESlateVisibility::HitTestInvisible);
    SetRenderOpacity(0.f);
}

void UPuzzleClearWidget::NativeTick(const FGeometry& Geometry, float DeltaTime)
{
    Super::NativeTick(Geometry, DeltaTime);
    Elapsed += DeltaTime;
    const float FadeIn = FMath::Clamp(Elapsed / 0.35f, 0.f, 1.f);
    const float FadeOut = FMath::Clamp((DisplaySeconds - Elapsed) / 0.5f, 0.f, 1.f);
    SetRenderOpacity(FMath::Min(FadeIn, FadeOut));
    if (Elapsed >= DisplaySeconds) RemoveFromParent();
}
