# __NAME__ – Installer (Windows), erzeugt aus der Bot-Vorlage des Bot Control Center.
# 1. Prüft das Dashboard – fehlt es oder ist es veraltet, wird es zuerst installiert
#    (Nachbarordner ..\Dashboard oder Download von GitHub, siehe $DashboardRepo).
# 2. Kopiert den Bot nach <Dashboard>\bots\__ID__, legt eine Python-Umgebung an.
# 3. Meldet den Bot im Dashboard an (Vault) – die Kachel erscheint sofort, der Einrichtungs-Assistent führt weiter.
#
#   Install.bat                                (Doppelklick)
#   Install.bat -DashboardQuelle D:\Dashboard  (Dashboard aus einem bestimmten Ordner)
param(
  [string]$DashboardQuelle = '',
  [switch]$OhneStart
)
$ErrorActionPreference = 'Stop'
$BotId = '__ID__'
$BotName = '__NAME__'
$DashboardRepo = '__DASHBOARD_REPO__'      # GitHub: Besitzer/Name des Dashboard-Repos
$MinDashboard = [version]'1.0.0'
$Quelle = Split-Path -Parent $PSScriptRoot
$Home_ = if ($env:DASHBOARD_CONTROL_HOME) { $env:DASHBOARD_CONTROL_HOME } else { Join-Path $HOME '.bot-control-center' }
$markerDatei = Join-Path $Home_ 'install.json'

function Info($de, $en) { Write-Host "  $de" -ForegroundColor Cyan; Write-Host "  $en" -ForegroundColor DarkGray }
function Ok($de, $en)   { Write-Host "  OK  $de / $en" -ForegroundColor Green }
function Stopp($de, $en) {
  Write-Host ""; Write-Host "  FEHLER: $de" -ForegroundColor Red; Write-Host "  ERROR:  $en" -ForegroundColor Red; Write-Host ""
  exit 1
}
function PfadNeuLaden {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

Write-Host ""
Write-Host "  =============================================" -ForegroundColor White
Write-Host "   $BotName  -  Installer" -ForegroundColor White
Write-Host "  =============================================" -ForegroundColor White
Write-Host ""

# ---------------------------------------------------------------- 1. Dashboard
function DashboardProblem {
  if (-not (Test-Path $markerDatei)) { return @('nicht installiert', 'not installed') }
  try { $m = Get-Content $markerDatei -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return @('Installations-Marker defekt', 'install marker broken') }
  $pruef = @((Join-Path $m.app_dir 'shared\python\dashboard_link.py'), (Join-Path $m.app_dir 'dist\hub.cjs'),
             (Join-Path $m.app_dir 'node_modules\electron\dist\electron.exe'), $m.config)
  if ($pruef | Where-Object { -not $_ -or -not (Test-Path $_) }) { return @('unvollständig', 'incomplete') }
  try { $v_ = [version]$m.version } catch { $v_ = [version]'0.0.0' }
  if ($v_ -lt $MinDashboard) { return @("veraltet ($v_)", "outdated ($v_)") }
  return $null
}

function DashboardInstallieren {
  $inst = $null; $tmp = $null
  $kand = @()
  if ($DashboardQuelle) { $kand += $DashboardQuelle }
  $kand += (Join-Path (Split-Path -Parent $Quelle) 'Dashboard')
  foreach ($k in $kand) {
    $f = Join-Path $k 'installer\install.ps1'
    if ((Test-Path $f) -and (Test-Path (Join-Path $k 'dashboard-core'))) { $inst = $f; break }
  }
  if (-not $inst) {
    $url = if ($env:BCC_DASHBOARD_ZIP) { $env:BCC_DASHBOARD_ZIP } else { "https://github.com/$DashboardRepo/archive/refs/heads/main.zip" }
    Info "Lade das Dashboard herunter ($url) ..." "Downloading the dashboard ($url) ..."
    $tmp = Join-Path $env:TEMP ('bcc-dashboard-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $zip = Join-Path $tmp 'dashboard.zip'
    try {
      if (Test-Path $url) { Copy-Item $url $zip }
      else { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing }
      Expand-Archive -Path $zip -DestinationPath $tmp -Force
    } catch {
      Stopp "Das Dashboard konnte nicht geladen werden ($url). Lade es selbst herunter und entpacke es neben diesen Ordner (Name: Dashboard)." `
            "The dashboard could not be downloaded ($url). Download it yourself and unzip it next to this folder (name: Dashboard)."
    }
    $f = Get-ChildItem -Path $tmp -Recurse -Filter 'install.ps1' |
      Where-Object { $_.Directory.Name -eq 'installer' -and (Test-Path (Join-Path $_.Directory.Parent.FullName 'dashboard-core')) } | Select-Object -First 1
    if (-not $f) { Stopp 'Im Download ist kein Dashboard-Installer.' 'The download contains no dashboard installer.' }
    $inst = $f.FullName
  }
  & powershell -NoProfile -ExecutionPolicy Bypass -File $inst -OhneStart
  $rc = $LASTEXITCODE
  if ($tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  if ($rc -ne 0) { Stopp 'Die Dashboard-Installation ist fehlgeschlagen.' 'The dashboard installation failed.' }
}

$problem = DashboardProblem
if ($problem) {
  Info "Bot Control Center: $($problem[0]) - wird zuerst installiert." "Bot Control Center: $($problem[1]) - installing it first."
  DashboardInstallieren
  $problem = DashboardProblem
  if ($problem) { Stopp "Dashboard: $($problem[0])." "Dashboard: $($problem[1])." }
}
$marker = Get-Content $markerDatei -Raw -Encoding UTF8 | ConvertFrom-Json
$app = $marker.app_dir
$cfg = Get-Content $marker.config -Raw -Encoding UTF8 | ConvertFrom-Json
$Ziel = Join-Path $cfg.bots_path $BotId
Ok "Bot Control Center $($marker.version) gefunden" "Bot Control Center $($marker.version) found"

# ---------------------------------------------------------------- 2. Python 3.11+
$py = $null
$kandidaten = @(@{ exe = 'py'; args = @('-3.13') }, @{ exe = 'py'; args = @('-3.12') }, @{ exe = 'py'; args = @('-3.11') }, @{ exe = 'python'; args = @() })
function PythonSuchen {
  foreach ($k in $kandidaten) {
    if (-not (Get-Command $k.exe -ErrorAction SilentlyContinue)) { continue }
    try {
      $a = $k.args + @('-c', "import sys; print('%d.%d' % sys.version_info[:2])")
      $v = @(& $k.exe @a 2>$null)[0]
      if ($LASTEXITCODE -eq 0 -and $v -and [version]$v -ge [version]'3.11') { return $k }
    } catch { }
  }
  return $null
}
$py = PythonSuchen
if (-not $py -and (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Host "  Python 3.11+ fehlt. Jetzt automatisch installieren (winget)? [J/n]" -ForegroundColor Yellow
  Write-Host "  Python 3.11+ is missing. Install it automatically now (winget)? [Y/n]" -ForegroundColor DarkYellow
  if ((Read-Host '  ') -notmatch '^(n|no|nein)$') {
    & winget install -e --id Python.Python.3.12 --silent --accept-source-agreements --accept-package-agreements
    PfadNeuLaden
    $py = PythonSuchen
  }
}
if (-not $py) { Stopp 'Python 3.11 oder neuer fehlt (https://www.python.org).' 'Python 3.11 or newer is missing (https://www.python.org).' }
Ok 'Python gefunden' 'Python found'

# ---------------------------------------------------------------- 3. Läuft der Bot gerade?
$laeuft = Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*$Ziel*" }
if ($laeuft) { Stopp 'Der Bot läuft noch. Bitte im Dashboard stoppen.' 'The bot is still running. Please stop it in the dashboard.' }

# ---------------------------------------------------------------- 4. Dateien
Info "Kopiere den Bot nach $Ziel ..." "Copying the bot to $Ziel ..."
New-Item -ItemType Directory -Force -Path $Ziel | Out-Null
& robocopy $Quelle $Ziel /E /NFL /NDL /NJH /NJS /NP /XD .venv __pycache__ .git installer setup obsidian /XF '*.bat' '*.md' | Out-Null
if ($LASTEXITCODE -ge 8) { Stopp 'Kopieren fehlgeschlagen.' 'Copy failed.' }
Ok 'Dateien kopiert' 'Files copied'

# ---------------------------------------------------------------- 5. Python-Umgebung
$venvPy = Join-Path $Ziel '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPy)) {
  Info 'Lege Python-Umgebung an ...' 'Creating Python environment ...'
  $a = $py.args + @('-m', 'venv', (Join-Path $Ziel '.venv'))
  & $py.exe @a
  if (-not (Test-Path $venvPy)) { Stopp 'Python-Umgebung konnte nicht angelegt werden.' 'Python environment could not be created.' }
}
$ok = $false
foreach ($versuch in 1..3) {
  & $venvPy (Join-Path $PSScriptRoot 'pip_ipv4.py') install --disable-pip-version-check -q -r (Join-Path $Ziel 'requirements.txt')
  if ($LASTEXITCODE -eq 0) { $ok = $true; break }
  if ($versuch -lt 3) { Start-Sleep 10 }
}
if (-not $ok) { Stopp 'pip install fehlgeschlagen (Internetverbindung?).' 'pip install failed (internet connection?).' }
Ok 'Python-Pakete installiert' 'Python packages installed'

# ---------------------------------------------------------------- 6. Im Dashboard anmelden (Vault)
# Bot-eigene Dateien (Manifest, Schema, Daten, Übersetzungen) werden aktualisiert,
# Nutzerdaten (Accounts, Presets, Einstellungen, Logs) bleiben unangetastet.
$vault = Join-Path $cfg.obsidian_vault $(if ($cfg.vault_root_folder) { $cfg.vault_root_folder } else { 'Bots' })
$spielOrdner = Join-Path $vault $BotId
$ob = Join-Path $Quelle 'obsidian'
New-Item -ItemType Directory -Force -Path $spielOrdner | Out-Null
foreach ($f in 'manifest.yaml', 'settings-schema.yaml') { Copy-Item (Join-Path $ob $f) (Join-Path $spielOrdner $f) -Force }
foreach ($d in 'data', 'i18n') { & robocopy (Join-Path $ob $d) (Join-Path $spielOrdner $d) /E /NFL /NDL /NJH /NJS /NP | Out-Null }
& robocopy (Join-Path $ob 'accounts') (Join-Path $spielOrdner 'accounts') /E /XC /XN /XO /NFL /NDL /NJH /NJS /NP | Out-Null
& robocopy (Join-Path $ob 'presets') (Join-Path $vault 'presets') /E /XC /XN /XO /NFL /NDL /NJH /NJS /NP | Out-Null
foreach ($d in 'settings', 'state', 'logs', 'logs\screenshots') { New-Item -ItemType Directory -Force -Path (Join-Path $spielOrdner $d) | Out-Null }
Ok "$BotName erscheint jetzt im Dashboard" "$BotName now shows up in the dashboard"

Write-Host ""
Write-Host "  Fertig! Im Dashboard führt dich jetzt der Einrichtungs-Assistent weiter." -ForegroundColor Green
Write-Host "  Done! The setup assistant in the dashboard guides you from here." -ForegroundColor Green
Write-Host ""
$exe = Join-Path $app 'node_modules\electron\dist\electron.exe'
$offen = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -like "*$app*" }
if (-not $OhneStart -and -not $offen -and (Test-Path $exe)) { Start-Process -FilePath $exe -ArgumentList "`"$app`"" -WorkingDirectory $app }
