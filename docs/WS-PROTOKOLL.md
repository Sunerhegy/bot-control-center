---
schema_version: 1
---

# WebSocket-Protokoll v1

Gilt für **alle** Verbindungen. JSON-Schema: `shared/schemas/ws-message.schema.json`, Typen: `shared/src/protocol.ts`.

```
            ┌──────────────── ws://127.0.0.1:4790/ws/ui ────────────────┐
  UI (Desktop/Web) ◄──────────────────────────────────────────────► HUB (Dashboard-Kern)
                                                                    ▲   │ ws://127.0.0.1:4790/ws/bot
                                                     hub-Client     │   ▼
  WATCHDOG (ws://127.0.0.1:4791) ◄──────────────────────────────────┘  BOT (pro Account)
        ▲                                                               │
        └──────────── Heartbeat alle 10 s, Fragen, Session-Report ──────┘
```

## Umschlag (jede Nachricht)

```json
{ "v": 1, "type": "state_update", "ts": "2026-10-06T21:00:00.000Z", "id": "lx1-2",
  "source": { "kind": "bot", "game": "my-game", "account": "account-1" },
  "payload": { } }
```

Pflicht sind nur `type` und `payload`. `ts`, `id`, `source` ergänzt der Empfänger notfalls selbst.

## 1. Bot ↔ Hub (`/ws/bot`)

Der Bot meldet sich zuerst mit `hello`:

```json
{ "type": "hello", "payload": { "role": "bot", "game": "my-game", "account": "account-1",
  "bot_version": "1.4.0", "protocol_version": 1, "pid": 1234,
  "schemas": { "settings": [1], "state": [1] } } }
```

Antwort `welcome` mit `{ protocol_version, compat: [...] }` – bei Schema-Mismatch stehen dort Warnungen
(auch im Dashboard sichtbar).

| Richtung | type | payload |
| --- | --- | --- |
| Bot → Hub | `state_update` | Teil von `state/{acc}.json` (wird gemerged und vom Hub in die Datei geschrieben) |
| Bot → Hub | `log_event` | `{ game, account, ts, level, action, mode, node_id, message }` → Live-Log + `logs/{acc}_{datum}.md` |
| Bot → Hub | `error` | `{ game, account, message, screenshot?, recoverable? }` |
| Bot → Hub | `question` | `{ game, account, id, text, options?, screenshot?, context? }` |
| Bot → Hub | `screenshot` | `{ game, account, path? , data_url? }` – Live-Bild (data_url) oder gespeicherte Datei (path) |
| Hub → Bot | `command` | `{ action: start\|stop\|pause\|resume\|force_task\|restart\|reload_settings, task?, profile?, requested_by }` |
| Hub → Bot | `answer` | `{ question_id, answer, answered_by: user\|watchdog }` |

**Dateien statt WS:** Ein Bot darf auch NUR Dateien schreiben (`state/{acc}.json`, `logs/…md`).
Der File-Watcher des Hubs zeigt sie live an. WS ist nötig für Befehle, Live-Log und Screenshot-Stream.

## 2. Hub → UI (`/ws/ui`)

Der Hub reicht alles an die UI weiter und ergänzt:

| type | payload |
| --- | --- |
| `vault_changed` | `{ paths, games, kinds }` – Obsidian wurde geändert, UI lädt betroffene Daten neu |
| `bot_connection` | `{ game, account, connected, compat? }` |
| `hub_status` | `{ watchdog_connected, bots_connected }` |
| `watchdog_alert` / `watchdog_question` / `case_resolved` | vom Watchdog durchgereicht |

## 3. Watchdog-Protokoll

Der Watchdog ist ein **eigener Prozess** (`watchdog/`), läuft dauerhaft, auch wenn das Dashboard zu ist.
Er öffnet einen WS-Server (`watchdog_url`, Standard `ws://127.0.0.1:4791`).
Bots und Hub verbinden sich als Clients und melden sich mit `hello` (`role: bot` bzw. `role: hub`).

### 3.1 Bot → Watchdog

| type | wann | payload |
| --- | --- | --- |
| `hello` | beim Verbinden | wie oben, `role: "bot"` |
| `heartbeat` | **alle 10 s** | `{ game, account, status, loop_node_id, progress }` |
| `session_report` | bei Session-Start | `{ game, account, game_version, seen: { cards: [...], modes: [...] } }` |
| `question` | Bot weiß nicht weiter | wie Bot→Hub |
| `error` | Fehler | wie Bot→Hub |

### 3.2 Watchdog → Bot

| type | payload |
| --- | --- |
| `answer` | `{ question_id, answer, answered_by: "watchdog" }` – aus `watchdog/rules.yaml` oder vom User |
| `db_diff` | `{ game, source, missing_in_db, missing_in_game }` – „im Spiel gesehen, fehlt in Obsidian“ |
| `command` | `{ action: "restart", requested_by: "watchdog" }` – sanfter Neustart (L2) |

### 3.3 Watchdog → Hub

| type | payload |
| --- | --- |
| `watchdog_alert` | `{ id, ts, level: 1-4, code, title, message, game?, account?, action_taken?, case_id? }` |
| `watchdog_question` | `{ case: WatchdogCase }` – L4-Fall, User muss eingreifen |
| `watchdog_action` | `{ action: "restart_bot", game, account, reason }` – Hub soll den Prozess neu starten (L2, wenn der Bot nicht mehr antwortet) |
| `watchdog_status` | `{ started_at, bots: [{ game, account, last_heartbeat, level }] }` – alle 15 s |
| `case_resolved` | `{ case_id, resolution }` |

### 3.4 Hub → Watchdog

| type | payload |
| --- | --- |
| `hello` | `{ role: "hub", protocol_version: 1 }` |
| `answer` | `{ question_id, answer, answered_by: "user", game, account, case_id }` – User beantwortet L4-Fall |
| `watchdog_ack` | `{ alert_id }` – Meldung gesehen |
| `case_resolved` | `{ case_id, resolution }` – Fall im Debug-Tab erledigt |

### 3.5 Eskalation

| Code | Erkennung | L1 | L2 | L3 | L4 |
| --- | --- | --- | --- | --- | --- |
| `heartbeat_lost` | kein Heartbeat > `heartbeat_timeout_s` | Ping/erneut prüfen | Neustart (Bot → `command restart`, sonst Hub `watchdog_action`) | nach `l3_after_restarts` Neustarts/h | – |
| `stuck` | `loop_node_id` unverändert > `stuck_after_s` | Log | Neustart | wiederholt | – |
| `no_progress` | `progress_keys` unverändert > `no_progress_after_s` | – | – | „dreht sich im Kreis“ | – |
| `db_drift` | `session_report` ≠ `data/*.md` | – | – | Meldung + `db_diff` an Bot | – |
| `bot_error` | `error` vom Bot | Log | – | bei `recoverable: false` | – |
| `unresolved_question` | `question`, keine Regel passt | – | – | – | Fall mit Screenshot, Log, Vorschlag |

Alle Meldungen landen in `watchdog/logs/{datum}.md`, L4-Fälle zusätzlich in `watchdog/cases/{id}.md`.
