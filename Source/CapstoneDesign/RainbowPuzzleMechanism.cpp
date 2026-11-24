#include "RainbowPuzzleMechanism.h"
#include "RainbowCoopDoorComponent.h"
#include "PuzzleObservationMetadata.h"
#include "PuzzleAgentMemoryComponent.h"
#include "Components/BoxComponent.h"
#include "Components/SceneComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/OverlapResult.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/DamageType.h"
#include "Kismet/GameplayStatics.h"
#include "NavigationSystem.h"
#include "PhysicsEngine/BodySetup.h"
#include "UObject/ConstructorHelpers.h"

namespace RainbowMechanism
{
    UPuzzleDeviceComponent* FindDevice(const AActor* Lever)
    {
        if (!IsValid(Lever)) return nullptr;
        TInlineComponentArray<UPuzzleDeviceComponent*> Devices;
        Lever->GetComponents(Devices);
        return Devices.Num() == 1 && IsValid(Devices[0]) ? Devices[0] : nullptr;
    }

    FString ExpectedColor(ERainbowPuzzleColor Color)
    {
        switch (Color)
        {
        case ERainbowPuzzleColor::Red: return TEXT("red");
        case ERainbowPuzzleColor::Orange: return TEXT("orange");
        case ERainbowPuzzleColor::Yellow: return TEXT("yellow");
        case ERainbowPuzzleColor::Green: return TEXT("green");
        case ERainbowPuzzleColor::Blue: return TEXT("blue");
        case ERainbowPuzzleColor::Indigo: return TEXT("indigo");
        case ERainbowPuzzleColor::Purple: return TEXT("purple");
        default: return TEXT("unknown");
        }
    }
}

ARainbowPuzzleMechanism::ARainbowPuzzleMechanism()
{
    PrimaryActorTick.bCanEverTick = true;
    PrimaryActorTick.TickGroup = TG_PrePhysics;
    SceneRoot = CreateDefaultSubobject<USceneComponent>(TEXT("SceneRoot"));
    SetRootComponent(SceneRoot);
    MechanismMesh = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("MechanismMesh"));
    MechanismMesh->SetupAttachment(SceneRoot);
    MechanismMesh->SetMobility(EComponentMobility::Movable);
    MechanismMesh->SetCollisionProfileName(TEXT("BlockAll"));
    MechanismMesh->SetCanEverAffectNavigation(true);
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cube(TEXT("/Engine/BasicShapes/Cube.Cube"));
    if (Cube.Succeeded()) MechanismMesh->SetStaticMesh(Cube.Object);
    MechanismMesh->SetRelativeScale3D(FVector(6.f, 3.f, .3f));
    SafetyVolume = CreateDefaultSubobject<UBoxComponent>(TEXT("SafetyVolume"));
    SafetyVolume->SetupAttachment(SceneRoot);
    SafetyVolume->SetBoxExtent(FVector(320.f, 170.f, 120.f));
    SafetyVolume->SetRelativeLocation(FVector(0.f, 0.f, 110.f));
    SafetyVolume->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
    SafetyVolume->SetCollisionResponseToAllChannels(ECR_Ignore);
    SafetyVolume->SetCollisionResponseToChannel(ECC_Pawn, ECR_Overlap);
    SafetyVolume->SetGenerateOverlapEvents(true);
    SafetyVolume->SetCanEverAffectNavigation(false);
}

bool ARainbowPuzzleMechanism::ValidateConfiguration(FString& Error) const
{
    Error.Reset();
    auto Fail = [&](const TCHAR* Why) { Error = Why; return false; };
    if (static_cast<uint8>(EffectColor) > static_cast<uint8>(ERainbowPuzzleColor::Purple))
        return Fail(TEXT("EffectColor must be one of the seven supported colors."));
    if (!IsValid(MechanismMesh) || !MechanismMesh->GetStaticMesh()) return Fail(TEXT("MechanismMesh needs a static mesh with simple collision."));
    const bool bPhysicalFloorOrDoor = EffectColor != ERainbowPuzzleColor::Red && EffectColor != ERainbowPuzzleColor::Indigo;
    if (bPhysicalFloorOrDoor && (!MechanismMesh->GetBodySetup() || MechanismMesh->GetBodySetup()->AggGeom.GetElementCount() == 0
        || MechanismMesh->GetCollisionResponseToChannel(ECC_Pawn) != ECR_Block))
        return Fail(TEXT("Floor/door mesh needs simple collision and Pawn=Block."));
    if (MechanismMesh->Mobility != EComponentMobility::Movable || MechanismMesh->IsSimulatingPhysics())
        return Fail(TEXT("MechanismMesh must be Movable, with Simulate Physics OFF."));
    if (!GetActorUpVector().Equals(FVector::UpVector, .001f) || GetActorScale3D().GetMin() <= 0.f)
        return Fail(TEXT("Use positive actor scale and yaw only (Pitch/Roll=0), so horizontal/vertical meanings stay fixed."));
    auto ValidLever = [&](const AActor* Lever)
    {
        const auto* Device = RainbowMechanism::FindDevice(Lever);
        if (!Device || Lever->GetWorld() != GetWorld() || Device->Mode != EPuzzleDeviceMode::Toggle) return false;
        const auto Metadata = PuzzleObservationMetadata::Read(*Lever);
        return Metadata.Issues.IsEmpty() && Metadata.Kind == TEXT("lever")
            && Metadata.Color == RainbowMechanism::ExpectedColor(EffectColor)
            && (Metadata.InteractionActor == TEXT("player") || Metadata.InteractionActor == TEXT("ai") || Metadata.InteractionActor == TEXT("both"));
    };
    if (!ValidLever(ControlLever)) return Fail(TEXT("ControlLever needs one Toggle PuzzleDevice and valid Actor Tags: Observation.Kind.Lever, matching Observation.Color, Observation.Use.Player/AI/Both."));
    if (EffectColor == ERainbowPuzzleColor::Yellow)
    {
        if (!URainbowCoopDoorComponent::ValidateLeverPair(GetWorld(), ControlLever, PartnerLever, Error)) return false;
    }
    else if (PartnerLever != nullptr) return Fail(TEXT("Only Yellow takes PartnerLever; all other colors take one control lever."));
    if (PowerSource != nullptr)
    {
        if (!IsValid(PowerSource) || PowerSource == this || PowerSource->GetWorld() != GetWorld()
            || PowerSource->EffectColor != ERainbowPuzzleColor::Indigo || EffectColor == ERainbowPuzzleColor::Indigo
            || PowerSource->PowerSource != nullptr)
            return Fail(TEXT("PowerSource must be a separate Indigo mechanism, with no upstream power source."));
    }
    if ((EffectColor == ERainbowPuzzleColor::Green || EffectColor == ERainbowPuzzleColor::Blue || EffectColor == ERainbowPuzzleColor::Purple)
        && (!FMath::IsFinite(TravelSeconds) || TravelSeconds < .1f)) return Fail(TEXT("TravelSeconds must be finite and >= 0.1."));
    if (EffectColor == ERainbowPuzzleColor::Green && (HorizontalOffset.ContainsNaN()
        || !FMath::IsNearlyZero(HorizontalOffset.Z) || HorizontalOffset.SizeSquared2D() < 1.f))
        return Fail(TEXT("Green requires a nonzero local XY HorizontalOffset with Z=0."));
    if (EffectColor == ERainbowPuzzleColor::Purple && (!FMath::IsFinite(LiftHeight) || LiftHeight <= 0.f))
        return Fail(TEXT("Purple LiftHeight must be finite and positive."));
    if (EffectColor == ERainbowPuzzleColor::Red && (!FMath::IsFinite(HazardDegreesPerSecond) || HazardDegreesPerSecond <= 0.f
        || !FMath::IsFinite(ContactInterval) || ContactInterval < .1f || !FMath::IsFinite(ContactDamage) || ContactDamage < 0.f))
        return Fail(TEXT("Red requires valid positive speed/interval and nonnegative contact damage."));
    if (!IsValid(SafetyVolume) || SafetyVolume->GetScaledBoxExtent().GetMin() <= 0.f)
        return Fail(TEXT("SafetyVolume must have positive extents and cover the relevant clearance/rider area."));
    return true;
}

void ARainbowPuzzleMechanism::CheckSetup()
{
    bConfigurationValid = ValidateConfiguration(ConfigurationError);
    if (bConfigurationValid)
    {
        UE_LOG(LogTemp, Display, TEXT("[RainbowPuzzle] %s: configuration valid (geometry/PIE still needs checking)"), *GetName());
    }
    else
    {
        UE_LOG(LogTemp, Warning, TEXT("[RainbowPuzzle] %s: %s"), *GetName(), *ConfigurationError);
    }
}

void ARainbowPuzzleMechanism::BeginPlay()
{
    Super::BeginPlay();
    StartMeshTransform = MechanismMesh->GetRelativeTransform();
    StartSafetyTransform = SafetyVolume->GetRelativeTransform();
    bInitialized = true;
    // Preview remains visible in the editor. Runtime bridge starts absent, door starts solid.
    SetSolid(EffectColor != ERainbowPuzzleColor::Orange);
    // Red's authored contact box is the hazard. Its visual rotor must not push/block a stopped crossing.
    if (EffectColor == ERainbowPuzzleColor::Red) MechanismMesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    if (EffectColor == ERainbowPuzzleColor::Indigo || EffectColor == ERainbowPuzzleColor::Red) UpdateNavigation(false);
    RefreshMechanism();
    CheckSetup();
}

void ARainbowPuzzleMechanism::UnbindInputs()
{
    if (BoundControl.IsValid()) BoundControl->OnStateChanged.RemoveDynamic(this, &ThisClass::HandleLeverState);
    if (BoundPartner.IsValid()) BoundPartner->OnStateChanged.RemoveDynamic(this, &ThisClass::HandleLeverState);
    if (BoundPower.IsValid())
    {
        BoundPower->OnMechanismChanged.RemoveDynamic(this, &ThisClass::HandlePowerState);
        RemoveTickPrerequisiteActor(BoundPower.Get());
    }
    BoundControl.Reset(); BoundPartner.Reset(); BoundPower.Reset();
}

void ARainbowPuzzleMechanism::EndPlay(const EEndPlayReason::Type Reason)
{
    UnbindInputs();
    Super::EndPlay(Reason);
}

void ARainbowPuzzleMechanism::RefreshMechanism()
{
    UnbindInputs();
    if (auto* Device = RainbowMechanism::FindDevice(ControlLever))
    {
        BoundControl = Device;
        Device->OnStateChanged.AddUniqueDynamic(this, &ThisClass::HandleLeverState);
    }
    if (auto* Device = RainbowMechanism::FindDevice(PartnerLever); Device && PartnerLever != ControlLever)
    {
        BoundPartner = Device;
        Device->OnStateChanged.AddUniqueDynamic(this, &ThisClass::HandleLeverState);
    }
    // Do not create delegate/tick cycles even when the designer supplied invalid wiring.
    if (IsValid(PowerSource) && PowerSource != this && EffectColor != ERainbowPuzzleColor::Indigo
        && PowerSource->EffectColor == ERainbowPuzzleColor::Indigo && PowerSource->PowerSource == nullptr)
    {
        BoundPower = PowerSource;
        AddTickPrerequisiteActor(PowerSource);
        PowerSource->OnMechanismChanged.AddUniqueDynamic(this, &ThisClass::HandlePowerState);
    }
    if (bInitialized) Advance(0.f);
    else CheckSetup();
}

void ARainbowPuzzleMechanism::HandleLeverState(bool bActive) { if (bInitialized) Advance(0.f); }
void ARainbowPuzzleMechanism::HandlePowerState() { if (bInitialized) Advance(0.f); }
void ARainbowPuzzleMechanism::Tick(float DeltaSeconds) { Super::Tick(DeltaSeconds); Advance(DeltaSeconds); }

TArray<APawn*> ARainbowPuzzleMechanism::GetNearbyPawns(const FTransform* OverrideTransform) const
{
    TArray<APawn*> Result;
    if (!GetWorld() || !IsValid(SafetyVolume)) return Result;
    // Query geometry directly: not dependent on the pawn generating overlap events this frame.
    TArray<FOverlapResult> Overlaps;
    FCollisionQueryParams Params(SCENE_QUERY_STAT(RainbowSafety), false, this);
    const FTransform Transform = OverrideTransform ? *OverrideTransform : SafetyVolume->GetComponentTransform();
    const FVector Extent = SafetyVolume->GetUnscaledBoxExtent() * Transform.GetScale3D().GetAbs();
    GetWorld()->OverlapMultiByObjectType(Overlaps, Transform.GetLocation(), Transform.GetRotation(),
        FCollisionObjectQueryParams(ECC_Pawn), FCollisionShape::MakeBox(Extent), Params);
    for (const FOverlapResult& Hit : Overlaps)
        if (auto* Pawn = Cast<APawn>(Hit.GetActor()); IsValid(Pawn)) Result.AddUnique(Pawn);
    return Result;
}

void ARainbowPuzzleMechanism::UpdateNavigation(bool bAvailable)
{
    if (bNavigationAvailable == bAvailable && MechanismMesh->CanEverAffectNavigation() == bAvailable) return;
    bNavigationAvailable = bAvailable;
    MechanismMesh->SetCanEverAffectNavigation(bAvailable);
    if (MechanismMesh->IsRegistered()) UNavigationSystemV1::UpdateComponentInNavOctree(*MechanismMesh);
}

void ARainbowPuzzleMechanism::SetSolid(bool bSolid)
{
    const auto Collision = bSolid ? ECollisionEnabled::QueryAndPhysics : ECollisionEnabled::NoCollision;
    const bool bChanged = MechanismMesh->GetCollisionEnabled() != Collision;
    MechanismMesh->SetHiddenInGame(!bSolid, false); // Never hide a lever attached to a platform.
    MechanismMesh->SetCollisionEnabled(Collision);
    if (bChanged && MechanismMesh->IsRegistered()) UNavigationSystemV1::UpdateComponentInNavOctree(*MechanismMesh);
}

void ARainbowPuzzleMechanism::MovePlatform(float DeltaSeconds, bool bTargetOn, const TArray<APawn*>& Riders)
{
    const bool bShuttle = EffectColor == ERainbowPuzzleColor::Green;
    if (bShuttle && bTargetOn && bPowered)
    {
        if (TravelAlpha >= 1.f - KINDA_SMALL_NUMBER) bHeadingToEnd = false;
        else if (TravelAlpha <= KINDA_SMALL_NUMBER) bHeadingToEnd = true;
    }
    const float Target = (bShuttle ? bHeadingToEnd : bTargetOn) ? 1.f : 0.f;
    bAtStart = TravelAlpha <= KINDA_SMALL_NUMBER;
    bAtEnd = TravelAlpha >= 1.f - KINDA_SMALL_NUMBER;
    const bool bNeedsMotion = !FMath::IsNearlyEqual(TravelAlpha, Target);
    bMoving = bPowered && bNeedsMotion && (!bShuttle || bTargetOn);
    bBlocked = bNeedsMotion && !bPowered && (!bShuttle || bTargetOn);
    if (EffectColor == ERainbowPuzzleColor::Blue && !Riders.IsEmpty() && bNeedsMotion)
    {
        // This guard must cover the whole 90-degree swept area, not only the initial walkway.
        bMoving = false; bBlocked = true;
    }
    if (bMoving && DeltaSeconds > 0.f)
    {
        const float Next = FMath::FInterpConstantTo(TravelAlpha, Target, DeltaSeconds, 1.f / TravelSeconds);
        FVector Offset = FVector::ZeroVector;
        if (EffectColor == ERainbowPuzzleColor::Green) Offset = HorizontalOffset * Next;
        if (EffectColor == ERainbowPuzzleColor::Purple) Offset.Z = LiftHeight * Next;
        FTransform Desired = StartMeshTransform;
        Desired.SetLocation(StartMeshTransform.GetLocation() + Offset);
        if (EffectColor == ERainbowPuzzleColor::Blue)
        {
            const FQuat Turn(FVector::UpVector, FMath::DegreesToRadians(90.f * Next));
            Desired.SetRotation(Turn * StartMeshTransform.GetRotation());
            Desired.SetLocation(Turn.RotateVector(StartMeshTransform.GetLocation())); // SceneRoot is the pivot.
        }
        const FTransform WorldDesired = Desired * SceneRoot->GetComponentTransform();
        // A standing Character is a moving-base passenger, not a blocking obstacle for its floor.
        TArray<AActor*> TemporarilyIgnored;
        for (APawn* Rider : Riders)
            if (Rider->GetMovementBaseObject() == MechanismMesh.Get() && !MechanismMesh->GetMoveIgnoreActors().Contains(Rider))
            { MechanismMesh->IgnoreActorWhenMoving(Rider, true); TemporarilyIgnored.Add(Rider); }
        // The on-board lever travels with this mesh. Its own collision must not block its parent floor.
        TArray<AActor*> AttachedActors;
        GetAttachedActors(AttachedActors, true, true);
        for (AActor* Attached : AttachedActors)
            if (IsValid(Attached) && Attached->GetRootComponent() && Attached->GetRootComponent()->IsAttachedTo(MechanismMesh)
                && !MechanismMesh->GetMoveIgnoreActors().Contains(Attached))
            { MechanismMesh->IgnoreActorWhenMoving(Attached, true); TemporarilyIgnored.Add(Attached); }
        FHitResult Hit;
        if (EffectColor == ERainbowPuzzleColor::Blue)
        {
            // Unreal does not provide a full rotational sweep. Use the whole-swing Pawn guard,
            // and require authored static clearance rather than claiming a translation sweep is sufficient.
            MechanismMesh->SetRelativeTransform(Desired);
        }
        else MechanismMesh->MoveComponent(WorldDesired.GetLocation() - MechanismMesh->GetComponentLocation(), WorldDesired.GetRotation(), true, &Hit);
        for (AActor* Ignored : TemporarilyIgnored) if (IsValid(Ignored)) MechanismMesh->IgnoreActorWhenMoving(Ignored, false);
        // Translation sweeps stop at blockers. Rotation is protected by the authored clearance volume.
        TravelAlpha = FMath::Lerp(TravelAlpha, Next, Hit.bBlockingHit ? Hit.Time : 1.f);
        bBlocked = Hit.bBlockingHit;
        if (bBlocked) bMoving = false;
        if (EffectColor == ERainbowPuzzleColor::Green || EffectColor == ERainbowPuzzleColor::Purple)
        {
            FVector SafetyOffset = EffectColor == ERainbowPuzzleColor::Green ? HorizontalOffset * TravelAlpha : FVector(0.f, 0.f, LiftHeight * TravelAlpha);
            SafetyVolume->SetRelativeLocation(StartSafetyTransform.GetLocation() + SafetyOffset);
        }
    }
    bAtStart = TravelAlpha <= KINDA_SMALL_NUMBER;
    bAtEnd = TravelAlpha >= 1.f - KINDA_SMALL_NUMBER;
    if (FMath::IsNearlyEqual(TravelAlpha, Target)) bMoving = false;
    bEffectActive = bAtEnd;
    // Only docked geometry contributes navigation. NavMesh rebuild completion is a separate fact.
    UpdateNavigation(!bMoving && (bAtStart || bAtEnd));
}

void ARainbowPuzzleMechanism::Advance(float DeltaSeconds)
{
    if (!bInitialized) return;
    const uint32 Before = (bConfigurationValid ? 1u : 0u) | (bPowered ? 2u : 0u) | (bEffectActive ? 4u : 0u)
        | (bHazardRunning ? 8u : 0u) | (bMoving ? 16u : 0u) | (bBlocked ? 32u : 0u) | (bAtStart ? 64u : 0u) | (bAtEnd ? 128u : 0u);
    bConfigurationValid = ValidateConfiguration(ConfigurationError);
    bMoving = false; bBlocked = false; bHazardRunning = false;
    bPowered = bConfigurationValid;
    if (bPowered && PowerSource != nullptr)
    {
        FString PowerError;
        bPowered = PowerSource->ValidateConfiguration(PowerError) && PowerSource->bEffectActive;
    }
    if (!bConfigurationValid)
    {
        // Stop motion/hazard on invalid wiring. Preserve existing floors; never drop a passenger.
        bBlocked = true;
        if (EffectColor == ERainbowPuzzleColor::Indigo) bEffectActive = false;
        if (EffectColor == ERainbowPuzzleColor::Red) bEffectActive = true;
    }
    else
    {
        const auto* ControlDevice = RainbowMechanism::FindDevice(ControlLever);
        const bool bOn = ControlDevice->bDeviceActive;
        const TArray<APawn*> Pawns = GetNearbyPawns();
        switch (EffectColor)
        {
        case ERainbowPuzzleColor::Red:
            MechanismMesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
            bHazardRunning = bPowered && !bOn;
            bEffectActive = !bHazardRunning;
            if (bHazardRunning && DeltaSeconds > 0.f)
            {
                HazardAngle = FMath::Fmod(HazardAngle + HazardDegreesPerSecond * DeltaSeconds, 360.f);
                MechanismMesh->SetRelativeRotation(FQuat(FVector::UpVector, FMath::DegreesToRadians(HazardAngle)) * StartMeshTransform.GetRotation());
                ContactElapsed += DeltaSeconds;
                if (ContactElapsed >= ContactInterval)
                {
                    ContactElapsed = 0.f;
                    for (APawn* Pawn : Pawns)
                    {
                        if (!IsValid(Pawn)) continue;
                        const FVector BeforeContact = Pawn->GetActorLocation();
                        OnHazardContact.Broadcast(Pawn);
                        if (ContactDamage > 0.f && IsValid(Pawn)) UGameplayStatics::ApplyDamage(Pawn, ContactDamage, nullptr, this, UDamageType::StaticClass());
                        if (IsValid(Pawn) && FVector::DistSquared(BeforeContact, Pawn->GetActorLocation()) > FMath::Square(100.f))
                        {
                            if (auto* Memory = Pawn->FindComponentByClass<UPuzzleAgentMemoryComponent>())
                                Memory->RecordPhysicalRelocation(TEXT("hazard_contact_relocation"), BeforeContact, Pawn->GetActorLocation());
                            UE_LOG(LogTemp, Display, TEXT("PuzzleHazardReturn: hazard=%s pawn=%s from=%s to=%s"),
                                *GetName(), *Pawn->GetName(), *BeforeContact.ToString(), *Pawn->GetActorLocation().ToString());
                        }
                    }
                }
            }
            else if (!bHazardRunning) ContactElapsed = 0.f;
            break;
        case ERainbowPuzzleColor::Orange:
            // Power loss leaves deployed geometry in place. The lever remembers the requested state.
            if (bPowered && bOn != bEffectActive)
            {
                bBlocked = !Pawns.IsEmpty();
                if (!bBlocked) { bEffectActive = bOn; SetSolid(bEffectActive); }
            }
            else if (!bPowered && bOn != bEffectActive) bBlocked = true;
            break;
        case ERainbowPuzzleColor::Yellow:
        {
            if (bPowered && URainbowCoopDoorComponent::IsLeverPairSatisfied(GetWorld(), ControlLever, PartnerLever)) bDoorLatched = true;
            bEffectActive = bDoorLatched;
            SetSolid(!bEffectActive);
            break;
        }
        case ERainbowPuzzleColor::Indigo:
            bEffectActive = bOn;
            break;
        case ERainbowPuzzleColor::Green:
        case ERainbowPuzzleColor::Blue:
        case ERainbowPuzzleColor::Purple:
            MovePlatform(DeltaSeconds, bOn, Pawns);
            break;
        default: break;
        }
    }
    const uint32 After = (bConfigurationValid ? 1u : 0u) | (bPowered ? 2u : 0u) | (bEffectActive ? 4u : 0u)
        | (bHazardRunning ? 8u : 0u) | (bMoving ? 16u : 0u) | (bBlocked ? 32u : 0u) | (bAtStart ? 64u : 0u) | (bAtEnd ? 128u : 0u);
    if (Before != After) OnMechanismChanged.Broadcast();
}

bool ARainbowPuzzleMechanism::ResetMechanism()
{
    if (!bInitialized || !GetNearbyPawns().IsEmpty()) return false;
    FString Error;
    if (!ValidateConfiguration(Error)) return false;
    const FTransform ResetSafety = StartSafetyTransform * SceneRoot->GetComponentTransform();
    if (!GetNearbyPawns(&ResetSafety).IsEmpty()) return false; // Also protect the destination, not only current passengers.
    const auto* ControlDevice = RainbowMechanism::FindDevice(ControlLever);
    const auto* PartnerDevice = RainbowMechanism::FindDevice(PartnerLever);
    if (!ControlDevice || ControlDevice->bDeviceActive || (IsValid(PartnerLever) && (!PartnerDevice || PartnerDevice->bDeviceActive))) return false;
    bDoorLatched = false; bEffectActive = false; TravelAlpha = 0.f; HazardAngle = 0.f; ContactElapsed = 0.f;
    bHeadingToEnd = true;
    MechanismMesh->SetRelativeTransform(StartMeshTransform);
    SafetyVolume->SetRelativeTransform(StartSafetyTransform);
    SetSolid(EffectColor != ERainbowPuzzleColor::Orange);
    bAtStart = true; bAtEnd = false;
    UpdateNavigation(EffectColor != ERainbowPuzzleColor::Red && EffectColor != ERainbowPuzzleColor::Indigo);
    Advance(0.f);
    OnMechanismChanged.Broadcast();
    return true;
}
