#include "SpatialObservation.h"
#include "ProceduralCoop.h"
#include "PuzzleLabAIBridge.h"
#include "PuzzleAgentMemoryComponent.h"
#include "GameFramework/PlayerController.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Tests/AutomationEditorCommon.h"
#include "Editor.h"
#include "FileHelpers.h"
#include "EngineUtils.h"

#if WITH_DEV_AUTOMATION_TESTS
class FSpatialObservationScenario : public IAutomationLatentCommand
{
public:
    explicit FSpatialObservationScenario(FAutomationTestBase* T):Test(T),Started(FPlatformTime::Seconds()){}
    bool Update() override
    {
        UWorld* World=GEditor?GEditor->PlayWorld:nullptr;
        if(FPlatformTime::Seconds()-Started>35){Test->AddError(TEXT("spatial observation timeout"));return true;}
        if(!World||!World->HasBegunPlay()||FPlatformTime::Seconds()-Started<2)return false;
        AProceduralCoopArena* Arena=nullptr;for(TActorIterator<AProceduralCoopArena> It(World);It;++It)Arena=*It;
        APuzzleLabAIBridge* Bridge=nullptr;for(TActorIterator<APuzzleLabAIBridge> It(World);It;++It)Bridge=*It;
        if(!Arena||!Arena->Companion||!Bridge||!World->GetFirstPlayerController())return false;
        APawn* AI=Arena->Companion.Get();APawn* Player=World->GetFirstPlayerController()->GetPawn();if(!Player)return false;
        const FString Context=TEXT("{\"schema_version\":1,\"session_id\":\"spatial-native\",\"map_instance_id\":\"spatial-world\",\"observer_id\":\"companion\"}");
        TArray<TSharedPtr<FJsonValue>> Observations;
        for(double Yaw:{0.,90.,180.,270.})
        {
            AI->SetActorRotation(FRotator(0,Yaw,0));
            TSharedPtr<FJsonObject> O;
            const FString Json=Bridge->PuzzleAI->BuildGameObservation(Context);
            if(!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),O)||!O.IsValid()||!O->HasField(TEXT("spatial_subjects")))
            {Test->AddError(TEXT("actual bridge did not export spatial_subjects: ")+Json.Left(300));return true;}
            const auto& Subjects=O->GetArrayField(TEXT("spatial_subjects"));Test->TestEqual(TEXT("two measured subjects"),Subjects.Num(),2);
            const auto S=Subjects[0]->AsObject();const auto F=S->GetArrayField(TEXT("forward"));
            const FVector Expected=FRotator(0,Yaw,0).Vector();
            Test->TestTrue(TEXT("actual AI body X"),FMath::IsNearlyEqual(F[0]->AsNumber(),Expected.X,1.e-5));
            Test->TestTrue(TEXT("actual AI body Y"),FMath::IsNearlyEqual(F[1]->AsNumber(),Expected.Y,1.e-5));
            FVector Eye;FRotator View;World->GetFirstPlayerController()->GetPlayerViewPoint(Eye,View);
            const auto Human=Subjects[1]->AsObject();
            if(!Human->HasTypedField<EJson::Null>(TEXT("forward")))
            {
                const FVector H=View.Vector().GetSafeNormal2D();const auto HF=Human->GetArrayField(TEXT("forward"));
                Test->TestTrue(TEXT("player heading is actual camera X"),FMath::IsNearlyEqual(HF[0]->AsNumber(),H.X,1.e-5));
                Test->TestTrue(TEXT("player heading is actual camera Y"),FMath::IsNearlyEqual(HF[1]->AsNumber(),H.Y,1.e-5));
            }
            Observations.Add(MakeShared<FJsonValueObject>(O));
        }
        const auto Unknown=SpatialObservation::Subject(*Player,TEXT("human"),true,false);
        Test->TestTrue(TEXT("undisclosed heading remains null"),Unknown->Values[TEXT("forward")]->Type==EJson::Null);
        auto Report=MakeShared<FJsonObject>();Report->SetArrayField(TEXT("observations"),Observations);
        FString Text;FJsonSerializer::Serialize(Report,TJsonWriterFactory<>::Create(&Text));
        FFileHelper::SaveStringToFile(Text,*(FPaths::ProjectSavedDir()/TEXT("SpatialGrounding20261110/engine-observations.json")));
        return true;
    }
private:FAutomationTestBase* Test;double Started;
};
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FSpatialObservationTest,"Capstone.Spatial.Observation",EAutomationTestFlags::EditorContext|EAutomationTestFlags::EngineFilter)
bool FSpatialObservationTest::RunTest(const FString&)
{
    if(!TestNotNull(TEXT("map loads"),UEditorLoadingAndSavingUtils::LoadMap(TEXT("/Game/Maps/LV_ProceduralCoop"))))return false;
    ADD_LATENT_AUTOMATION_COMMAND(FStartPIECommand(false));
    ADD_LATENT_AUTOMATION_COMMAND(FSpatialObservationScenario(this));
    ADD_LATENT_AUTOMATION_COMMAND(FEndPlayMapCommand());return true;
}
#endif
