"""__NAME__ – Bot für das Bot Control Center.

Das Dashboard startet diese Datei (ein Prozess = ein Account):
    .venv\\Scripts\\python.exe main.py --game __ID__ --account main --profile just_play

Zum Ausprobieren ohne Dashboard-Knopf:
    .venv\\Scripts\\python.exe main.py --game __ID__ --account main --dry-run

Deine Spiellogik gehört nach bot/spiel.py. Hier steht nur der Rahmen, den jeder Bot braucht:
Verbindung zum Dashboard, Start/Stopp/Pause, erzwungene Aufgaben, sauberes Beenden.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
BOT_VERSION = "0.1.0"


def dashboard_python() -> Path:
    """Findet shared/python des installierten Dashboards (dashboard_link.py, kein_fenster.py, setup_helfer.py)."""
    kandidaten: list[Path] = []
    if os.environ.get("BCC_APP_ROOT"):
        kandidaten.append(Path(os.environ["BCC_APP_ROOT"]) / "shared" / "python")
    kandidaten.append(HIER.parents[1] / "shared" / "python")          # installiert: <Dashboard>/bots/__ID__
    marker = Path(os.environ.get("DASHBOARD_CONTROL_HOME") or Path.home() / ".bot-control-center") / "install.json"
    try:
        kandidaten.append(Path(json.loads(marker.read_text(encoding="utf-8-sig"))["app_dir"]) / "shared" / "python")
    except Exception:
        pass
    for k in kandidaten:
        if (k / "dashboard_link.py").exists():
            return k
    print("Bot Control Center nicht gefunden – bitte Install.bat ausführen.\n"
          "Bot Control Center not found – please run Install.bat.", file=sys.stderr)
    sys.exit(3)


sys.path.insert(0, str(dashboard_python()))
import kein_fenster  # noqa: E402,F401  (Unterprozesse ohne CMD-Fenster)
from dashboard_link import DashboardLink  # noqa: E402

from bot.spiel import Spiel  # noqa: E402


def main() -> int:
    link = DashboardLink.from_argv(bot_version=BOT_VERSION)
    if "--dry-run" in sys.argv:
        print(f"Trockenlauf: {link.manifest.get('name')} / {link.account} – Einstellungen: {list(link.values)}")
        return 0
    link.start()
    spiel = Spiel(link)
    try:
        link.update(status="running", activity="Bot läuft")
        link.log("info", "start", f"{link.manifest.get('name')} gestartet (Profil {link.profile})")
        while not link.stop_requested:
            if not link.wait_if_paused():
                break
            spiel.schritt(link.next_force_task())
            if not link.sleep(float(link.get("allgemein.pause_s", 5))):
                break
    except Exception as e:  # Absturz melden – der Watchdog sieht ihn und kann neu starten
        link.error(f"Absturz: {e}", recoverable=False)
        raise
    finally:
        link.finish("Beendet")
    return 0


if __name__ == "__main__":
    sys.exit(main())
