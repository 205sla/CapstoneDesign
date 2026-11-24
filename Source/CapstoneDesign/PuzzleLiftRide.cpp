#include "PuzzleLabAIBridge.h"
#include "PuzzleAgentMemoryComponent.h"
#include "RainbowPuzzleMechanism.h"
#include "Components/CapsuleComponent.h"
#include "Components/StaticMeshComponent.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Engine/World.h"

namespace PuzzleLift
{
    bool Aboard(const APawn* Pawn, const ARainbowPuzzleMechanism* Lift)
    {
        return IsValid(Pawn) && Pawn->GetMovementBaseObject() == Lift->MechanismMesh.Get();
    }

    bool WalkableFloor(ACharacter* Character, const FVector& Point, float Step, FHitResult& Hit)
    {
        FCollisionQueryParams Query(SCENE_QUERY_STAT(PuzzleLiftWalk), false, Character);
        const auto* Capsule = Character->GetCapsuleComponent();
        const FVector Up = FVector::UpVector;
        if (Character->GetWorld()->LineTraceSingleByChannel(Hit, Point + Up * Step,
            Point - Up * (Step + 4), Capsule->GetCollisionObjectType(), Query) &&
            Character->GetCharacterMovement()->IsWalkable(Hit)) return true;
        const float Radius = Capsule->GetScaledCapsuleRadius() * .65f;
        return Character->GetWorld()->SweepSingleByChannel(Hit, Point + Up * (Radius + Step),
            Point + Up * (Radius - Step - 4), FQuat::Identity, Capsule->GetCollisionObjectType(),
            FCollisionShape::MakeSphere(Radius), Query) && !Hit.bStartPenetrating &&
            Character->GetCharacterMovement()->IsWalkable(Hit);
    }

    // Short physical walks around a dock only. Sample support at capsule-sized
    // intervals so a distant floor across an open shaft cannot become an exit.
    bool SupportedWalk(ACharacter* Character, const FVector& Feet, const FVector& Goal)
    {
        const auto* Move = Character->GetCharacterMovement();
        const float Length = FVector::Dist2D(Feet, Goal);
        const int32 Samples = FMath::Max(1, FMath::CeilToInt(Length / 24.f));
        FVector Prev = Feet;
        for (int32 I = 1; I <= Samples; ++I)
        {
            FVector P = FMath::Lerp(Feet, Goal, double(I) / Samples); P.Z = Prev.Z;
            FHitResult Hit;
            if (!WalkableFloor(Character, P, Move->MaxStepHeight + 3, Hit)) return false;
            Prev = Hit.ImpactPoint;
        }
        return FMath::Abs(Prev.Z - Goal.Z) <= Move->MaxStepHeight + 3;
    }

    // The edge of an axis-aligned box need not be on a round or sloped deck.
    // Use a real walkable surface on the cabin instead of an invented edge height.
    TOptional<FVector> BoardingPoint(ACharacter* Character, const ARainbowPuzzleMechanism* Lift)
    {
        const FBox Box = Lift->MechanismMesh->Bounds.GetBox();
        FVector Center = Box.GetCenter(); Center.Z = Box.Max.Z;
        FHitResult Hit;
        if (WalkableFloor(Character, Center, Character->GetCharacterMovement()->MaxStepHeight + 3, Hit) &&
            Hit.GetComponent() == Lift->MechanismMesh.Get()) return Hit.ImpactPoint;
        return {};
    }

    TOptional<FVector> ExitPoint(ACharacter* Character, const ARainbowPuzzleMechanism* Lift, const FVector& Feet)
    {
        const FBox Box = Lift->MechanismMesh->Bounds.GetBox();
        const FVector Center = Box.GetCenter(), Extent = Box.GetExtent();
        const float Radius = Character->GetCapsuleComponent()->GetScaledCapsuleRadius();
        TOptional<FVector> Best;
        for (int32 I = 0; I < 16; ++I)
        {
            const double Angle = 2. * UE_PI * I / 16;
            const FVector Direction(FMath::Cos(Angle), FMath::Sin(Angle), 0);
            const double Edge = FMath::Min(Extent.X / FMath::Max(0.0001, FMath::Abs(Direction.X)),
                Extent.Y / FMath::Max(0.0001, FMath::Abs(Direction.Y)));
            FVector P = Center + Direction * (Edge + Radius * 1.8); P.Z = Feet.Z;
            FHitResult Hit;
            if (!WalkableFloor(Character, P, Character->GetCharacterMovement()->MaxStepHeight + 3, Hit) ||
                Hit.GetActor() == Lift || !Hit.GetComponent() || Hit.GetComponent()->Mobility != EComponentMobility::Static ||
                !SupportedWalk(Character, Feet, Hit.ImpactPoint)) continue;
            if (!Best || FVector::DistSquared(Feet, Hit.ImpactPoint) < FVector::DistSquared(Feet, *Best)) Best = Hit.ImpactPoint;
        }
        return Best;
    }
}

bool UPuzzleLabAIComponent::CanStandOnLift(const ARainbowPuzzleMechanism* Lift, FString* Failure) const
{
    const auto Reject = [&](const TCHAR* Reason) { if (Failure) *Failure = Reason; return false; };
    auto* Character = Cast<ACharacter>(Companion());
    const auto* Memory = AgentMemory();
    if (!IsValid(Lift) || !Character || !Memory || !Memory->CanCurrentlyObserve(Lift) ||
        !IsValid(Lift->MechanismMesh) || Lift->EffectColor != ERainbowPuzzleColor::Purple)
        return Reject(TEXT("lift_unobserved"));
    if (!Lift->bConfigurationValid || !Lift->bPowered || Lift->bBlocked)
        return Reject(TEXT("lift_unavailable"));
    if (Lift->bMoving || (!Lift->bAtStart && !Lift->bAtEnd))
        return Reject(TEXT("lift_not_docked"));
    if (!Character->GetCharacterMovement()->IsMovingOnGround()) return Reject(TEXT("lift_rider_airborne"));
    const FVector Feet = Character->GetCharacterMovement()->GetActorFeetLocation();
    const FBox Box = Lift->MechanismMesh->Bounds.GetBox();
    if (FVector::Dist2D(Box.GetClosestPointTo(Feet), Feet) > 300.f)
        return Reject(TEXT("lift_dock_too_far"));
    const auto Board = PuzzleLift::BoardingPoint(Character, Lift);
    if (!Board) return Reject(TEXT("lift_deck_unwalkable"));
    if (!PuzzleLift::SupportedWalk(Character, Feet, *Board)) return Reject(TEXT("lift_boarding_unsupported"));
    return true;
}

bool UPuzzleLabAIComponent::CanBoardLift(const ARainbowPuzzleMechanism* Lift, const FString& Id, bool bUpper) const
{
    const auto* Memory = AgentMemory();
    auto* Character = Cast<ACharacter>(Companion());
    if (!IsValid(Lift) || !Character || !Memory || !Memory->CanCurrentlyObserve(Lift) ||
        !IsValid(Lift->MechanismMesh) || Lift->EffectColor != ERainbowPuzzleColor::Purple ||
        !Lift->bConfigurationValid || !Lift->bPowered || Lift->bBlocked || !Memory->SeenLiftStop(Id, bUpper)) return false;
    const auto Source = Memory->SeenLiftStop(Id, !bUpper);
    if (!Source) return false;
    const bool bDocked = !Lift->bMoving && (bUpper ? Lift->bAtStart : Lift->bAtEnd);
    if (PuzzleLift::Aboard(Character, Lift)) return bDocked;
    if (bDocked) return CanStandOnLift(Lift);
    const FVector Feet = Character->GetCharacterMovement()->GetActorFeetLocation();
    const FBox Box = Lift->MechanismMesh->Bounds.GetBox().ShiftBy(*Source - Lift->MechanismMesh->GetComponentLocation());
    FVector Boarding = Box.GetClosestPointTo(Feet); Boarding.Z = Box.Max.Z;
    return Character->GetCharacterMovement()->IsMovingOnGround() && FVector::Dist2D(Boarding, Feet) <= 300.f &&
        FMath::Abs(Boarding.Z - Feet.Z) <= Character->GetCharacterMovement()->MaxStepHeight + 3 &&
        FVector::Dist2D(Boarding, Feet) >= Character->GetCapsuleComponent()->GetScaledCapsuleRadius();
}

void UPuzzleLabAIComponent::TickLiftRide(double Now)
{
    auto* Lift = Cast<ARainbowPuzzleMechanism>(ActiveTarget.Get());
    auto* Character = Cast<ACharacter>(ActivePawn.Get());
    if (!Character || !Lift || !ActiveTargetValid() || !IsValid(Lift->MechanismMesh) ||
        !Lift->bConfigurationValid || !Lift->bPowered || (bRideTogether && (!RidePartner.IsValid() || RidePartner.Get() != PlayerPawn())))
    { Finish(TEXT("failed"), TEXT("Lift or rider unavailable"), TEXT("lift_unavailable")); return; }
    if (Now >= Deadline)
    { Finish(TEXT("failed"), TEXT("Lift trip timed out"), TEXT("lift_timeout")); return; }

    const bool bAtSource = !Lift->bMoving && (bRideUpper ? Lift->bAtStart : Lift->bAtEnd);
    const bool bAtGoal = !Lift->bMoving && (bRideUpper ? Lift->bAtEnd : Lift->bAtStart);
    if (bBoardLiftOnly && !bAtSource)
    { Finish(TEXT("failed"), TEXT("Platform departed before boarding completed"), TEXT("lift_departed")); return; }
    const bool bAboard = PuzzleLift::Aboard(Character, Lift);
    const bool bPartnerAboard = PuzzleLift::Aboard(RidePartner.Get(), Lift);
    const FVector Feet = Character->GetCharacterMovement()->GetActorFeetLocation();
    auto Phase = [&](const FString& Name) {
        if (LastRidePhase != Name || Now >= NextHeartbeat)
        {
            const FString Evidence = FString::Printf(TEXT("{\"confirmed\":true,\"detail\":\"Lift contact sampled\",\"ai_boarded\":%s,\"pair_boarded\":%s,\"pair_at_stop\":%s}"),
                bRideBoarded ? TEXT("true") : TEXT("false"), bRidePairBoarded ? TEXT("true") : TEXT("false"),
                bRideHumanAtDestination ? TEXT("true") : TEXT("false"));
            ReportGameAction(ActiveOperation, TEXT("running"), Name, Evidence, TEXT(""));
            LastRidePhase = Name; NextHeartbeat = Now + 1.;
        }
    };
    if (!bRideBoarded)
    {
        if (!bAtSource) { Phase(TEXT("waiting_lift")); return; }
        const FBox Deck = Lift->MechanismMesh->Bounds.GetBox();
        // Landing geometry may overlap the deck at its edges. Move clear of
        // that geometry before signaling that the lever operator can depart.
        const FVector DeckOffset = Feet - Deck.GetCenter();
        const bool bInside = FMath::Abs(DeckOffset.X) <= Deck.GetExtent().X * .45 &&
            FMath::Abs(DeckOffset.Y) <= Deck.GetExtent().Y * .45;
        if (!bAboard || !bInside)
        {
            const auto Boarding = PuzzleLift::BoardingPoint(Character, Lift);
            if (!Boarding)
            { Finish(TEXT("failed"), TEXT("No walkable surface on the cabin"), TEXT("lift_deck_unwalkable")); return; }
            const FVector Board = *Boarding;
            auto* Movement = Character->GetCharacterMovement();
            if (!(bBoardingJumpUsed && Movement->IsFalling()) && !PuzzleLift::SupportedWalk(Character, Feet, Board))
            { Finish(TEXT("failed"), TEXT("Boarding path has no continuous support"), TEXT("lift_boarding_blocked")); return; }
            if (LastRidePhase != TEXT("boarding_lift") || FVector::Dist2D(BoardingProgressPosition, Feet) >= 15.)
            {
                BoardingProgressAt = Now; BoardingProgressPosition = Feet;
            }
            // A supported path can still have a raised lip. Use the ordinary
            // Character jump once toward this docked cabin.
            if (!bBoardingJumpUsed && Now - BoardingProgressAt > .65 && Character->CanJump())
            { Character->Jump(); bBoardingJumpUsed = true; BoardingProgressAt = Now; }
            else if (bBoardingJumpUsed) Character->StopJumping();
            if (Now - BoardingProgressAt > 3.)
            { Finish(TEXT("failed"), TEXT("Could not enter the docked cabin"), TEXT("lift_boarding_blocked")); return; }
            Character->AddMovementInput((Board - Feet).GetSafeNormal2D(), 1.f);
            Phase(TEXT("boarding_lift")); return;
        }
        Character->StopJumping();
        Character->GetCharacterMovement()->StopMovementImmediately();
        bRideBoarded = true;
    }
    if (bBoardLiftOnly)
    { Finish(TEXT("completed"), TEXT("Companion is standing on the docked platform; no lift trip requested")); return; }
    if (!bRideAtDestination)
    {
        if (!bAboard)
        {
            // Descending decks can briefly clear CharacterMovement's floor
            // during a physics step. No stop or arrival evidence until recontact.
            if (RideContactLostAt == 0) RideContactLostAt = Now;
            if (Now - RideContactLostAt > .45)
                Finish(TEXT("failed"), TEXT("Companion lost platform contact"), TEXT("lift_contact_lost"));
            return;
        }
        RideContactLostAt = 0;
        if (bAtSource && bPartnerAboard) bRidePairBoarded = true;
        if (bRideTogether && !bPartnerAboard)
        {
            if (!bAtSource) { Finish(TEXT("failed"), TEXT("Platform left without both riders"), TEXT("lift_party_separated")); return; }
            Phase(TEXT("waiting_rider")); return;
        }
        if (!bAtGoal) { Phase(TEXT("riding_lift")); return; }
        bRideHumanAtDestination = bRidePairBoarded && bPartnerAboard;
        if (bRideTogether && !bRideHumanAtDestination)
        { Finish(TEXT("failed"), TEXT("Joint arrival unconfirmed"), TEXT("lift_party_separated")); return; }
        bRideAtDestination = true;
    }
    if (!bAtGoal) { Finish(TEXT("failed"), TEXT("Lift moved before disembarkation"), TEXT("lift_departed")); return; }
    if (!bAboard && LiftExit && Character->GetCharacterMovement()->IsMovingOnGround() &&
        FVector::Dist2D(Feet, *LiftExit) < Character->GetCapsuleComponent()->GetScaledCapsuleRadius() &&
        FMath::Abs(Feet.Z - LiftExit->Z) < Character->GetCharacterMovement()->MaxStepHeight)
    { Finish(TEXT("completed"), TEXT("Companion disembarked on the observed destination landing")); return; }
    if (!LiftExit || !PuzzleLift::SupportedWalk(Character, Feet, *LiftExit))
        LiftExit = PuzzleLift::ExitPoint(Character, Lift, Feet);
    if (!LiftExit) { Finish(TEXT("failed"), TEXT("No walkable landing beside this stop"), TEXT("lift_no_landing")); return; }
    if (LastRidePhase != TEXT("leaving_lift"))
        UE_LOG(LogTemp, Display, TEXT("Puzzle lift landing: feet %s destination %s"), *Feet.ToCompactString(), *LiftExit->ToCompactString());
    Phase(TEXT("leaving_lift"));
    Character->AddMovementInput((*LiftExit - Feet).GetSafeNormal2D(), 1.f);
}
