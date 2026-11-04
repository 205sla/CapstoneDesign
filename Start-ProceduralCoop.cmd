@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0LiveDemo\scripts\start-procedural-coop.ps1" %*
if errorlevel 1 pause
