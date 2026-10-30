#include "PuzzleTypes.h"

FPuzzleValue FPuzzleValue::FromBool(const bool Value)
{
    FPuzzleValue Result;
    Result.Type = EPuzzleValueType::Boolean;
    Result.BoolValue = Value;
    return Result;
}

FPuzzleValue FPuzzleValue::FromNumber(const double Value)
{
    FPuzzleValue Result;
    Result.Type = EPuzzleValueType::Number;
    Result.NumberValue = Value;
    return Result;
}

FPuzzleValue FPuzzleValue::FromText(const FString& Value)
{
    FPuzzleValue Result;
    Result.Type = EPuzzleValueType::Text;
    Result.TextValue = Value;
    return Result;
}

FString FPuzzleValue::ToDisplayString() const
{
    switch (Type)
    {
    case EPuzzleValueType::Boolean: return BoolValue ? TEXT("true") : TEXT("false");
    case EPuzzleValueType::Number: return FString::SanitizeFloat(NumberValue);
    case EPuzzleValueType::Text: return TextValue;
    default: return FString();
    }
}
