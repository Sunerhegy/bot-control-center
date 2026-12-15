# Wird vom Dashboard selbst aufgerufen („Nach Updates suchen“ -> Dashboard aktualisieren).
# Die neue Version liegt fertig gebaut und getestet in -Quelle. Dieses Skript wartet, bis das Dashboard zu ist,
# tauscht die Programmdateien und startet es wieder. Daten, Bots und Konfiguration bleiben unberührt.
param(
  [Parameter(Mandatory)][string]$Quelle,
  [Parameter(Mandatory)][string]$Ziel,
  [Parameter(Mandatory)][int]$Warten,
  [Parameter(Mandatory)][string]$Daten,
  [switch]$Web
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
New-Item -ItemType Directory -Force -Path (Join-Path $Daten 'logs') | Out-Null
Start-Transcript -Path (Join-Path $Daten 'logs\update.log') -Append | Out-Null
function Ergebnis([bool]$ok, [string]$text) {
  [IO.File]::WriteAllText((Join-Path $Daten 'update-status.json'), (@{ ok = $ok; message = $text; at = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json), $utf8)
}
$sicherung = Join-Path $Daten 'backups\_dashboard'
$ordner = @('dashboard-core', 'shared', 'watchdog', 'scripts', 'templates', 'examples', 'vault-template', 'installer', 'docs', 'dist')
$dateien = @('package.json', 'package-lock.json', 'tsconfig.json')

function Tauschen($von, $nach) {
  foreach ($o in $ordner) {
    $q = Join-Path $von $o
    if (-not (Test-Path $q)) { continue }
    & robocopy $q (Join-Path $nach $o) /MIR /R:10 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Kopieren fehlgeschlagen: $o (robocopy $LASTEXITCODE)" }
  }
  foreach ($d in $dateien) { $q = Join-Path $von $d; if (Test-Path $q) { Copy-Item $q (Join-Path $nach $d) -Force } }
}

function Starten {
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  $env:DASHBOARD_CONTROL_HOME = $Daten
  if ($Web) { Start-Process node -ArgumentList 'dist\hub.cjs' -WorkingDirectory $Ziel -WindowStyle Hidden; return }
  $exe = Join-Path $Ziel 'node_modules\electron\dist\electron.exe'
  Start-Process $exe -ArgumentList "`"$Ziel`"", "`"--home=$Daten`"" -WorkingDirectory $Ziel
}

$begonnen = $false                    # erst ab hier lohnt sich das Zurückspielen der Sicherung
try {
  for ($i = 0; $i -lt 60 -and (Get-Process -Id $Warten -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
  if (Get-Process -Id $Warten -ErrorAction SilentlyContinue) { throw 'Das Dashboard ließ sich nicht schließen.' }
  if (-not (Test-Path (Join-Path $Quelle 'dist\hub.cjs'))) { throw 'Die neue Version ist nicht gebaut.' }

  if (Test-Path $sicherung) { Remove-Item $sicherung -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $sicherung | Out-Null
  Tauschen $Ziel $sicherung
  $altLock = (Get-FileHash (Join-Path $Ziel 'package-lock.json')).Hash
  $begonnen = $true
  Tauschen $Quelle $Ziel
  foreach ($b in Get-ChildItem $Quelle -Filter *.bat) {                 # vorhandene Startdateien nicht anfassen
    $z = Join-Path $Ziel $b.Name; if (-not (Test-Path $z)) { Copy-Item $b.FullName $z }
  }
  if ((Get-FileHash (Join-Path $Ziel 'package-lock.json')).Hash -ne $altLock) {
    Push-Location $Ziel
    try {
      & cmd /d /c 'npm install --no-audit --no-fund --loglevel=error 2>&1' | Out-Host
      if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { & node 'node_modules\electron\install.js' | Out-Host }
      if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { throw 'Electron fehlt nach dem Update.' }
    } finally { Pop-Location }
  }
  $version = (Get-Content (Join-Path $Ziel 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
  $marker = Join-Path $Daten 'install.json'
  if (Test-Path $marker) {
    $m = Get-Content $marker -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($m.app_dir -and $m.app_dir.TrimEnd('\') -eq $Ziel.TrimEnd('\')) { $m.version = $version; [IO.File]::WriteAllText($marker, ($m | ConvertTo-Json), $utf8) }
  }
  Ergebnis $true "Aktualisiert auf Version $version"
} catch {
  $grund = $_.Exception.Message
  $zusatz = 'Das bisherige Dashboard bleibt aktiv.'
  if ($begonnen) {
    try { Tauschen $sicherung $Ziel; $zusatz = 'Die alte Version ist wiederhergestellt.' } catch { $zusatz = "Sicherung der alten Version: $sicherung" }
  }
  Ergebnis $false "Update fehlgeschlagen: $grund $zusatz"
} finally {
  Stop-Transcript | Out-Null
  if (-not (Get-Process -Id $Warten -ErrorAction SilentlyContinue)) { Starten }
}
