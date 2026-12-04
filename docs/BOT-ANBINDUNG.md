# Neues Spiel / echten Bot anbinden

## A) Neues Spiel – nur Obsidian

1. Im Vault `Bots/<spiel-id>/manifest.yaml` anlegen (Vorlage: `examples/demo-game/obsidian/manifest.yaml`).
2. `settings-schema.yaml` mit Abschnitten und Feldern (siehe [SCHEMA.md](SCHEMA.md)).
3. Auswahllisten als `data/*.md`, in `manifest.data_sources` eintragen.
4. Accounts als `accounts/<acc>.md`.
5. Optional `presets/<spiel-id>_just_play.yaml` mit `mode_loop` → Just-Play-Tab + Flow-Ansicht.

Das Spiel erscheint sofort im Startscreen. Kein Code, kein Build.

## B) Bot anbinden (Python, Node oder anderes)

> **Echte Bots:** verbindlicher Standard in [BOT-STANDARD.md](BOT-STANDARD.md). Python-Bots nutzen die fertige Anbindung
> `shared/python/dashboard_link.py` (WebSocket, Heartbeat, Befehle, Fragen, Live-Bild, Datei-Rückfall, Einstellungen).

Der Bot muss nur drei Dinge können – alles andere ist optional:

1. **Starten lassen** – `manifest.bot.launch` beschreibt den Aufruf, z.B. für Python:
   ```yaml
   launch:
     command: "C:/Python312/python.exe"
     args: ["{bots_path}/my-game/main.py", "--account", "{account}", "--profile", "{profile}"]
     cwd: "{bots_path}/my-game"
   ```
2. **Einstellungen lesen** – `Bots/<spiel>/settings/<acc>.yaml` (`values`, `mode_loop`). Ist `profile` ≠ `custom`,
   stattdessen `presets/<spiel>_<profile>.yaml`. Bei `command: reload_settings` neu einlesen.
3. **Zustand melden** – entweder per WebSocket (`ws://127.0.0.1:4790/ws/bot`, empfohlen) oder nur per Datei
   `state/<acc>.json` + Log-Zeilen in `logs/<acc>_<datum>.md` (der Hub beobachtet beides).

### Minimal-Beispiel (Python, WebSocket)

```python
import json, time, uuid, websocket   # pip install websocket-client

def msg(t, payload):
    return json.dumps({"v": 1, "type": t, "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                       "id": uuid.uuid4().hex, "source": "bot", "payload": payload})

ws = websocket.create_connection("ws://127.0.0.1:4790/ws/bot")
ws.send(msg("hello", {"role": "bot", "game": "my-game", "account": "account-1",
                      "protocol_version": 1, "bot_version": "1.0.0"}))
ws.send(msg("state_update", {"game": "my-game", "account": "account-1",
                             "status": "running", "activity": "Tagesaufgaben", "loop_node_id": "daily_quests"}))
ws.send(msg("log_event", {"game": "my-game", "account": "account-1", "level": "info",
                          "action": "match_won", "mode": "daily_quests", "node_id": "daily_quests", "message": "Sieg"}))
```

Zusätzlich an den Watchdog (`ws://127.0.0.1:4791`): `hello` + alle 10 s `heartbeat`; bei Unklarheit `question`
(an Hub **und** Watchdog), Antwort kommt als `answer`. Details: [WS-PROTOKOLL.md](WS-PROTOKOLL.md).

### Empfohlen

- `loop_node_id` immer auf den aktuellen Knoten aus `mode_loop` setzen → Flow-Live-Highlight + „hängt“-Erkennung.
- `progress` (z.B. `matches_played`) hochzählen → „dreht sich im Kreis“-Erkennung.
- `screenshot`-Nachrichten (data-URL oder Pfad) → Live-Bild; bei Fehler/Frage sichert der Hub das letzte Bild als Beweis.
- Nach Session-Start `session_report` mit den im Spiel gesehenen Einträgen → Watchdog meldet DB-Drift
  und schickt `db_diff`; mit `db_sync.auto_apply` ergänzt der Bot `data/*.md`.
- `command`-Aktionen umsetzen: `start, stop, pause, resume, force_task, restart, reload_settings`.

## Simulator (zum Testen ohne Spiel)

`examples/_sim` spielt anhand von Schema/Preset/`mode_loop` zum Schein, schreibt State, Logs und SVG-Screenshots und
erzeugt zufällige Störungen (`--chaos 0..3`). Für Watchdog-Demos per Force-Task auslösbar:
`_sim_question` (Frage → nach 30 s L4-Fall), `_sim_error`, `_sim_hang` (keine Heartbeats → L1/L2).

```bash
curl -X POST -H "content-type: application/json" -d "{\"action\":\"force_task\",\"task\":\"_sim_question\"}" http://127.0.0.1:4790/api/games/my-game/accounts/account-3/command
```

## Echte Bots

Neue Bots folgen [BOT-STANDARD.md](BOT-STANDARD.md). Ein vollständiges Beispiel ist der Simulator in `examples/demo-game` (+ `examples/_sim`).

## Spiel-Aktionen (`game_actions`)

Knöpfe auf der Spielseite, die einen eigenen Prozess mit `bot.launch` (command/cwd/env) und **eigenen `args`** starten,
z.B. ein Sondermodus, der alle Accounts nacheinander abarbeitet:

```yaml
game_actions:
  - id: event
    label: Event-Modus
    icon: "⚔️"
    description: "Alle Accounts nacheinander nur das Event, danach geschlossen"
    confirm: "Event-Modus starten?"               # optional: Rückfrage
    args: ["-u", "{bots_path}/{game}/main.py", "--game", "{game}", "--aktion", "event"]
```

Hub: `GET /api/games/:game/actions` (Status, letzte Ausgabezeilen), `POST /api/games/:game/actions/:id`
mit `{action: "start" | "cancel"}`. Ausgabe landet in `~/.bot-control-center/logs/bot-<spiel>-_aktion-<id>.log`.
Die Aktion steuert Accounts selbst über die normale Befehls-API (`/accounts/:acc/command`).
