param(
    [string]$EngineRoot = 'C:\Program Files\Epic Games\UE_5.8',
    [ValidatePattern('^/Game/[A-Za-z0-9_/]+$')][string]$Map = '/Game/Maps/LV_Test1016',
    [string]$ApiKeyFile = 'C:\tmp\gpt-live-api-key.txt',
    [string]$ActionModelConfig = '',
    [switch]$CooperativePlay,
    [switch]$TypedVoice,
    [ValidateSet('local','openai')][string]$ActionBackend = 'local',
    [string]$ApiActionModel = 'gpt-6.1-sol',
    [ValidateSet('none','minimal','low','medium','high','xhigh')][string]$ApiActionReasoning = 'low',
    [Nullable[int]]$TranscriptionSilenceMs = $null,
    [Nullable[int]]$ProceduralSeed = $null,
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
$modelEnvironment = @{}
$localModelConfig = Join-Path $projectDir 'LiveDemo\config\action-model.local.json'
if ($ActionBackend -eq 'local' -and !$ActionModelConfig -and (Test-Path -LiteralPath $localModelConfig -PathType Leaf)) { $ActionModelConfig = $localModelConfig }
if ($ActionBackend -eq 'local' -and $ActionModelConfig) {
    $settings = Get-Content -LiteralPath $ActionModelConfig -Raw -Encoding UTF8 | ConvertFrom-Json
    $fields = @($settings.PSObject.Properties.Name)
    if (@($fields | Where-Object { $_ -notin @('model', 'url', 'profile', 'reasoning_effort', 'max_tokens', 'preflight_replans') }).Count -or
        !$settings.model -or $settings.model.Length -gt 200 -or
        $settings.profile -notin @('default', 'reliable_lab') -or
        $settings.reasoning_effort -notin @('none', 'minimal', 'low', 'medium', 'high', 'xhigh') -or
        $settings.max_tokens -lt 128 -or $settings.max_tokens -gt 4096 -or
        $settings.preflight_replans -notin @(0, 1, 2)) { throw 'Invalid local action model settings.' }
    $modelUri = [Uri]$settings.url
    if ($modelUri.Scheme -notin @('http', 'https') -or $modelUri.Host -notin @('127.0.0.1', 'localhost', '[::1]') -or
        $modelUri.UserInfo -or $modelUri.Query -or $modelUri.Fragment) { throw 'Local action model URL required.' }
    $modelEnvironment = @{
        ACTION_MODEL_ID = [string]$settings.model; ACTION_MODEL_URL = $modelUri.AbsoluteUri
        ACTION_MODEL_PROTOCOL = 'chat_completions'; ACTION_MODEL_PROFILE = [string]$settings.profile
        ACTION_MODEL_REASONING_EFFORT = [string]$settings.reasoning_effort; ACTION_MODEL_MAX_OUTPUT_TOKENS = [string]$settings.max_tokens
        COORD_PREFLIGHT_REPLANS = [string]$settings.preflight_replans
    }
}
if ($ActionBackend -eq 'openai') {
    if (!$ApiKeyFile -or !(Test-Path -LiteralPath $ApiKeyFile -PathType Leaf)) { throw 'The selected API action model requires -ApiKeyFile.' }
    if ($ApiActionModel -notmatch '^[a-zA-Z0-9_.-]{1,100}$') { throw 'Invalid API action model ID.' }
    $modelEnvironment = @{
        ACTION_MODEL_ID = $ApiActionModel; ACTION_MODEL_URL = 'https://api.openai.com/v1/chat/completions'
        ACTION_MODEL_PROTOCOL = 'chat_completions'; ACTION_MODEL_PROFILE = 'default'
        ACTION_MODEL_REASONING_EFFORT = $ApiActionReasoning; ACTION_MODEL_MAX_OUTPUT_TOKENS = '8192'
        COORD_PREFLIGHT_REPLANS = '0'; COORD_ACTION_API_KEY_FILE = (Resolve-Path -LiteralPath $ApiKeyFile).Path
    }
}
$modelEnvironment['COORD_ACTION_BACKEND'] = $ActionBackend
if ($null -ne $TranscriptionSilenceMs) {
    if ($TranscriptionSilenceMs -lt 400 -or $TranscriptionSilenceMs -gt 2000) { throw 'TranscriptionSilenceMs must be between 400 and 2000.' }
    $modelEnvironment['COMMAND_TRANSCRIPTION_SILENCE_MS'] = [string]$TranscriptionSilenceMs
}
$modelEnvironment['TV_HEAD_EXPRESSIONS'] = $(if ($env:TV_HEAD_EXPRESSIONS -eq '0') { '0' } else { '1' })
$modelEnvironment['COORD_COOPERATIVE_PLAY'] = $(if ($CooperativePlay) { '1' } else { '0' })
$modelEnvironment['COORD_TEST1016_TURNS'] = $(if ($CooperativePlay -and $Map -eq '/Game/Maps/LV_Test1016') { '1' } else { '0' })
$modelEnvironment['COORD_AGENTIC_MEMORY'] = $(if ($env:COORD_AGENTIC_MEMORY -eq '0') { '0' } else { '1' })
$modelEnvironment['COORD_DEFER_INITIAL_CONTEXT'] = $(if ($CooperativePlay) { '1' } else { '0' })
$modelEnvironment['COORD_MODEL_TIMEOUT_MS'] = '120000'
# One identifier survives PIE stop/play because each relay inherits this editor's
# environment. Diagnostic metadata only; it grants no execution authority.
$modelEnvironment['COORD_DIAGNOSTIC_SESSION_ID'] = 'human-{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), ([guid]::NewGuid().ToString('N').Substring(0,8))
if ($null -ne $ProceduralSeed) { $modelEnvironment['COORD_DIAGNOSTIC_SEED'] = [string]$ProceduralSeed }
$launchArguments = '"{0}" {1} -GPTLiveCoordinator' -f $projectFile, $Map
if ($TypedVoice) { $launchArguments += ' -GPTLiveTypedVoice' }
if ($null -ne $ProceduralSeed) { $launchArguments += ' -CoopSeed={0}' -f $ProceduralSeed }
# Pass only the existing file's path. Never read/echo its secret in the shell.
if ($ApiKeyFile -and (Test-Path -LiteralPath $ApiKeyFile -PathType Leaf)) {
    $resolvedKeyFile = (Resolve-Path -LiteralPath $ApiKeyFile).Path
    $launchArguments += ' -GPTLiveKeyFile="{0}"' -f $resolvedKeyFile
} elseif ($ApiKeyFile) {
    Write-Warning 'API key file not found. The editor will open with manual key entry.'
}
if ($Preview) {
    [pscustomobject]@{ Editor = $editor; Arguments = $launchArguments; COORDINATOR_MODE = 'unreal'; ActionModel = $modelEnvironment }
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
$previousModelEnvironment = @{}
try {
    $env:COORDINATOR_MODE = 'unreal'
    foreach ($name in $modelEnvironment.Keys) {
        $previousModelEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $modelEnvironment[$name], 'Process')
    }
    $startedEditor = Start-Process -FilePath $editor -ArgumentList $launchArguments -WorkingDirectory $projectDir -WindowStyle Normal -PassThru
    Write-Output "Coordinator editor started (PID $($startedEditor.Id)). Press Play, then Voice Connect in the AI panel."
    Write-Output "Diagnostic test session: $($modelEnvironment['COORD_DIAGNOSTIC_SESSION_ID'])"
} finally {
    $env:COORDINATOR_MODE = $previousMode
    foreach ($name in $previousModelEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousModelEnvironment[$name], 'Process')
    }
}
