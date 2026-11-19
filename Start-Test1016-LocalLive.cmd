@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" (
  echo Usage: Start-Test1016-LocalLive.cmd MODEL_ID [options]
  echo Load the model in a local OpenAI-compatible server first.
  exit /b 1
)
set "LOCAL_LIVE_MODEL=%~1"
shift
node LiveDemo\scripts\run-jev-live.mjs --local-model="%LOCAL_LIVE_MODEL%" %1 %2 %3 %4 %5 %6 %7 %8 %9
if errorlevel 1 pause
