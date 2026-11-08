using UnrealBuildTool;

public class CapstoneDesignTools : ModuleRules
{
    public CapstoneDesignTools(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PrivateDependencyModuleNames.AddRange(new[] {
            "Core", "CoreUObject", "Engine", "UnrealEd", "BlueprintGraph",
            "Kismet", "KismetCompiler", "CapstoneDesign", "AIModule", "NavigationSystem",
            "GPTLiveBridge", "InputCore", "Slate", "SlateCore", "Json"
        });
    }
}
