# __NAME__ – Deinstallation. Entfernt den Bot aus dem Dashboard.
# Einstellungen und Logs im Vault bleiben, außer mit -VaultLoeschen.
param([switch]$VaultLoeschen)
$ErrorActionPreference = 'Stop'
$BotId = '__ID__'
$Home_ = if ($env:DASHBOARD_CONTROL_HOME) { $env:DASHBOARD_CONTROL_HOME } else { Join-Path $HOME '.bot-control-center' }
$markerDatei = Join-Path $Home_ 'install.json'
if (-not (Test-Path $markerDatei)) { Write-Host '  Kein Dashboard installiert – nichts zu tun. / No dashboard installed – nothing to do.'; exit 0 }
$marker = Get-Content $markerDatei -Raw -Encoding UTF8 | ConvertFrom-Json
$cfg = Get-Content $marker.config -Raw -Encoding UTF8 | ConvertFrom-Json
$Ziel = Join-Path $cfg.bots_path $BotId
$laeuft = Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*$Ziel*" }
if ($laeuft) { Write-Host '  Der Bot läuft noch – bitte im Dashboard stoppen. / The bot is still running – stop it in the dashboard.' -ForegroundColor Red; exit 1 }
if (Test-Path $Ziel) { Remove-Item $Ziel -Recurse -Force }
$vault = Join-Path $cfg.obsidian_vault $(if ($cfg.vault_root_folder) { $cfg.vault_root_folder } else { 'Bots' })
$spiel = Join-Path $vault $BotId
if ($VaultLoeschen) { if (Test-Path $spiel) { Remove-Item $spiel -Recurse -Force } }
else { Remove-Item (Join-Path $spiel 'manifest.yaml') -Force -ErrorAction SilentlyContinue }
Write-Host "  $BotId entfernt. / $BotId removed." -ForegroundColor Green
