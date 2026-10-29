#pragma once

#include "CoreMinimal.h"

// The network's PCM clock need not advance at the audio device's wall clock.
// A fixed jitter reserve cannot cover sustained drift. Gently match consumption
// to measured supply while keeping a bounded reserve. No samples are discarded.
// UAudioComponent's pitch multiplier changes speed and pitch together; the
// correction is deliberately limited and slewed, never changed per packet.
struct FGPTLivePlaybackClock
{
    struct FArrival { double At; int64 Bytes; };
    TArray<FArrival> Arrivals;
    int64 ReceivedBytes = 0;
    double LastUpdateAt = -1;
    double SupplyRate = 1;
    double Rate = 1;
    double SmoothedQueueMs = 500;

    void Observe(double Now, int32 Bytes)
    {
        ReceivedBytes += Bytes;
        Arrivals.Add({Now, ReceivedBytes});
        // Retain one endpoint just outside a rolling four-second window.
        while (Arrivals.Num() > 2 && Arrivals[1].At < Now - 4.0) Arrivals.RemoveAt(0);
        const double Span = Now - Arrivals[0].At;
        if (Span >= 1.0)
            SupplyRate = FMath::Clamp((ReceivedBytes - Arrivals[0].Bytes) / (48000.0 * Span), 0.85, 1.15);
    }

    double Update(double Now, int32 QueuedBytes, bool bPlaying)
    {
        const double Delta = LastUpdateAt < 0 ? 0 : FMath::Clamp(Now - LastUpdateAt, 0.0, 0.1);
        LastUpdateAt = Now;
        if (!bPlaying) return Rate;
        const double Blend = 1.0 - FMath::Exp(-Delta / 0.5);
        SmoothedQueueMs += (QueuedBytes / 48.0 - SmoothedQueueMs) * Blend;
        const double Target = FMath::Clamp(SupplyRate + (SmoothedQueueMs - 500.0) / 5000.0, 0.90, 1.04);
        Rate += FMath::Clamp(Target - Rate, -0.03 * Delta, 0.03 * Delta);
        return Rate;
    }
};
