#pragma once

#include "CoreMinimal.h"

class APuzzleLabAIBridge;
class SWidget;

/** Local development UI. No model, microphone, or puzzle completion is invoked. */
TSharedRef<SWidget> MakePuzzleDebugStagePanel(APuzzleLabAIBridge* Bridge);
