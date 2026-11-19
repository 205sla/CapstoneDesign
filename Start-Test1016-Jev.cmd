@echo off
cd /d "%~dp0LiveDemo"
node --env-file-if-exists=.env scripts/run-jev-live.mjs %*
pause
