@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0LiveDemo\scripts\run-coordinator-editor.ps1" %*
if errorlevel 1 pause
