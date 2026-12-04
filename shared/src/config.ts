// Zentrale Config: ~/.bot-control-center/config.json
// Wird von Hub, Watchdog und (Simulator-)Bots gemeinsam gelesen.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppConfig } from './types';

export const CONFIG_DIR = process.env.DASHBOARD_CONTROL_HOME || path.join(os.homedir(), '.bot-control-center');
/** Programmordner (enthält dist/, bots/, shared/). Die Bundles liegen in <app>/dist -> eine Ebene höher. */
export const APP_ROOT = process.env.BCC_APP_ROOT || path.resolve(__dirname, '..');
export const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
export const CONFIG_SCHEMA_VERSION = 1;

export function defaultConfig(): AppConfig {
  const docs = path.join(os.homedir(), 'Documents');
  return {
    schema_version: CONFIG_SCHEMA_VERSION,
    obsidian_vault: path.join(docs, 'BotControlCenter-Vault'),
    vault_root_folder: 'Bots',
    mumu_path: 'C:\\Program Files\\Netease\\MuMuPlayer',
    bots_path: path.join(APP_ROOT, 'bots'),
    watchdog_url: 'ws://127.0.0.1:4791',
    hub: { host: '127.0.0.1', port: 4790, open_lan: false },
    watchdog: { autostart: true },
    ai: {
      enabled: false,
      provider: 'ollama',
      base_url: 'http://127.0.0.1:11434',
      model: 'qwen3.5:4b',
      timeout_ms: 120000,          // CPU-Betrieb (Grafikkarte voll): Laden ~40 s, ~4 Wörter/s
      keep_alive: '60m',           // Modell geladen lassen, sonst jedes Mal 40 s Ladezeit
      num_thread: 8,               // CPU-Threads für Ollama begrenzen (80-%-Lastgrenze der Bots)
    },
    ui: { language: 'de', sound_on_alert: true, notify_from_level: 3 },
    distribution: { mode: 'local', update_check_on_start: false, channel: 'stable', installed: {} },
  };
}

// Tiefe Zusammenführung: fehlende Keys aus den Defaults ergänzen (vorwärtskompatibel).
function mergeDefaults<T>(def: T, cur: unknown): T {
  if (Array.isArray(def) || typeof def !== 'object' || def === null) return (cur === undefined ? def : cur) as T;
  const out: Record<string, unknown> = { ...(def as Record<string, unknown>) };
  if (cur && typeof cur === 'object') {
    for (const [k, v] of Object.entries(cur as Record<string, unknown>)) {
      out[k] = k in out ? mergeDefaults(out[k], v) : v;
    }
  }
  return out as T;
}

export function loadConfig(): AppConfig {
  const def = defaultConfig();
  if (!fs.existsSync(CONFIG_FILE)) {
    saveConfig(def);
    return def;
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
  return mergeDefaults(def, raw);
}

export function saveConfig(cfg: AppConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_FILE);
}

/** Absoluter Pfad des Dashboard-Bereichs im Vault (z.B. <vault>/Bots). */
export function vaultRoot(cfg: AppConfig): string {
  return path.join(cfg.obsidian_vault, cfg.vault_root_folder || '');
}

export function parseWsUrl(url: string): { host: string; port: number } {
  const u = new URL(url);
  return { host: u.hostname, port: Number(u.port || 80) };
}

export interface ConfigCheck {
  key: keyof AppConfig | string;
  ok: boolean;
  message: string;
}

/** Prüft die Pfade der Config (installiert NICHTS). */
export function checkConfig(cfg: AppConfig): ConfigCheck[] {
  const out: ConfigCheck[] = [];
  const exists = (p: string) => !!p && fs.existsSync(p);
  out.push({
    key: 'obsidian_vault', ok: exists(vaultRoot(cfg)),
    message: exists(vaultRoot(cfg)) ? `Vault-Bereich gefunden: ${vaultRoot(cfg)}` : `Vault-Bereich fehlt: ${vaultRoot(cfg)}`,
  });
  out.push({
    key: 'bots_path', ok: exists(cfg.bots_path),
    message: exists(cfg.bots_path) ? `Bot-Ordner gefunden: ${cfg.bots_path}` : `Bot-Ordner fehlt: ${cfg.bots_path}`,
  });
  const mumu = findMumu(cfg.mumu_path);
  out.push({
    key: 'mumu_path', ok: !!mumu,
    message: mumu ? `MuMu gefunden: ${mumu}` : `MuMu nicht gefunden unter ${cfg.mumu_path} (wird nicht automatisch installiert)`,
  });
  return out;
}

/** Sucht MuMuManager.exe / MuMuPlayer.exe in den bekannten Unterordnern. */
export function findMumu(base: string): string | null {
  if (!base) return null;
  const candidates = [
    'nx_main/MuMuManager.exe', 'shell/MuMuManager.exe', 'nx_main/MuMuNxMain.exe',
    'shell/MuMuPlayer.exe', 'MuMuPlayer.exe', 'MuMuManager.exe',
  ];
  for (const c of candidates) {
    const p = path.join(base, c);
    if (fs.existsSync(p)) return p;
  }
  return null;
}
