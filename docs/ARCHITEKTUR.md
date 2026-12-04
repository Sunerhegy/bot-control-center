# Architektur

```
            Obsidian-Vault  (Single Source of Truth: Spiele, Schemas, Daten, Presets, Accounts, Settings, State, Logs)
                 ▲   │  Dateiänderungen (chokidar, live)
   schreibt      │   ▼
┌───────────────────────────────┐   /ws/ui (Live)    ┌──────────────────────────┐
│ HUB  (dashboard-core/server)  │ ─────────────────▶ │ UI (React) – Desktop     │
│ • HTTP-API  /api/…            │ ◀───────────────── │   (Electron) und Web     │
│ • File-Watcher → vault_changed│   REST (Befehle)   └──────────────────────────┘
│ • Bot-Start/Stop (Launcher)   │
│ • Watchdog-Link (Client)      │ ◀── ws://127.0.0.1:4791 ──┐
└───────────────────────────────┘                           │
          ▲  /ws/bot                                        │
          │  state_update · log_event · error · question    │
          │  screenshot ◀── command · answer                │
┌─────────┴─────────┐   heartbeat · question · session_report   ┌───────────────────────────┐
│ BOT (je Account)  │ ─────────────────────────────────────────▶ │ WATCHDOG (Dauer-Service)  │
│ Python / Node /…  │ ◀───────────────────────── db_diff · answer │ L1 Retry · L2 Neustart    │
└───────────────────┘                                            │ L3 Push · L4 Fall im Vault│
                                                                 └───────────────────────────┘
```

## Prinzipien

1. **Datengetrieben** – Der Code kennt nur *Konzepte* (Spiel, Account, Feldtyp, Loop-Knoten). Was ein Spiel kann,
   steht in `manifest.yaml`, welche Einstellungen es gibt in `settings-schema.yaml`, Auswahllisten in `data/*.md`.
2. **Plugin-System** – Ein Spiel ist ein Ordner mit `manifest.yaml`. Feldtypen sind eine Registry
   (`ui/src/settings/registry.tsx`); unbekannte Typen landen in einem JSON-Editor statt zu crashen.
3. **Kein Rebuild** – Der Hub beobachtet den Vault. Jede Änderung → `vault_changed` → UI lädt die betroffenen Daten neu.
   Ungespeicherte Eingaben im Custom-Tab werden dabei nicht überschrieben.
4. **Obsidian = SSoT** – Auch Laufzeitdaten (State, Logs, Watchdog-Fälle) liegen als Markdown/JSON im Vault und sind
   in Obsidian lesbar. Der Hub hält nur Puffer (Live-Log, letzter Screenshot).
5. **Schema-Versionierung** – Jede Datei trägt `schema_version`. `shared/src/compat.ts` prüft gegen
   `SUPPORTED_SCHEMAS`; Abweichungen erscheinen als gelbe/rote Hinweise in der UI (Spielkachel, Account-Kopf),
   ebenso Bots mit anderer Protokollversion (`hello.protocol_version`).
6. **Zwei Frontends, eine Logik** – Desktop (Electron) und Web nutzen denselben Hub und dieselbe UI.

## Ablauf: Start eines Accounts

1. UI → `POST /api/games/:g/accounts/:a/command {action:"start", profile?}`
2. Hub bestimmt das Profil (Parameter → `settings.active_profile` → erstes Preset) und startet den Prozess aus
   `manifest.bot.launch` (Platzhalter `{node} {bots_path} {game} {account} {vault} {profile} {config}`).
3. Bot verbindet sich mit `/ws/bot` (`hello`) und mit dem Watchdog, schreibt `state/<acc>.json` + Logs.
4. Hub verteilt alles live an die UI (`state_update`, `log_event`, `screenshot`), die Flow-Ansicht hebt
   `loop_node_id` hervor.

## Watchdog

Eigener Prozess (`dist/watchdog.cjs`), startet automatisch, läuft unabhängig vom Dashboard-Fenster weiter.
Prüft alle `check_interval_s` Sekunden:

| Prüfung | Quelle | Schwelle (manifest.watchdog) |
|---|---|---|
| Heartbeat fehlt | Heartbeats der Bots | `heartbeat_timeout_s` |
| Hängt im selben Schritt | `loop_node_id` | `stuck_after_s` |
| Kein Fortschritt | `progress_keys` | `no_progress_after_s` |
| Unbeantwortete Frage | `question` | `rules.yaml → l4_unanswered_question_s` |
| DB-Drift (Spiel ≠ Obsidian) | `session_report` | – (L3-Hinweis, ggf. `db_diff` an Bot) |

Eskalation (`watchdog/rules.yaml`): **L1** erneut prüfen/loggen → **L2** Bot neu starten (über den Hub) →
**L3** Dashboard-Push + Ton + rotes Badge → **L4** Fall in `watchdog/cases/` + Debug-Tab „User-Eingriff nötig“.
Fragen, auf die eine Regel in `rules.yaml → answers` passt, beantwortet der Watchdog selbst.
Startet der Watchdog neu, übernimmt er Bots, die laut State aktiv sind (nur frische States < 10 min –
nach einem PC-Neustart wird nichts automatisch gestartet).

## Live-Sync

- Vault-Datei geändert → `vault_changed {paths, games, kinds}` → betroffene Ansichten laden neu.
- `state/*.json` von außen geändert (z.B. Bot ohne WS-Verbindung) → als `state_update` verteilt.
- `logs/*.md` wachsen → neue Zeilen als `log_event`.
- Eigene Schreibvorgänge des Hubs werden 1,5 s lang nicht als „extern“ gemeldet (Echo-Unterdrückung).

## Emulator (MuMu)

`shared/src/emulator/adapter.ts` (bzw. `shared/python/emulator_adapter.py`) definiert das Interface
(`listInstances`, `start/stop/restartInstance`, `launchApp`, `screenshot`, `tap`, `swipe`, `adb` …).
Das Dashboard prüft MuMu nur (`MuMuManager.exe` vorhanden?), installiert nichts. Die konkrete Implementierung
bringt jeder Bot selbst mit.
