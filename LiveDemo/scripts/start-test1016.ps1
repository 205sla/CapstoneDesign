param(
    [string]$EngineRoot = 'C:\Program Files\Epic Games\UE_5.8',
    [string]$ApiKeyFile = (Join-Path $env:USERPROFILE 'Downloads\GPTliveKey.txt'),
    [string]$ApiActionModel = 'gpt-6.1-terra',
    [ValidateSet('none','minimal','low','medium','high','xhigh')][string]$ApiActionReasoning = 'high',
    [ValidateRange(400,2000)][int]$TranscriptionSilenceMs = 500,
    [switch]$Preview
)
$ErrorActionPreference = 'Stop'
if (-not $PSBoundParameters.ContainsKey('ApiKeyFile') -and -not (Test-Path -LiteralPath $ApiKeyFile) -and (Test-Path -LiteralPath 'C:\tmp\gpt-live-api-key.txt')) {
    $ApiKeyFile = 'C:\tmp\gpt-live-api-key.txt'
}
Write-Output "LV_Test1016: turn-based voice + $ApiActionModel action AI, cooperative play enabled."
# Use the same relay, cooperative memory, and model configuration as ProceduralCoop.
# This authored map keeps its own GameMode, actors, and observation volumes; no generation seed.
& (Join-Path $PSScriptRoot 'run-coordinator-editor.ps1') `
    -EngineRoot $EngineRoot -Map '/Game/Maps/LV_Test1016' `
    -CooperativePlay -ActionBackend openai `
    -ApiKeyFile $ApiKeyFile -ApiActionModel $ApiActionModel `
    -ApiActionReasoning $ApiActionReasoning -TranscriptionSilenceMs $TranscriptionSilenceMs -Preview:$Preview
