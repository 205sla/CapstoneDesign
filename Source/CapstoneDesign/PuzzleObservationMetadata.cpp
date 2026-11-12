#include "PuzzleObservationMetadata.h"
#include "Dom/JsonObject.h"
#include "GameFramework/Actor.h"

namespace PuzzleObservationMetadata
{
    FMetadata Read(const AActor& Actor)
    {
        FMetadata Result;
        TSet<FString> Colors, Kinds, Users;
        static const TSet<FString> AllowedColors { TEXT("yellow"), TEXT("brown"), TEXT("red"), TEXT("blue"),
            TEXT("green"), TEXT("orange"), TEXT("indigo"), TEXT("purple"), TEXT("white"), TEXT("black"), TEXT("gray") };
        static const TSet<FString> AllowedKinds { TEXT("lever"), TEXT("button"), TEXT("plate"), TEXT("door"),
            TEXT("bridge"), TEXT("goal"), TEXT("waypoint"), TEXT("platform"), TEXT("hazard") };
        static const TSet<FString> AllowedUsers { TEXT("ai"), TEXT("player"), TEXT("both"), TEXT("none") };
        for (FName Tag : Actor.Tags)
        {
            const FString Text = Tag.ToString().ToLower();
            if (Text == TEXT("observation.navtarget")) { Result.bNavigationTarget = true; continue; }
            auto ReadValue = [&](const TCHAR* Prefix, const TSet<FString>& Allowed, TSet<FString>& Values, const TCHAR* Error)
            {
                if (!Text.StartsWith(Prefix)) return false;
                const FString Value = Text.Mid(FCString::Strlen(Prefix));
                if (Allowed.Contains(Value)) Values.Add(Value);
                else Result.Issues.AddUnique(Error);
                return true;
            };
            if (ReadValue(TEXT("observation.color."), AllowedColors, Colors, TEXT("invalid_color"))) continue;
            if (ReadValue(TEXT("observation.kind."), AllowedKinds, Kinds, TEXT("invalid_kind"))) continue;
            if (ReadValue(TEXT("observation.use."), AllowedUsers, Users, TEXT("invalid_interaction_actor"))) continue;
            if (Text.StartsWith(TEXT("observation."))) Result.Issues.AddUnique(TEXT("unsupported_observation_tag"));
        }
        auto Resolve = [&](const TSet<FString>& Values, FString& Destination, const TCHAR* Invalid, const TCHAR* Conflict)
        {
            if (Values.Num() > 1) Result.Issues.AddUnique(Conflict);
            if (Values.Num() == 1 && !Result.Issues.Contains(Invalid))
                for (const FString& Value : Values) Destination = Value;
        };
        Resolve(Colors, Result.Color, TEXT("invalid_color"), TEXT("conflicting_colors"));
        Resolve(Kinds, Result.Kind, TEXT("invalid_kind"), TEXT("conflicting_kinds"));
        Resolve(Users, Result.InteractionActor, TEXT("invalid_interaction_actor"), TEXT("conflicting_interaction_actors"));
        if (Result.Kind == TEXT("lever"))
        {
            if (Result.Color == TEXT("unknown")) Result.Issues.AddUnique(TEXT("lever_color_unknown"));
            if (Result.InteractionActor == TEXT("unknown")) Result.Issues.AddUnique(TEXT("lever_interaction_actor_unknown"));
        }
        Result.Issues.Sort();
        return Result;
    }

    TSharedRef<FJsonObject> FMetadata::ToJson() const
    {
        auto Object = MakeShared<FJsonObject>();
        Object->SetStringField(TEXT("color"), Color);
        Object->SetStringField(TEXT("kind"), Kind);
        Object->SetStringField(TEXT("interaction_actor"), InteractionActor);
        Object->SetBoolField(TEXT("navigation_target"), bNavigationTarget);
        Object->SetBoolField(TEXT("valid"), Issues.IsEmpty());
        Object->SetStringField(TEXT("provenance"), TEXT("authored_actor_tags_not_visual_recognition_or_permission_enforcement"));
        TArray<TSharedPtr<FJsonValue>> Errors;
        for (const FString& Issue : Issues) Errors.Add(MakeShared<FJsonValueString>(Issue));
        Object->SetArrayField(TEXT("issues"), Errors);
        return Object;
    }
}
