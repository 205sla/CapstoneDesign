param(
    [string]$ModelFile = '',
    [int]$ModelPort = 1241
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$demoRoot = Join-Path $repoRoot 'LiveDemo'
$runRoot = Join-Path $repoRoot ('Saved/ExplorationPlaytest/' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $runRoot | Out-Null
$policy = @{
    version=1;policy_id='session-inquiry'
    allow=@(
        @{kinds=@('lever','button','plate','door','bridge','goal','waypoint');colors=@();target_ids=@();intents=@('observe')},
        @{kinds=@('lever','button');colors=@();target_ids=@();intents=@('activate_once','approach')},
        @{kinds=@('door','bridge','goal','waypoint');colors=@();target_ids=@();intents=@('approach')}
    )
    deny=@();budget=@{max_steps=12;max_ms=60000;max_probes_per_target=3}
}
$policyFile = Join-Path $runRoot 'policy.json'
[IO.File]::WriteAllText($policyFile, ($policy | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
$ownedModel = $null
$savedEnv = @{}
foreach($key in @('PORT','COORDINATOR_MODE','COORD_EXPLORATION_POLICY','ACTION_MODEL_PROTOCOL','ACTION_MODEL_URL','ACTION_MODEL_ID','ACTION_MODEL_PROFILE')) { $savedEnv[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
try {
    # The Node server must be started by this terminal so it receives this policy.
    $existingGame = $null
    try { $existingGame = Invoke-RestMethod 'http://127.0.0.1:3000/api/game/status' -TimeoutSec 2 } catch {}
    if($existingGame) { throw 'Port 3000 already has a game server. Stop its owning terminal or stop Play before starting this playtest.' }
    $modelUrl = "http://127.0.0.1:$ModelPort"
    $models = $null
    try {$models = Invoke-RestMethod "$modelUrl/v1/models" -TimeoutSec 2} catch {}
    if(!$models) {
        if(!$ModelFile) {$ModelFile = Join-Path $env:USERPROFILE '.lmstudio/models/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/Qwen3-4B-Instruct-2507-Q4_K_M.gguf'}
        $modelPath = (Resolve-Path -LiteralPath $ModelFile).Path
        $serverPath = Join-Path $repoRoot 'Training/cache/llama/cuda12/llama-server.exe'
        if(!(Test-Path -LiteralPath $serverPath)) {throw 'Local CUDA server not found. Start a compatible local model server with alias capstone-exploration first.'}
        $ownedModel = Start-Process -FilePath $serverPath -ArgumentList @('-m',('"'+$modelPath+'"'),'--alias','capstone-exploration','--host','127.0.0.1','--port',"$ModelPort",'-c','8192','-ngl','99','--parallel','1','--jinja','--reasoning','off') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runRoot 'model.stdout.log') -RedirectStandardError (Join-Path $runRoot 'model.stderr.log')
        for($attempt=0;$attempt -lt 60;$attempt++) {
            if($ownedModel.HasExited) {throw 'Local model server exited; inspect model.stderr.log.'}
            try {$models=Invoke-RestMethod "$modelUrl/v1/models" -TimeoutSec 1;break} catch {Start-Sleep -Seconds 1}
        }
    }
    if(!$models.data -or $models.data.Count -ne 1) {throw 'Expected exactly one model on the playtest port.'}
    $env:ACTION_MODEL_PROTOCOL='chat_completions';$env:ACTION_MODEL_URL="$modelUrl/v1/chat/completions"
    $env:ACTION_MODEL_ID=$models.data[0].id;$env:ACTION_MODEL_PROFILE='reliable_lab'
    $env:PORT='3000';$env:COORDINATOR_MODE='unreal';$env:COORD_EXPLORATION_POLICY=$policyFile
    Write-Host "Exploration server ready to start. Inquiry; policy=$policyFile"
    Write-Host 'After Unreal Play / I and voice connection, use POST http://127.0.0.1:3001/api/game/exploration with action=start from another PowerShell. The native print-test box does not submit game commands.'
    Push-Location $demoRoot
    try { & node --env-file-if-exists=.env src/exploration/server.mjs } finally {Pop-Location}
} finally {
    if($ownedModel -and !$ownedModel.HasExited) {Stop-Process -Id $ownedModel.Id}
    foreach($key in $savedEnv.Keys) {[Environment]::SetEnvironmentVariable($key,$savedEnv[$key],'Process')}
}
