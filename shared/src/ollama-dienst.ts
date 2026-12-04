// Ollama an-/ausschalten – Schalter im Dashboard-Chat und Chat-Befehl „ki an“ / „ki aus“.
//  AN:  Ollama starten (Tray-App, sonst `ollama serve`), warten bis die API antwortet, Modell vorladen, ai.enabled = true.
//  AUS: ai.enabled = false, Modell entladen, Ollama-Prozesse beenden (gibt RAM/Grafikkarte frei).
// Der Schalter steht in config.json (ai.enabled) – Watchdog-Aufsicht und Chat lesen ihn laufend.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { saveConfig } from './config';
import { ollamaWarmup } from './ollama';
import type { AppConfig } from './types';

const base = (cfg: AppConfig) => cfg.ai.base_url.replace(/\/+$/, '');

export async function ollamaErreichbar(cfg: AppConfig): Promise<boolean> {
  try { return (await fetch(`${base(cfg)}/api/version`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
}

function programm(cfg: AppConfig): { cmd: string; args: string[] } | null {
  const dir = cfg.ai.ollama_path || path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama');
  const app = path.join(dir, 'ollama app.exe');
  if (fs.existsSync(app)) return { cmd: app, args: [] };
  const exe = path.join(dir, 'ollama.exe');
  if (fs.existsSync(exe)) return { cmd: exe, args: ['serve'] };
  return null;
}

export async function ollamaAn(cfg: AppConfig): Promise<{ ok: boolean; text: string }> {
  cfg.ai.enabled = true;
  saveConfig(cfg);
  if (!(await ollamaErreichbar(cfg))) {
    const p = programm(cfg);
    if (!p) return { ok: false, text: 'Ollama ist nicht installiert (erwartet unter %LOCALAPPDATA%\\Programs\\Ollama). Schalter steht trotzdem auf AN.' };
    spawn(p.cmd, p.args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    let da = false;
    for (let i = 0; i < 30 && !da; i++) { await new Promise((r) => setTimeout(r, 1000)); da = await ollamaErreichbar(cfg); }
    if (!da) return { ok: false, text: 'Ollama wurde gestartet, antwortet aber nach 30 s noch nicht. Die Aufsicht versucht es weiter.' };
  }
  void ollamaWarmup(cfg);                 // Modell im Hintergrund laden (mit freier Grafikkarte wenige Sekunden)
  return { ok: true, text: `Ollama ist AN (${cfg.ai.model}) – die KI-Aufsicht arbeitet wieder.` };
}

export async function ollamaAus(cfg: AppConfig): Promise<{ ok: boolean; text: string }> {
  cfg.ai.enabled = false;
  saveConfig(cfg);
  if (await ollamaErreichbar(cfg)) {
    try {   // Modell sofort entladen
      await fetch(`${base(cfg)}/api/generate`, { method: 'POST', body: JSON.stringify({ model: cfg.ai.model, keep_alive: 0 }), signal: AbortSignal.timeout(5000) });
    } catch { /* egal */ }
  }
  if (process.platform === 'win32') {
    for (const im of ['ollama app.exe', 'ollama.exe']) spawnSync('taskkill', ['/IM', im, '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  }
  return { ok: true, text: 'Ollama ist AUS – Modell entladen, Programm beendet. Der normale Watchdog (Heartbeat, Hänger, Neustarts) läuft weiter.' };
}
