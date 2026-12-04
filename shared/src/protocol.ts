// WebSocket-Protokoll v1 – gemeinsam für Hub (Dashboard-Kern), Bots, Watchdog und UI.
// Jede Nachricht: { v, type, ts, id?, source?, target?, payload }
import type {
  AlertLevel, BotState, CompatIssue, FileKind, LogEntry, WatchdogAlert, WatchdogCase,
} from './types';

export interface Endpoint {
  kind: 'bot' | 'hub' | 'watchdog' | 'ui';
  game?: string;
  account?: string;
}

export interface Envelope<T extends string = string, P = unknown> {
  v: 1;
  type: T;
  ts: string;
  id?: string;
  reply_to?: string;
  source?: Endpoint;
  target?: Endpoint;
  payload: P;
}

// ------------------------------------------------------------ Bot -> Hub
export interface HelloPayload {
  role: 'bot' | 'hub' | 'ui' | 'watchdog';
  game?: string;
  account?: string;
  bot_version?: string;
  protocol_version: number;
  schemas?: Partial<Record<FileKind, number[]>>;
  pid?: number;
}
export type StateUpdatePayload = Partial<BotState> & { game: string; account: string };
export type LogEventPayload = LogEntry & { game: string; account: string };
export interface ErrorPayload { game: string; account: string; message: string; screenshot?: string; recoverable?: boolean }
export interface QuestionPayload { game: string; account: string; id: string; text: string; options?: string[]; screenshot?: string; context?: string[] }
export interface ScreenshotPayload { game: string; account: string; path?: string; data_url?: string; width?: number; height?: number }

// ------------------------------------------------------------ Hub -> Bot
export type CommandAction = 'start' | 'stop' | 'pause' | 'resume' | 'force_task' | 'restart' | 'reload_settings';
export interface CommandPayload {
  action: CommandAction;
  task?: string;
  profile?: string;          // "custom" oder Preset-Name, z.B. "just_play"
  reason?: string;
  requested_by?: 'user' | 'watchdog';
}
export interface AnswerPayload { question_id: string; answer: string; answered_by: 'user' | 'watchdog' }

// ------------------------------------------------------------ Bot <-> Watchdog
export interface HeartbeatPayload { game: string; account: string; status: BotState['status']; loop_node_id?: string | null; progress?: Record<string, number | string> }
export interface SessionReportPayload {
  game: string; account: string;
  game_version?: string;
  seen: Record<string, string[]>;      // data_source -> im Spiel gesehene IDs/Namen
}
export interface DbDiffPayload {
  game: string; account?: string;
  source: string;
  missing_in_db: string[];             // im Spiel gesehen, nicht in Obsidian
  missing_in_game: string[];           // in Obsidian, im Spiel nicht gesehen (nur Info)
}

// ------------------------------------------------------------ Watchdog -> Hub
export interface WatchdogAlertPayload extends WatchdogAlert {}
export interface WatchdogQuestionPayload { case: WatchdogCase }
export interface WatchdogActionPayload { action: 'restart_bot' | 'stop_bot' | 'start_bot'; game: string; account: string; reason: string }
export interface WatchdogStatusPayload { started_at: string; bots: { game: string; account: string; last_heartbeat: string | null; level: AlertLevel | 0 }[] }

// ------------------------------------------------------------ Hub -> UI
export interface VaultChangedPayload { paths: string[]; games: string[]; kinds: string[] }
export interface BotConnectionPayload { game: string; account: string; connected: boolean; compat?: CompatIssue[] }

export type MessageType =
  | 'hello' | 'welcome'
  | 'state_update' | 'log_event' | 'error' | 'question' | 'screenshot' | 'command' | 'answer'
  | 'heartbeat' | 'session_report' | 'db_diff'
  | 'watchdog_alert' | 'watchdog_question' | 'watchdog_action' | 'watchdog_status' | 'watchdog_ack' | 'case_resolved'
  | 'vault_changed' | 'bot_connection' | 'hub_status'
  | 'ki_ereignis';   // Ollama-Watchdog: Analyse / Eingriff / Meldung → Chat im Dashboard

/** Watchdog → Hub → UI: was der Ollama-Watchdog gerade analysiert oder getan hat. */
export interface KiEreignisPayload {
  art: 'analyse' | 'eingriff' | 'meldung' | 'status';
  game?: string; account?: string;
  text: string;
  bewertung?: 'gut' | 'auffaellig' | 'problem';
  aktion?: string;
}

let counter = 0;
export function msg<P>(type: MessageType, payload: P, extra: Partial<Envelope> = {}): Envelope<MessageType, P> {
  return { v: 1, type, ts: new Date().toISOString(), id: `${Date.now().toString(36)}-${(counter++).toString(36)}`, payload, ...extra } as Envelope<MessageType, P>;
}

export function parseMsg(raw: unknown): Envelope | null {
  try {
    const m = JSON.parse(String(raw));
    if (!m || typeof m.type !== 'string') return null;
    return { v: 1, ts: new Date().toISOString(), payload: {}, ...m };
  } catch {
    return null;
  }
}
