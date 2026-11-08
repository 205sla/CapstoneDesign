#include "RuleDiscoveryCollectCommandlet.h"
#include "PuzzleDeviceComponent.h"
#include "Components/BoxComponent.h"
#include "Components/CapsuleComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/WorldSettings.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformProcess.h"
#include "Misc/EngineVersion.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/Parse.h"
#include "Serialization/JsonSerializer.h"

namespace RuleCollection
{
    TArray<TSharedPtr<FJsonValue>> Booleans(bool A, bool B)
    {
        return {MakeShared<FJsonValueBoolean>(A), MakeShared<FJsonValueBoolean>(B)};
    }
    bool Save(const FString& Path, const TSharedRef<FJsonObject>& Object)
    {
        FString Text;
        FJsonSerializer::Serialize(Object, TJsonWriterFactory<>::Create(&Text));
        const FString Temporary = Path + TEXT(".tmp");
        return FFileHelper::SaveStringToFile(Text, *Temporary) &&
            IFileManager::Get().Move(*Path, *Temporary, true, true);
    }
    struct FRoom
    {
        UWorld* World = nullptr;
        APawn* Pawn = nullptr;
        UPuzzleDeviceComponent* Devices[2] = {};
        UBoxComponent* Gates[2] = {};
        UBoxComponent* Exits[2] = {};
        FString Rules[2];
        int32 Goal = 0;
        int32 Revision = 0;

        ~FRoom() { Clear(); }
        void Clear()
        {
            if (!World) return;
            World->BeginTearingDown();
            GEngine->DestroyWorldContext(World);
            World->DestroyWorld(false);
            World = nullptr;
            Pawn = nullptr;
        }
        void Tick() { World->Tick(LEVELTICK_All, 1.f / 60.f); }
        UBoxComponent* Box(const FVector& Position, const FVector& Extent, bool Trigger = false)
        {
            AActor* Actor = World->SpawnActor<AActor>();
            UBoxComponent* Shape = NewObject<UBoxComponent>(Actor);
            Actor->SetRootComponent(Shape);
            Shape->SetBoxExtent(Extent);
            Shape->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics);
            Shape->SetCollisionObjectType(ECC_WorldStatic);
            Shape->SetCollisionResponseToAllChannels(Trigger ? ECR_Overlap : ECR_Block);
            Shape->SetGenerateOverlapEvents(Trigger);
            Shape->RegisterComponent();
            Actor->SetActorLocation(Position);
            return Shape;
        }
        bool Build(const TSharedPtr<FJsonObject>& Spec)
        {
            const TSharedPtr<FJsonObject>* Rule = nullptr;
            const TArray<TSharedPtr<FJsonValue>>* Expressions = nullptr;
            double GoalNumber = -1;
            if (!Spec->TryGetObjectField(TEXT("rule"), Rule) ||
                !(*Rule)->TryGetArrayField(TEXT("outputs"), Expressions) || Expressions->Num() != 2 ||
                !Spec->TryGetNumberField(TEXT("goal"), GoalNumber) || (GoalNumber != 0 && GoalNumber != 1)) return false;
            for (int32 Index = 0; Index < 2; ++Index)
            {
                if (!(*Expressions)[Index]->TryGetString(Rules[Index]) ||
                    !TArray<FString>{TEXT("a"),TEXT("b"),TEXT("and"),TEXT("off")}.Contains(Rules[Index])) return false;
            }
            Clear();
            Goal = static_cast<int32>(GoalNumber);
            Revision = 0;
            const auto Settings = UWorld::InitializationValues().AllowAudioPlayback(false)
                .CreatePhysicsScene(true).CreateNavigation(false).CreateAISystem(false).ShouldSimulatePhysics(false);
            World = UWorld::CreateWorld(EWorldType::Game, false, NAME_None, nullptr, true, ERHIFeatureLevel::Num, &Settings);
            if (!World) return false;
            GEngine->CreateNewWorldContext(EWorldType::Game).SetCurrentWorld(World);
            // Closed room with two separate gated exit corridors. Units are cm.
            Box(FVector(500,0,-25), FVector(800,620,25));
            Box(FVector(-280,0,150), FVector(20,620,150));
            Box(FVector(1300,0,150), FVector(20,620,150));
            Box(FVector(500,-600,150), FVector(800,20,150));
            Box(FVector(500,600,150), FVector(800,20,150));
            Box(FVector(1050,0,150), FVector(250,20,150));
            Box(FVector(800,0,150), FVector(20,120,150));
            Box(FVector(800,-480,150), FVector(20,120,150));
            Box(FVector(800,480,150), FVector(20,120,150));
            for (int32 Index=0; Index<2; ++Index)
            {
                const float Y = Index == 0 ? -240.f : 240.f;
                UBoxComponent* DeviceShape = Box(FVector(100,Y,50), FVector(25,25,50));
                AActor* DeviceActor = DeviceShape->GetOwner();
                DeviceActor->Tags.Add(TEXT("Observation.Kind.lever"));
                DeviceActor->Tags.Add(TEXT("Observation.Use.ai"));
                Devices[Index] = NewObject<UPuzzleDeviceComponent>(DeviceActor);
                Devices[Index]->Mode = EPuzzleDeviceMode::Toggle;
                Devices[Index]->RegisterComponent();
                Gates[Index] = Box(FVector(800,Y,150), FVector(20,120,150));
                Gates[Index]->GetOwner()->Tags.Add(TEXT("Observation.Kind.door"));
                Exits[Index] = Box(FVector(1120,Y,90), FVector(70,85,90), true);
            }
            Pawn = World->SpawnActor<APawn>();
            UCapsuleComponent* Capsule = NewObject<UCapsuleComponent>(Pawn);
            Pawn->SetRootComponent(Capsule);
            Capsule->SetCapsuleSize(30,85);
            Capsule->SetCollisionProfileName(TEXT("Pawn"));
            Capsule->SetGenerateOverlapEvents(true);
            Capsule->RegisterComponent();
            Pawn->SetActorLocation(FVector(350,0,90));
            World->InitializeActorsForPlay(FURL());
            World->BeginPlay();
            World->GetWorldSettings()->NotifyBeginPlay();
            Tick();
            UpdateGates();
            return true;
        }
        void UpdateGates()
        {
            for (int32 Index=0; Index<2; ++Index)
            {
                bool Open = false;
                if (Rules[Index] == TEXT("a")) Open = Devices[0]->bDeviceActive;
                else if (Rules[Index] == TEXT("b")) Open = Devices[1]->bDeviceActive;
                else if (Rules[Index] == TEXT("and")) Open = Devices[0]->bDeviceActive && Devices[1]->bDeviceActive;
                Gates[Index]->SetCollisionEnabled(Open ? ECollisionEnabled::NoCollision : ECollisionEnabled::QueryAndPhysics);
            }
            Tick();
        }
        bool IsOpen(int32 Index) const { return Gates[Index]->GetCollisionEnabled() == ECollisionEnabled::NoCollision; }
        TSharedRef<FJsonObject> Observe() const
        {
            auto Result = MakeShared<FJsonObject>();
            Result->SetNumberField(TEXT("revision"), Revision);
            Result->SetArrayField(TEXT("inputs"), Booleans(Devices[0]->bDeviceActive,Devices[1]->bDeviceActive));
            Result->SetArrayField(TEXT("outputs"), Booleans(IsOpen(0),IsOpen(1)));
            Result->SetNumberField(TEXT("goal"), Goal);
            Result->SetBoolField(TEXT("reached"), Exits[Goal]->IsOverlappingActor(Pawn));
            return Result;
        }
        bool Walk(const FVector& Target)
        {
            // Controlled collection movement uses actual capsule sweeps, without teleportation.
            for (int32 Step=0; Step<500; ++Step)
            {
                const FVector Delta = Target - Pawn->GetActorLocation();
                if (Delta.Size() < 1.f) return true;
                FHitResult Hit;
                Pawn->AddActorWorldOffset(Delta.GetClampedToMaxSize(8.f), true, &Hit);
                Tick();
                if (Hit.bBlockingHit) return false;
            }
            return false;
        }
        bool Execute(const FString& Action)
        {
            if (Action == TEXT("exit"))
            {
                const float Y = Goal == 0 ? -240.f : 240.f;
                return Walk(FVector(350,Y,90)) && Walk(FVector(1120,Y,90)) && Exits[Goal]->IsOverlappingActor(Pawn);
            }
            if (Action != TEXT("toggle_0") && Action != TEXT("toggle_1")) return false;
            const int32 Index = Action == TEXT("toggle_0") ? 0 : 1;
            const float Y = Index == 0 ? -240.f : 240.f;
            if (!Walk(FVector(350,Pawn->GetActorLocation().Y,90)) || !Walk(FVector(350,Y,90)) || !Walk(FVector(180,Y,90))) return false;
            if (FVector::Dist(Pawn->GetActorLocation(),Devices[Index]->GetOwner()->GetActorLocation()) > 130.f) return false;
            const bool Applied = Devices[Index]->Interact(Pawn);
            UpdateGates();
            return Applied;
        }
    };
}

URuleDiscoveryCollectCommandlet::URuleDiscoveryCollectCommandlet()
{
    IsClient = false; IsServer = false; IsEditor = true; LogToConsole = true;
}
int32 URuleDiscoveryCollectCommandlet::Main(const FString& Params)
{
    using namespace RuleCollection;
    FString Directory;
    if (!FParse::Value(*Params,TEXT("SessionDir="),Directory)) return 1;
    Directory = FPaths::ConvertRelativePathToFull(Directory);
    FRoom Room;
    FString LastId;
    double LastCommand = FPlatformTime::Seconds();
    while (FPlatformTime::Seconds() - LastCommand < 120)
    {
        FString Text;
        TSharedPtr<FJsonObject> Command;
        if (!FFileHelper::LoadFileToString(Text,*(Directory/TEXT("command.json"))) ||
            !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text),Command) || !Command.IsValid())
        { FPlatformProcess::Sleep(.01f); continue; }
        FString Id, Action;
        if (!Command->TryGetStringField(TEXT("id"),Id) || Id == LastId || !Command->TryGetStringField(TEXT("action"),Action))
        { FPlatformProcess::Sleep(.01f); continue; }
        LastId = Id;
        LastCommand = FPlatformTime::Seconds();
        auto Result = MakeShared<FJsonObject>();
        Result->SetStringField(TEXT("id"),Id);
        Result->SetStringField(TEXT("engine_version"),FEngineVersion::Current().ToString());
        Result->SetNumberField(TEXT("started_ms"),LastCommand*1000);
        bool Ok = false;
        if (Action == TEXT("quit")) Ok = true;
        else if (Action == TEXT("reset"))
        {
            const TSharedPtr<FJsonObject>* Spec = nullptr;
            Ok = Command->TryGetObjectField(TEXT("manifest"),Spec) && Room.Build(*Spec);
        }
        else if (Room.World)
        {
            Result->SetObjectField(TEXT("before"),Room.Observe());
            Ok = Room.Execute(Action);
            ++Room.Revision;
        }
        Result->SetNumberField(TEXT("applied_ms"),FPlatformTime::Seconds()*1000);
        if (Room.World)
        {
            Room.Tick();
            Result->SetObjectField(TEXT("after"),Room.Observe());
            Result->SetBoolField(TEXT("exit_overlap"),Room.Exits[Room.Goal]->IsOverlappingActor(Room.Pawn));
            const FVector Position = Room.Pawn->GetActorLocation();
            Result->SetArrayField(TEXT("position"),{MakeShared<FJsonValueNumber>(Position.X),MakeShared<FJsonValueNumber>(Position.Y),MakeShared<FJsonValueNumber>(Position.Z)});
        }
        Result->SetNumberField(TEXT("observed_ms"),FPlatformTime::Seconds()*1000);
        Result->SetBoolField(TEXT("ok"),Ok);
        if (!Save(Directory/TEXT("result.json"),Result)) return 2;
        UE_LOG(LogTemp,Display,TEXT("RuleCollection operation=%s action=%s applied=%d"),*Id,*Action,Ok);
        if (Action == TEXT("quit")) return 0;
    }
    UE_LOG(LogTemp,Error,TEXT("RuleCollection idle timeout"));
    return 3;
}
