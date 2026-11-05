#include "ProceduralCoop.h"
#include "PuzzleLabAIBridge.h"
#include "PuzzleAgentMemoryComponent.h"
#include "Components/BoxComponent.h"
#include "Components/CapsuleComponent.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "AIController.h"
#include "NavigationSystem.h"
#include "NavigationPath.h"
#include "Misc/AutomationTest.h"
#include "Tests/AutomationEditorCommon.h"
#include "Editor.h"
#include "FileHelpers.h"
#include "EngineUtils.h"

#if WITH_DEV_AUTOMATION_TESTS
// These tests place real capsules to isolate physical transitions. They are not model or human play.
class FProceduralPhysicalScenario : public IAutomationLatentCommand
{
public:
    explicit FProceduralPhysicalScenario(FAutomationTestBase* InTest):Test(InTest),Started(FPlatformTime::Seconds()){}
    bool Update() override
    {
        UWorld* World=GEditor?GEditor->PlayWorld:nullptr; const double Now=FPlatformTime::Seconds();
        if(Now-Started>45) { Test->AddError(TEXT("Physical scenario timeout")); return true; }
        if(!World||!World->HasBegunPlay()||Now-Started<2||Now-StageAt<.6) return false;
        StageAt=Now;
        if(Stage==0)
        {
            for(TActorIterator<AProceduralCoopArena> It(World);It;++It) Arena=*It;
            if(!Test->TestNotNull(TEXT("arena"),Arena))return true;
            Player=Cast<ACharacter>(World->GetFirstPlayerController()->GetPawn()); AI=Cast<ACharacter>(Arena->Companion);
            if(!Test->TestNotNull(TEXT("player"),Player)||!Test->TestNotNull(TEXT("companion"),AI))return true;
            Test->TestNotNull(TEXT("AI controller initialized"),Cast<AAIController>(AI->GetController()));
            Test->TestEqual(TEXT("three gates"),Arena->Gates.Num(),3); Test->TestEqual(TEXT("six devices"),Arena->Devices.Num(),6);
            for(auto Gate:Arena->Gates)Test->TestFalse(TEXT("closed baseline"),Gate->bDoorOpen);
            for(auto D:Arena->Devices)
            {
                ACharacter* Wrong=D->CanUse(Player)?AI:Player;
                Test->TestFalse(TEXT("wrong role API rejected"),D->Device->Interact(Wrong));
                Test->TestFalse(TEXT("wrong role occupancy rejected"),D->Device->SetOccupant(Wrong,true));
            }
            Move(AI,FVector(300,200,0));
            auto* D=Arena->Devices[0].Get(); Move(User(D),D->GetActorLocation()+FVector(-160,0,0));
            Test->TestTrue(TEXT("first user role permitted"),D->CanUse(User(D)));
            Test->TestTrue(TEXT("first role uses A"),D->TryUse(User(D)));
        }
        else if(Stage==1)
        {
            Test->TestFalse(TEXT("one role cannot open AND gate"),Arena->Gates[0]->bDoorOpen);
            Path(World,0,false);
            auto* D=Arena->Devices[1].Get();Move(User(D),D->GetActorLocation()+FVector(-160,0,0));Test->TestTrue(TEXT("second role uses B"),D->TryUse(User(D)));
        }
        else if(Stage==2)
        {
            Test->TestTrue(TEXT("cooperative AND opens"),Arena->Gates[0]->bDoorOpen);Path(World,0,true);
            auto* D=Arena->Devices[0].Get();Move(User(D),D->GetActorLocation()+FVector(-160,0,0));D->TryUse(User(D));
            auto* Plate=Arena->Devices[2].Get(); Move(User(Plate),FVector(2550,0,0));Move(User(Plate)==Player?AI:Player,Plate->GetActorLocation());
        }
        else if(Stage==3)
        {
            Test->TestTrue(TEXT("first gate latches"),Arena->Gates[0]->bDoorOpen);
            Test->TestFalse(TEXT("wrong capsule cannot activate plate"),Arena->Devices[2]->Device->bDeviceActive);
            auto* Plate=Arena->Devices[2].Get();Move(User(Plate)==Player?AI:Player,FVector(2550,-600,0));Move(User(Plate),Plate->GetActorLocation());
        }
        else if(Stage==4)
        {
            auto* Plate=Arena->Devices[2].Get();
            Test->TestTrue(TEXT("real overlap activates plate"),Plate->Device->IsOccupiedBy(User(Plate)));
            Test->TestTrue(TEXT("held gate opens"),Arena->Gates[1]->bDoorOpen);Path(World,1,true);
            Move(User(Plate),Plate->ReleasePoint());
        }
        else if(Stage==5)
        {
            Test->TestFalse(TEXT("real exit releases plate"),Arena->Devices[2]->Device->bDeviceActive);
            Test->TestFalse(TEXT("unlatched door closes"),Arena->Gates[1]->bDoorOpen);Path(World,1,false);
            auto* Plate=Arena->Devices[2].Get();Move(User(Plate),Plate->GetActorLocation());
        }
        else if(Stage==6)
        {
            auto* Relay=Arena->Devices[3].Get();Move(User(Relay),Relay->GetActorLocation()+FVector(-160,0,0));
            Test->TestTrue(TEXT("far relay actually accepted"),Relay->TryUse(User(Relay)));
        }
        else if(Stage==7)
        {
            auto* Plate=Arena->Devices[2].Get();Move(User(Plate),Plate->ReleasePoint());
            auto* D=Arena->Devices[4].Get();Move(User(D),D->GetActorLocation()+(D->Device->Mode==EPuzzleDeviceMode::Hold?FVector::ZeroVector:FVector(-160,0,0)));
            if(D->Device->Mode!=EPuzzleDeviceMode::Hold)Test->TestTrue(TEXT("third room first role"),D->TryUse(User(D)));
        }
        else if(Stage==8)
        {
            Test->TestTrue(TEXT("relay allows holder to join"),Arena->Gates[1]->bDoorOpen);
            Test->TestFalse(TEXT("final room still requires second role"),Arena->Gates[2]->bDoorOpen);
            auto* D=Arena->Devices[5].Get();Move(User(D),D->GetActorLocation()+FVector(-160,0,0));Test->TestTrue(TEXT("final second role"),D->TryUse(User(D)));
        }
        else if(Stage==9)
        {
            Test->TestTrue(TEXT("final cooperative gate opens"),Arena->Gates[2]->bDoorOpen);Path(World,2,true);
            Move(Player,FVector(6950,-200,0));Move(AI,FVector(6550,200,0));
        }
        else if(Stage==10)
        {
            Test->TestFalse(TEXT("one arrival is not completion"),Arena->bBothFinished);Move(AI,FVector(6950,200,0));
        }
        else if(Stage==11)
        { Test->TestTrue(TEXT("both real pawns finish"),Arena->bBothFinished); return true; }
        ++Stage;return false;
    }
private:
    ACharacter* User(AProceduralCoopDevice* Device) const { return Device->CanUse(Player)?Player:AI; }
    void Move(ACharacter* Character,FVector Ground)
    {
        if(auto* Controller=Cast<AAIController>(Character->GetController()))Controller->StopMovement();
        Character->GetCharacterMovement()->StopMovementImmediately();
        Character->SetActorLocation(Ground+FVector(0,0,Character->GetCapsuleComponent()->GetScaledCapsuleHalfHeight()+2),false,nullptr,ETeleportType::TeleportPhysics);
    }
    void Path(UWorld* World,int32 Room,bool bOpen)
    {
        const float X=Room*2400;
        auto* P=UNavigationSystemV1::FindPathToLocationSynchronously(World,FVector(X+1050,0,90),FVector(X+1850,0,90),AI);
        const bool bComplete=P&&P->IsValid()&&!P->IsPartial();
        Test->TestEqual(FString::Printf(TEXT("gate %d physical navigation open=%d"),Room,bOpen),bComplete,bOpen);
    }
    FAutomationTestBase* Test; double Started,StageAt=0; int32 Stage=0;
    AProceduralCoopArena* Arena=nullptr; ACharacter* Player=nullptr; ACharacter* AI=nullptr;
};
IMPLEMENT_COMPLEX_AUTOMATION_TEST(FProceduralPhysicalTest,"Capstone.ProceduralCoop.Physical",EAutomationTestFlags::EditorContext|EAutomationTestFlags::EngineFilter)
void FProceduralPhysicalTest::GetTests(TArray<FString>& Names,TArray<FString>& Commands) const
{ for(int32 Seed:{17,42,9031,27183,61057,1009,2027,4099,8191,16381,32749,65521,131071,524287,99991,137,251,509,1021,2039,4087,8190,16369,32719}) { Names.Add(FString::FromInt(Seed));Commands.Add(FString::FromInt(Seed)); } }
bool FProceduralPhysicalTest::RunTest(const FString& Parameter)
{
    UWorld* World=UEditorLoadingAndSavingUtils::LoadMap(TEXT("/Game/Maps/LV_ProceduralCoop"));
    if(!TestNotNull(TEXT("generated map loads"),World))return false;
    AProceduralCoopArena* Arena=nullptr;for(TActorIterator<AProceduralCoopArena> It(World);It;++It)Arena=*It;
    if(!TestNotNull(TEXT("generator actor saved"),Arena))return false;
    const int32 Seed=FCString::Atoi(*Parameter);
    TestTrue(TEXT("generation"),Arena->Build(Seed));const FString First=Arena->Manifest();
    TestTrue(TEXT("repeat generation"),Arena->Build(Seed));TestEqual(TEXT("deterministic recipe"),Arena->Manifest(),First);
    ADD_LATENT_AUTOMATION_COMMAND(FStartPIECommand(false));
    ADD_LATENT_AUTOMATION_COMMAND(FProceduralPhysicalScenario(this));
    ADD_LATENT_AUTOMATION_COMMAND(FEndPlayMapCommand());return true;
}
#endif
