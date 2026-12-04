// Verbindung Hub -> Watchdog-Service (Client). Startet den Watchdog bei Bedarf (config.watchdog.autostart).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { CONFIG_DIR } from '../../../shared/src/config';
import { msg, parseMsg, type Envelope, type WatchdogActionPayload, type WatchdogStatusPayload } from '../../../shared/src/protocol';
import type { WatchdogAlert } from '../../../shared/src/types';
import type { Hub } from './hub';

export class WatchdogLink {
  ws: WebSocket | null = null;
  connected = false;
  status: WatchdogStatusPayload | null = null;
  alerts: WatchdogAlert[] = [];
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private spawnTried = false;
  private failures = 0;

  constructor(private hub: Hub) {}

  start(): void { this.stopped = false; this.connect(); }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }

  send(e: Envelope): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(e));
  }

  private connect(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.hub.cfg.watchdog_url);
    this.ws = ws;
    ws.on('open', () => {
      this.connected = true;
      this.failures = 0;
      this.alerts = [];   // Watchdog spielt seine letzten Meldungen erneut ab
      ws.send(JSON.stringify(msg('hello', { role: 'hub', protocol_version: 1 })));
      this.hub.broadcast(msg('hub_status', this.hub.hubStatus()));
    });
    ws.on('message', (raw) => this.onMessage(raw));
    ws.on('close', () => {
      const was = this.connected;
      this.connected = false;
      if (was) this.hub.broadcast(msg('hub_status', this.hub.hubStatus()));
      this.failures++;
      if (this.failures >= 2) this.maybeSpawn();
      this.timer = setTimeout(() => this.connect(), 3000);
    });
    ws.on('error', () => { /* close folgt */ });
  }

  private onMessage(raw: WebSocket.RawData): void {
    const e = parseMsg(raw);
    if (!e) return;
    switch (e.type) {
      case 'watchdog_alert': {
        const a = e.payload as WatchdogAlert;
        this.alerts.unshift(a);
        this.alerts = this.alerts.slice(0, 300);
        this.hub.broadcast(e);
        break;
      }
      case 'watchdog_action': {
        const p = e.payload as WatchdogActionPayload;
        const action = p.action === 'restart_bot' ? 'restart' : p.action === 'stop_bot' ? 'stop' : 'start';
        void this.hub.command(p.game, p.account, { action, reason: p.reason, requested_by: 'watchdog' })
          .catch((err) => console.error('[watchdog-link] Aktion fehlgeschlagen', err));
        break;
      }
      case 'watchdog_status':
        this.status = e.payload as WatchdogStatusPayload;
        this.hub.broadcast(e);
        break;
      default:
        this.hub.broadcast(e);   // watchdog_question, case_resolved, …
    }
  }

  ack(alertId: string): void {
    const a = this.alerts.find((x) => x.id === alertId);
    if (a) a.acknowledged = true;
    this.send(msg('watchdog_ack', { alert_id: alertId }));
  }

  /** Watchdog als eigenständigen, losgelösten Prozess starten (läuft weiter, wenn das Dashboard schließt). */
  private maybeSpawn(): void {
    const cfg = this.hub.cfg;
    if (this.spawnTried || !cfg.watchdog.autostart) return;
    this.spawnTried = true;
    const url = new URL(cfg.watchdog_url);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return;
    const script = path.join(this.hub.repoRoot, 'dist', 'watchdog.cjs');
    const cmd = cfg.watchdog.command ?? process.execPath;
    const args = cfg.watchdog.args ?? [script];
    if (!cfg.watchdog.command && !fs.existsSync(script)) return;
    fs.mkdirSync(path.join(CONFIG_DIR, 'logs'), { recursive: true });
    const out = fs.openSync(path.join(CONFIG_DIR, 'logs', 'watchdog.log'), 'a');
    const env = { ...process.env, ...(process.versions.electron && !cfg.watchdog.command ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };
    const child = spawn(cmd, args, { detached: true, stdio: ['ignore', out, out], windowsHide: true, env });
    child.unref();
    fs.closeSync(out);
    console.log(`[watchdog-link] Watchdog gestartet (PID ${child.pid})`);
  }
}
