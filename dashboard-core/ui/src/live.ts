// Live-Store: eine WebSocket-Verbindung zum Hub (/ws/ui), alle Live-Daten zentral.
import { useEffect, useSyncExternalStore } from 'react';
import type { BotState, LogEntry, WatchdogAlert } from '@shared/types';
import type { Envelope, VaultChangedPayload } from '@shared/protocol';

type Listener = () => void;
export const k = (g: string, a: string) => `${g}/${a}`;

class LiveStore {
  states = new Map<string, BotState>();
  connected = new Map<string, boolean>();
  screens = new Map<string, { data_url?: string; path?: string; ts: string }>();
  logs = new Map<string, LogEntry[]>();
  alerts: WatchdogAlert[] = [];
  hub = { watchdog_connected: false, bots_connected: [] as string[] };
  wsOpen = false;
  vaultTick = 0;
  lastVault: VaultChangedPayload | null = null;
  version = 0;
  notifyFromLevel = 3;
  sound = true;
  private listeners = new Set<Listener>();
  private eventListeners = new Set<(e: Envelope) => void>();
  private ws: WebSocket | null = null;

  subscribe = (l: Listener) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  onEvent(fn: (e: Envelope) => void) { this.eventListeners.add(fn); return () => { this.eventListeners.delete(fn); }; }
  private emit() { this.version++; for (const l of this.listeners) l(); }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/ui`);
    this.ws = ws;
    ws.onopen = () => { this.wsOpen = true; this.emit(); };
    ws.onclose = () => { this.wsOpen = false; this.emit(); setTimeout(() => this.connect(), 2000); };
    ws.onmessage = (ev) => {
      try { this.handle(JSON.parse(ev.data)); } catch { /* ignorieren */ }
    };
  }

  seedState(s: BotState | null | undefined) {
    if (!s) return;
    const prev = this.states.get(k(s.game, s.account));
    if (!prev || prev.updated_at <= s.updated_at) this.states.set(k(s.game, s.account), s);
  }

  seedLogs(g: string, a: string, logs: LogEntry[]) { this.logs.set(k(g, a), logs.slice(-500)); this.emit(); }

  seedAlerts(alerts: WatchdogAlert[]) { this.alerts = alerts; this.emit(); }

  private handle(e: Envelope) {
    const p = e.payload as Record<string, unknown>;
    switch (e.type) {
      case 'state_update': {
        const s = p as unknown as BotState;
        this.states.set(k(s.game, s.account), s);
        break;
      }
      case 'log_event': {
        const key = k(String(p.game), String(p.account));
        const arr = [...(this.logs.get(key) ?? []), p as unknown as LogEntry];
        this.logs.set(key, arr.slice(-500));
        break;
      }
      case 'screenshot':
        this.screens.set(k(String(p.game), String(p.account)), { data_url: p.data_url as string, path: p.path as string, ts: e.ts });
        break;
      case 'bot_connection':
        this.connected.set(k(String(p.game), String(p.account)), Boolean(p.connected));
        break;
      case 'hub_status':
        // Vollständige Liste vom Hub: alles andere ist nicht (mehr) verbunden, z.B. nach Hub-Neustart
        this.hub = p as typeof this.hub;
        for (const key of this.connected.keys()) this.connected.set(key, false);
        for (const key of this.hub.bots_connected) this.connected.set(key, true);
        break;
      case 'watchdog_alert': {
        const a = p as unknown as WatchdogAlert;
        if (!this.alerts.some((x) => x.id === a.id)) {
          this.alerts = [a, ...this.alerts].slice(0, 300);
          if (a.level >= this.notifyFromLevel && Date.now() - new Date(a.ts).getTime() < 60_000) notifyAlert(a, this.sound);
        }
        break;
      }
      case 'vault_changed':
        this.vaultTick++;
        this.lastVault = p as unknown as VaultChangedPayload;
        break;
    }
    for (const fn of this.eventListeners) fn(e);
    this.emit();
  }
}

export const live = new LiveStore();

/** Re-rendert bei jeder Live-Änderung und liefert einen abgeleiteten Wert. */
export function useLive<T>(sel: (s: LiveStore) => T): T {
  useSyncExternalStore(live.subscribe, () => live.version);
  return sel(live);
}

/** Lädt Daten neu, sobald sich der Vault ändert (optional gefiltert nach Spiel). */
export function useVaultReload(fn: () => void, game?: string) {
  useEffect(() => live.onEvent((e) => {
    if (e.type !== 'vault_changed') return;
    const p = e.payload as VaultChangedPayload;
    if (!game || !p.games.length || p.games.includes(game) || p.kinds.includes('init') || p.kinds.includes('config')) fn();
  }), [fn, game]);
}

// ------------------------------------------------------------------ Push + Ton (L3/L4)
let audio: AudioContext | null = null;
function beep(level: number) {
  try {
    audio ??= new AudioContext();
    const tones = level >= 4 ? [880, 660, 880, 660] : [740, 988];
    tones.forEach((f, i) => {
      const o = audio!.createOscillator(), g = audio!.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, audio!.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.25, audio!.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audio!.currentTime + i * 0.18 + 0.16);
      o.connect(g).connect(audio!.destination);
      o.start(audio!.currentTime + i * 0.18); o.stop(audio!.currentTime + i * 0.18 + 0.17);
    });
  } catch { /* kein Audio */ }
}

function notifyAlert(a: WatchdogAlert, sound: boolean) {
  if (sound) beep(a.level);
  try {
    if (!('Notification' in window)) return;
    const show = () => new Notification(`L${a.level} · ${a.title}`, { body: `${a.game ? `${a.game}/${a.account}: ` : ''}${a.message}`, tag: a.id });
    if (Notification.permission === 'granted') show();
    else if (Notification.permission !== 'denied') void Notification.requestPermission().then((p) => { if (p === 'granted') show(); });
  } catch { /* egal */ }
}
