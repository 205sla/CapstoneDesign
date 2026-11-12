#pragma once

#include "CoreMinimal.h"
#include "Blueprint/UserWidget.h"
#include "PuzzleClearWidget.generated.h"

class UTextBlock;

/** Non-interactive, short-lived clear notification. Does not change game input. */
UCLASS()
class CAPSTONEDESIGN_API UPuzzleClearWidget : public UUserWidget
{
    GENERATED_BODY()
public:
    void Configure(const FText& Message, float Duration);

protected:
    virtual TSharedRef<SWidget> RebuildWidget() override;
    virtual void NativeConstruct() override;
    virtual void NativeTick(const FGeometry& Geometry, float DeltaTime) override;

private:
    UPROPERTY(Transient) TObjectPtr<UTextBlock> MessageText;
    FText ClearMessage;
    float DisplaySeconds = 5.f;
    float Elapsed = 0.f;
};
