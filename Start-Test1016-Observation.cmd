@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0LiveDemo\scripts\run-coordinator-editor.ps1" -Map "/Game/Maps/LV_Test1016_Observation" -CooperativePlay -ActionBackend openai -ApiActionModel gpt-6.1-terra -ApiActionReasoning high %*
if errorlevel 1 pause
