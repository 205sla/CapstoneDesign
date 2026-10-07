param(
    [string]$EngineRoot = 'C:\Program Files\Epic Games\UE_5.8'
)
$ErrorActionPreference = 'Stop'
$projectDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$projectFile = Join-Path $projectDir 'CapstoneDesign.uproject'
$buildTool = Join-Path $EngineRoot 'Engine\Build\BatchFiles\Build.bat'
$editorCmd = Join-Path $EngineRoot 'Engine\Binaries\Win64\UnrealEditor-Cmd.exe'
if (!(Test-Path -LiteralPath $buildTool) -or !(Test-Path -LiteralPath $editorCmd)) {
    throw 'UE 5.8 installation not found. Pass -EngineRoot with the installed path.'
}
& $buildTool CapstoneDesignEditor Win64 Development "-Project=$projectFile" -WaitMutex -NoHotReloadFromIDE -NoUBA
if ($LASTEXITCODE -ne 0) { throw 'Unreal build failed. Close the Editor/PIE to release plugin DLLs, then retry.' }
& $editorCmd $projectFile -run=CreateGPTLiveDemo -unattended -nop4 -nosplash -NullRHI
if ($LASTEXITCODE -ne 0) { throw 'Test map creation failed.' }
Write-Output 'Ready: Content/LiveDemo/L_GPTLiveDemo.umap. Open it in Unreal and press Play.'
