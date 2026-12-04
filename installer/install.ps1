# Bot Control Center – Installer (Windows)
# Installiert das Dashboard als Anwendung nach %LOCALAPPDATA%\Programs\BotControlCenter,
# baut es, legt Vault + Konfiguration an und erstellt Verknüpfungen (Desktop + Startmenü).
# Bots (z. B. ShellShock Live) werden danach mit ihrem eigenen Installer hinzugefügt.
#
#   Install.bat                       (Doppelklick)
#   Install.bat -Ziel D:\Apps\BCC     (anderer Zielordner)
#   Install.bat -KeineVerknuepfung    (ohne Desktop-Verknüpfung)
param(
  [string]$Ziel = (Join-Path $env:LOCALAPPDATA 'Programs\BotControlCenter'),
  [switch]$KeineVerknuepfung,
  [switch]$OhneStart
)
$ErrorActionPreference = 'Stop'
$Quelle = Split-Path -Parent $PSScriptRoot
$Home_ = if ($env:DASHBOARD_CONTROL_HOME) { $env:DASHBOARD_CONTROL_HOME } else { Join-Path $HOME '.bot-control-center' }

function Info($de, $en) { Write-Host "  $de" -ForegroundColor Cyan; Write-Host "  $en" -ForegroundColor DarkGray }
function Ok($de, $en)   { Write-Host "  OK  $de / $en" -ForegroundColor Green }
function Stopp($de, $en) {
  Write-Host ""; Write-Host "  FEHLER: $de" -ForegroundColor Red; Write-Host "  ERROR:  $en" -ForegroundColor Red; Write-Host ""
  exit 1
}

Write-Host ""
Write-Host "  =============================================" -ForegroundColor White
Write-Host "   Bot Control Center  -  Installer" -ForegroundColor White
Write-Host "   By:Sunerhegy" -ForegroundColor Green
Write-Host "  =============================================" -ForegroundColor White
Write-Host ""

function PfadNeuLaden {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

# ---------------------------------------------------------------- 1. Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -and (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Host "  Node.js fehlt. Jetzt automatisch installieren (winget)? [J/n]" -ForegroundColor Yellow
  Write-Host "  Node.js is missing. Install it automatically now (winget)? [Y/n]" -ForegroundColor DarkYellow
  $a = Read-Host '  '
  if ($a -notmatch '^(n|no|nein)$') {
    & winget install -e --id OpenJS.NodeJS.LTS --silent --accept-source-agreements --accept-package-agreements
    PfadNeuLaden
    $node = Get-Command node -ErrorAction SilentlyContinue
  }
}
if (-not $node) {
  Stopp 'Node.js fehlt. Bitte Node.js 20 oder neuer von https://nodejs.org installieren und den Installer erneut starten.' `
        'Node.js is missing. Please install Node.js 20 or newer from https://nodejs.org and run the installer again.'
}
$nv = (& node -v).TrimStart('v')
if ([int]($nv.Split('.')[0]) -lt 20) {
  Stopp "Node.js $nv ist zu alt (mindestens 20)." "Node.js $nv is too old (20 or newer required)."
}
Ok "Node.js $nv gefunden" "Node.js $nv found"

# ---------------------------------------------------------------- 2. Läuft das Dashboard gerade?
$laeuft = Get-CimInstance Win32_Process -Filter "Name='electron.exe' OR Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*$Ziel*" }
if ($laeuft) {
  Stopp 'Das Bot Control Center läuft noch. Bitte erst schließen (Fenster zu, Bots stoppen) und dann erneut installieren.' `
        'Bot Control Center is still running. Please close it first (close window, stop bots) and run the installer again.'
}

# ---------------------------------------------------------------- 3. Dateien kopieren
Info "Kopiere Programm nach $Ziel ..." "Copying program to $Ziel ..."
New-Item -ItemType Directory -Force -Path $Ziel | Out-Null
# /E = mit Unterordnern; installierte Bots in bots\ und node_modules bleiben erhalten (kein /MIR)
& robocopy $Quelle $Ziel /E /NFL /NDL /NJH /NJS /NP /XD node_modules dist .git '.vs' /XF '*.log' | Out-Null
if ($LASTEXITCODE -ge 8) { Stopp "Kopieren fehlgeschlagen (robocopy $LASTEXITCODE)." "Copy failed (robocopy $LASTEXITCODE)." }
# Das Dashboard startet leer: Reste des früher mitgelieferten Demo-Spiels entfernen (liegt jetzt unter examples\)
foreach ($alt in 'bots\_sim', 'bots\demo-game') { $p = Join-Path $Ziel $alt; if (Test-Path $p) { Remove-Item $p -Recurse -Force } }
Ok 'Dateien kopiert' 'Files copied'

# ---------------------------------------------------------------- 4. Abhängigkeiten + Build
Push-Location $Ziel
try {
  Info 'Installiere Abhängigkeiten (npm, beim ersten Mal einige Minuten) ...' 'Installing dependencies (npm, first run takes a few minutes) ...'
  & npm install --no-audit --no-fund --loglevel=error
  if ($LASTEXITCODE -ne 0) { Stopp 'npm install fehlgeschlagen (Internetverbindung?).' 'npm install failed (internet connection?).' }
  if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { & node 'node_modules\electron\install.js' }
  if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { Stopp 'Electron konnte nicht geladen werden.' 'Electron could not be downloaded.' }
  Ok 'Abhängigkeiten installiert' 'Dependencies installed'

  Info 'Baue das Dashboard ...' 'Building the dashboard ...'
  & npm run build --silent
  if ($LASTEXITCODE -ne 0) { Stopp 'Build fehlgeschlagen.' 'Build failed.' }
  & node 'dist\selftest.cjs' | Out-Null
  if ($LASTEXITCODE -ne 0) { Stopp 'Selbsttest fehlgeschlagen (node dist\selftest.cjs zeigt Details).' 'Self-test failed (run node dist\selftest.cjs for details).' }
  Ok 'Build + Selbsttest grün' 'Build + self-test passed'

  # ------------------------------------------------------------ 5. Konfiguration + Vault
  Info 'Lege Konfiguration und Daten-Ordner (Vault) an ...' 'Creating configuration and data folder (vault) ...'
  & node 'dist\vault-init.cjs' | Out-Null
  if ($LASTEXITCODE -ne 0) { Stopp 'Vault konnte nicht angelegt werden.' 'Vault could not be created.' }
  $cfgDatei = Join-Path $Home_ 'config.json'
  $cfg = Get-Content $cfgDatei -Raw -Encoding UTF8 | ConvertFrom-Json
  # Bot-Ordner immer auf diese Installation zeigen lassen
  $cfg.bots_path = (Join-Path $Ziel 'bots')
  ($cfg | ConvertTo-Json -Depth 20) | Set-Content -Path $cfgDatei -Encoding UTF8
  Ok "Konfiguration: $cfgDatei" "Configuration: $cfgDatei"
  Ok "Vault: $($cfg.obsidian_vault)" "Vault: $($cfg.obsidian_vault)"
} finally { Pop-Location }

# ---------------------------------------------------------------- 6. Installations-Marker (prüfen die Bot-Installer)
$version = (Get-Content (Join-Path $Ziel 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$marker = [ordered]@{
  schema_version = 1
  product        = 'bot-control-center'
  version        = $version
  app_dir        = $Ziel
  bots_path      = (Join-Path $Ziel 'bots')
  config         = (Join-Path $Home_ 'config.json')
  python_link    = (Join-Path $Ziel 'shared\python\dashboard_link.py')
  installed_at   = (Get-Date).ToString('s')
}
($marker | ConvertTo-Json) | Set-Content -Path (Join-Path $Home_ 'install.json') -Encoding UTF8
Ok 'Installations-Marker geschrieben' 'Install marker written'

# ---------------------------------------------------------------- 7. Verknüpfungen
$exe = Join-Path $Ziel 'node_modules\electron\dist\electron.exe'
$ico = Join-Path $Ziel 'dashboard-core\electron\icon.ico'
function Verknuepfung($pfad) {
  $sh = New-Object -ComObject WScript.Shell
  # Nie eine fremde Verknüpfung gleichen Namens überschreiben (z.B. ein anderes, selbst gebautes Dashboard):
  # dann eine eigene mit Zusatz anlegen. / Never overwrite someone else's shortcut with the same name.
  if (Test-Path $pfad) {
    $vorhanden = $sh.CreateShortcut($pfad)
    if ($vorhanden.Arguments -notlike "*$Ziel*") {
      $pfad = Join-Path (Split-Path $pfad) 'Bot Control Center (BCC).lnk'
      Write-Host "  Hinweis: Es gibt schon eine andere Verknüpfung 'Bot Control Center' – sie bleibt unverändert, neue heißt 'Bot Control Center (BCC)'." -ForegroundColor Yellow
      Write-Host "  Note: another 'Bot Control Center' shortcut exists – left untouched, the new one is called 'Bot Control Center (BCC)'." -ForegroundColor Yellow
    }
  }
  $l = $sh.CreateShortcut($pfad)
  $l.TargetPath = $exe
  $l.Arguments = "`"$Ziel`""
  $l.WorkingDirectory = $Ziel
  $l.IconLocation = $ico
  $l.Description = 'Bot Control Center - By:Sunerhegy'
  $l.Save()
}
$startmenue = Join-Path ([Environment]::GetFolderPath('Programs')) 'Bot Control Center.lnk'
Verknuepfung $startmenue
if (-not $KeineVerknuepfung) { Verknuepfung (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Bot Control Center.lnk') }
Ok 'Verknüpfungen erstellt (Desktop + Startmenü)' 'Shortcuts created (desktop + start menu)'

# ---------------------------------------------------------------- 8. Lokale KI (optional)
if (Get-Command ollama -ErrorAction SilentlyContinue) {
  Ok 'Ollama gefunden – die lokale KI kann im Dashboard eingeschaltet werden' 'Ollama found – the local AI can be switched on in the dashboard'
} else {
  Info 'Optional: Für die lokale KI (Watchdog-Chat) Ollama von https://ollama.com installieren. Ohne Ollama läuft alles andere normal.' `
       'Optional: install Ollama from https://ollama.com for the local AI (watchdog chat). Everything else works without it.'
}

Write-Host ""
Write-Host "  Fertig! / Done!" -ForegroundColor Green
Write-Host "  Start: Desktop-Verknüpfung 'Bot Control Center' / desktop shortcut 'Bot Control Center'" -ForegroundColor White
Write-Host ""
if (-not $OhneStart) { Start-Process -FilePath $exe -ArgumentList "`"$Ziel`"" -WorkingDirectory $Ziel }
