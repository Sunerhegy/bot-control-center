---
schema_version: 1
---

# Bots – Control-Center

Dieser Ordner ist die **Single Source of Truth** für das Dashboard (Bot Control Center).
Das Dashboard enthält kein Spielwissen – es liest alles von hier.

## Aufbau

| Ordner / Datei | Zweck |
| --- | --- |
| `_shared/schema.json` | Welche schema_versionen dieser Vault benutzt |
| `_shared/ws-protocol.md` | Nachrichtenformat Dashboard ↔ Bots ↔ Watchdog |
| `presets/{spiel}_just_play.yaml` | Just-Play-Voreinstellung pro Spiel |
| `{spiel}/manifest.yaml` | Registriert das Spiel (Name, Icon, Features, Bot-Start) |
| `{spiel}/settings-schema.yaml` | Beschreibt die Custom-Einstellungen → Dashboard rendert die UI |
| `{spiel}/data/*.md` | Karten, Truppen, Modi … (Tabellen, vom Bot gepflegt) |
| `{spiel}/accounts/{acc}.md` | Ein Account = eine Datei |
| `{spiel}/settings/{acc}.yaml` | Custom-Einstellungen (vom Dashboard geschrieben, vom Bot gelesen) |
| `{spiel}/state/{acc}.json` | Live-Zustand (vom Bot geschrieben) |
| `{spiel}/logs/{acc}_{datum}.md` | Tages-Log |
| `watchdog/` | Watchdog-Logs, Fälle (L4), Regeln |

## Neues Spiel hinzufügen

1. Ordner `{spiel-id}/` anlegen (Kopie eines bestehenden Spiels als Vorlage).
2. `manifest.yaml` + `settings-schema.yaml` + `data/` anpassen.
3. `accounts/{acc}.md` anlegen.
4. Das Dashboard zeigt das Spiel sofort (File-Watcher), ohne Code-Änderung.

> Tipp: In Obsidian unter *Einstellungen → Dateien & Links → „Alle Dateiendungen erkennen“* aktivieren,
> damit auch `.yaml`/`.json` im Dateibaum erscheinen.
