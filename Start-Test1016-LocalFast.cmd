@echo off
setlocal
cd /d "%~dp0"
node LiveDemo\scripts\run-jev-live.mjs --local-model=live-local --llama-prefill %*
if errorlevel 1 pause
