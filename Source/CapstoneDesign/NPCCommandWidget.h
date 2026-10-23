#pragma once
#include "CoreMinimal.h"
#include "Blueprint/UserWidget.h"
#include "NPCCommandWidget.generated.h"

class UNPCCommandComponent;
class UEditableTextBox;
class UTextBlock;
class UVerticalBox;

UCLASS()
class CAPSTONEDESIGN_API UNPCCommandWidget : public UUserWidget
{
    GENERATED_BODY()
public:
    UPROPERTY(Transient) TObjectPtr<UNPCCommandComponent> CommandSource;
    void ToggleInput();
    UFUNCTION()
    void CloseInput();
protected:
    virtual TSharedRef<SWidget> RebuildWidget() override;
    virtual void NativeTick(const FGeometry& Geometry, float DeltaTime) override;
    virtual FReply NativeOnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;
private:
    UPROPERTY(Transient) TObjectPtr<UEditableTextBox> Input;
    UPROPERTY(Transient) TObjectPtr<UTextBlock> Status;
    UPROPERTY(Transient) TObjectPtr<UVerticalBox> Controls;
    bool bInputOpen = false;
    bool bPreviousCursor = false;
    UFUNCTION() void Send();
    UFUNCTION() void Stop();
    UFUNCTION() void Committed(const FText& Text, ETextCommit::Type Method);
};
