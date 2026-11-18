#include "GPTLiveGameComponent.h"
#include "GPTLivePrintBridge.h"
#include "Dom/JsonObject.h"
#include "Misc/DateTime.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

namespace
{
    FString Field(const TSharedPtr<FJsonObject>& O, const TCHAR* Key)
    { FString S; if (O) O->TryGetStringField(Key, S); return S; }
    FString Json(const TSharedPtr<FJsonObject>& O)
    { FString S; FJsonSerializer::Serialize(O.ToSharedRef(), TJsonWriterFactory<>::Create(&S)); return S; }
    bool ValidId(const FString& S)
    {
        if (S.IsEmpty() || S.Len() > 100) return false;
        for (TCHAR C : S) if (!((C >= 'a' && C <= 'z') || (C >= 'A' && C <= 'Z') ||
            (C >= '0' && C <= '9') || C == '_' || C == '-' || C == '.' || C == ':')) return false;
        return true;
    }
    bool Flag(const TSharedPtr<FJsonObject>& O, const TCHAR* Name)
    { bool B = false; return O && O->TryGetBoolField(Name, B) && B; }
    bool ValidResult(const TSharedPtr<FJsonObject>& Result)
    {
        if (!Flag(Result, TEXT("confirmed"))) return false;
        FString Detail;
        const auto* DetailValue = Result->Values.Find(TEXT("detail"));
        if (!DetailValue || !*DetailValue || (*DetailValue)->Type != EJson::String ||
            !Result->TryGetStringField(TEXT("detail"), Detail) || Detail.IsEmpty()) return false;
        int32 Points = 0;
        for (int32 I = 0; I < Detail.Len(); ++I)
        {
            ++Points;
            if (Detail[I] >= 0xD800 && Detail[I] <= 0xDBFF && I + 1 < Detail.Len() && Detail[I + 1] >= 0xDC00 && Detail[I + 1] <= 0xDFFF) ++I;
        }
        if (Points > 400) return false;
        static const TSet<FString> Flags { TEXT("confirmed"), TEXT("arrived"), TEXT("plate_held"), TEXT("player_passed"), TEXT("held_until_passage"), TEXT("interaction_applied"), TEXT("stopped"), TEXT("released"), TEXT("ai_boarded"), TEXT("ai_disembarked"), TEXT("pair_boarded"), TEXT("pair_at_stop") };
        for (const auto& Pair : Result->Values)
        {
            const FString Key(*Pair.Key);
            if (Key == TEXT("observation_revision_floor"))
            {
                if (!Pair.Value || Pair.Value->Type != EJson::Number) return false;
                const double Floor = Pair.Value->AsNumber();
                if (!FMath::IsFinite(Floor) || Floor < 0 || Floor > 9007199254740991.0 || Floor != FMath::FloorToDouble(Floor)) return false;
                continue;
            }
            if (Key != TEXT("detail") && (!Flags.Contains(Key) || !Pair.Value || Pair.Value->Type != EJson::Boolean)) return false;
        }
        return true;
    }
}

void UGPTLiveGameComponent::BeginPlay()
{
    Super::BeginPlay();
    MapInstanceId = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphensLower);
}

FString UGPTLiveGameComponent::BuildGameObservation_Implementation(const FString& ContextJson) { return FString(); }
bool UGPTLiveGameComponent::CanExecuteGameAction_Implementation(const FString& CommandJson) { return false; }
void UGPTLiveGameComponent::ExecuteGameAction_Implementation(const FString& OperationId, const FString& CommandJson) {}
void UGPTLiveGameComponent::CancelGameAction_Implementation(const FString& OperationId) {}

TSharedPtr<FJsonObject> UGPTLiveGameComponent::Hello() const
{
    if (!bEnabled || !ValidId(ObserverId)) return nullptr;
    auto O = MakeShared<FJsonObject>();
    O->SetNumberField(TEXT("schema_version"), 1);
    O->SetStringField(TEXT("map_instance_id"), MapInstanceId);
    O->SetStringField(TEXT("observer_id"), ObserverId);
    return O;
}

void UGPTLiveGameComponent::Send(const TSharedPtr<FJsonObject>& Message) const
{
    if (auto* Bridge = Cast<AGPTLivePrintBridge>(GetOwner())) Bridge->SendGameMessage(Json(Message));
}

void UGPTLiveGameComponent::HandleMessage(const TSharedPtr<FJsonObject>& Message)
{
    check(IsInGameThread());
    if (!bEnabled) return;
    const FString Type = Field(Message, TEXT("type"));
    if (Type == TEXT("game.observation.request"))
    {
        const TSharedPtr<FJsonObject>* Context = nullptr;
        const FString RequestId = Field(Message, TEXT("request_id"));
        if (!ValidId(RequestId) || !Message->TryGetObjectField(TEXT("context"), Context)) return;
        double Version = 0;
        if (!(*Context)->TryGetNumberField(TEXT("schema_version"), Version) || Version != 1 ||
            Field(*Context, TEXT("map_instance_id")) != MapInstanceId || Field(*Context, TEXT("observer_id")) != ObserverId ||
            !ValidId(Field(*Context, TEXT("session_id")))) return;
        SessionId = Field(*Context, TEXT("session_id"));
        const FString Data = BuildGameObservation(Json(*Context));
        auto Reply = MakeShared<FJsonObject>();
        Reply->SetStringField(TEXT("type"), TEXT("game.observation")); Reply->SetStringField(TEXT("request_id"), RequestId);
        TSharedPtr<FJsonObject> Observation;
        const FTCHARToUTF8 Bytes(*Data);
        if (Data.IsEmpty())
            Reply->SetStringField(TEXT("error"), TEXT("observation_not_implemented"));
        else if (Bytes.Length() > 32768)
            Reply->SetStringField(TEXT("error"), TEXT("observation_too_large"));
        else if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Data), Observation) || !Observation)
            Reply->SetStringField(TEXT("error"), TEXT("observation_invalid_json"));
        else
        {
            // An old operation cannot disappear just because the Node/voice session changed.
            for (const auto& Pair : Operations) if (!Pair.Value.bTerminal) Observation->SetBoolField(TEXT("execution_idle"), false);
            Reply->SetObjectField(TEXT("observation"), Observation);
        }
        Send(Reply); return;
    }
    const TSharedPtr<FJsonObject>* Command = nullptr;
    if (!Message->TryGetObjectField(TEXT("command"), Command)) return;
    const FString OperationId = Field(*Command, TEXT("operation_id"));
    double Version = 0;
    if (!ValidId(OperationId) || !(*Command)->TryGetNumberField(TEXT("schema_version"), Version) || Version != 1 ||
        Field(*Command, TEXT("map_instance_id")) != MapInstanceId) return;
    if (Type == TEXT("game.action.cancel"))
    {
        FOperation* Op = Operations.Find(OperationId);
        if (Op && !Op->bTerminal && !Op->bCancelRequested &&
            Field(Op->Command, TEXT("session_id")) == Field(*Command, TEXT("session_id")))
        { Op->bCancelRequested = true; CancelGameAction(OperationId); }
        return;
    }
    if (Type != TEXT("game.action.execute") || Operations.Contains(OperationId) || Operations.Num() >= 2000) return;
    if (SessionId.IsEmpty() || Field(*Command, TEXT("session_id")) != SessionId || !ValidId(Field(*Command, TEXT("task_id")))) return;
    const TSharedPtr<FJsonObject>* Action = nullptr;
    const TSharedPtr<FJsonObject>* Args = nullptr;
    if (!(*Command)->TryGetObjectField(TEXT("action"), Action) || !(*Action)->TryGetObjectField(TEXT("arguments"), Args)) return;
    const FString Name = Field(*Action, TEXT("action"));
    bool bValid = false;
    if (Name == TEXT("move_to") || Name == TEXT("interact") || Name == TEXT("occupy_plate"))
        bValid = ValidId(Field(*Action, TEXT("target_id"))) && (*Args)->Values.IsEmpty();
    else if (Name == TEXT("hold_plate")) bValid = ValidId(Field(*Action, TEXT("target_id"))) &&
        (((*Args)->Values.Num() == 2 && Field(*Args, TEXT("until")) == TEXT("player_passed") && ValidId(Field(*Args, TEXT("exit_id")))) ||
         ((*Args)->Values.Num() == 1 && Field(*Args, TEXT("until")) == TEXT("cancelled")));
    else if (Name == TEXT("wait"))
    {
        double Duration = 0;
        const auto* Target = (*Action)->Values.Find(TEXT("target_id"));
        bValid = Target && (*Target)->IsNull() && (*Args)->Values.Num() == 1 && (*Args)->TryGetNumberField(TEXT("duration_ms"), Duration) &&
            Duration >= 1 && Duration <= 60000 && FMath::FloorToDouble(Duration) == Duration;
    }
    else if (Name == TEXT("ride_lift"))
        bValid = ValidId(Field(*Action, TEXT("target_id"))) && (*Args)->Values.Num() == 2 &&
            (Field(*Args, TEXT("destination")) == TEXT("upper") || Field(*Args, TEXT("destination")) == TEXT("lower")) &&
            (Field(*Args, TEXT("party")) == TEXT("solo") || Field(*Args, TEXT("party")) == TEXT("together"));
    double Epoch = 0, Deadline = 0;
    if (!bValid || (*Action)->Values.Num() != 3 || !(*Command)->TryGetNumberField(TEXT("task_epoch"), Epoch) || Epoch < 1 ||
        !ValidId(Field(*Command, TEXT("candidate_id"))) || !ValidId(Field(*Command, TEXT("guard_token"))) ||
        !(*Command)->TryGetNumberField(TEXT("deadline_unix_ms"), Deadline)) return;
    FOperation Op; Op.Command = *Command; Operations.Add(OperationId, Op);
    bool bBusy = false;
    for (const auto& Pair : Operations) if (Pair.Key != OperationId && !Pair.Value.bTerminal) bBusy = true;
    if (bBusy || static_cast<double>(FDateTime::UtcNow().ToUnixTimestampDecimal()) * 1000 >= Deadline || !CanExecuteGameAction(Json(*Command)))
    {
        ReportGameAction(OperationId, TEXT("failed"), TEXT(""), TEXT("{\"confirmed\":true,\"detail\":\"Engine preflight rejected\"}"), TEXT("engine_precondition_failed")); return;
    }
    ReportGameAction(OperationId, TEXT("accepted"), TEXT(""), TEXT(""), TEXT(""));
    ExecuteGameAction(OperationId, Json(*Command));
}

bool UGPTLiveGameComponent::ReportGameAction(const FString& OperationId, const FString& Status,
    const FString& Phase, const FString& ResultJson, const FString& ErrorCode)
{
    check(IsInGameThread());
    FOperation* Op = Operations.Find(OperationId);
    if (!Op || Op->bTerminal) return false;
    const bool bTerminal = Status == TEXT("completed") || Status == TEXT("failed") || Status == TEXT("cancelled");
    if (!bTerminal && Status != TEXT("accepted") && Status != TEXT("running")) return false;
    static const TSet<FString> LiftPhases { TEXT("waiting_lift"), TEXT("boarding_lift"), TEXT("waiting_rider"), TEXT("riding_lift"), TEXT("leaving_lift") };
    if (!Phase.IsEmpty() && Phase != TEXT("moving") && Phase != TEXT("holding") && Phase != TEXT("waiting_for_player") && Phase != TEXT("waiting") && !LiftPhases.Contains(Phase)) return false;
    TSharedPtr<FJsonObject> Result;
    if (!ResultJson.IsEmpty() && (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(ResultJson), Result) || !Result)) return false;
    // Reject invalid output before committing the terminal ledger state, so the
    // executor can correct and report it instead of leaving Node awaiting forever.
    if ((Result && !ValidResult(Result)) || (!ErrorCode.IsEmpty() && !ValidId(ErrorCode))) return false;
    if (bTerminal && !Flag(Result, TEXT("confirmed"))) return false;
    if ((Phase == TEXT("holding") || Phase == TEXT("waiting_for_player")) && !Flag(Result, TEXT("plate_held"))) return false;
    const TSharedPtr<FJsonObject>* Action = nullptr;
    Op->Command->TryGetObjectField(TEXT("action"), Action);
    const bool bLift = Action && Field(*Action, TEXT("action")) == TEXT("ride_lift");
    if (LiftPhases.Contains(Phase) && !bLift) return false;
    if (bLift && Status == TEXT("completed") &&
        (!Flag(Result, TEXT("ai_boarded")) || !Flag(Result, TEXT("ai_disembarked")) ||
         (Field((*Action)->GetObjectField(TEXT("arguments")), TEXT("party")) == TEXT("together") &&
          (!Flag(Result, TEXT("pair_boarded")) || !Flag(Result, TEXT("pair_at_stop")))))) return false;
    if (Action && Field(*Action,TEXT("action"))==TEXT("hold_plate") && bTerminal)
    {
        const TSharedPtr<FJsonObject>* Arguments=nullptr;
        if ((*Action)->TryGetObjectField(TEXT("arguments"),Arguments) && Field(*Arguments,TEXT("until"))==TEXT("cancelled") &&
            (Status==TEXT("completed") || !Flag(Result,TEXT("released")) || !Flag(Result,TEXT("stopped")))) return false;
    }
    if (Status == TEXT("completed") && Action && Field(*Action, TEXT("action")) == TEXT("hold_plate") &&
        (!Flag(Result, TEXT("player_passed")) || !Flag(Result, TEXT("held_until_passage")))) return false;
    if (Status == TEXT("completed") && Action && Field(*Action, TEXT("action")) == TEXT("occupy_plate") && !Flag(Result, TEXT("plate_held"))) return false;
    if (Status == TEXT("completed") && Action && Field(*Action, TEXT("action")) == TEXT("interact") && !Flag(Result, TEXT("interaction_applied"))) return false;
    auto Event = MakeShared<FJsonObject>();
    for (const TCHAR* Key : { TEXT("schema_version"), TEXT("session_id"), TEXT("map_instance_id"), TEXT("task_id"), TEXT("task_epoch"), TEXT("operation_id") })
        Event->SetField(Key, Op->Command->Values[Key]);
    Event->SetNumberField(TEXT("sequence"), ++Op->Sequence); Event->SetStringField(TEXT("status"), Status);
    if (Phase.IsEmpty()) Event->SetField(TEXT("phase"), MakeShared<FJsonValueNull>()); else Event->SetStringField(TEXT("phase"), Phase);
    if (Result) Event->SetObjectField(TEXT("result"), Result); else Event->SetField(TEXT("result"), MakeShared<FJsonValueNull>());
    if (ErrorCode.IsEmpty()) Event->SetField(TEXT("error"), MakeShared<FJsonValueNull>()); else Event->SetStringField(TEXT("error"), ErrorCode);
    Op->bTerminal = bTerminal;
    auto Envelope = MakeShared<FJsonObject>(); Envelope->SetStringField(TEXT("type"), TEXT("game.execution.event")); Envelope->SetObjectField(TEXT("event"), Event);
    Send(Envelope); return true;
}

void UGPTLiveGameComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    TArray<FString> Pending;
    for (const auto& Pair : Operations) if (!Pair.Value.bTerminal) Pending.Add(Pair.Key);
    for (const FString& Id : Pending) CancelGameAction(Id);
    Operations.Reset(); SessionId.Empty();
    Super::EndPlay(Reason);
}
