#pragma once

#include "CoreMinimal.h"

/** Streaming mono conversion. Fractional position and low-pass state survive callbacks. */
class FGPTLivePCM
{
public:
    void Append(const float* Interleaved, int32 Frames, int32 Channels, int32 Rate, TArray<uint8>& Out)
    {
        if (!Interleaved || Frames <= 0 || Channels < 1 || Channels > 32 || Rate < 8000 || Rate > 192000) return;
        if (InputRate != Rate) { *this = FGPTLivePCM(); InputRate = Rate; ConfigureFilter(); }
        const double Step = static_cast<double>(Rate) / 24000.0;
        for (int32 F = 0; F < Frames; ++F)
        {
            double Mono = 0;
            for (int32 C = 0; C < Channels; ++C)
            {
                const float Sample = Interleaved[F * Channels + C];
                Mono += FMath::IsFinite(Sample) ? Sample : 0;
            }
            Mono /= Channels;
            // Two-pole Butterworth low-pass before downsampling (8 kHz voice bandwidth).
            const double Filtered = B0 * Mono + Z1;
            Z1 = B1 * Mono - A1 * Filtered + Z2;
            Z2 = B2 * Mono - A2 * Filtered;
            while (NextPosition <= FrameIndex)
            {
                const double Alpha = FMath::Clamp(NextPosition - (FrameIndex - 1.0), 0.0, 1.0);
                const double Value = FrameIndex == 0 ? Filtered : FMath::Lerp(Previous, Filtered, Alpha);
                const int16 PCM = static_cast<int16>(FMath::Clamp(FMath::RoundToInt(Value * 32767.0), -32768, 32767));
                Out.Add(static_cast<uint8>(PCM & 0xff));
                Out.Add(static_cast<uint8>((static_cast<uint16>(PCM) >> 8) & 0xff));
                NextPosition += Step;
            }
            Previous = Filtered;
            ++FrameIndex;
        }
    }
private:
    void ConfigureFilter()
    {
        const double K = FMath::Tan(PI * FMath::Min(8000.0, InputRate * 0.4) / InputRate);
        const double Norm = 1.0 / (1.0 + FMath::Sqrt(2.0) * K + K * K);
        B0 = K * K * Norm; B1 = 2 * B0; B2 = B0;
        A1 = 2 * (K * K - 1) * Norm; A2 = (1 - FMath::Sqrt(2.0) * K + K * K) * Norm;
    }
    int32 InputRate = 0;
    int64 FrameIndex = 0;
    double NextPosition = 0, Previous = 0, Z1 = 0, Z2 = 0;
    double B0 = 1, B1 = 0, B2 = 0, A1 = 0, A2 = 0;
};
