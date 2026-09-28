using UnrealBuildTool;

public class CapstoneDesign : ModuleRules
{
    public CapstoneDesign(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[]
        {
            "Core", "CoreUObject", "Engine", "InputCore", "EnhancedInput",

            "HTTP",
            "Json",
            "JsonUtilities",
            "AIModule",
            "NavigationSystem",
            "UMG"
        });
    }
}
