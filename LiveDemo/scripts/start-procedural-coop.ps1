param([Nullable[int]]$Seed=$null,[switch]$LocalActionModel,[switch]$RoleSeparated,[string]$ActionModelConfig='',[string]$ApiKeyFile='C:\tmp\gpt-live-api-key.txt',[string]$ApiActionModel='gpt-6.1-sol',[ValidateSet('none','minimal','low','medium','high','xhigh')][string]$ApiActionReasoning='low',[switch]$Preview)
$ErrorActionPreference='Stop'
if($null -eq $Seed){$Seed=Get-Random -Minimum 1 -Maximum 2147483647}
Write-Output "Procedural cooperative expedition seed: $Seed"
$backend=if ($LocalActionModel -or $RoleSeparated) { 'local' } else { 'openai' }
$dialogueBackend=if ($RoleSeparated) { 'realtime_roles' } else { 'live' }
if($RoleSeparated -and !$ActionModelConfig){$ActionModelConfig=Join-Path $PSScriptRoot '..\quality\role-action-model.json'}
Write-Output "Cooperative play enabled. Selected action backend: $backend (one action AI; no automatic fallback)."
& (Join-Path $PSScriptRoot 'run-coordinator-editor.ps1') -Map '/Game/Maps/LV_ProceduralCoop' -ProceduralSeed $Seed -CooperativePlay -ActionBackend $backend -DialogueBackend $dialogueBackend -ActionModelConfig $ActionModelConfig -ApiKeyFile $ApiKeyFile -ApiActionModel $ApiActionModel -ApiActionReasoning $ApiActionReasoning -Preview:$Preview
