# Bot Control Center – Deinstallation. Entfernt Programm + Verknüpfungen.
# Deine Daten (Vault, ~/.bot-control-center) bleiben erhalten, außer du startest mit -AllesLoeschen.
param(
  [string]$Ziel = (Join-Path $env:LOCALAPPDATA 'Programs\BotControlCenter'),
  [switch]$AllesLoeschen
)
$ErrorActionPreference = 'Stop'
$Home_ = if ($env:DASHBOARD_CONTROL_HOME) { $env:DASHBOARD_CONTROL_HOME } else { Join-Path $HOME '.bot-control-center' }
$laeuft = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -like "*$Ziel*" }
if ($laeuft) {
  Write-Host "  Bitte erst das Dashboard schließen und alle Bots stoppen. / Please close the dashboard and stop all bots first." -ForegroundColor Red
  exit 1
}
# Nur eigene Verknüpfungen löschen (Ziel zeigt auf diese Installation) / remove only our own shortcuts
$sh = New-Object -ComObject WScript.Shell
foreach ($ordner in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  Get-ChildItem $ordner -Filter 'Bot Control Center*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
    if ($sh.CreateShortcut($_.FullName).Arguments -like "*$Ziel*") { Remove-Item $_.FullName -Force }
  }
}
if (Test-Path $Ziel) { Remove-Item $Ziel -Recurse -Force }
Remove-Item (Join-Path $Home_ 'install.json') -Force -ErrorAction SilentlyContinue
if ($AllesLoeschen -and (Test-Path $Home_)) {
  $cfg = Get-Content (Join-Path $Home_ 'config.json') -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
  Remove-Item $Home_ -Recurse -Force
  Write-Host "  Konfiguration gelöscht. Der Vault bleibt: $($cfg.obsidian_vault) / Config deleted, vault kept." -ForegroundColor Yellow
}
Write-Host "  Bot Control Center entfernt. / Bot Control Center removed." -ForegroundColor Green
