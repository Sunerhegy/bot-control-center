// REST-Client zum Hub. Gleich für Desktop (Electron) und Web.
import type {
  AccountMeta, AppConfig, BotState, CompatIssue, DashboardSchemaFile, DataSet, GameActionStatus, GameSummary, LogEntry,
  Manifest, ModeLoop, PresetFile, SettingsSchema, SetupView, UpdateState, WatchdogAlert, WatchdogCase,
} from '@shared/types';
import type { CommandPayload } from '@shared/protocol';

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${r.status}`);
  return data as T;
}

export interface ConfigCheck { key: string; ok: boolean; message: string }

export interface Bootstrap {
  version: string;
  config: AppConfig;
  checks: ConfigCheck[];
  vault_root: string;
  vault_exists: boolean;
  shared_schema: DashboardSchemaFile | null;
  games: GameSummary[];
  hub: { watchdog_connected: boolean; bots_connected: string[] };
  alerts: WatchdogAlert[];
}

export interface AccountRow { meta: AccountMeta; state: BotState | null; connected: boolean; compat: CompatIssue[] }

export interface GameDetail {
  manifest: Manifest;
  icon_url?: string;
  schema: SettingsSchema | null;
  data: Record<string, DataSet>;
  presets: Record<string, PresetFile | null>;
  accounts: AccountRow[];
  issues: CompatIssue[];
  setup?: { total: number; done: number; complete: boolean };
}

export interface AccountDetail {
  meta: AccountMeta;
  settings: { exists: boolean; active_profile: string; updated_at: string | null; values: Record<string, unknown>; mode_loop: ModeLoop | null };
  state: BotState | null;
  connected: boolean;
  compat: CompatIssue[];
}

export interface KiAuftrag { id: string; text: string; game?: string; account?: string; erstellt: string; aktiv: boolean }
export interface KiAnalyse { ts: string; game: string; account: string; bewertung: 'gut' | 'auffaellig' | 'problem'; bericht: string; aktion?: string; ergebnis?: string }
export interface KiInfo {
  an: boolean;
  ollama: { ok: boolean; model: string; vision: boolean; geladen: boolean; error?: string };
  letzter_aufruf: { ok: boolean | null; last_error: string; last_ok_at: string; last_ms: number };
  auftraege: KiAuftrag[];
  analysen: KiAnalyse[];
}

const enc = encodeURIComponent;

export const api = {
  bootstrap: () => req<Bootstrap>('GET', '/api/bootstrap'),
  game: (g: string) => req<GameDetail>('GET', `/api/games/${enc(g)}`),
  account: (g: string, a: string) => req<AccountDetail>('GET', `/api/games/${enc(g)}/accounts/${enc(a)}`),
  saveSettings: (g: string, a: string, body: { values: Record<string, unknown>; mode_loop?: ModeLoop; active_profile?: string }) =>
    req('PUT', `/api/games/${enc(g)}/accounts/${enc(a)}/settings`, body),
  savePreset: (g: string, name: string, body: { values?: Record<string, unknown>; mode_loop?: ModeLoop }) =>
    req('PUT', `/api/games/${enc(g)}/presets/${enc(name)}`, body),
  chat: (text: string, verlauf: { von: 'du' | 'wd'; text: string }[] = []) =>
    req<{ text: string; aktion?: string; aktionen?: string[]; quelle: string }>('POST', '/api/watchdog/chat', { text, verlauf }),
  ki: () => req<KiInfo>('GET', '/api/watchdog/ki'),
  kiSchalter: (an: boolean) => req<{ ok: boolean; text: string; an: boolean; ollama: KiInfo['ollama'] }>('POST', '/api/watchdog/ki/schalter', { an }),
  deleteAuftrag: (id: string) => req<{ ok: boolean }>('DELETE', `/api/watchdog/ki/auftraege/${enc(id)}`),
  setups: (g: string) => req<{ name: string; updated_at: string | null }[]>('GET', `/api/games/${enc(g)}/setups`),
  setup: (g: string, name: string) => req<{ name: string; values: Record<string, unknown> }>('GET', `/api/games/${enc(g)}/setups/${enc(name)}`),
  saveSetup: (g: string, name: string, values: Record<string, unknown>) => req('PUT', `/api/games/${enc(g)}/setups/${enc(name)}`, { values }),
  deleteSetup: (g: string, name: string) => req('DELETE', `/api/games/${enc(g)}/setups/${enc(name)}`),
  command: (g: string, a: string, c: Omit<CommandPayload, 'requested_by'>) =>
    req<{ ok: boolean; message: string }>('POST', `/api/games/${enc(g)}/accounts/${enc(a)}/command`, c),
  einrichtung: (g: string, check = false) => req<SetupView>('GET', `/api/games/${enc(g)}/einrichtung${check ? '?check=1' : ''}`),
  einrichtungAct: (g: string, step: string, action: string, value?: string) =>
    req<SetupView & { ok: boolean; info?: string }>('POST', `/api/games/${enc(g)}/einrichtung/${enc(step)}`, { action, value }),
  einrichtungReset: (g: string) => req<SetupView>('POST', `/api/games/${enc(g)}/einrichtung`, { action: 'reset' }),
  einrichtungBildUrl: (g: string, step: string) => `/api/games/${enc(g)}/einrichtung/${enc(step)}/screenshot?t=${Date.now()}`,
  actions: (g: string) => req<GameActionStatus[]>('GET', `/api/games/${enc(g)}/actions`),
  action: (g: string, id: string, action: 'start' | 'cancel') =>
    req<{ ok: boolean; message: string }>('POST', `/api/games/${enc(g)}/actions/${enc(id)}`, { action }),
  answer: (g: string, a: string, question_id: string, answer: string, case_id?: string) =>
    req('POST', `/api/games/${enc(g)}/accounts/${enc(a)}/answer`, { question_id, answer, case_id }),
  logs: (g: string, a: string, date?: string) =>
    req<{ dates: string[]; date: string; entries: LogEntry[] }>('GET', `/api/games/${enc(g)}/accounts/${enc(a)}/logs${date ? `?date=${date}` : ''}`),
  live: (g: string, a: string) =>
    req<{ logs: LogEntry[]; screenshot: { data_url?: string; path?: string; ts: string } | null }>('GET', `/api/games/${enc(g)}/accounts/${enc(a)}/live`),
  watchdog: () => req<{ connected: boolean; alerts: WatchdogAlert[]; cases: WatchdogCase[] }>('GET', '/api/watchdog'),
  ackAlert: (id: string) => req('POST', `/api/watchdog/alerts/${enc(id)}/ack`),
  ackAll: () => req('POST', '/api/watchdog/alerts/ack-all'),
  resolveCase: (id: string, resolution: string) => req<WatchdogCase>('POST', `/api/watchdog/cases/${enc(id)}/resolve`, { resolution }),
  config: () => req<{ config: AppConfig; checks: ConfigCheck[]; vault_root: string }>('GET', '/api/config'),
  saveConfig: (c: Partial<AppConfig>) => req<{ config: AppConfig; checks: ConfigCheck[] }>('PUT', '/api/config', c),
  updates: () => req<UpdateState>('GET', '/api/updates'),
  updatesStart: (b: { id?: string; dashboard?: boolean } = {}) => req<UpdateState>('POST', '/api/updates', b),
  initVault: () => req<{ created: string[]; skipped: string[] }>('POST', '/api/vault/init'),
};

export const vaultFileUrl = (game: string, rel: string) => `/api/vault-file?game=${enc(game)}&path=${enc(rel)}`;
export const vaultRootFileUrl = (rel: string) => `/api/vault-file?path=${enc(rel)}`;
