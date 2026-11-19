$ErrorActionPreference = 'Stop'
$demoRoot = Split-Path -Parent $PSScriptRoot
$installRoot = Join-Path $demoRoot 'local-checks/jev-style-v4'
New-Item -ItemType Directory -Force -Path $installRoot | Out-Null
python -m venv (Join-Path $installRoot '.venv')
if ($LASTEXITCODE -ne 0) { throw 'venv creation failed' }
$jevPython = Join-Path $installRoot '.venv/Scripts/python.exe'
& $jevPython -m pip install --cache-dir (Join-Path $installRoot 'cache/pip') torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cu130
if ($LASTEXITCODE -ne 0) { throw 'CUDA PyTorch installation failed' }
python (Join-Path $PSScriptRoot 'download-jev-v4.py')
if ($LASTEXITCODE -ne 0) { throw 'model download failed' }
& $jevPython -m pip install --cache-dir (Join-Path $installRoot 'cache/pip') -r (Join-Path $installRoot 'model/requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'model dependencies failed' }
Write-Host 'Installed. Run LiveDemo/RunJevLive.cmd for the separate LV_Test1016 route.'
