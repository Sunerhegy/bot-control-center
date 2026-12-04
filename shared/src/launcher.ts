// Startet Bot-Prozesse anhand von manifest.bot.launch (datengetrieben, kein Spielwissen).
// Platzhalter: {node} {bots_path} {game} {account} {vault} {profile} {config}
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, CONFIG_FILE } from './config';
import type { AppConfig, LaunchSpec } from './types';

export interface LaunchVars { game: string; account: string; profile: string; vault: string }

function nodeExe(): { cmd: string; env: Record<string, string> } {
  // In Electron ist process.execPath die Electron-EXE -> als Node betreiben.
  if (process.versions.electron) return { cmd: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
  return { cmd: process.execPath, env: {} };
}

export function fill(s: string, cfg: AppConfig, v: LaunchVars): string {
  return s
    .replace(/\{node\}/g, nodeExe().cmd)
    .replace(/\{bots_path\}/g, cfg.bots_path)
    .replace(/\{game\}/g, v.game)
    .replace(/\{account\}/g, v.account)
    .replace(/\{profile\}/g, v.profile)
    .replace(/\{vault\}/g, v.vault)
    .replace(/\{config\}/g, CONFIG_FILE);
}

/** Startet den Bot losgelöst (läuft weiter, auch wenn das Dashboard geschlossen wird). */
export function launchBot(spec: LaunchSpec, cfg: AppConfig, v: LaunchVars): { pid: number; logFile: string } {
  const cmd = fill(spec.command, cfg, v);
  const args = (spec.args ?? []).map((a) => fill(a, cfg, v));
  const cwd = spec.cwd ? fill(spec.cwd, cfg, v) : path.join(cfg.bots_path, v.game);
  const logDir = path.join(CONFIG_DIR, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `bot-${v.game}-${v.account}.log`);
  const out = fs.openSync(logFile, 'a');
  const env: Record<string, string> = { ...process.env as Record<string, string>, ...(spec.command.includes('{node}') ? nodeExe().env : {}) };
  for (const [k, val] of Object.entries(spec.env ?? {})) env[k] = fill(val, cfg, v);
  env.DASHBOARD_GAME = v.game;
  env.DASHBOARD_ACCOUNT = v.account;
  env.DASHBOARD_PROFILE = v.profile;
  env.DASHBOARD_CONFIG = CONFIG_FILE;
  const child = spawn(cmd, args, { cwd: fs.existsSync(cwd) ? cwd : undefined, env, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  child.unref();
  fs.closeSync(out);
  if (!child.pid) throw new Error(`Bot konnte nicht gestartet werden: ${cmd}`);
  return { pid: child.pid, logFile };
}

export function isAlive(pid?: number | null): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

export function killPid(pid?: number | null): boolean {
  if (!pid || !isAlive(pid)) return false;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      process.kill(-pid, 'SIGTERM');
    }
    return true;
  } catch {
    return false;
  }
}
