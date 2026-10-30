using UnrealBuildTool;

public class GPTLiveBridge : ModuleRules
{
    public GPTLiveBridge(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine" });
        PrivateDependencyModuleNames.AddRange(new[] { "WebSockets", "Json", "Slate", "SlateCore", "InputCore", "AudioCaptureCore", "ApplicationCore" });
    }
}
