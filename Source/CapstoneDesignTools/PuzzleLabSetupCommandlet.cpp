#include "PuzzleLabSetupCommandlet.h"
#include "FileHelpers.h"
#include "Engine/Blueprint.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Components/BoxComponent.h"
#include "Components/PrimitiveComponent.h"
#include "EdGraph/EdGraph.h"
#include "EdGraph/EdGraphNode.h"
#include "EdGraphSchema_K2.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/Parse.h"
#include "NavMesh/RecastNavMesh.h"
#include "PuzzleContextVolume.h"
#include "UObject/UnrealType.h"

UPuzzleLabSetupCommandlet::UPuzzleLabSetupCommandlet()
{
    IsClient = false; IsServer = false; IsEditor = true; LogToConsole = true;
}

namespace PuzzleLabSetup
{
    bool RepairPlateRelease(UBlueprint* BP)
    {
        if (!BP) return false;
        TArray<UEdGraph*> Graphs; BP->GetAllGraphs(Graphs);
        UEdGraphNode* EndOverlap = nullptr;
        UEdGraphNode* CapsuleEquals = nullptr;
        UEdGraphNode* Release = nullptr;
        for (UEdGraph* Graph : Graphs) for (UEdGraphNode* Node : Graph->Nodes)
        {
            if (!Node) continue;
            if (Node->GetName() == TEXT("K2Node_ComponentBoundEvent_1")) EndOverlap = Node;
            if (Node->GetName() == TEXT("K2Node_PromotableOperator_0")) CapsuleEquals = Node;
            if (Node->GetName() == TEXT("K2Node_CallFunction_0")) Release = Node;
        }
        if (!EndOverlap || !CapsuleEquals || !Release) return false;
        UEdGraphPin* OtherComp = EndOverlap->FindPin(TEXT("OtherComp"));
        UEdGraphPin* OtherActor = EndOverlap->FindPin(TEXT("OtherActor"));
        UEdGraphPin* EqualsA = CapsuleEquals->FindPin(TEXT("A"));
        UEdGraphPin* Occupant = Release->FindPin(TEXT("Occupant"));
        UEdGraphPin* Present = Release->FindPin(TEXT("bPresent"));
        if (!OtherComp || !OtherActor || !EqualsA || !Occupant || !Present || Present->DefaultValue != TEXT("false")) return false;
        // Refuse to replace an authored connection if this asset has changed.
        if ((EqualsA->LinkedTo.Num() && !EqualsA->LinkedTo.Contains(OtherComp)) ||
            (Occupant->LinkedTo.Num() && !Occupant->LinkedTo.Contains(OtherActor))) return false;
        BP->Modify(); EndOverlap->Modify(); CapsuleEquals->Modify(); Release->Modify();
        const UEdGraphSchema_K2* Schema = GetDefault<UEdGraphSchema_K2>();
        if (!EqualsA->LinkedTo.Contains(OtherComp) && !Schema->TryCreateConnection(OtherComp, EqualsA)) return false;
        if (!Occupant->LinkedTo.Contains(OtherActor) && !Schema->TryCreateConnection(OtherActor, Occupant)) return false;
        FBlueprintEditorUtils::MarkBlueprintAsModified(BP);
        FKismetEditorUtilities::CompileBlueprint(BP);
        return BP->Status != BS_Error;
    }

    void Blueprint(UBlueprint* BP, FString& Report)
    {
        if (!BP) return;
        Report += TEXT("\nBLUEPRINT ") + BP->GetPathName() + TEXT("\n");
        TArray<UEdGraph*> Graphs; BP->GetAllGraphs(Graphs);
        for (UEdGraph* Graph : Graphs) for (UEdGraphNode* Node : Graph->Nodes)
        {
            if (!Node) continue;
            Report += FString::Printf(TEXT("NODE %s [%s]\n"), *Node->GetName(), *Node->GetNodeTitle(ENodeTitleType::FullTitle).ToString());
            for (UEdGraphPin* Pin : Node->Pins)
            {
                Report += FString::Printf(TEXT(" %s %s default=%s object=%s"), Pin->Direction == EGPD_Input ? TEXT("IN") : TEXT("OUT"), *Pin->PinName.ToString(), *Pin->DefaultValue, *GetPathNameSafe(Pin->DefaultObject));
                for (UEdGraphPin* Link : Pin->LinkedTo) Report += FString::Printf(TEXT(" -> %s.%s"), *Link->GetOwningNode()->GetName(), *Link->PinName.ToString());
                Report += TEXT("\n");
            }
        }
    }
}

int32 UPuzzleLabSetupCommandlet::Main(const FString& Params)
{
    UWorld* World = UEditorLoadingAndSavingUtils::LoadMap(TEXT("/Game/Maps/LV_PuzzleLab"));
    if (!World) return 1;
    FString Report;
    ARecastNavMesh* Nav = nullptr;
    APuzzleContextVolume* First = nullptr;
    APuzzleContextVolume* Second = nullptr;
    APuzzleContextVolume* Third = nullptr;
    int32 NavCount = 0;
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        if (auto* Found = Cast<ARecastNavMesh>(*It)) { Nav = Found; ++NavCount; }
        if (auto* V = Cast<APuzzleContextVolume>(*It))
        {
            if (V->GetActorLabel() == TEXT("PuzzleContextVolume_Lever")) First = V;
            if (V->GetActorLabel() == TEXT("PuzzleContextVolume2_Button")) Second = V;
            if (V->GetActorLabel() == TEXT("PuzzleContextVolume3_Plates")) Third = V;
        }
    }
    if (!Nav || NavCount != 1 || !First || !Second) return 2;
    Report += FString::Printf(TEXT("RuntimeGeneration before=%d\n"), static_cast<int32>(Nav->GetRuntimeGenerationMode()));
    if (FParse::Param(*Params, TEXT("Configure")))
    {
        UBlueprint* Plate = LoadObject<UBlueprint>(nullptr, TEXT("/Game/Kyungmin/BP/BP_LabPlate.BP_LabPlate"));
        if (!PuzzleLabSetup::RepairPlateRelease(Plate)) return 8;
        // This protected editor property is changed on this map instance only.
        auto* Property = FindFProperty<FEnumProperty>(Nav->GetClass(), TEXT("RuntimeGeneration"));
        if (!Property) return 3;
        Nav->Modify();
        Property->GetUnderlyingProperty()->SetIntPropertyValue(Property->ContainerPtrToValuePtr<void>(Nav), static_cast<uint64>(ERuntimeGenerationType::Dynamic));
        Nav->PostEditChange();
        if (Nav->GetRuntimeGenerationMode() != ERuntimeGenerationType::Dynamic) return 4;
        First->Modify(); First->Bounds->Modify(); First->Bounds->SetBoxExtent(FVector(550, 650, 400));
        Second->Modify(); Second->Bounds->Modify(); Second->Bounds->SetBoxExtent(FVector(600, 650, 400));
        if (!Third)
        {
            Third = World->SpawnActor<APuzzleContextVolume>(FVector(-2240, 0, 0), FRotator::ZeroRotator);
            if (!Third) return 5;
            Third->SetActorLabel(TEXT("PuzzleContextVolume3_Plates"));
        }
        Third->Modify(); Third->Bounds->Modify();
        Third->Bounds->SetBoxExtent(FVector(650, 650, 400)); Third->bAutomaticObservation = true;
        World->MarkPackageDirty();
        if (!UEditorLoadingAndSavingUtils::SavePackages({World->GetOutermost(), Plate->GetOutermost()}, false)) return 6;
        Report += TEXT("CONFIGURED: map saved; moving geometry updates navigation; three connected observation volumes\n");
        Report += TEXT("CONFIGURED: plate release uses departing character capsule and actor\n");
    }
    Report += FString::Printf(TEXT("RuntimeGeneration after=%d\n"), static_cast<int32>(Nav->GetRuntimeGenerationMode()));
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        AActor* Actor = *It;
        Report += FString::Printf(TEXT("ACTOR %s class=%s pos=%s\n"), *Actor->GetActorLabel(), *Actor->GetClass()->GetName(), *Actor->GetActorLocation().ToString());
        TArray<UPrimitiveComponent*> Components; Actor->GetComponents(Components);
        for (auto* C : Components)
            Report += FString::Printf(TEXT(" COMPONENT %s navigation=%d overlap=%d collision=%s world=%s\n"), *C->GetName(), C->CanEverAffectNavigation(), C->GetGenerateOverlapEvents(), *C->GetCollisionProfileName().ToString(), *C->GetComponentLocation().ToString());
    }
    PuzzleLabSetup::Blueprint(LoadObject<UBlueprint>(nullptr, TEXT("/Game/Kyungmin/BP/BP_LabPlate.BP_LabPlate")), Report);
    PuzzleLabSetup::Blueprint(LoadObject<UBlueprint>(nullptr, TEXT("/Game/Kyungmin/BP/BP_LabDoor.BP_LabDoor")), Report);
    FString ReportName = FParse::Param(*Params, TEXT("Configure")) ? TEXT("configured.txt") : TEXT("audit.txt");
    FString Output = FPaths::ProjectSavedDir() / TEXT("PuzzleLabFix20261015") / ReportName;
    if (!FFileHelper::SaveStringToFile(Report, *Output)) return 7;
    UE_LOG(LogTemp, Display, TEXT("Puzzle Lab audit: %s"), *Output);
    return 0;
}
