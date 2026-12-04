@echo off
rem Startet das Bot Control Center direkt aus diesem Ordner (Entwicklung). Normal: Install.bat + Desktop-Verknuepfung.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js fehlt / missing - https://nodejs.org & pause & exit /b 1)
if not exist node_modules\electron\dist\electron.exe (
  call npm install --no-audit --no-fund || (pause & exit /b 1)
  node node_modules\electron\install.js
)
if not exist dist\hub.cjs call npm run build
if not exist dashboard-core\ui\dist\index.html call npm run build
start "" "node_modules\electron\dist\electron.exe" .
