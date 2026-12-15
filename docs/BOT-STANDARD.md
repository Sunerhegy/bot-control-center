# Bot-Standard

So ist ein Spiel-Bot aufgebaut, damit das Bot Control Center ihn starten, anzeigen und überwachen kann. Ein Spiel wird
automatisch erkannt, sobald sein Ordner mit `manifest.yaml` im Vault liegt. Alles, was das Dashboard anzeigt
(Einstellungen, Auswahllisten, Ablauf, Kennzahlen, Knöpfe), kommt aus diesen Dateien – im Dashboard-Code steht kein
Spielwissen. Feldtypen und Dateiformate im Detail: [SCHEMA.md](SCHEMA.md), Protokoll: [WS-PROTOKOLL.md](WS-PROTOKOLL.md).

---

## 1. Zwei Orte – Programm und Daten sind getrennt

| Was | Wo | Inhalt |
|---|---|---|
| **Programm** | `<Installationsordner>\bots\<spiel-id>\` (= `{bots_path}/<spiel-id>`) | Code, venv, große Binärdaten |
| **Daten (Single Source of Truth)** | `<Dokumente>\BotControlCenter-Vault\Bots\<spiel-id>\` | alles, was Mensch oder Dashboard lesen/ändern |

Spiel-IDs: z.B. `demo-game`, `shellshock-live` (klein, Bindestriche, = Ordnername = `manifest.id`).

### 1a. Programm-Ordner

```
<Installationsordner>/bots/<spiel-id>/
├─ main.py              EINZIGER Einstiegspunkt, den das Dashboard startet (ein Prozess = EIN Account)
├─ <paket>/             der eigentliche Bot-Code (Erkennung, Steuerung, Spiel-Logik)
├─ requirements.txt     inkl. pyyaml
├─ .venv/               eigenes venv (neu angelegt, venvs sind nicht verschiebbar)
├─ runtime/             große/binäre Laufzeitdaten: Modelle, Trainingsdaten, Vorlagenbilder, Caches, Lock-Dateien
├─ tools/               Einzel-Skripte (Messen, Trainieren, Kalibrieren) – startet das Dashboard NIE
└─ obsidian/            Vorlage des Vault-Ordners für Neuinstallationen (Kopie von manifest, schema, data,
                        accounts, presets – OHNE settings/, state/, logs/)
```

- Keine eigenen Server, Web-Oberflächen, Aufsichts- oder Watchdog-Prozesse im Bot. Diese Aufgaben
  übernehmen Hub (Steuerung/Anzeige) und Dashboard-Watchdog (Überwachung). Bot-interne Selbstheilung
  (Emulator/App neu öffnen, zurück in die Lobby) bleibt im Bot.
- Keine fest verdrahteten Pfade. Pfade nur relativ zu `main.py` oder aus dem Vault.

### 1b. Daten-Ordner im Vault

```
BotControlCenter-Vault/Bots/
├─ presets/<spiel-id>_<name>.yaml      Profile (just_play + weitere), mit mode_loop
└─ <spiel-id>/
   ├─ manifest.yaml                    registriert das Spiel (Startbildschirm-Kachel, Start-Befehl, Features …)
   ├─ settings-schema.yaml             ALLE Einstellungen → daraus baut das Dashboard den Custom-Tab
   ├─ data/<liste>.md                  Auswahllisten (Karten, Modi, Aufgaben …) als Markdown-Tabelle
   ├─ accounts/<account-id>.md         ein Account pro Datei (Name, Emulator, Notizen)
   ├─ settings/<account-id>.yaml       schreibt das DASHBOARD (Custom-Einstellungen) – Bot liest nur
   ├─ state/<account-id>.json          Live-Zustand – schreibt der BOT (über dashboard_link)
   ├─ logs/<account-id>_<JJJJ-MM-TT>.md Verlauf – schreibt der BOT (über dashboard_link)
   ├─ logs/screenshots/                Beweisbilder bei Fehler/Frage
   └─ wissen/                          Notizen des Bots: Spielwissen, Erkenntnisse, Session-Berichte.
                                       Das Dashboard zeigt das nicht an.
```

Jede YAML/JSON/MD-Datei trägt `schema_version: 1`.

---

## 2. Start – wie das Dashboard den Bot aufruft

In `manifest.yaml`:

```yaml
bot:
  version: 2.0.0
  protocol_version: 1
  heartbeat_interval_s: 10
  launch:
    command: "{bots_path}/<spiel-id>/.venv/Scripts/python.exe"
    args: ["{bots_path}/<spiel-id>/main.py", "--game", "{game}", "--account", "{account}", "--profile", "{profile}"]
    cwd: "{bots_path}/<spiel-id>"
```

- Das Dashboard setzt zusätzlich die Umgebungsvariablen `DASHBOARD_GAME`, `DASHBOARD_ACCOUNT`, `DASHBOARD_PROFILE`, `DASHBOARD_CONFIG`.
- `--profile` ist `custom` (dann gilt `settings/<acc>.yaml`) oder ein Preset-Name wie `just_play` (dann gilt `presets/<spiel>_<name>.yaml`).
- Gestartet wird **nur** durch einen Klick im Dashboard. Der Bot startet sich nie selbst und startet auch keine anderen Accounts.
- Die Konsolenausgabe (print) landet automatisch in einer Datei. Für das Dashboard zählt nur `link.log(...)`.

---

## 3. Anbindung – immer über `dashboard_link.py`

`<Installationsordner>\shared\python\dashboard_link.py` ist die getestete Anbindung (WebSocket
an Hub und Watchdog, Heartbeats, Befehle, Fragen, Live-Bild, Datei-Rückfall, Einstellungen laden). **Nicht
kopieren**, sondern einbinden, damit Verbesserungen sofort für alle Bots gelten:

```python
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "shared" / "python"))
from dashboard_link import DashboardLink

link = DashboardLink.from_argv(bot_version="2.0.0").start()
try:
    run_bot(link)                       # deine Hauptschleife
except Exception as e:
    link.error(f"Absturz: {e}", recoverable=False)
    raise
finally:
    link.finish("Beendet")
```

| Aufgabe | Aufruf |
|---|---|
| Einstellungen | `link.values` (fertig gemischt: Schema-Defaults + Preset bzw. Custom), `link.get("daily_quests.enabled")`, `link.mode_loop`, `link.account_meta` (Frontmatter von `accounts/<acc>.md`) |
| Zustand | `link.update(status=…, activity=…, loop_node_id=…, metrics={…}, progress={…})` |
| Verlauf | `link.log(level, action, message, mode=…, node=…)` – level `debug/info/warn/error` |
| Live-Bild | `link.screenshot(jpeg_bytes)` – gedrosselt auf 2 s; vorher auf ca. 540 px Breite, JPEG-Qualität 60 verkleinern |
| Fehler | `link.error(text, recoverable=True/False, image=bytes)` – speichert Beweisbild |
| Frage an den User | `antwort = link.ask(text, ["Option A", "Option B"], image=bytes)` – blockiert, Bot steht auf `question` |
| Stopp | `link.stop_requested`, `link.sleep(s)` statt `time.sleep`, `link.wait_if_paused()` |
| Force-Task | `link.next_force_task()` → ID aus `manifest.force_tasks` oder `None` |
| DB-Abgleich | `link.session_report({"cards": [...gesehene IDs]})`, `link.append_data_rows("cards", [{...}])` |
| Ende | `link.finish(grund)` – IMMER im `finally` |

### Pflichten der Hauptschleife

1. **Stopp in höchstens 5 Sekunden.** Nach 8 s beendet das Dashboard den Prozess hart. Also: keine
   `time.sleep()` > 1 s, sondern `link.sleep()`, und in jeder Warte-/Such-Schleife `link.stop_requested` prüfen.
   Bei Stopp nur den Bot beenden – das Spiel und den Emulator **offen lassen**.
2. **Pause:** an sicheren Punkten (zwischen Schritten, nicht mitten in einer Aktion) `if not link.wait_if_paused(): break`.
3. **`loop_node_id`** bei jedem Schrittwechsel auf die ID des aktuellen Knotens aus `mode_loop` setzen. Die
   Flow-Ansicht zeigt das live an, und der Watchdog erkennt daran Hänger.
4. **`progress`** (z.B. `matches_played`) bei jedem echten Fortschritt erhöhen. Bleibt es zu lange gleich, meldet der
   Watchdog „dreht sich im Kreis“.
5. **`metrics`** mit den Schlüsseln aus `manifest.status_metrics` aktuell halten (Kopfzeile und Account-Karte).
6. **`activity`**: kurzer deutscher Satz, was gerade passiert („Tagesaufgaben: 2 von 4 erledigt“).
7. **Status:** `starting` → `running` / `waiting` (planmäßige Wartezeit) / `paused` / `question` / `error` → `stopped`.
8. **Kein Weiterraten bei Unbekanntem:** unbekannter Bildschirm oder Popup → erst selbst heilen (zurück, Lobby,
   App neu öffnen). Klappt das nicht → `link.ask(...)` mit Bild. Antwortet niemand, macht der Watchdog nach 30 s
   einen Fall für den User daraus.
9. **Befehle:** `reload_settings` (macht `dashboard_link` selbst – danach `link.values` neu lesen),
   `force_task` (an der nächsten sicheren Stelle ausführen), `restart` (`link.restart_requested` → Schleife sauber neu
   aufsetzen oder `link.restart_self()`).

---

## 4. `manifest.yaml` – was das Dashboard anzeigt

```yaml
schema_version: 1
id: <spiel-id>
name: <Anzeigename>
icon: "🎮"                     # Emoji oder icon.png im Spielordner
color: "#3b82f6"
description: <ein Satz für die Startkachel>
game_package: <android.paket>
bot: { … siehe Abschnitt 2 … }
features: { just_play: true, custom: true, live_control: true, history: true, debug: true, flow: true }
settings_schema: settings-schema.yaml
data_sources: { cards: data/cards.md, modes: data/modes.md }      # Name → Datei
presets: [just_play]                                              # erstes = Standard
force_tasks:                                                      # Knöpfe im Live-Tab
  - { id: <id>, label: "<Text>", description: "<optional>" }
quick_toggles:                                                    # optional: An/Aus-Schalter im Account-Kopf
  - { key: <einstellung.vom.typ.toggle>, label: "<Text>", accounts: [<optional: nur diese>] }
status_metrics:                                                   # Kennzahlen (Kopf + Karte)
  - { key: trophies, label: "Pokale", goal_key: trophies_goal }   # goal_key = Ziel aus metrics
watchdog:
  heartbeat_timeout_s: 35
  stuck_after_s: 300             # länger als dein längster normaler Schritt (z.B. ein Match)
  no_progress_after_s: 1800
  progress_keys: [matches_played]
  max_restarts_per_hour: 3
emulator: { adapter: mumu, package: <android.paket> }
```

## 5. `settings-schema.yaml` – jede Einstellung, die der User ändern darf

- **Jeder Schalter, jede Zahl, jede Liste**, die heute in `config.py`, Konstanten, JSON-Dateien oder
  Kommandozeilen-Argumenten steckt und die der User sinnvoll ändern könnte, wird hier ein Feld.
  Der Bot liest sie ausschließlich über `link.values`.
- Gruppieren in Abschnitte (`sections`) nach Themen. Jedes Feld hat `key` (Punkt-Pfad), `type`, `label` (deutsch),
  `default`, ggf. `description`/`help`, `min/max/unit`, `visible_if`.
- Feldtypen: `toggle, dropdown, multi-select, number, text, textarea, time-range, schedule, ordered-list,
  troop-picker, card-picker, entity-picker, condition-builder` (siehe SCHEMA.md).
  - Reihenfolge von Modi → `ordered-list` mit `items_from: { source: modes }` und `item_fields` (z.B. „bis X Siege“)
  - Karten/Truppen/Kämpfer wählen → `card-picker` / `troop-picker` / `entity-picker` mit `source`
  - Regeln „wenn X dann Y“ → `condition-builder`
  - Spielzeit-Fenster → `time-range`, Wiederholungen → `schedule`
- **Sicherheitsregeln sind KEINE Einstellungen.** Was nie passieren darf (z.B. Geld oder Premiumwährung ausgeben, Ranglistenspiele auf
  geschützten Accounts), ist im Code hart verboten. Man kann es höchstens zur Information als gesperrtes Feld
  zeigen (`disabled_if: { field: _gesperrt, truthy: false }` – immer gesperrt, `help: "fest im Code verboten"`).
- Auswahl-Optionen, die sich im Spiel ändern (Karten, Modi, Events), kommen aus `data/*.md`, nicht aus `options:`.

## 6. `data/*.md` – Auswahllisten

```markdown
---
schema_version: 1
id_column: id
label_column: name
game_version: "<optional>"
---
| id | name | <weitere Spalten …> |
| --- | --- | --- |
| fire_mage | Feuermagier | … |
```

IDs klein_mit_unterstrich, stabil (nie umbenennen – die Settings speichern IDs). Neue Einträge, die der Bot im Spiel
sieht, mit `link.append_data_rows()` ergänzen.

## 7. `accounts/<account-id>.md`

```markdown
---
schema_version: 1
id: account-1
name: "<Anzeigename im Dashboard>"
game: <spiel-id>
enabled: true
emulator: { instance: 0, android_user: 0, adb: "127.0.0.1:16384", display: "2" }
tags: [hauptaccount, geschützt]
---
# <Name>
Notizen, Besonderheiten, offene Aufgaben (Markdown, im Dashboard sichtbar).
```

## 8. Presets und `mode_loop` – der Ablauf (Flow-Tab)

`Bots/presets/<spiel-id>_just_play.yaml`:

```yaml
schema_version: 1
game: <spiel-id>
name: just_play
label: "Just Play – Standard"
description: "<was dieses Profil macht>"
highlights: [<settings-keys, die im Just-Play-Tab gezeigt werden>]
values: { … gleiche Struktur wie settings.values – die empfohlenen Standardwerte … }
mode_loop:
  start: start
  nodes:
    - { id: start, label: "Start", kind: start }
    - { id: lobby, label: "Lobby prüfen", kind: check }
    - { id: ladder, label: "Ladder spielen", kind: mode, mode: ladder }
    - { id: pause, label: "Wartezeit", kind: wait }
  edges:
    - { from: start, to: lobby }
    - { from: lobby, to: ladder, kind: if, label: "frei" }
    - { from: lobby, to: pause, kind: else, label: "nichts zu tun" }
    - { from: ladder, to: lobby }
    - { from: pause, to: lobby }
```

- `mode_loop` bildet die **echte** Hauptschleife des Bots ab (`kind: start|mode|action|check|wait|end`).
- Die Knoten-IDs sind genau die Werte, die der Bot als `loop_node_id` meldet.
- Der Bot **muss nicht** einen frei editierbaren Graphen ausführen. Es reicht, wenn er seinen Ablauf so meldet.
  Was der User umstellen darf (Reihenfolge, an/aus), kommt über `settings-schema` (z.B. `ordered-list`).

## 9. YAML-Regeln (wichtig für Python)

- Texte mit `? : # , [ ] { }` oder führenden Zahlen **immer in Anführungszeichen** (`label: "Event offen?"`).
- Uhrzeiten immer als Text: `"08:00"`.
- Nur `true`/`false` als Wahrheitswerte (nicht yes/no/on/off).
- Dateien UTF-8. `dashboard_link` liest wie das Dashboard (YAML 1.2).

## 10. Checkliste vor dem ersten echten Lauf

1. Dashboard starten (Desktop-Verknüpfung „Bot Control Center“ oder `Start-Dashboard.bat`). Das Spiel erscheint mit Kachel, die Accounts sind
   sichtbar, und im Custom-Tab sind alle Einstellungen ohne ⚠-Warnungen.
2. Die Watchdog-Seite und Spielkachel zeigen keine Schema-Warnungen.
3. `python main.py --game <spiel> --account <acc> --profile just_play --dry-run` (Trockenlauf ohne Spiel-Eingaben:
   lädt Einstellungen, meldet State/Log, beendet sich) läuft fehlerfrei.
4. Erst dann der echte Lauf, gestartet über den START-Knopf im Dashboard. Dabei Live-Bild, Log, Flow-
   Hervorhebung und Kennzahlen prüfen sowie Pause/Weiter/STOP testen (STOP < 5 s).

## 11. Selbstbeschreibung und Erkennung (Pflicht)

- **Module:** Jede Spielaufgabe ist ein Modul, das sich selbst beschreibt (Einstellungen, Kennzahlen, Knöpfe,
  Flow-Knoten). `main.py --publish` (und jeder Start) erzeugt daraus `manifest.yaml`, `settings-schema.yaml`,
  das Preset `just_play` (inkl. `mode_loop`) und `data/*.md`. Neues Modul = neue Datei + Registry-Eintrag.
- **Nur bei Änderung schreiben**, atomar, mit Kopfkommentar „generiert von main.py --publish“.
  `settings/<acc>.yaml` und Presets außer `just_play` gehören dem User und werden nie überschrieben.
- **Accounts erkennen:** `main.py --discover` (in `manifest.bot.discover`, gleiche Platzhalter wie `launch`) und
  periodisch im Lauf. Pflegt `accounts/<id>.md`:
  - **Felder des Bots:** `emulator`, Spieldaten, `discovered_at`, `last_seen`, `discovery_status`.
  - **Felder des Users** (nie überschreiben): `name`, `enabled`, `tags`, Notiztext.
  - **Neue Accounts:** `enabled: false` + `tags: [neu-erkannt]`. Darauf wird nicht gespielt.
  - **Verschwundene Accounts:** nie löschen, nur `discovery_status: nicht_gefunden`.
- **Spieldaten:** Im Spiel Gesehenes per `session_report` + `append_data_rows`. Einträge in `data/*.md`
  werden nie gelöscht oder umbenannt.
