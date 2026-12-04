@echo off
rem Bot Control Center installieren / install  (By:Sunerhegy)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\install.ps1" %*
pause
