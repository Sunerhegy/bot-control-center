// Zentrale Typen für Dashboard, Watchdog und Bots.
// WICHTIG: Hier steht KEIN Spielwissen. Alles Spielspezifische kommt aus dem Obsidian-Vault.

export type SchemaVersion = number;

// ---------------------------------------------------------------- config.json
export interface AppConfig {
  schema_version: SchemaVersion;
  obsidian_vault: string;          // Pfad zum Vault (Ordner, der .obsidian enthält)
  vault_root_folder: string;       // Unterordner im Vault, in dem das Dashboard arbeitet (z.B. "Bots")
  mumu_path: string;               // MuMu-Installationsordner (wird nur geprüft, nie installiert)
  bots_path: string;               // Ordner mit den Bot-Programmen (je Spiel ein Unterordner)
  watchdog_url: string;            // ws://host:port des Watchdog-Service
  hub: { host: string; port: number; open_lan: boolean };
  watchdog: { autostart: boolean; command?: string; args?: string[] };
  ai: {
    enabled: boolean;
    provider: 'ollama';
    base_url: string;
    model: string;
    timeout_ms: number;
    keep_alive?: string;           // wie lange Ollama das Modell geladen lässt (z.B. "60m")
    num_thread?: number;           // CPU-Threads für Ollama (0/leer = Ollama entscheidet)
    ollama_path?: string;          // Ordner mit "ollama app.exe" (leer = %LOCALAPPDATA%\Programs\Ollama)
  };
  ui: { language: string; sound_on_alert: boolean; notify_from_level: 1 | 2 | 3 | 4 };
  distribution: {
    mode: 'local' | 'github';      // später: 'github'
    update_check_on_start: boolean;
    channel: 'stable' | 'beta';
    installed: Record<string, { version: string; source: string }>;
  };
}

// ---------------------------------------------------------------- _shared/schema.json
export interface DashboardSchemaFile {
  schema_version: SchemaVersion;
  dashboard_schema: string;
  supported: Record<FileKind, SchemaVersion[]>;
  field_types: string[];
}

export type FileKind =
  | 'manifest' | 'settings_schema' | 'settings' | 'state' | 'preset'
  | 'data' | 'account' | 'ws' | 'watchdog_case';

// ---------------------------------------------------------------- manifest.yaml
// ---------------------------------------------------------------- Update-Suche
export type UpdateStatus = 'checking' | 'current' | 'outdated' | 'updating' | 'updated' | 'own' | 'unknown' | 'error';
export interface UpdateItem {
  id: string;                      // Spiel-ID oder "_dashboard"
  name: string;
  kind: 'bot' | 'dashboard';
  repo: string;
  installed: string | null;
  latest: string | null;
  status: UpdateStatus;
  message: string;
}
export interface UpdateState { busy: boolean; checked_at: string | null; items: UpdateItem[] }

export interface Manifest {
  schema_version: SchemaVersion;
  id: string;
  name: string;
  icon?: string;                   // Emoji ODER Dateipfad relativ zum Spielordner
  color?: string;
  description?: string;
  game_package?: string;           // z.B. Android-Paketname (nur Info für Bot/Adapter)
  bot: {
    version?: string;
    protocol_version: number;      // WS-Protokollversion, die der Bot spricht
    compatible_schemas?: Partial<Record<FileKind, SchemaVersion[]>>;
    launch?: LaunchSpec;
    heartbeat_interval_s?: number;
    repo?: string;                 // GitHub-Repo "Besitzer/Name" für die Update-Suche (sonst <Besitzer>/<id>-bot)
  };
  features: {
    just_play?: boolean;
    custom?: boolean;
    live_control?: boolean;
    history?: boolean;
    debug?: boolean;
    flow?: boolean;
  };
  settings_schema: string;         // Datei relativ zum Spielordner
  data_sources: Record<string, string>;   // Name -> Datei (z.B. cards -> data/cards.md)
  presets?: string[];              // Preset-Namen, Datei: presets/{game}_{name}.yaml
  /** Eigene Startknöpfe je Profil (statt des einen „Start“): starten bzw. wechseln direkt in dieses Profil. */
  quick_start?: { profile: string; label: string; description?: string }[];
  force_tasks?: { id: string; label: string; description?: string }[];
  /** Schalter im Account-Kopf: key = Einstellung vom Typ toggle. Der Bot muss sie bei jedem Profil beachten. accounts = nur dort zeigen. */
  quick_toggles?: { key: string; label: string; description?: string; accounts?: string[] }[];
  // Spiel-Aktionen: Knopf auf der Spielseite, startet bot.launch mit eigenen args (z.B. ein Event-Modus)
  game_actions?: GameAction[];
  status_metrics?: { key: string; label: string; unit?: string; goal_key?: string }[];
  watchdog?: {
    heartbeat_timeout_s?: number;
    stuck_after_s?: number;        // gleicher loop_node_id länger als X s = hängt
    no_progress_after_s?: number;  // progress_keys ändern sich nicht = dreht sich im Kreis
    progress_keys?: string[];
    max_restarts_per_hour?: number;
  };
  emulator?: { adapter: string; package?: string };
  // Einrichtungs-Assistent: Schritte, durch die das Dashboard den Nutzer vor dem ersten Start führt
  setup?: SetupSpec;
}

// ---------------------------------------------------------------- Einrichtungs-Assistent (manifest.setup)
// Befehle: `command` (Standard: bot.launch.command) + `check`/`run`/`screenshot` als Argumente.
// Platzhalter wie bei bot.launch, zusätzlich {shared} (Ordner shared/python des Dashboards),
// {python} (Python der Bot-venv, sonst "python"), {out} (Zieldatei für screenshot) und
// {setting:<schlüssel>} (Einstellung des Bots, z.B. {setting:emulator.instanz} – Wert aus einem Eingabe-Schritt).
export interface SetupSpec {
  intro?: string;                  // Begrüßungstext oben im Assistenten
  steps: SetupStep[];
}

export interface SetupStep {
  id: string;
  title: string;
  description?: string;            // was zu tun ist (Zeilenumbrüche + **fett** erlaubt)
  kind?: 'auto' | 'manual' | 'input';   // Standard: auto, wenn `run` gesetzt, sonst manual
  command?: string;
  check?: string[];                // Exitcode 0 = erledigt; letzte Ausgabezeile = Meldung
  run?: string[];                  // automatische Aktion (z.B. Emulator-Instanz anlegen, Spiel installieren)
  run_label?: string;              // Beschriftung des Aktionsknopfs (bei manuellen Schritten z.B. „Play Store öffnen“)
  open?: string;                   // Link/URI, den der Knopf „Öffnen“ startet (Webseite, steam://…, market://…)
  open_label?: string;
  screenshot?: string[];           // liefert ein Live-Bild ({out} = PNG-Datei), solange der Schritt offen ist
  field?: { key: string; label?: string; placeholder?: string; type?: 'text' | 'number' };  // kind input: Wert -> Einstellung
  confirm_label?: string;          // Text des Knopfs bei manuellen Schritten
  optional?: boolean;
  poll_s?: number;                 // offene Schritte mit `check` alle N s neu prüfen (Standard 5)
  timeout_s?: number;              // für check/run (Standard 20 / 600)
}

export type SetupStepStatus = 'open' | 'done' | 'skipped' | 'running' | 'failed';

export interface SetupStepState extends SetupStep {
  status: SetupStepStatus;
  message?: string;
  checked_at?: string;
  value?: string;                  // kind input: aktueller Wert
  log?: string[];                  // Ausgabe der letzten automatischen Aktion
  locked?: boolean;                // ein vorheriger Pflichtschritt ist noch offen → Aktionen gesperrt
}

export interface SetupView {
  game: string;
  intro?: string;
  steps: SetupStepState[];
  current: string | null;          // erster offener Pflichtschritt
  complete: boolean;
  completed_at?: string | null;
}

export interface GameAction {
  id: string;
  label: string;
  icon?: string;
  description?: string;
  confirm?: string;                // Rückfrage vor dem Start
  args: string[];                  // ersetzt bot.launch.args; Platzhalter wie dort
}

export interface GameActionStatus {
  id: string;
  label: string;
  icon?: string;
  description?: string;
  confirm?: string;
  running: boolean;
  pid: number | null;
  started_at: string | null;
  log: string[];                   // letzte Ausgabezeilen dieses Laufs
}

export interface LaunchSpec {
  command: string;                 // Platzhalter: {node} {bots_path} {game} {account} {vault} {profile}
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
}

// ---------------------------------------------------------------- settings-schema.yaml
export interface SettingsSchema {
  schema_version: SchemaVersion;
  game: string;
  sections: SettingsSection[];
  defaults?: Record<string, unknown>;
}

export interface SettingsSection {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  collapsed?: boolean;
  visible_if?: Condition;
  fields: FieldDef[];
}

export interface Condition {
  field?: string;                  // fehlt bei reinen all/any-Gruppen
  equals?: unknown;
  not_equals?: unknown;
  in?: unknown[];
  truthy?: boolean;
  all?: Condition[];
  any?: Condition[];
}

export interface OptionDef { value: string; label: string; description?: string }

export interface OptionsFrom {
  source: string;                  // Name aus manifest.data_sources
  value_column?: string;           // Default: id
  label_column?: string;           // Default: name
  filter?: Record<string, string | string[]>;
}

// Basis aller Feldtypen. Feldtypen sind offen (string), damit neue Typen kein Breaking Change sind.
export interface FieldDef {
  key: string;                     // Pfad im Settings-Objekt, Punkt-getrennt (z.B. daily_event.enabled)
  type: string;
  label: string;
  description?: string;
  help?: string;
  default?: unknown;
  required?: boolean;
  visible_if?: Condition;
  disabled_if?: Condition;
  // dropdown / multi-select
  options?: OptionDef[];
  options_from?: OptionsFrom;
  // number
  min?: number; max?: number; step?: number; unit?: string;
  // text
  placeholder?: string; pattern?: string; max_length?: number;
  // schedule
  modes?: ('interval' | 'cron' | 'times' | 'days')[];
  // ordered-list
  items?: OptionDef[];
  items_from?: OptionsFrom;
  item_fields?: FieldDef[];        // Felder pro Listeneintrag (z.B. "bis X Siege")
  allow_disable?: boolean;
  // troop-picker / card-picker / entity-picker
  source?: string;
  multiple?: boolean;
  ordered?: boolean;
  max_items?: number;
  empty_hint?: string;
  show_columns?: string[];
  // condition-builder
  subjects?: ConditionSubject[];
  actions?: OptionDef[];
  actions_from?: OptionsFrom;
  allow_else?: boolean;
  max_rules?: number;
  // beliebige Erweiterungen für zukünftige Feldtypen
  [extra: string]: unknown;
}

export interface ConditionSubject {
  id: string;
  label: string;
  type: 'number' | 'boolean' | 'enum' | 'text';
  options?: OptionDef[];
  options_from?: OptionsFrom;
  unit?: string;
}

export type ConditionOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'is_true' | 'is_false';

export interface ConditionRule {
  id: string;
  match: 'all' | 'any';
  when: { subject: string; op: ConditionOp; value?: unknown }[];
  then: { action: string; value?: unknown };
  else?: { action: string; value?: unknown } | null;
}

export interface ScheduleValue {
  mode: 'interval' | 'cron' | 'times' | 'days';
  every?: number;
  unit?: 'm' | 'h' | 'd';
  cron?: string;
  times?: string[];
}

export interface TimeRangeValue { from: string; to: string }

export interface OrderedListItem { id: string; enabled: boolean; [k: string]: unknown }

// ---------------------------------------------------------------- Flow (mode_loop)
export interface ModeLoop {
  start: string;
  nodes: LoopNode[];
  edges: LoopEdge[];
}
export interface LoopNode {
  id: string;
  label: string;
  kind?: 'start' | 'mode' | 'action' | 'check' | 'wait' | 'end';
  mode?: string;
  description?: string;
  params?: Record<string, unknown>;
  pos?: { x: number; y: number };
}
export interface LoopEdge {
  from: string;
  to: string;
  kind?: 'next' | 'if' | 'else';
  when?: string;
  label?: string;
}

// ---------------------------------------------------------------- settings/{acc}.yaml
export interface SettingsFile {
  schema_version: SchemaVersion;
  game: string;
  account: string;
  active_profile: string;          // "custom" | Name eines Presets
  updated_at: string;
  updated_by: string;
  values: Record<string, unknown>;
  mode_loop?: ModeLoop;
}

// ---------------------------------------------------------------- presets/{game}_{name}.yaml
export interface PresetFile {
  schema_version: SchemaVersion;
  game: string;
  name: string;
  label: string;
  description?: string;
  highlights?: string[];           // Settings-Keys, die im Just-Play-Tab angezeigt werden
  values: Record<string, unknown>;
  mode_loop?: ModeLoop;
}

// ---------------------------------------------------------------- accounts/{acc}.md (Frontmatter)
export interface AccountMeta {
  schema_version: SchemaVersion;
  id: string;
  name: string;
  game: string;
  enabled?: boolean;
  emulator?: { instance?: string | number; android_user?: number; adb?: string; display?: string };
  tags?: string[];
  notes?: string;                  // Markdown-Body (offene Aufgaben)
}

// ---------------------------------------------------------------- state/{acc}.json
export type BotStatus =
  | 'running' | 'stopped' | 'error' | 'waiting' | 'paused' | 'starting' | 'question' | 'unknown';

export interface BotState {
  schema_version: SchemaVersion;
  game: string;
  account: string;
  status: BotStatus;
  activity?: string;               // Kurztext: was macht der Bot gerade
  loop_node_id?: string | null;
  profile?: string;
  pid?: number | null;
  started_at?: string | null;
  updated_at: string;
  heartbeat_at?: string | null;
  progress?: Record<string, number | string>;
  metrics?: Record<string, number | string>;
  last_error?: { at: string; message: string; screenshot?: string } | null;
  question?: { id: string; text: string; options?: string[] } | null;
  screenshot?: string | null;      // letzter gespeicherter Screenshot (Pfad relativ zum Spielordner)
  bot_version?: string;
}

// ---------------------------------------------------------------- Log
export interface LogEntry {
  ts: string;                      // ISO
  level: 'debug' | 'info' | 'warn' | 'error';
  action?: string;
  mode?: string;
  node_id?: string;
  message: string;
}

// ---------------------------------------------------------------- data/*.md
export interface DataSet {
  name: string;
  schema_version: SchemaVersion;
  id_column: string;
  label_column: string;
  columns: string[];
  entries: Record<string, string>[];
  updated_at?: string;
  game_version?: string;
}

// ---------------------------------------------------------------- Watchdog
export type AlertLevel = 1 | 2 | 3 | 4;

export interface WatchdogAlert {
  id: string;
  ts: string;
  level: AlertLevel;
  game?: string;
  account?: string;
  code: string;                    // heartbeat_lost | stuck | no_progress | db_drift | bot_error | unresolved_question ...
  title: string;
  message: string;
  action_taken?: string;           // retry | restart | notify | case
  case_id?: string;
  acknowledged?: boolean;
}

export interface WatchdogCase {
  schema_version: SchemaVersion;
  id: string;
  created_at: string;
  status: 'open' | 'resolved';
  game: string;
  account: string;
  title: string;
  description: string;
  suggestion?: string;
  screenshot?: string | null;
  last_log: string[];
  question?: { id: string; text: string; options?: string[] } | null;
  resolved_at?: string;
  resolution?: string;
}

// ---------------------------------------------------------------- Laufzeit-Übersicht für die UI
export interface GameSummary {
  id: string;
  name: string;
  icon?: string;
  icon_url?: string;
  color?: string;
  description?: string;
  accounts: number;
  running: number;
  errors: number;
  open_cases: number;
  compat: CompatIssue[];
  setup?: { total: number; done: number; complete: boolean };   // nur wenn das Manifest Einrichtungsschritte hat
}

export interface CompatIssue {
  severity: 'warn' | 'error';
  file: string;
  kind: FileKind | 'bot';
  message: string;
}
