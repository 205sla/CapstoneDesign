using UnrealBuildTool;

public class GPTLiveBridgeEditor : ModuleRules
{
    public GPTLiveBridgeEditor(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PrivateDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "UnrealEd", "GPTLiveBridge" });
    }
}
