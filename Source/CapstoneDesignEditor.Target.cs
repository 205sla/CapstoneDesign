using UnrealBuildTool;

public class CapstoneDesignEditorTarget : TargetRules
{
    public CapstoneDesignEditorTarget(TargetInfo Target) : base(Target)
    {
        Type = TargetType.Editor;
        DefaultBuildSettings = BuildSettingsVersion.V7;
        IncludeOrderVersion = EngineIncludeOrderVersion.Unreal5_8;
        ExtraModuleNames.Add("CapstoneDesign");
    }
}
