param(
    [string]$EngineRoot = 'C:\Program Files\Epic Games\UE_5.8',
    [switch]$Preview
)
$ErrorActionPreference = 'Stop'
$projectDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$projectFile = Join-Path $projectDir 'CapstoneDesign.uproject'
$editor = Join-Path $EngineRoot 'Engine\Binaries\Win64\UnrealEditor.exe'
if (!(Test-Path -LiteralPath $editor)) { throw 'UE 5.8 not found. Specify -EngineRoot.' }
if (!(Test-Path -LiteralPath (Join-Path $projectDir 'LiveDemo\node_modules'))) {
    throw 'Run npm ci in LiveDemo once before launching.'
}
$launchArguments = '"{0}" /Game/Maps/LV_Kyungmin -GPTLiveCoordinator' -f $projectFile
if ($Preview) {
    [pscustomobject]@{ Editor = $editor; Arguments = $launchArguments; COORDINATOR_MODE = 'unreal' }
    return
}

# An existing editor cannot acquire new command-line flags. Preserve any unsaved assets.
$running = @(Get-CimInstance Win32_Process -Filter "Name = 'UnrealEditor.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.Replace('/', '\').IndexOf($projectFile, [StringComparison]::OrdinalIgnoreCase) -ge 0
})
if ($running.Count) {
    throw 'This project is already open. Save and close its Unreal Editor, then run Start-CoordinatorEditor.cmd again.'
}

# The editor and its hidden Node relay inherit this process-local mode, even if .env defaults to off.
$previousMode = $env:COORDINATOR_MODE
try {
    $env:COORDINATOR_MODE = 'unreal'
    $startedEditor = Start-Process -FilePath $editor -ArgumentList $launchArguments -WorkingDirectory $projectDir -WindowStyle Normal -PassThru
    Write-Output "Coordinator editor started (PID $($startedEditor.Id)). Press Play to show the AI voice panel."
} finally {
    $env:COORDINATOR_MODE = $previousMode
}
