param(
  [string]$ModelPath = "$env:USERPROFILE/.lmstudio/models/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
  [string]$RuntimePath = "$env:USERPROFILE/.lmstudio/extensions/backends/llama.cpp-win-x86_64-nvidia-cuda12-avx2-2.73.0",
  [string]$VendorPath = "$env:USERPROFILE/.lmstudio/extensions/backends/vendor/win-llama-cuda12-vendor-v2",
  [ValidatePattern('^[a-zA-Z0-9._-]+$')][string]$ModelAlias = 'live-local',
  [ValidateRange(1024,65535)][int]$Port = 18346,
  [ValidateRange(2048,32768)][int]$ContextSize = 16384,
  [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
function Get-RuntimeFileHash([string]$FilePath) {
  $stream = [System.IO.File]::OpenRead($FilePath)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)) }
  finally { $sha.Dispose(); $stream.Dispose() }
}
$demoRoot = Split-Path $PSScriptRoot -Parent
foreach ($required in @($ModelPath,(Join-Path $RuntimePath 'llama-server.exe'),(Join-Path $VendorPath 'cublas64_12.dll'))) {
  if (!(Test-Path -LiteralPath $required)) { throw "Required local file missing: $required" }
}
# Co-locate vendor DLLs: PATH alone did not resolve this runtime's C0000135.
# The installed LM Studio runtime and its global settings remain untouched.
$runtimeName = Split-Path $RuntimePath -Leaf
$bundle = Join-Path $demoRoot "local-checks/$runtimeName-bundled"
New-Item -ItemType Directory -Force -Path $bundle | Out-Null
$sources = @((Get-ChildItem -LiteralPath $RuntimePath -File | Where-Object { $_.Extension -in '.dll','.exe' })) + @((Get-ChildItem -LiteralPath $VendorPath -Filter '*.dll' -File))
foreach ($source in $sources) {
  $destination = Join-Path $bundle $source.Name
  if (!(Test-Path -LiteralPath $destination)) { Copy-Item -LiteralPath $source.FullName -Destination $destination }
  elseif ((Get-RuntimeFileHash $source.FullName) -ne (Get-RuntimeFileHash $destination)) {
    throw "Runtime bundle differs; choose a separate runtime directory before replacing: $destination"
  }
}
$exe = Join-Path $bundle 'llama-server.exe'
& $exe --version
if ($LASTEXITCODE -ne 0) { throw "Runtime startup failed: $LASTEXITCODE" }
if ($PrepareOnly) { return }
# Dedicated slot for one Live session; do not share this port with benchmarks.
Write-Host "Local decision server: http://127.0.0.1:$Port/v1, model=$ModelAlias"
Write-Host 'Keep this window open. Close it after closing the Live session.'
& $exe -m $ModelPath --host 127.0.0.1 --port $Port --alias $ModelAlias -c $ContextSize -ngl 99 -np 1 --jinja --metrics --slots --cache-ram 0 --no-cache-idle-slots
if ($LASTEXITCODE -ne 0) { throw "Model server exited: $LASTEXITCODE" }
