#include "RainbowPuzzleLever.h"
#include "AIController.h"
#include "Components/SceneComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "PuzzleObservationMetadata.h"
#include "UObject/ConstructorHelpers.h"

namespace RainbowLever
{
    const TCHAR* ColorName(ERainbowPuzzleColor Color)
    {
        switch (Color)
        {
        case ERainbowPuzzleColor::Red: return TEXT("Red");
        case ERainbowPuzzleColor::Orange: return TEXT("Orange");
        case ERainbowPuzzleColor::Yellow: return TEXT("Yellow");
        case ERainbowPuzzleColor::Green: return TEXT("Green");
        case ERainbowPuzzleColor::Blue: return TEXT("Blue");
        case ERainbowPuzzleColor::Indigo: return TEXT("Indigo");
        case ERainbowPuzzleColor::Purple: return TEXT("Purple");
        default: return TEXT("Unknown");
        }
    }
    const TCHAR* UserName(ERainbowLeverUser User)
    {
        switch (User)
        {
        case ERainbowLeverUser::Player: return TEXT("Player");
        case ERainbowLeverUser::AI: return TEXT("AI");
        case ERainbowLeverUser::Both: return TEXT("Both");
        default: return TEXT("None");
        }
    }
}

FName URainbowLeverDeviceComponent::GetInteractionDenial(AActor* InstigatorActor) const
{
    const auto* Lever = Cast<ARainbowPuzzleLever>(GetOwner());
    return Lever ? Lever->GetDenialReason(Cast<APawn>(InstigatorActor)) : FName(TEXT("invalid_lever_owner"));
}

ARainbowPuzzleLever::ARainbowPuzzleLever()
{
    PrimaryActorTick.bCanEverTick = false;
    SceneRoot = CreateDefaultSubobject<USceneComponent>(TEXT("SceneRoot"));
    SetRootComponent(SceneRoot);
    LeverMesh = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("LeverMesh"));
    LeverMesh->SetupAttachment(SceneRoot);
    LeverMesh->SetMobility(EComponentMobility::Movable);
    LeverMesh->SetCollisionProfileName(TEXT("BlockAll"));
    LeverMesh->SetCanEverAffectNavigation(false);
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cube(TEXT("/Engine/BasicShapes/Cube.Cube"));
    if (Cube.Succeeded()) LeverMesh->SetStaticMesh(Cube.Object);
    LeverMesh->SetRelativeScale3D(FVector(.25f, .25f, 1.f));
    Device = CreateDefaultSubobject<URainbowLeverDeviceComponent>(TEXT("Device"));
}

void ARainbowPuzzleLever::RefreshObservationTags()
{
    Tags.RemoveAll([](FName Tag)
    {
        const FString Value = Tag.ToString().ToLower();
        return Value.StartsWith(TEXT("observation.color.")) || Value.StartsWith(TEXT("observation.use."))
            || Value.StartsWith(TEXT("observation.kind."));
    });
    Tags.Add(TEXT("Observation.Kind.Lever"));
    Tags.Add(FName(*(FString(TEXT("Observation.Color.")) + RainbowLever::ColorName(Color))));
    Tags.Add(FName(*(FString(TEXT("Observation.Use.")) + RainbowLever::UserName(AllowedUser))));
}

void ARainbowPuzzleLever::OnConstruction(const FTransform& Transform)
{
    Super::OnConstruction(Transform);
    RefreshObservationTags();
}

void ARainbowPuzzleLever::BeginPlay()
{
    Super::BeginPlay();
    RefreshObservationTags();
    Device->OnStateChanged.AddUniqueDynamic(this, &ThisClass::HandleDeviceState);
    HandleDeviceState(Device->bDeviceActive);
}

void ARainbowPuzzleLever::HandleDeviceState(bool bActive)
{
    bLeverActive = bActive;
    OnLeverVisualChanged(bActive);
}

FName ARainbowPuzzleLever::GetDenialReason(APawn* Pawn) const
{
    if (!IsValid(Pawn) || Pawn->GetWorld() != GetWorld()) return TEXT("invalid_pawn");
    TInlineComponentArray<UPuzzleDeviceComponent*> Devices;
    GetComponents(Devices);
    if (Devices.Num() != 1 || !IsValid(Device) || Device->Mode != EPuzzleDeviceMode::Toggle)
        return TEXT("invalid_lever_device");
    // A changed/malformed public tag must not grant a different permission than the native check.
    const auto Meta = PuzzleObservationMetadata::Read(*this);
    if (!Meta.Issues.IsEmpty() || Meta.Color != FString(RainbowLever::ColorName(Color)).ToLower()
        || Meta.InteractionActor != FString(RainbowLever::UserName(AllowedUser)).ToLower())
        return TEXT("invalid_lever_metadata");
    const bool bPlayer = Pawn->GetController() && Pawn->GetController()->IsPlayerController() && Pawn->IsPlayerControlled();
    const bool bAI = !bPlayer && Cast<AAIController>(Pawn->GetController()) != nullptr;
    const bool bAllowed = (bPlayer && (AllowedUser == ERainbowLeverUser::Player || AllowedUser == ERainbowLeverUser::Both))
        || (bAI && (AllowedUser == ERainbowLeverUser::AI || AllowedUser == ERainbowLeverUser::Both));
    if (!bAllowed) return TEXT("interaction_actor_not_allowed");
    if (!FMath::IsFinite(InteractionDistance) || InteractionDistance <= 0.f
        || FVector::DistSquared(Pawn->GetActorLocation(), GetActorLocation()) > FMath::Square(InteractionDistance))
        return TEXT("out_of_range");
    if (bRequireLineOfSight)
    {
        FHitResult Hit;
        FCollisionQueryParams Params(SCENE_QUERY_STAT(RainbowLeverVisibility), false, Pawn);
        Params.AddIgnoredActor(this);
        if (GetWorld()->LineTraceSingleByChannel(Hit, Pawn->GetPawnViewLocation(), GetActorLocation(), ECC_Visibility, Params))
            return TEXT("interaction_obstructed");
    }
    return NAME_None;
}

bool ARainbowPuzzleLever::CanInteract(APawn* Pawn) const { return GetDenialReason(Pawn).IsNone(); }
bool ARainbowPuzzleLever::TryInteract(APawn* Pawn) { return Device->Interact(Pawn); }
