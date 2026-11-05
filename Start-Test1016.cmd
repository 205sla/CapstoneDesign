@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0LiveDemo\scripts\start-test1016.ps1" %*
if errorlevel 1 pause
