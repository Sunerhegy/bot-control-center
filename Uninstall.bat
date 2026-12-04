@echo off
rem Bot Control Center deinstallieren / uninstall
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\uninstall.ps1" %*
pause
