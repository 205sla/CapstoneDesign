using UnrealBuildTool;

public class CapstoneDesign : ModuleRules
{
    public CapstoneDesign(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[]
        {
            "Core", "CoreUObject", "Engine", "InputCore", "EnhancedInput", "Json",
            "GPTLiveBridge", "AIModule"
        });
    }
}
