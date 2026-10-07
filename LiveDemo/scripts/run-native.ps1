param(
    [string]$EngineRoot = 'C:\Program Files\Epic Games\UE_5.8',
    [ValidateRange(1024, 65535)][int]$Port = 3000
)
$ErrorActionPreference = 'Stop'
$projectDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$projectFile = Join-Path $projectDir 'CapstoneDesign.uproject'
$editor = Join-Path $EngineRoot 'Engine\Binaries\Win64\UnrealEditor.exe'
if (!(Test-Path -LiteralPath $editor)) { throw 'UE 5.8 not found. Specify -EngineRoot.' }
if (!(Test-Path -LiteralPath (Join-Path $projectDir 'LiveDemo\node_modules'))) {
    throw 'Run npm ci in LiveDemo once before launching.'
}
# This is an interactive game window, not a background helper. The relay it starts is hidden.
$launchArguments = '"{0}" /Game/LiveDemo/L_GPTLiveDemo -game -windowed -ResX=1280 -ResY=800 -nosplash -NoLoadingScreen -GPTLivePort={1}' -f $projectFile, $Port
Start-Process -FilePath $editor -ArgumentList $launchArguments -WorkingDirectory $projectDir -WindowStyle Normal
