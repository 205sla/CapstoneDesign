@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File LiveDemo\scripts\run-local-decision-server.ps1 %*
if errorlevel 1 pause
