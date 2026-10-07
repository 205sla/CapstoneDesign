#include "GPTLivePCM.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGPTLivePCMTest, "GPTLive.Native.StreamingPCM",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGPTLivePCMTest::RunTest(const FString& Parameters)
{
    for (const int32 Rate : {16000, 24000, 44100, 48000})
    {
        TArray<float> Input;
        Input.SetNum(Rate * 2); // One second of stereo tone.
        for (int32 I = 0; I < Rate; ++I)
            Input[I * 2] = Input[I * 2 + 1] = 0.25f * FMath::Sin(2.0 * PI * 440.0 * I / Rate);
        FGPTLivePCM Whole, Chunked;
        TArray<uint8> Expected, Actual;
        Whole.Append(Input.GetData(), Rate, 2, Rate, Expected);
        for (int32 I = 0; I < Rate; I += 317)
            Chunked.Append(Input.GetData() + I * 2, FMath::Min(317, Rate - I), 2, Rate, Actual);
        TestTrue(TEXT("Callback boundaries do not alter PCM output"), Expected == Actual);
        TestTrue(TEXT("One second becomes ~24000 complete int16 samples"), FMath::Abs(Actual.Num() - 48000) <= 4);
        TestEqual(TEXT("PCM16 alignment"), Actual.Num() % 2, 0);
    }
    FGPTLivePCM Silence;
    const float Stereo[] = { 1, -1, 1, -1, 1, -1, 1, -1 };
    TArray<uint8> Bytes;
    Silence.Append(Stereo, 4, 2, 24000, Bytes);
    TestTrue(TEXT("Opposite stereo channels downmix to silence"), Bytes.ContainsByPredicate([](uint8 B) { return B != 0; }) == false);
    return true;
}
#endif
