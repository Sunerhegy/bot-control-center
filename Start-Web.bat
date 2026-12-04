@echo off
rem Nur den Hub starten (Web-Version) und den Browser oeffnen. Fenster offen lassen = Dashboard laeuft.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js fehlt / missing - https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install --no-audit --no-fund
if not exist dist\hub.cjs call npm run build
if not exist dashboard-core\ui\dist\index.html call npm run build
start "" http://127.0.0.1:4790
node dist\hub.cjs
pause
