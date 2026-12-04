"""Fertige Prüf- und Aktionsbefehle für den Einrichtungs-Assistenten (manifest.setup).

Ein Bot muss dafür keine eigene Zeile Code schreiben – im Manifest genügt z.B.:

    setup:
      steps:
        - id: emulator
          title: Android-Emulator (MuMu Player) installieren
          command: "{python}"
          check: ["{shared}/setup_helfer.py", "mumu"]
          open: "https://www.mumuplayer.com/"

Regeln: Exitcode 0 = erledigt, die letzte Ausgabezeile ist die Meldung im Assistenten (Deutsch oder Englisch,
je nach DASHBOARD_LANG). Nur Python-Standardbibliothek, läuft also mit jeder Python-Installation ab 3.9.

Befehle (python setup_helfer.py <befehl> …):
  file <pfad>                       Datei/Ordner vorhanden?
  command <name>                    Programm im PATH?
  python-paket <modul>              Python-Modul importierbar?
  steam                             Steam installiert?
  steam-app <appid>                 Steam-Spiel installiert? (z.B. 326460)
  mumu                              MuMu Player installiert?
  mumu-instanz <nr>                 MuMu-Instanz vorhanden?
  mumu-laeuft <nr>                  Läuft Android in der MuMu-Instanz?
  mumu-start <nr>                   MuMu-Instanz starten und warten, bis Android läuft
  google-konto <nr>                 Google-Konto in der Instanz angemeldet? (Play Store)
  app <nr> <paket>                  App in der Instanz installiert?
  play-store <nr> <paket>           Play-Store-Seite der App in der Instanz öffnen
  app-start <nr> <paket>            App in der Instanz starten
  bild <nr> <ausgabe.png>           Bildschirmfoto der Instanz (Live-Bild im Assistenten)
  einstellung <schlüssel>           Einstellung des Bots gesetzt? (liest settings/*.yaml aus dem Vault)
"""
from __future__ import annotations

import json
import os
import re
import string
import subprocess
import sys
import time
from pathlib import Path

EN = os.environ.get("DASHBOARD_LANG", "de") == "en"
KEIN_FENSTER = 0x08000000 if os.name == "nt" else 0


def t(de: str, en: str) -> str:
    return en if EN else de


def ok(de: str, en: str) -> None:
    print(t(de, en)); sys.exit(0)


def nein(de: str, en: str, code: int = 1) -> None:
    print(t(de, en)); sys.exit(code)


def laufen(cmd: list[str], timeout: float = 30, binaer: bool = False):
    return subprocess.run(cmd, capture_output=True, timeout=timeout, creationflags=KEIN_FENSTER,
                          **({} if binaer else {"text": True, "encoding": "utf-8", "errors": "replace"}))


def config() -> dict:
    p = Path(os.environ.get("DASHBOARD_CONFIG") or Path.home() / ".bot-control-center" / "config.json")
    try:
        return json.loads(p.read_text(encoding="utf-8-sig"))
    except Exception:
        return {}


# ---------------------------------------------------------------- allgemein
def cmd_file(pfad: str) -> None:
    if Path(os.path.expandvars(pfad)).expanduser().exists():
        ok(f"Gefunden: {pfad}", f"Found: {pfad}")
    nein(f"Nicht gefunden: {pfad}", f"Not found: {pfad}")


def cmd_command(name: str) -> None:
    from shutil import which
    w = which(name)
    if w:
        ok(f"{name} gefunden: {w}", f"{name} found: {w}")
    nein(f"{name} ist nicht installiert (nicht im PATH).", f"{name} is not installed (not on PATH).")


def cmd_python_paket(modul: str) -> None:
    import importlib.util
    if importlib.util.find_spec(modul):
        ok(f"Python-Modul {modul} vorhanden", f"Python module {modul} available")
    nein(f"Python-Modul {modul} fehlt", f"Python module {modul} missing")


def cmd_einstellung(schluessel: str) -> None:
    cfg = config()
    spiel = os.environ.get("DASHBOARD_GAME", "")
    ordner = Path(cfg.get("obsidian_vault", "")) / cfg.get("vault_root_folder", "Bots") / spiel / "settings"
    for f in sorted(ordner.glob("*.yaml")) if ordner.exists() else []:
        text = f.read_text(encoding="utf-8")
        letzter = schluessel.split(".")[-1]
        m = re.search(rf"^\s*{re.escape(letzter)}:\s*(.+?)\s*$", text, re.M)
        if m and m.group(1).strip("'\" "):
            ok(f"Eingetragen: {m.group(1).strip()}", f"Set: {m.group(1).strip()}")
    nein("Noch nicht eingetragen.", "Not set yet.")


# ---------------------------------------------------------------- Steam
def steam_pfad() -> Path | None:
    if os.name == "nt":
        import winreg
        for wurzel, schl in ((winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam"), (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam")):
            try:
                with winreg.OpenKey(wurzel, schl) as k:
                    for name in ("SteamPath", "InstallPath"):
                        try:
                            p = Path(winreg.QueryValueEx(k, name)[0])
                            if (p / "steam.exe").exists():
                                return p
                        except OSError:
                            pass
            except OSError:
                pass
    for p in (Path(r"C:\Program Files (x86)\Steam"), Path.home() / ".steam" / "steam"):
        if p.exists():
            return p
    return None


def cmd_steam() -> None:
    p = steam_pfad()
    if p:
        ok(f"Steam gefunden: {p}", f"Steam found: {p}")
    nein("Steam ist nicht installiert.", "Steam is not installed.")


def cmd_steam_app(appid: str) -> None:
    p = steam_pfad()
    if not p:
        nein("Steam ist nicht installiert.", "Steam is not installed.")
    bibliotheken = [p]
    vdf = p / "steamapps" / "libraryfolders.vdf"
    if vdf.exists():
        for m in re.finditer(r'"path"\s+"([^"]+)"', vdf.read_text(encoding="utf-8", errors="replace")):
            bibliotheken.append(Path(m.group(1).replace("\\\\", "\\")))
    for b in bibliotheken:
        acf = b / "steamapps" / f"appmanifest_{appid}.acf"
        if acf.exists():
            txt = acf.read_text(encoding="utf-8", errors="replace")
            name = re.search(r'"name"\s+"([^"]+)"', txt)
            fertig = re.search(r'"StateFlags"\s+"(\d+)"', txt)
            if fertig and int(fertig.group(1)) & 4:
                ok(f"Installiert: {name.group(1) if name else appid}", f"Installed: {name.group(1) if name else appid}")
            nein("Wird noch heruntergeladen/aktualisiert …", "Still downloading/updating …")
    nein("Das Spiel ist in Steam noch nicht installiert.", "The game is not installed in Steam yet.")


# ---------------------------------------------------------------- MuMu Player
def mumu_manager() -> Path | None:
    kandidaten: list[Path] = []
    if config().get("mumu_path"):
        kandidaten.append(Path(config()["mumu_path"]))
    if os.name == "nt":
        import winreg
        for schl in (r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall", r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"):
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, schl) as k:
                    for i in range(winreg.QueryInfoKey(k)[0]):
                        name = winreg.EnumKey(k, i)
                        if "mumu" not in name.lower():
                            continue
                        with winreg.OpenKey(k, name) as sub:
                            for feld in ("InstallLocation", "UninstallString", "DisplayIcon"):
                                try:
                                    v = str(winreg.QueryValueEx(sub, feld)[0]).strip('"')
                                    kandidaten.append(Path(v) if feld == "InstallLocation" else Path(v).parent)
                                except OSError:
                                    pass
            except OSError:
                pass
        for lw in string.ascii_uppercase[2:]:
            for unter in ("MuMuPlayer", "MuMuPlayer-12.0", "MuMu Player 12"):
                kandidaten.append(Path(f"{lw}:\\Program Files\\Netease\\{unter}"))
    for basis in kandidaten:
        for rel in ("nx_main/MuMuManager.exe", "shell/MuMuManager.exe", "MuMuManager.exe", "../nx_main/MuMuManager.exe"):
            p = (basis / rel)
            if p.exists():
                return p.resolve()
    return None


def mumu_info(nr: str) -> dict:
    m = mumu_manager()
    if not m:
        nein("MuMu Player ist nicht installiert.", "MuMu Player is not installed.")
    r = laufen([str(m), "info", "-v", str(nr)], timeout=20)
    try:
        return json.loads(r.stdout)
    except Exception:
        return {}


def adb(nr: str) -> list[str]:
    m = mumu_manager()
    info = mumu_info(nr)
    if not info.get("is_android_started"):
        nein(f"Instanz {nr} läuft nicht (erst starten).", f"Instance {nr} is not running (start it first).")
    exe = next((p for p in (m.parent / "adb.exe", m.parent.parent / "shell" / "adb.exe") if p.exists()), None)
    if not exe:
        nein("adb.exe von MuMu nicht gefunden.", "MuMu's adb.exe not found.")
    ziel = f"{info.get('adb_host_ip', '127.0.0.1')}:{info.get('adb_port', 16384 + 32 * int(nr))}"
    laufen([str(exe), "connect", ziel], timeout=10)
    return [str(exe), "-s", ziel]


def cmd_mumu() -> None:
    m = mumu_manager()
    if m:
        ok(f"MuMu Player gefunden: {m.parent.parent}", f"MuMu Player found: {m.parent.parent}")
    nein("MuMu Player ist noch nicht installiert.", "MuMu Player is not installed yet.")


def cmd_mumu_instanz(nr: str) -> None:
    info = mumu_info(nr)
    if info.get("error_code", 1) == 0 and str(info.get("index")) == str(nr):
        an = t("läuft", "running") if info.get("is_android_started") else t("aus", "off")
        ok(f"Instanz {nr} vorhanden ({info.get('name', '')}, {an})", f"Instance {nr} exists ({info.get('name', '')}, {an})")
    nein(f"Instanz {nr} gibt es nicht.", f"Instance {nr} does not exist.")


def cmd_mumu_laeuft(nr: str) -> None:
    if mumu_info(nr).get("is_android_started"):
        ok(f"Instanz {nr} läuft.", f"Instance {nr} is running.")
    nein(f"Instanz {nr} ist noch aus.", f"Instance {nr} is still off.")


def cmd_mumu_start(nr: str) -> None:
    m = mumu_manager()
    if not m:
        nein("MuMu Player ist nicht installiert.", "MuMu Player is not installed.")
    if mumu_info(nr).get("is_android_started"):
        ok(f"Instanz {nr} läuft bereits.", f"Instance {nr} is already running.")
    print(t(f"Starte Instanz {nr} …", f"Starting instance {nr} …"), flush=True)
    laufen([str(m), "control", "-v", str(nr), "launch"], timeout=60)
    for _ in range(90):
        time.sleep(2)
        if mumu_info(nr).get("is_android_started"):
            ok(f"Instanz {nr} läuft.", f"Instance {nr} is running.")
    nein(f"Instanz {nr} ist nach 3 Minuten nicht hochgefahren.", f"Instance {nr} did not start within 3 minutes.")


def cmd_google_konto(nr: str) -> None:
    r = laufen(adb(nr) + ["shell", "dumpsys", "account"], timeout=20)
    if re.search(r"type=com\.google\b", r.stdout):
        ok("Google-Konto ist angemeldet.", "Google account is signed in.")
    nein("Noch kein Google-Konto angemeldet.", "No Google account signed in yet.")


def cmd_app(nr: str, paket: str) -> None:
    r = laufen(adb(nr) + ["shell", "pm", "list", "packages", paket], timeout=20)
    if f"package:{paket}" in r.stdout.split():
        ok(f"{paket} ist installiert.", f"{paket} is installed.")
    nein(f"{paket} ist noch nicht installiert.", f"{paket} is not installed yet.")


def cmd_play_store(nr: str, paket: str) -> None:
    laufen(adb(nr) + ["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", f"market://details?id={paket}"], timeout=20)
    ok("Play Store geöffnet – bitte dort auf „Installieren“ tippen.", "Play Store opened – please tap “Install” there.")


def cmd_app_start(nr: str, paket: str) -> None:
    laufen(adb(nr) + ["shell", "monkey", "-p", paket, "-c", "android.intent.category.LAUNCHER", "1"], timeout=20)
    ok(f"{paket} gestartet.", f"{paket} started.")


def cmd_bild(nr: str, ausgabe: str) -> None:
    r = laufen(adb(nr) + ["exec-out", "screencap", "-p"], timeout=20, binaer=True)
    if r.returncode != 0 or not r.stdout.startswith(b"\x89PNG"):
        nein("Kein Bild erhalten.", "No image received.")
    Path(ausgabe).write_bytes(r.stdout)
    ok("Bild gespeichert.", "Image saved.")


BEFEHLE = {
    "file": cmd_file, "command": cmd_command, "python-paket": cmd_python_paket, "einstellung": cmd_einstellung,
    "steam": cmd_steam, "steam-app": cmd_steam_app,
    "mumu": cmd_mumu, "mumu-instanz": cmd_mumu_instanz, "mumu-laeuft": cmd_mumu_laeuft, "mumu-start": cmd_mumu_start,
    "google-konto": cmd_google_konto, "app": cmd_app, "play-store": cmd_play_store, "app-start": cmd_app_start, "bild": cmd_bild,
}

if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) < 2 or sys.argv[1] not in BEFEHLE:
        print(__doc__); sys.exit(2)
    try:
        BEFEHLE[sys.argv[1]](*sys.argv[2:])
    except TypeError:
        nein("Falsche Argumente – siehe setup_helfer.py ohne Argumente.", "Wrong arguments – run setup_helfer.py without arguments.", 2)
    except subprocess.TimeoutExpired:
        nein("Zeitüberschreitung.", "Timed out.")
