#pragma once

#include "CoreMinimal.h"
#include "PuzzleTypes.generated.h"

class AActor;

UENUM(BlueprintType)
enum class EPuzzleValueType : uint8
{
    Boolean,
    Number,
    Text
};

UENUM(BlueprintType)
enum class EPuzzleComparison : uint8
{
    Equal,
    NotEqual,
    Greater,
    GreaterOrEqual,
    Less,
    LessOrEqual
};

UENUM(BlueprintType)
enum class EPuzzleActivationMode : uint8
{
    WhileActive,
    Toggle,
    OneShot
};

/** Blueprint-friendly tagged value used by puzzle state, conditions, and effects. */
USTRUCT(BlueprintType)
struct FPuzzleValue
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    EPuzzleValueType Type = EPuzzleValueType::Boolean;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle", meta = (EditCondition = "Type == EPuzzleValueType::Boolean", EditConditionHides))
    bool BoolValue = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle", meta = (EditCondition = "Type == EPuzzleValueType::Number", EditConditionHides))
    double NumberValue = 0.0;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle", meta = (EditCondition = "Type == EPuzzleValueType::Text", EditConditionHides))
    FString TextValue;

    static FPuzzleValue FromBool(bool Value);
    static FPuzzleValue FromNumber(double Value);
    static FPuzzleValue FromText(const FString& Value);
    FString ToDisplayString() const;
};

USTRUCT(BlueprintType)
struct FPuzzleStateEntry
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FName Key;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FPuzzleValue Value;
};

/** A condition may refer to this actor when Source is left empty. */
USTRUCT(BlueprintType)
struct FPuzzleCondition
{
    GENERATED_BODY()

    UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category = "Puzzle")
    TObjectPtr<AActor> Source = nullptr;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FName StateKey;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    EPuzzleComparison Comparison = EPuzzleComparison::Equal;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FPuzzleValue ExpectedValue;
};

USTRUCT(BlueprintType)
struct FPuzzleEffectDefinition
{
    GENERATED_BODY()

    UPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category = "Puzzle")
    TObjectPtr<AActor> Target = nullptr;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FName StateKey;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FPuzzleValue Value;
};

USTRUCT(BlueprintType)
struct FPuzzleInteractionDefinition
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FName Action;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    EPuzzleActivationMode ActivationMode = EPuzzleActivationMode::WhileActive;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle", meta = (ClampMin = "1"))
    int32 RequiredActors = 1;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    TArray<FPuzzleCondition> Preconditions;

    /** Declarative effects for AI planning. ApplyInteraction can also apply them at runtime. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    TArray<FPuzzleEffectDefinition> Effects;
};

USTRUCT(BlueprintType)
struct FPuzzleObjectiveDefinition
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FName ObjectiveId;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    FText Description;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Puzzle")
    TArray<FPuzzleCondition> SuccessConditions;
};

USTRUCT(BlueprintType)
struct FPuzzleStateChange
{
    GENERATED_BODY()

    UPROPERTY(BlueprintReadOnly, Category = "Puzzle")
    FName PuzzleId;

    UPROPERTY(BlueprintReadOnly, Category = "Puzzle")
    FName EntityId;

    UPROPERTY(BlueprintReadOnly, Category = "Puzzle")
    FName StateKey;

    UPROPERTY(BlueprintReadOnly, Category = "Puzzle")
    FPuzzleValue OldValue;

    UPROPERTY(BlueprintReadOnly, Category = "Puzzle")
    FPuzzleValue NewValue;

    UPROPERTY(BlueprintReadOnly, Category = "Puzzle")
    TObjectPtr<AActor> InstigatorActor = nullptr;

    UPROPERTY(BlueprintReadOnly, Category = "Puzzle")
    float WorldTimeSeconds = 0.0f;
};
