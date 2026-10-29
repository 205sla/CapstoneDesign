#include "NaturalLanguageSetupCommandlet.h"
#include "Editor.h"
#include "FileHelpers.h"
#include "Engine/Blueprint.h"
#include "Engine/LevelScriptBlueprint.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "EdGraph/EdGraph.h"
#include "EdGraph/EdGraphNode.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "UObject/UnrealType.h"
#include "NPCCommandComponent.h"
#include "CommandTargetComponent.h"
#include "Engine/SimpleConstructionScript.h"
#include "Engine/SCS_Node.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "K2Node_CallFunction.h"
#include "K2Node_ActorBoundEvent.h"
#include "K2Node_Literal.h"
#include "PuzzleContextComponent.h"
#include "EdGraphSchema_K2.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "AIController.h"
#include "Misc/Parse.h"

UNaturalLanguageSetupCommandlet::UNaturalLanguageSetupCommandlet()
{
    IsClient = false;
    IsServer = false;
    IsEditor = true;
    LogToConsole = true;
}

static void DumpBlueprint(UBlueprint* BP, FString& Report)
{
    if (!BP) return;
    Report += FString::Printf(TEXT("\nBLUEPRINT %s parent=%s\n"), *BP->GetPathName(), *GetNameSafe(BP->ParentClass));
    TArray<UEdGraph*> Graphs;
    BP->GetAllGraphs(Graphs);
    for (UEdGraph* Graph : Graphs)
    {
        Report += TEXT("GRAPH ") + Graph->GetName() + TEXT("\n");
        for (UEdGraphNode* Node : Graph->Nodes)
        {
            if (!Node) continue;
            Report += FString::Printf(TEXT(" NODE %s [%s]\n"), *Node->GetName(), *Node->GetNodeTitle(ENodeTitleType::FullTitle).ToString());
            for (UEdGraphPin* Pin : Node->Pins)
            {
                Report += FString::Printf(TEXT("  %s %s default=%s object=%s"), Pin->Direction == EGPD_Input ? TEXT("IN") : TEXT("OUT"), *Pin->PinName.ToString(), *Pin->DefaultValue, *GetPathNameSafe(Pin->DefaultObject));
                for (UEdGraphPin* Link : Pin->LinkedTo)
                    Report += FString::Printf(TEXT(" -> %s.%s"), *Link->GetOwningNode()->GetName(), *Link->PinName.ToString());
                Report += TEXT("\n");
            }
        }
    }
}

static UEdGraphNode* FindNode(UEdGraph* Graph, FName Name)
{
    for (UEdGraphNode* Node : Graph->Nodes) if (Node && Node->GetFName() == Name) return Node;
    return nullptr;
}

static UK2Node_CallFunction* AddCall(UEdGraph* Graph, FName Name, FName Function, int32 X, int32 Y)
{
    if (auto* Existing = Cast<UK2Node_CallFunction>(FindNode(Graph, Name))) return Existing;
    auto* Node = NewObject<UK2Node_CallFunction>(Graph, Name, RF_Transactional);
    Graph->AddNode(Node, false, false);
    Node->CreateNewGuid();
    Node->SetFromFunction(UNPCCommandComponent::StaticClass()->FindFunctionByName(Function));
    Node->AllocateDefaultPins();
    Node->NodePosX = X;
    Node->NodePosY = Y;
    return Node;
}

// Reapply SJY's command wiring to the 10/7 main map. The pressure plates and
// door keep their authored Blueprint logic; only command/exit adapters change.
static bool ConfigureCurrentPuzzle(UBlueprint* CharacterBP, UWorld* World)
{
    UBlueprint* LevelBP = World->PersistentLevel->GetLevelScriptBlueprint(true);
    if (!LevelBP || LevelBP->UbergraphPages.IsEmpty()) return false;
    UEdGraph* Graph = LevelBP->UbergraphPages[0];
    UEdGraphNode* Key = FindNode(Graph, TEXT("K2Node_InputKey_0"));
    auto* NPCReference = Cast<UK2Node_Literal>(FindNode(Graph, TEXT("K2Node_Literal_2")));
    auto* TargetReference = Cast<UK2Node_Literal>(FindNode(Graph, TEXT("K2Node_Literal_1")));
    const FByteProperty* State = FindFProperty<FByteProperty>(CharacterBP->GeneratedClass, TEXT("AIState"));
    TMap<FName, AActor*> Entities;
    AActor* ExtraPlate = nullptr;
    AActor* Exit = nullptr;
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        if (const auto* Context = It->FindComponentByClass<UPuzzleContextComponent>(); Context && !Context->EntityId.IsNone())
        {
            if (Entities.Contains(Context->EntityId)) return false;
            Entities.Add(Context->EntityId, *It);
        }
        if (It->GetActorLabel() == TEXT("Trigger_PlayerPlate2")) ExtraPlate = *It;
        if (It->GetActorLabel() == TEXT("Trigger_DoorExit")) Exit = *It;
    }
    AActor* AIPlate = Entities.FindRef(TEXT("ai_plate"));
    AActor* PlayerPlate = Entities.FindRef(TEXT("player_plate"));
    AActor* Door = Entities.FindRef(TEXT("door_01"));
    if (!Key || !NPCReference || !TargetReference || !AIPlate || !PlayerPlate || !Door || !ExtraPlate || !Exit
        || !State || !State->Enum || State->Enum->NumEnums() != 7
        || !NPCReference->GetObjectRef() || NPCReference->GetObjectRef()->GetClass() != CharacterBP->GeneratedClass
        || TargetReference->GetObjectRef() != AIPlate
        || !FindFProperty<FBoolProperty>(Door->GetClass(), TEXT("bDoorOpen")))
    { UE_LOG(LogTemp, Error, TEXT("Current puzzle layout differs from audited main; no changes saved.")); return false; }
    const TCHAR* Expected[] = {TEXT("MovingToPlate"), TEXT("Idle"), TEXT("HoldingPlate"), TEXT("WaitingForPlayer"), TEXT("Completed"), TEXT("Failed")};
    for (int32 I = 0; I < 6; ++I)
        if (State->Enum->GetDisplayNameTextByValue(I).ToString() != Expected[I]) return false;

    CharacterBP->Modify();
    for (UClass* Class : {ULLMActionComponent::StaticClass(), UNPCCommandComponent::StaticClass()})
    {
        bool bPresent = false;
        for (USCS_Node* Node : CharacterBP->SimpleConstructionScript->GetAllNodes())
            bPresent |= Node->ComponentClass->IsChildOf(Class);
        if (!bPresent) CharacterBP->SimpleConstructionScript->AddNode(CharacterBP->SimpleConstructionScript->CreateNode(
            Class, Class == ULLMActionComponent::StaticClass() ? TEXT("LocalActionModel") : TEXT("NaturalLanguageCommands")));
    }
    FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(CharacterBP);
    FKismetEditorUtilities::CompileBlueprint(CharacterBP);
    if (CharacterBP->Status == BS_Error) return false;

    for (AActor* Plate : {AIPlate, PlayerPlate, ExtraPlate})
    {
        Plate->Modify();
        auto* Target = Plate->FindComponentByClass<UCommandTargetComponent>();
        if (!Target)
        {
            Target = NewObject<UCommandTargetComponent>(Plate, TEXT("CommandTarget"), RF_Transactional);
            Plate->AddInstanceComponent(Target);
            Target->RegisterComponent();
        }
        Target->DisplayName = Plate == AIPlate ? TEXT("AI 발판") : Plate == PlayerPlate ? TEXT("입구 쪽 플레이어 발판") : TEXT("문 건너편 발판");
        Target->Role = Plate == AIPlate ? TEXT("ai_plate") : TEXT("plate");
        Target->Description = Plate == AIPlate ? TEXT("높은 단 위의 AI용 발판. 플레이어가 입구 쪽 발판도 밟으면 문이 열린다.")
            : Plate == PlayerPlate ? TEXT("문 입구 쪽 바닥 발판. 플레이어용 협동 발판.")
            : TEXT("문 반대편 바닥의 발판. 현재 협동 문 이벤트에는 연결되어 있지 않다.");
        Target->AcceptanceRadius = 5;
        Target->bRequireOverlap = true;
        Plate->Tags.AddUnique(TEXT("Plate"));
        Plate->MarkPackageDirty();
    }

    LevelBP->Modify();
    const auto* Schema = GetDefault<UEdGraphSchema_K2>();
    auto* Move = AddCall(Graph, TEXT("NL_MoveCooperativeNPC"), GET_FUNCTION_NAME_CHECKED(UNPCCommandComponent, MoveCooperativeNPC), Key->NodePosX + 300, Key->NodePosY);
    Key->FindPinChecked(TEXT("Pressed"))->BreakAllPinLinks();
    bool bOK = Schema->TryCreateConnection(Key->FindPinChecked(TEXT("Pressed")), Move->FindPinChecked(TEXT("execute")));
    bOK &= Schema->TryCreateConnection(NPCReference->GetValuePin(), Move->FindPinChecked(TEXT("NPC")));
    bOK &= Schema->TryCreateConnection(TargetReference->GetValuePin(), Move->FindPinChecked(TEXT("Target")));

    auto* ExitEvent = Cast<UK2Node_ActorBoundEvent>(FindNode(Graph, TEXT("NL_PlayerExit")));
    if (!ExitEvent)
    {
        ExitEvent = NewObject<UK2Node_ActorBoundEvent>(Graph, TEXT("NL_PlayerExit"), RF_Transactional);
        Graph->AddNode(ExitEvent, false, false);
        ExitEvent->CreateNewGuid();
        ExitEvent->InitializeActorBoundEventParams(Exit, FindFProperty<FMulticastDelegateProperty>(AActor::StaticClass(), TEXT("OnActorBeginOverlap")));
        ExitEvent->AllocateDefaultPins();
        ExitEvent->NodePosY = 800;
    }
    auto* DoorReference = Cast<UK2Node_Literal>(FindNode(Graph, TEXT("NL_CooperativeDoor")));
    if (!DoorReference)
    {
        DoorReference = NewObject<UK2Node_Literal>(Graph, TEXT("NL_CooperativeDoor"), RF_Transactional);
        Graph->AddNode(DoorReference, false, false);
        DoorReference->CreateNewGuid();
        DoorReference->SetObjectRef(Door);
        DoorReference->AllocateDefaultPins();
        DoorReference->NodePosY = 1000;
    }
    auto* Complete = AddCall(Graph, TEXT("NL_ObserveCooperativePassage"), GET_FUNCTION_NAME_CHECKED(UNPCCommandComponent, ObserveCooperativePassage), 350, 800);
    bOK &= Schema->TryCreateConnection(ExitEvent->FindPinChecked(TEXT("then")), Complete->FindPinChecked(TEXT("execute")));
    bOK &= Schema->TryCreateConnection(ExitEvent->FindPinChecked(TEXT("OtherActor")), Complete->FindPinChecked(TEXT("OtherActor")));
    bOK &= Schema->TryCreateConnection(NPCReference->GetValuePin(), Complete->FindPinChecked(TEXT("NPC")));
    bOK &= Schema->TryCreateConnection(DoorReference->GetValuePin(), Complete->FindPinChecked(TEXT("Door")));
    if (!bOK) return false;
    FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(LevelBP);
    FKismetEditorUtilities::CompileBlueprint(LevelBP);
    if (LevelBP->Status == BS_Error) return false;
    const bool bSaved = UEditorLoadingAndSavingUtils::SavePackages({CharacterBP->GetOutermost(), World->GetOutermost()}, false);
    UE_LOG(LogTemp, Display, TEXT("Current puzzle natural language configuration: %s"), bSaved ? TEXT("saved") : TEXT("save failed"));
    return bSaved;
}

static bool Configure(UBlueprint* CharacterBP, UWorld* World)
{
    UBlueprint* LevelBP = World->PersistentLevel->GetLevelScriptBlueprint(true);
    if (!LevelBP || LevelBP->UbergraphPages.IsEmpty() || !LevelBP->UbergraphPages[0])
    { UE_LOG(LogTemp, Error, TEXT("Level blueprint event graph is missing; no changes saved.")); return false; }
    UEdGraph* Graph = LevelBP->UbergraphPages[0];
    UEdGraphNode* MoveEvent = FindNode(Graph, TEXT("K2Node_CustomEvent_5"));
    UEdGraphNode* NPCReference = FindNode(Graph, TEXT("K2Node_Literal_23"));
    UEdGraphNode* TargetReference = FindNode(Graph, TEXT("K2Node_Literal_25"));
    UEdGraphNode* Passed = FindNode(Graph, TEXT("K2Node_VariableSet_22"));
    UEdGraphNode* Delay = FindNode(Graph, TEXT("K2Node_CallFunction_49"));
    const FByteProperty* State = FindFProperty<FByteProperty>(CharacterBP->GeneratedClass, TEXT("AIState"));
    if (!MoveEvent || !NPCReference || !TargetReference || !Passed || !Delay || !State || !State->Enum)
    { UE_LOG(LogTemp, Error, TEXT("Audited graph no longer matches; no changes saved.")); return false; }
    const TCHAR* Expected[] = {TEXT("MovingToPlate"), TEXT("Idle"), TEXT("HoldingPlate"), TEXT("WaitingForPlayer"), TEXT("Completed"), TEXT("Failed")};
    for (int32 I = 0; I < 6; ++I)
        if (State->Enum->GetDisplayNameTextByValue(I).ToString() != Expected[I])
        { UE_LOG(LogTemp, Error, TEXT("E_AIState mapping has changed.")); return false; }

    TArray<AActor*> Plates;
    ACharacter* NPC = nullptr;
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        if (It->GetClass() == CharacterBP->GeneratedClass) NPC = Cast<ACharacter>(*It);
        if (It->GetActorLabel() == TEXT("Trigger_AIPlate") || It->GetActorLabel() == TEXT("Trigger_PlayerPlate") || It->GetActorLabel() == TEXT("Trigger_PlayerPlate2")) Plates.Add(*It);
    }
    if (!NPC || Plates.Num() != 3) { UE_LOG(LogTemp, Error, TEXT("Expected character and three plate triggers.")); return false; }
    CharacterBP->Modify();
    auto AddComponent = [CharacterBP](UClass* Class, FName Name)
    {
        for (USCS_Node* Node : CharacterBP->SimpleConstructionScript->GetAllNodes())
            if (Node->ComponentClass->IsChildOf(Class)) return;
        CharacterBP->SimpleConstructionScript->AddNode(CharacterBP->SimpleConstructionScript->CreateNode(Class, Name));
    };
    AddComponent(ULLMActionComponent::StaticClass(), TEXT("LocalActionModel"));
    AddComponent(UNPCCommandComponent::StaticClass(), TEXT("NaturalLanguageCommands"));
    FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(CharacterBP);
    FKismetEditorUtilities::CompileBlueprint(CharacterBP);
    if (CharacterBP->Status == BS_Error) return false;

    for (AActor* Plate : Plates)
    {
        Plate->Modify();
        UCommandTargetComponent* Target = Plate->FindComponentByClass<UCommandTargetComponent>();
        if (!Target)
        {
            Target = NewObject<UCommandTargetComponent>(Plate, TEXT("CommandTarget"), RF_Transactional);
            Plate->AddInstanceComponent(Target);
            Target->RegisterComponent();
        }
        const FString Label = Plate->GetActorLabel();
        Target->DisplayName = Label == TEXT("Trigger_AIPlate") ? TEXT("AI 발판") : Label == TEXT("Trigger_PlayerPlate") ? TEXT("입구 쪽 플레이어 발판") : TEXT("문 건너편 발판");
        Target->Role = Label == TEXT("Trigger_AIPlate") ? TEXT("ai_plate") : TEXT("plate");
        Target->Description = Label == TEXT("Trigger_AIPlate") ? TEXT("높은 단 위의 AI용 발판. 플레이어가 입구 쪽 발판도 밟으면 문이 열린다.") : Label == TEXT("Trigger_PlayerPlate") ? TEXT("문 입구 쪽 바닥 발판. 플레이어용 협동 발판.") : TEXT("문 반대편 바닥의 발판. 현재 협동 문 이벤트에는 연결되어 있지 않다.");
        Target->AcceptanceRadius = 5;
        Target->bRequireOverlap = true;
        Plate->Tags.AddUnique(TEXT("Plate"));
        Plate->MarkPackageDirty();
    }

    LevelBP->Modify();
    const UEdGraphSchema_K2* Schema = GetDefault<UEdGraphSchema_K2>();
    UK2Node_CallFunction* Move = AddCall(Graph, TEXT("NL_MoveCooperativeNPC"), GET_FUNCTION_NAME_CHECKED(UNPCCommandComponent, MoveCooperativeNPC), MoveEvent->NodePosX + 300, MoveEvent->NodePosY);
    MoveEvent->FindPinChecked(TEXT("then"))->BreakAllPinLinks();
    bool bOK = Schema->TryCreateConnection(MoveEvent->FindPinChecked(TEXT("then")), Move->FindPinChecked(TEXT("execute")));
    bOK &= Schema->TryCreateConnection(NPCReference->Pins[0], Move->FindPinChecked(TEXT("NPC")));
    bOK &= Schema->TryCreateConnection(TargetReference->Pins[0], Move->FindPinChecked(TEXT("Target")));
    // Unconditional auto-return would override every new command when leaving the plate.
    if (UEdGraphNode* Return = FindNode(Graph, TEXT("K2Node_CallFunction_41"))) Return->FindPinChecked(TEXT("execute"))->BreakAllPinLinks();
    for (FName Name : {FName(TEXT("K2Node_CallFunction_33")), FName(TEXT("K2Node_AIMoveTo_4")), FName(TEXT("K2Node_CallFunction_34"))})
        if (UEdGraphNode* Old = FindNode(Graph, Name)) FBlueprintEditorUtils::RemoveNode(LevelBP, Old, true);

    UK2Node_CallFunction* Complete = AddCall(Graph, TEXT("NL_CompleteCooperativeTask"), GET_FUNCTION_NAME_CHECKED(UNPCCommandComponent, CompleteCooperativeTask), Passed->NodePosX + 300, Passed->NodePosY);
    Passed->FindPinChecked(TEXT("then"))->BreakAllPinLinks();
    Delay->FindPinChecked(TEXT("execute"))->BreakAllPinLinks();
    bOK &= Schema->TryCreateConnection(Passed->FindPinChecked(TEXT("then")), Complete->FindPinChecked(TEXT("execute")));
    bOK &= Schema->TryCreateConnection(Complete->FindPinChecked(TEXT("then")), Delay->FindPinChecked(TEXT("execute")));
    bOK &= Schema->TryCreateConnection(NPCReference->Pins[0], Complete->FindPinChecked(TEXT("NPC")));
    if (!bOK) { UE_LOG(LogTemp, Error, TEXT("Failed to connect adapter pins.")); return false; }
    FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(LevelBP);
    FKismetEditorUtilities::CompileBlueprint(LevelBP);
    if (LevelBP->Status == BS_Error) return false;
    TArray<UPackage*> Packages = {CharacterBP->GetOutermost(), World->GetOutermost()};
    const bool bSaved = UEditorLoadingAndSavingUtils::SavePackages(Packages, false);
    UE_LOG(LogTemp, Display, TEXT("Natural language configuration: %s"), bSaved ? TEXT("saved") : TEXT("save failed"));
    return bSaved;
}

int32 UNaturalLanguageSetupCommandlet::Main(const FString& Params)
{
    FString Report;
    DumpBlueprint(LoadObject<UBlueprint>(nullptr, TEXT("/Game/Kyungmin/BP_AICharacter.BP_AICharacter")), Report);
    DumpBlueprint(LoadObject<UBlueprint>(nullptr, TEXT("/Game/Kyungmin/BP_CoopAIController.BP_CoopAIController")), Report);
    UWorld* World = UEditorLoadingAndSavingUtils::LoadMap(TEXT("/Game/Maps/LV_Kyungmin"));
    if (!World) return 1;
    int32 Code = 0;
    if (FParse::Param(*Params, TEXT("Configure")))
    {
        UBlueprint* BP = LoadObject<UBlueprint>(nullptr, TEXT("/Game/Kyungmin/BP_AICharacter.BP_AICharacter"));
        if (!BP || !(FParse::Param(*Params, TEXT("CurrentPuzzle")) ? ConfigureCurrentPuzzle(BP, World) : Configure(BP, World)))
        { Code = 3; Report += TEXT("CONFIGURATION FAILED: inspect the audit and log; configuration was not completed.\n"); }
    }
    DumpBlueprint(World->PersistentLevel->GetLevelScriptBlueprint(true), Report);
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        AActor* Actor = *It;
        Report += FString::Printf(TEXT("ACTOR %s label=%s class=%s pos=%s tags="), *Actor->GetName(), *Actor->GetActorLabel(), *Actor->GetClass()->GetPathName(), *Actor->GetActorLocation().ToString());
        for (FName Tag : Actor->Tags) Report += Tag.ToString() + TEXT(",");
        Report += TEXT("\n");
    }
    const FString Output = FPaths::ProjectSavedDir() / TEXT("NaturalLanguageAudit.txt");
    if (!FFileHelper::SaveStringToFile(Report, *Output)) return 2;
    UE_LOG(LogTemp, Display, TEXT("Natural language audit saved: %s"), *Output);
    return Code;
}
