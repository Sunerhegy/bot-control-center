"""Spiellogik von __NAME__ – hier baust du deinen Bot.

`schritt()` wird in einer Schleife aufgerufen, solange der Bot läuft (Pause/Stopp regelt main.py).
Alles, was du über `self.link` meldest, erscheint live im Dashboard:

    self.link.update(activity="Kämpft in der Arena", loop_node_id="arena")   # Zustand + Ablauf-Knoten
    self.link.update(progress={"runden": 3}, metrics={"siege": 2})          # Zahlen (status_metrics im Manifest)
    self.link.log("info", "arena", "Sieg!")                                  # Verlauf
    self.link.screenshot(png_bytes)                                          # Live-Bild
    antwort = self.link.ask("Dialog unbekannt – weiter?", ["Ja", "Nein"])    # Frage an Nutzer/KI-Watchdog
    self.link.get("allgemein.tempo")                                         # Einstellung aus dem Dashboard

Für Android-Spiele im MuMu Player helfen die Befehle aus setup_helfer.py (Dashboard: shared/python):
Bildschirmfoto, App starten, adb – siehe docs/EIGENE-BOTS.md.
"""
from __future__ import annotations


class Spiel:
    def __init__(self, link):
        self.link = link
        self.runden = 0

    def schritt(self, erzwungen: str | None) -> None:
        if erzwungen:                       # Knopf „Task erzwingen“ im Dashboard (manifest.force_tasks)
            self.link.log("info", "aufgabe", f"Erzwungene Aufgabe: {erzwungen}")

        # ----------------------------------------------------------------
        # TODO: Hier kommt deine Spiellogik hin – Bild holen, erkennen, tippen.
        # ----------------------------------------------------------------
        self.runden += 1
        self.link.update(activity=f"Runde {self.runden} (Beispiel)", loop_node_id="spielen",
                         progress={"runden": self.runden}, metrics={"runden": self.runden})
        self.link.log("info", "spielen", f"Beispiel-Runde {self.runden}")
