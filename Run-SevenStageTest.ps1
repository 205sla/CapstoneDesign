param(
    [string]$ApiKeyFile = (Join-Path $env:USERPROFILE 'Downloads\GPTliveKey.txt'),
    [string]$OutputDirectory = '',
    [switch]$DisableAMem,
    [switch]$Preflight
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $ApiKeyFile -PathType Leaf)) { throw 'API key file not found.' }
$runnerPath = Join-Path $PSScriptRoot 'LiveDemo\scripts\test1016-seven-stage-engine.mjs'
$runnerArgs = @($runnerPath, "--key-file=$ApiKeyFile", "--amem=$(if ($DisableAMem) { '0' } else { '1' })")
if ($OutputDirectory) { $runnerArgs += "--output=$OutputDirectory" }
if ($Preflight) { $runnerArgs += '--preflight' }
Write-Output 'Owned hidden game + real models. Injected text; player/stage setup is recorded. No asset saves.'
& node @runnerArgs
exit $LASTEXITCODE
