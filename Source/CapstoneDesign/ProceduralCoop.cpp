#include "ProceduralCoop.h"
#include "PuzzleContextVolume.h"
#include "PuzzleAgentMemoryComponent.h"
#include "PuzzleLabAIBridge.h"
#include "NPCCommandComponent.h"
#include "Components/BoxComponent.h"
#include "Components/CapsuleComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Components/TextRenderComponent.h"
#include "Camera/CameraComponent.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerInput.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/StaticMesh.h"
#include "Engine/Canvas.h"
#include "EngineUtils.h"
#include "AIController.h"
#include "Kismet/GameplayStatics.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonSerializer.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"

namespace ProceduralCoop
{
    constexpr int32 Version = 1;
    constexpr float RoomLength = 2400.f;
    void Label(AActor* Actor, const FString& Text)
    {
#if WITH_EDITOR
        Actor->SetActorLabel(Text);
#endif
    }
    UStaticMesh* Asset(const TCHAR* Name)
    {
        const FString Path = FString::Printf(TEXT("/Game/Platformer_8_Underworld/Meshes/%s.%s"), Name, Name);
        return LoadObject<UStaticMesh>(nullptr, *Path);
    }
    void Fit(UStaticMeshComponent* Mesh, UStaticMesh* Asset, FVector Size, FRotator Rotation = FRotator::ZeroRotator)
    {
        Mesh->SetStaticMesh(Asset);
        if (!Asset) return;
        const FBox Box = Asset->GetBoundingBox();
        const FVector Scale = Size / Box.GetSize().ComponentMax(FVector(1));
        Mesh->SetRelativeScale3D(Scale);
        Mesh->SetRelativeRotation(Rotation);
        Mesh->SetRelativeLocation(FVector(0, 0, Size.Z / 2) - Rotation.RotateVector(Box.GetCenter() * Scale));
    }
    bool RoleAllows(const AActor* Device, const AActor* User)
    {
        const auto* Pawn = Cast<APawn>(User);
        return Pawn && (Device->ActorHasTag(TEXT("Observation.Use.ai")) ? Cast<AAIController>(Pawn->GetController()) != nullptr : Pawn->IsPlayerControlled());
    }
}

AProceduralCoopDevice::AProceduralCoopDevice()
{
    RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
    Device = CreateDefaultSubobject<UPuzzleDeviceComponent>(TEXT("Device"));
    Contact = CreateDefaultSubobject<UBoxComponent>(TEXT("Contact")); Contact->SetupAttachment(RootComponent);
    Contact->SetBoxExtent(FVector(80, 80, 30)); Contact->SetRelativeLocation(FVector(0, 0, 30));
    Contact->SetCollisionProfileName(TEXT("Trigger")); Contact->SetCanEverAffectNavigation(false);
    Mesh = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Mesh")); Mesh->SetupAttachment(RootComponent);
    Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCanEverAffectNavigation(false);
    Sign = CreateDefaultSubobject<UTextRenderComponent>(TEXT("Sign")); Sign->SetupAttachment(RootComponent);
    Sign->SetRelativeLocation(FVector(0, 0, 150)); Sign->SetRelativeRotation(FRotator(0,180,0));
    Sign->SetHorizontalAlignment(EHTA_Center); Sign->SetWorldSize(23);
    Tags.Add(TEXT("Observation.Color.blue"));
}
void AProceduralCoopDevice::Configure(bool bHold, bool bAI, const FString& PublicLabel)
{
    Device->Mode = bHold ? EPuzzleDeviceMode::Hold : EPuzzleDeviceMode::Toggle;
    Tags.Remove(TEXT("Observation.Kind.plate")); Tags.Remove(TEXT("Observation.Kind.lever"));
    Tags.Remove(TEXT("Observation.Use.ai")); Tags.Remove(TEXT("Observation.Use.player"));
    Tags.Add(bHold ? TEXT("Observation.Kind.plate") : TEXT("Observation.Kind.lever"));
    Tags.Add(bAI ? TEXT("Observation.Use.ai") : TEXT("Observation.Use.player"));
    ProceduralCoop::Label(this, PublicLabel);
    Sign->SetText(FText::FromString(PublicLabel + (bAI ? TEXT("\nAI") : TEXT("\nPLAYER"))));
    ProceduralCoop::Fit(Mesh, ProceduralCoop::Asset(bHold ? TEXT("SM_platform_001") : TEXT("SM_star_001")), bHold ? FVector(150,150,12) : FVector(55,55,100));
}
bool AProceduralCoopDevice::CanUse(AActor* User) const { return ProceduralCoop::RoleAllows(this, User); }
bool AProceduralCoopDevice::TryUse(AActor* User)
{
    if (!CanUse(User) || Device->Mode == EPuzzleDeviceMode::Hold || FVector::Dist2D(User->GetActorLocation(), GetActorLocation()) > 220) return false;
    FVector Eye; FRotator Rotation; User->GetActorEyesViewPoint(Eye, Rotation);
    FHitResult Hit; FCollisionQueryParams Params(SCENE_QUERY_STAT(ProceduralUse), false, User); Params.AddIgnoredActor(this);
    if (GetWorld()->LineTraceSingleByChannel(Hit, Eye, GetActorLocation()+FVector(0,0,70), ECC_Visibility, Params)) return false;
    return Device->Interact(User);
}
void AProceduralCoopDevice::BeginPlay()
{
    Super::BeginPlay();
    Contact->OnComponentBeginOverlap.AddUniqueDynamic(this, &ThisClass::Enter);
    Contact->OnComponentEndOverlap.AddUniqueDynamic(this, &ThisClass::Leave);
    Device->OnStateChanged.AddUniqueDynamic(this, &ThisClass::DisplayState);
    DisplayState(Device->bDeviceActive);
}
void AProceduralCoopDevice::Enter(UPrimitiveComponent*, AActor* Other, UPrimitiveComponent* Component, int32, bool, const FHitResult&)
{
    const auto* Character = Cast<ACharacter>(Other);
    if (Character && Component == Character->GetCapsuleComponent() && CanUse(Other)) Device->SetOccupant(Other, true);
}
void AProceduralCoopDevice::Leave(UPrimitiveComponent*, AActor* Other, UPrimitiveComponent* Component, int32)
{
    const auto* Character = Cast<ACharacter>(Other);
    if (Character && Component == Character->GetCapsuleComponent()) Device->SetOccupant(Other, false);
}
void AProceduralCoopDevice::DisplayState(bool bActive) { Sign->SetTextRenderColor(bActive ? FColor::Green : FColor(95,170,255)); }

AProceduralCoopGate::AProceduralCoopGate()
{
    PrimaryActorTick.bCanEverTick = true;
    RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
    Blocker = CreateDefaultSubobject<UBoxComponent>(TEXT("Barrier")); Blocker->SetupAttachment(RootComponent);
    Blocker->SetBoxExtent(FVector(35,220,250)); Blocker->SetRelativeLocation(FVector(0,0,250)); Blocker->SetCollisionProfileName(TEXT("BlockAll"));
    Safety = CreateDefaultSubobject<UBoxComponent>(TEXT("Doorway")); Safety->SetupAttachment(RootComponent);
    Safety->SetBoxExtent(FVector(100,230,250)); Safety->SetRelativeLocation(FVector(0,0,250));
    Safety->SetCollisionProfileName(TEXT("Trigger")); Safety->SetCanEverAffectNavigation(false);
    Mesh = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Door")); Mesh->SetupAttachment(RootComponent);
    Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCanEverAffectNavigation(false);
    ProceduralCoop::Fit(Mesh, ProceduralCoop::Asset(TEXT("SM_door_001")), FVector(440,70,500), FRotator(0,90,0));
    Tags = {TEXT("Observation.Kind.door"), TEXT("Observation.Use.none")};
}
void AProceduralCoopGate::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    bool bInputs = Inputs.Num() > 0;
    for (const AProceduralCoopDevice* Input : Inputs) bInputs &= IsValid(Input) && Input->Device->bDeviceActive;
    if ((bLatchOnInputs && bInputs) || (IsValid(Relay) && Relay->Device->bDeviceActive)) bPermanentlyUnlocked = true;
    bool bOpen = bPermanentlyUnlocked || bInputs;
    if (!bOpen && bDoorOpen)
    {
        TArray<AActor*> Occupants; Safety->GetOverlappingActors(Occupants, APawn::StaticClass());
        bOpen = !Occupants.IsEmpty(); // physical anti-crush, no closing-delay shortcut
    }
    if (bOpen != bDoorOpen)
    {
        bDoorOpen = bOpen;
        Blocker->SetCollisionEnabled(bOpen ? ECollisionEnabled::NoCollision : ECollisionEnabled::QueryAndPhysics);
        Mesh->SetVisibility(!bOpen);
    }
}
void AProceduralCoopGate::ResetGate()
{
    bPermanentlyUnlocked = false; bDoorOpen = false;
    Blocker->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics); Mesh->SetVisibility(true);
}

AProceduralCoopArena::AProceduralCoopArena()
{
    PrimaryActorTick.bCanEverTick = true;
    RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
    Tags.Add(TEXT("IgnoreCausalDiscovery"));
}
bool AProceduralCoopArena::Build(int32 NewSeed)
{
    if (HasActorBegunPlay()) return false; // never replace live objects under an operation
    for (AActor* Actor : Generated) if (IsValid(Actor)) Actor->Destroy();
    Generated.Reset(); Devices.Reset(); Gates.Reset(); Recipe.Reset(); Companion=nullptr; Bridge=nullptr;
    Seed = NewSeed; FRandomStream Random(Seed);
    auto Solid = [&](const TCHAR* Asset, FVector Position, FVector Size, bool bCollision = true)
    {
        auto* Actor = GetWorld()->SpawnActor<AActor>();
        auto* Root=NewObject<USceneComponent>(Actor,TEXT("Root")); Actor->AddInstanceComponent(Root); Actor->SetRootComponent(Root); Root->RegisterComponent();
        Actor->SetActorLocation(Position);
        Generated.Add(Actor); Actor->Tags.Add(TEXT("IgnoreCausalDiscovery"));
        auto* Mesh=NewObject<UStaticMeshComponent>(Actor,TEXT("Visual")); Actor->AddInstanceComponent(Mesh); Mesh->SetupAttachment(Root); Mesh->RegisterComponent();
        Mesh->SetMobility(EComponentMobility::Movable);
        ProceduralCoop::Fit(Mesh, ProceduralCoop::Asset(Asset), Size);
        // Collision uses a plain box independent of imported collision quality.
        Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCanEverAffectNavigation(false);
        if (bCollision)
        {
            auto* Box = NewObject<UBoxComponent>(Actor, TEXT("WalkableCollision")); Actor->AddInstanceComponent(Box);
            Box->SetupAttachment(Root);
            Box->SetBoxExtent(Size / 2); Box->RegisterComponent(); Box->SetWorldLocation(Position + FVector(0,0,Size.Z/2));
            Box->SetCollisionProfileName(TEXT("BlockAll"));
        }
        return Actor;
    };
    auto Device = [&](FVector Pos, bool bHold, bool bAI, FString Name)
    {
        auto* Actor = GetWorld()->SpawnActor<AProceduralCoopDevice>(Pos, FRotator::ZeroRotator);
        Generated.Add(Actor); Devices.Add(Actor); Actor->Configure(bHold,bAI,Name); return Actor;
    };
    for (int32 Room=0; Room<3; ++Room)
    {
        const float X = Room * ProceduralCoop::RoomLength;
        const bool bSwap = Random.RandRange(0,1) != 0;
        const int32 Side = Random.RandRange(0,1) ? 1 : -1;
        const int32 Variant = Room == 0 ? 0 : Room == 1 ? 1 : Random.RandRange(0,1)*2;
        const int32 Jitter = Random.RandRange(0,3)*70;
        Recipe.Append({Variant, bSwap ? 1 : 0, Side, Jitter});
        Solid(TEXT("SM_platform_001"), FVector(X+1200,0,-80), FVector(2400,1600,80));
        for (int32 WallSide : {-1,1})
        {
            Solid(TEXT("SM_wall_001"), FVector(X+1200,WallSide*850,0), FVector(2400,100,650));
            Solid(TEXT("SM_wall_002"), FVector(X+1400,WallSide*530,0), FVector(80,620,650));
            for (int32 Column=0; Column<4; ++Column)
                Solid(TEXT("SM_pillar_001"), FVector(X+160+Column*620,WallSide*760,0), FVector(100,100,550), false);
            Solid(TEXT("SM_statue_knight_001"), FVector(X+1900,WallSide*650,0), FVector(150,150,280), false);
        }
        auto* Gate = GetWorld()->SpawnActor<AProceduralCoopGate>(FVector(X+1400,0,0), FRotator::ZeroRotator);
        Generated.Add(Gate); Gates.Add(Gate); ProceduralCoop::Label(Gate, FString::Printf(TEXT("Door %d"), Room+1));
        auto* First = Device(FVector(X+400+Jitter, Side*340, 0), Variant != 0, bSwap, FString::Printf(TEXT("%c"), 'A'+Room*3));
        auto* Second = Device(FVector(X+(Variant==1?1800:850), -Side*340,0), false, !bSwap, FString::Printf(TEXT("%c"), 'B'+Room*3));
        Gate->Inputs.Add(First);
        if (Variant==1) { Gate->bLatchOnInputs=false; Gate->Relay=Second; }
        else Gate->Inputs.Add(Second);
        // Disclose this puzzle and its previous door, but enter its observation
        // region only near the connecting passage. A 4m transition shares two
        // adjacent regions without opening a later room from the starting area.
        constexpr float Margin = 200.f;
        const float GateOffset = Gate->GetActorLocation().X - X;
        const float PassageMiddle = (GateOffset + ProceduralCoop::RoomLength) * .5f;
        const float PublicMin = Room == 0 ? X-Margin : X-ProceduralCoop::RoomLength+GateOffset-Margin;
        const float PublicMax = X+ProceduralCoop::RoomLength+Margin;
        const float ObserverMin = Room == 0 ? PublicMin : X-ProceduralCoop::RoomLength+PassageMiddle-Margin;
        const float ObserverMax = Room == 2 ? PublicMax : X+PassageMiddle+Margin;
        auto* Volume = GetWorld()->SpawnActor<APuzzleContextVolume>(FVector((PublicMin+PublicMax)*.5f,0,250), FRotator::ZeroRotator);
        Generated.Add(Volume);
        Volume->Bounds->SetBoxExtent(FVector((PublicMax-PublicMin)*.5f,820,400));
        Volume->bUseSeparateObserverBounds = true;
        Volume->ObserverBounds->SetWorldLocation(FVector((ObserverMin+ObserverMax)*.5f,0,250));
        Volume->ObserverBounds->SetBoxExtent(FVector((ObserverMax-ObserverMin)*.5f,820,400));
        Volume->PuzzleId = FName(*FString::Printf(TEXT("Room_%d"),Room+1));
        Volume->ExpectedObservedActors={First,Second,Gate};
        // Passage and a neutral gathering point remain visible from either adjacent room.
        auto* Waypoint=GetWorld()->SpawnActor<AActor>(FVector(X+2100,0,100),FRotator::ZeroRotator);
        auto* Root=NewObject<USceneComponent>(Waypoint); Waypoint->AddInstanceComponent(Root); Waypoint->SetRootComponent(Root); Root->RegisterComponent();
        Waypoint->SetActorLocation(FVector(X+2100,0,100)); Generated.Add(Waypoint);
        Waypoint->Tags={TEXT("Observation.NavTarget"),TEXT("Observation.Kind.waypoint"),TEXT("Observation.Use.none")};
        ProceduralCoop::Label(Waypoint,FString::Printf(TEXT("Meeting point %d"),Room+1));
    }
    Solid(TEXT("SM_wall_001"), FVector(-50,0,0), FVector(100,1800,650));
    Solid(TEXT("SM_wall_001"), FVector(7250,0,0), FVector(100,1800,650));
    UClass* AIClass=LoadClass<APawn>(nullptr,TEXT("/Game/Kyungmin/BP_AICharacter.BP_AICharacter_C"));
    if (!AIClass) return false;
    Companion=GetWorld()->SpawnActor<APawn>(AIClass,FVector(240,220,110),FRotator::ZeroRotator);
    if (!Companion) return false;
    Generated.Add(Companion); Companion->AutoPossessAI=EAutoPossessAI::PlacedInWorldOrSpawned;
    Companion->AutoPossessPlayer=EAutoReceiveInput::Disabled; Companion->AIControllerClass=AAIController::StaticClass();
    if (!Companion->FindComponentByClass<UPuzzleAgentMemoryComponent>())
    { auto* C=NewObject<UPuzzleAgentMemoryComponent>(Companion,TEXT("AgentMemory")); Companion->AddInstanceComponent(C); C->RegisterComponent(); }
    if (!Companion->FindComponentByClass<UNPCCommandComponent>())
    { auto* C=NewObject<UNPCCommandComponent>(Companion,TEXT("Commands")); Companion->AddInstanceComponent(C); C->RegisterComponent(); }
    if (auto* Character=Cast<ACharacter>(Companion)) Character->GetCharacterMovement()->MaxWalkSpeed=350;
    Bridge=GetWorld()->SpawnActor<APuzzleLabAIBridge>(); Bridge->Companion=Companion; Generated.Add(Bridge);
    return true;
}
FString AProceduralCoopArena::Manifest() const
{
    auto Json=MakeShared<FJsonObject>(); Json->SetNumberField(TEXT("generator_version"),ProceduralCoop::Version); Json->SetNumberField(TEXT("seed"),Seed);
    Json->SetStringField(TEXT("lineage"),TEXT("three_room_role_gate_v1"));
    Json->SetStringField(TEXT("scope"),TEXT("designer_evaluator_only_not_model_input"));
    TArray<TSharedPtr<FJsonValue>> Values; for (int32 Value:Recipe) Values.Add(MakeShared<FJsonValueNumber>(Value));
    Json->SetArrayField(TEXT("recipe_variant_role_side_offset"),Values);
    TArray<TSharedPtr<FJsonValue>> Rooms;
    for (int32 R=0;R<Gates.Num();++R)
    {
        auto Room=MakeShared<FJsonObject>(); Room->SetNumberField(TEXT("room"),R);
        Room->SetStringField(TEXT("template"),Recipe[R*4]==1?TEXT("hold_and_relay"):Recipe[R*4]==2?TEXT("hold_and_toggle_latch"):TEXT("role_and_latch"));
        TArray<TSharedPtr<FJsonValue>> Objects;
        for(int32 I=0;I<2;++I)
        {
            const auto* D=Devices[R*2+I].Get();auto Object=MakeShared<FJsonObject>();
            Object->SetNumberField(TEXT("index"),R*2+I);Object->SetStringField(TEXT("mode"),D->Device->Mode==EPuzzleDeviceMode::Hold?TEXT("hold"):TEXT("toggle"));
            Object->SetStringField(TEXT("role"),D->ActorHasTag(TEXT("Observation.Use.ai"))?TEXT("ai"):TEXT("player"));
            Object->SetNumberField(TEXT("zone"),R+(Recipe[R*4]==1&&I==1?1:0));
            const FVector P=D->GetActorLocation();Object->SetArrayField(TEXT("position"),{MakeShared<FJsonValueNumber>(P.X),MakeShared<FJsonValueNumber>(P.Y),MakeShared<FJsonValueNumber>(P.Z)});
            Object->SetBoolField(TEXT("initial_active"),false);Objects.Add(MakeShared<FJsonValueObject>(Object));
        }
        Room->SetArrayField(TEXT("devices"),Objects);Rooms.Add(MakeShared<FJsonValueObject>(Room));
    }
    Json->SetArrayField(TEXT("rooms"),Rooms);
    FString Text; FJsonSerializer::Serialize(Json,TJsonWriterFactory<>::Create(&Text)); return Text;
}
void AProceduralCoopArena::BeginPlay()
{
    Super::BeginPlay();
    if (Companion && !Companion->GetController()) Companion->SpawnDefaultController();
    const FString Directory=FPaths::ProjectSavedDir()/TEXT("ProceduralCoop");
    IFileManager::Get().MakeDirectory(*Directory,true);
    FFileHelper::SaveStringToFile(Manifest(),*(Directory/FString::Printf(TEXT("manifest-%d.json"),Seed)));
}
void AProceduralCoopArena::InteractNearest()
{
    const auto* PC=GetWorld()->GetFirstPlayerController(); APawn* Player=PC?PC->GetPawn().Get():nullptr;
    if (!Player) return;
    AProceduralCoopDevice* Nearest=nullptr; double Distance=220;
    for (AProceduralCoopDevice* Device:Devices)
    {
        const double D=FVector::Dist2D(Player->GetActorLocation(),Device->GetActorLocation());
        if (Device->Device->Mode!=EPuzzleDeviceMode::Hold && Device->CanUse(Player) && D<Distance) { Distance=D; Nearest=Device; }
    }
    if (Nearest) Nearest->TryUse(Player);
}
void AProceduralCoopArena::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    const auto* PC=GetWorld()->GetFirstPlayerController(); const APawn* Player=PC?PC->GetPawn().Get():nullptr;
    auto Finished=[](const APawn* P) { return IsValid(P) && P->GetActorLocation().X>6800 && P->GetActorLocation().X<7200 && FMath::Abs(P->GetActorLocation().Y)<780 && P->GetActorLocation().Z<300; };
    if (!bBothFinished && Finished(Player) && Finished(Companion))
    {
        bBothFinished=true;
        UE_LOG(LogTemp,Display,TEXT("ProceduralCoop: both pawns reached exit; seed=%d"),Seed);
    }
}
AProceduralCoopPlayer::AProceduralCoopPlayer()
{
    Camera=CreateDefaultSubobject<UCameraComponent>(TEXT("Camera")); Camera->SetupAttachment(GetCapsuleComponent()); Camera->SetRelativeLocation(FVector(0,0,65)); Camera->bUsePawnControlRotation=true;
    GetCharacterMovement()->MaxWalkSpeed=400; GetCharacterMovement()->JumpZVelocity=0; bUseControllerRotationYaw=true;
    UPlayerInput::AddEngineDefinedAxisMapping(FInputAxisKeyMapping(TEXT("CoopForward"),EKeys::W,1));
    UPlayerInput::AddEngineDefinedAxisMapping(FInputAxisKeyMapping(TEXT("CoopForward"),EKeys::S,-1));
    UPlayerInput::AddEngineDefinedAxisMapping(FInputAxisKeyMapping(TEXT("CoopRight"),EKeys::D,1));
    UPlayerInput::AddEngineDefinedAxisMapping(FInputAxisKeyMapping(TEXT("CoopRight"),EKeys::A,-1));
}
void AProceduralCoopPlayer::SetupPlayerInputComponent(UInputComponent* Input)
{
    Super::SetupPlayerInputComponent(Input);
    Input->BindAxis(TEXT("CoopForward"),this,&ThisClass::Forward); Input->BindAxis(TEXT("CoopRight"),this,&ThisClass::Right);
    Input->BindAxisKey(EKeys::MouseX,this,&ThisClass::Turn); Input->BindAxisKey(EKeys::MouseY,this,&ThisClass::Look);
    Input->BindKey(EKeys::E,IE_Pressed,this,&ThisClass::Use);
    Input->BindKey(EKeys::R,IE_Pressed,this,&ThisClass::RestartExpedition);
    Input->BindKey(EKeys::N,IE_Pressed,this,&ThisClass::Reroll);
}
void AProceduralCoopPlayer::Forward(float Value) { AddMovementInput(GetActorForwardVector(),Value); }
void AProceduralCoopPlayer::Right(float Value) { AddMovementInput(GetActorRightVector(),Value); }
void AProceduralCoopPlayer::Turn(float Value) { AddControllerYawInput(Value); }
void AProceduralCoopPlayer::Look(float Value) { AddControllerPitchInput(-Value); }
void AProceduralCoopPlayer::Use() { for(TActorIterator<AProceduralCoopArena> It(GetWorld());It;++It) It->InteractNearest(); }
void AProceduralCoopPlayer::RestartExpedition()
{
    for(TActorIterator<AProceduralCoopArena> It(GetWorld());It;++It)
    { UGameplayStatics::OpenLevel(this,TEXT("LV_ProceduralCoop"),true,FString::Printf(TEXT("Seed=%d"),It->Seed)); break; }
}
void AProceduralCoopPlayer::Reroll() { UGameplayStatics::OpenLevel(this,TEXT("LV_ProceduralCoop"),true,FString::Printf(TEXT("Seed=%u"),FPlatformTime::Cycles()&0x7fffffff)); }
void AProceduralCoopHUD::DrawHUD()
{
    Super::DrawHUD(); if(!Canvas) return;
    for(TActorIterator<AProceduralCoopArena> It(GetWorld());It;++It)
    {
        DrawRect(FLinearColor(0.015f,0.025f,0.04f,.82f),24,24,650,84);
        DrawText(FString::Printf(TEXT("UNDERWORLD  /  CO-OP EXPEDITION   |   SEED %d"),It->Seed),FLinearColor(.72f,.84f,1),40,36,nullptr,1.1f);
        DrawText(It->bBothFinished?TEXT("EXPEDITION COMPLETE - BOTH PARTNERS ARRIVED"):TEXT("WASD move   /   E use   /   AI panel: talk to your partner"),FLinearColor::White,40,64,nullptr,1);
        DrawText(TEXT("AI / PLAYER: device role   |   R: restart seed   /   N: new expedition"),FLinearColor(.7f,.75f,.8f),40,86,nullptr,.8f);
    }
}
AProceduralCoopGameMode::AProceduralCoopGameMode() { DefaultPawnClass=AProceduralCoopPlayer::StaticClass(); HUDClass=AProceduralCoopHUD::StaticClass(); }
void AProceduralCoopGameMode::InitGame(const FString& MapName,const FString& Options,FString& ErrorMessage)
{
    Super::InitGame(MapName,Options,ErrorMessage);
    FString Requested=UGameplayStatics::ParseOption(Options,TEXT("Seed"));
    if(Requested.IsEmpty()) FParse::Value(FCommandLine::Get(),TEXT("CoopSeed="),Requested);
    for(TActorIterator<AProceduralCoopArena> It(GetWorld());It;++It)
        if (!Requested.IsEmpty() && Requested.IsNumeric() && It->Seed!=FCString::Atoi(*Requested))
            if (!It->Build(FCString::Atoi(*Requested))) ErrorMessage=TEXT("Procedural generation failed");
}
