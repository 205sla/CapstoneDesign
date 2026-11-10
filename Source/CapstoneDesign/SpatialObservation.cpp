#include "SpatialObservation.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"

namespace SpatialObservation
{
    static TArray<TSharedPtr<FJsonValue>> Point(const FVector& V)
    { return {MakeShared<FJsonValueNumber>(V.X),MakeShared<FJsonValueNumber>(V.Y),MakeShared<FJsonValueNumber>(V.Z)}; }

    TSharedPtr<FJsonObject> Subject(APawn& Pawn, const FString& Id, bool bPlayer, bool bHeadingDisclosed)
    {
        auto Result=MakeShared<FJsonObject>();
        Result->SetStringField(TEXT("id"),Id);
        Result->SetStringField(TEXT("role"),bPlayer?TEXT("player"):TEXT("agent"));
        Result->SetArrayField(TEXT("position"),Point(Pawn.GetActorLocation()));
        Result->SetBoolField(TEXT("moving"),!Pawn.GetVelocity().IsNearlyZero());
        FVector Origin=Pawn.GetActorLocation(),Forward=Pawn.GetActorForwardVector();
        if(bPlayer)
        {
            auto* Controller=Cast<APlayerController>(Pawn.GetController());
            if(Controller&&bHeadingDisclosed)
            {
                FRotator Rotation;Controller->GetPlayerViewPoint(Origin,Rotation);Forward=Rotation.Vector();
            }
            else bHeadingDisclosed=false;
        }
        Forward.Z=0;
        if(bHeadingDisclosed&&!Origin.ContainsNaN()&&!Forward.ContainsNaN()&&Forward.Normalize())
        {
            Result->SetArrayField(TEXT("direction_origin"),Point(Origin));
            Result->SetArrayField(TEXT("forward"),Point(Forward));
            Result->SetStringField(TEXT("heading_source"),bPlayer?TEXT("player_camera"):TEXT("pawn_forward"));
        }
        else
        {
            Result->SetField(TEXT("direction_origin"),MakeShared<FJsonValueNull>());
            Result->SetField(TEXT("forward"),MakeShared<FJsonValueNull>());
            Result->SetField(TEXT("heading_source"),MakeShared<FJsonValueNull>());
        }
        return Result;
    }
}
