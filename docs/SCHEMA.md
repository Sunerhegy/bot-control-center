# Dateiformate & Schemas

Alle Dateien tragen `schema_version` (aktuell überall **1**). Unterstützte Versionen: `shared/src/compat.ts`
(`SUPPORTED_SCHEMAS`) bzw. im Vault `_shared/schema.json`. JSON-Schemas: `shared/schemas/`.
TypeScript-Typen (maßgeblich): `shared/src/types.ts`.

| Datei | Schreibt | JSON-Schema |
|---|---|---|
| `~/.bot-control-center/config.json` | User / ⚙️ | `config.schema.json` |
| `<spiel>/manifest.yaml` | User (Obsidian) | `manifest.schema.json` |
| `<spiel>/settings-schema.yaml` | User (Obsidian) | `settings-schema.schema.json` |
| `<spiel>/data/*.md` | User / Bot (`db_diff`) | Frontmatter + Markdown-Tabelle |
| `<spiel>/accounts/<acc>.md` | User | Frontmatter |
| `presets/<spiel>_<name>.yaml` | User / Dashboard | `preset.schema.json` |
| `<spiel>/settings/<acc>.yaml` | Dashboard | `settings.schema.json` |
| `<spiel>/state/<acc>.json` | Bot / Hub | `state.schema.json` |
| `<spiel>/logs/<acc>_<datum>.md` | Bot / Hub | Zeilenformat unten |
| WebSocket-Nachrichten | alle | `ws-message.schema.json` |

## manifest.yaml (Auszug)

```yaml
schema_version: 1
id: my-game            # = Ordnername
name: My Game
icon: "🎮"                  # oder icon.png im Spielordner
color: "#3b82f6"
bot:
  protocol_version: 1
  repo: besitzer/mein-bot             # optional: GitHub-Repo für „Nach Updates suchen“ (sonst <Besitzer des Dashboards>/<id>-bot)
  heartbeat_interval_s: 10
  launch: { command: "{node}", args: ["{bots_path}/…", "--game", "{game}", "--account", "{account}", "--profile", "{profile}"] }
features: { just_play: true, custom: true, live_control: true, history: true, debug: true, flow: true }
settings_schema: settings-schema.yaml
data_sources: { cards: data/cards.md, troops: data/troops.md, modes: data/modes.md }
presets: [just_play]
force_tasks: [{ id: collect_rewards, label: Belohnungen abholen }]
quick_start: [{ profile: duell, label: 1 gegen 1 }]   # eigene Startknöpfe je Profil (startet oder wechselt direkt dorthin)
quick_toggles: [{ key: rewards.aktiv, label: Belohnungen }]   # An/Aus-Schalter im Account-Kopf (Einstellung vom Typ toggle)
status_metrics: [{ key: trophies, label: Pokale }]
watchdog: { heartbeat_timeout_s: 35, stuck_after_s: 150, no_progress_after_s: 900, progress_keys: [matches_played] }
```

## data/*.md – Auswahllisten

```markdown
---
schema_version: 1
id_column: id
label_column: name
---
| id | name | fallback |
| --- | --- | --- |
| party | Party-Modus | ja |
```

Wikilinks (`[[x|Text]]`) und `**fett**` werden in Zellen automatisch bereinigt.

## settings-schema.yaml

```yaml
schema_version: 1
game: my-game
sections:
  - id: daily_quests
    label: Tagesaufgaben
    icon: "📋"
    collapsed: false
    visible_if: { field: x.y, equals: true }    # optional
    fields:
      - key: daily_quests.enabled      # Pfad im Settings-Objekt
        type: toggle
        label: Tagesaufgaben erledigen
        default: true
defaults:
  mode_loop: { … }                     # optionaler Standard-Ablauf
```

Gemeinsame Feld-Eigenschaften: `key, type, label, description, help, default, required, visible_if, disabled_if`.
Bedingungen: `{ field, equals | not_equals | in | truthy }`, verschachtelbar mit `all: [...]` / `any: [...]`.

### Feldtypen

| type | Wert | Wichtige Eigenschaften |
|---|---|---|
| `toggle` | `true/false` | – |
| `dropdown` | `"id"` | `options` **oder** `options_from` |
| `multi-select` | `["id", …]` | `options` / `options_from` |
| `number` | Zahl | `min, max, step, unit` |
| `text` / `textarea` | Text | `placeholder, pattern, max_length` |
| `time-range` | `{from:"08:00", to:"23:30"}` | über Mitternacht erlaubt |
| `schedule` | `{mode:interval\|days\|times\|cron, every, unit, times, cron}` | `modes` (erlaubte Modi) |
| `ordered-list` | `[{id, enabled, …item_fields}]` | `items` / `items_from`, `item_fields`, `allow_disable` – Drag & Drop |
| `troop-picker` | `["id", …]` | `source` (Standard `troops`), `multiple, ordered, max_items, show_columns, empty_hint` |
| `card-picker` | `["id", …]` | wie oben, Standard-Quelle `cards` |
| `entity-picker` | `["id", …]` | wie oben, `source` beliebige Datenquelle |
| `condition-builder` | `[{id, match, when:[{subject, op, value}], then:{action}, else}]` | `subjects` (number/boolean/enum/text), `actions` / `actions_from`, `allow_else, max_rules` |

`options_from: { source: modes, value_column: id, label_column: name, filter: { fallback: ja } }`

Neue Werte in `data/*.md` erscheinen sofort in Dropdowns/Listen. Gespeicherte Werte, die es in der DB nicht mehr
gibt, werden mit ⚠ markiert statt gelöscht. Neue Einträge in `ordered-list` kommen deaktiviert ans Ende („neu aus DB“).
Unbekannte Feldtypen → JSON-Rohdaten-Editor (vorwärtskompatibel).
**Neuen Feldtyp hinzufügen:** Komponente in `ui/src/settings/fields/`, in `registry.tsx` registrieren,
in `shared/src/compat.ts → KNOWN_FIELD_TYPES` eintragen.

## Preset / mode_loop

```yaml
schema_version: 1
game: my-game
name: just_play
label: Just Play – Standard
highlights: [rewards.enabled, daily_quests.enabled, modes.order]   # im Just-Play-Tab gezeigt
values: { … }                       # gleiche Struktur wie settings.values
mode_loop:
  start: start
  nodes:
    - { id: start, label: Start, kind: start }        # kind: start|mode|action|check|wait|end
    - { id: daily_quests, label: Tagesaufgaben, kind: mode, mode: daily_quests }
  edges:
    - { from: start, to: daily_quests }               # kind: next|if|else, when, label
```

Reihenfolge für den Ablauf eines Accounts: `settings/<acc>.yaml → mode_loop` → Preset → `settings-schema.defaults.mode_loop`.
Knotenpositionen (`pos`) speichert die Flow-Ansicht („Layout speichern“).

## state/<acc>.json

`status` ∈ `running | starting | waiting | paused | question | error | stopped | unknown`, dazu `activity`,
`loop_node_id`, `profile`, `pid`, `heartbeat_at`, `progress`, `metrics`, `last_error`, `question`, `screenshot`.

## Log-Zeile

```
- HH:MM:SS | level | action | mode | node_id | Nachricht
```
`level` ∈ `debug | info | warn | error`, leere Spalten = `-`. Eine Datei pro Account und Tag.
