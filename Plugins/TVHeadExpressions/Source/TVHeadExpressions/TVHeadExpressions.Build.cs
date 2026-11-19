using UnrealBuildTool;
public class TVHeadExpressions : ModuleRules
{
    public TVHeadExpressions(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "GPTLiveBridge" });
        PrivateDependencyModuleNames.AddRange(new[] { "Json" });
    }
}
