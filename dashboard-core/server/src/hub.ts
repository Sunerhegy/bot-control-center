// HUB = zentrale Steuerlogik des Dashboards.
// Desktop (Electron) und Web sind nur zwei Frontends auf diesem einen Hub.
// Kennt kein Spiel – alles kommt aus dem Vault (Manifest, Schema, Daten).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';
import { checkBotCompat, PROTOCOL_VERSION } from '../../../shared/src/compat';
import { checkConfig, CONFIG_DIR, loadConfig, vaultRoot } from '../../../shared/src/config';
import { isAlive, killPid, launchBot } from '../../../shared/src/launcher';
import { localDate } from '../../../shared/src/logformat';
import { msg, parseMsg, type CommandPayload, type Envelope, type HelloPayload, type ScreenshotPayload } from '../../../shared/src/protocol';
import type {
  AppConfig, BotState, CompatIssue, GameActionStatus, GameSummary, LogEntry, Manifest, SettingsFile, WatchdogAlert,
} from '../../../shared/src/types';
import { defaultsFromSchema, deepMerge } from '../../../shared/src/values';
import { Vault } from '../../../shared/src/vault';
import { SetupManager } from './setup';
import { Updates } from './updates';
import { VaultWatcher } from './watcher';
import { WatchdogLink } from './watchdog-link';

const key = (g: string, a: string) => `${g}/${a}`;
const LOG_BUFFER = 400;

interface BotConn { ws: WebSocket; hello: HelloPayload; compat: CompatIssue[] }

export class Hub {
  cfg: AppConfig;
  vault: Vault;
  readonly ui = new Set<WebSocket>();
  readonly bots = new Map<string, BotConn>();
  readonly live = new Map<string, BotState>();
  readonly logs = new Map<string, LogEntry[]>();
  readonly screens = new Map<string, ScreenshotPayload & { ts: string }>();
  readonly pendingStops = new Map<string, NodeJS.Timeout>();
  watcher: VaultWatcher | null = null;
  watchdog: WatchdogLink;
  readonly setup: SetupManager = new SetupManager(this);
  readonly updates: Updates = new Updates(this);
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(public readonly repoRoot: string) {
    this.cfg = loadConfig();
    this.vault = new Vault(vaultRoot(this.cfg));
    this.watchdog = new WatchdogLink(this);
  }

  start(): void {
    this.reloadVault();
    this.watchdog.start();
    this.sweepTimer = setInterval(() => this.sweepDeadProcesses(), 15000);
  }

  stop(): void {
    this.watcher?.close();
    this.watchdog.stop();
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const ws of [...this.ui, ...[...this.bots.values()].map((b) => b.ws)]) ws.terminate();
  }

  /** Nach Config-Änderung oder Vault-Init: Vault neu binden und Watcher neu starten. */
  reloadVault(): void {
    this.cfg = loadConfig();
    this.vault = new Vault(vaultRoot(this.cfg));
    this.watcher?.close();
    this.live.clear();
    if (this.vault.exists()) {
      for (const g of this.vault.listGames()) {
        for (const a of this.vault.listAccounts(g)) {
          const s = this.vault.readState(g, a.id);
          if (s) this.live.set(key(g, a.id), s);
        }
      }
      this.watcher = new VaultWatcher(this);
      this.watcher.start();
    }
    this.sweepDeadProcesses();
  }

  // ================================================================ Broadcast an UI
  broadcast(e: Envelope): void {
    const raw = JSON.stringify(e);
    for (const ws of this.ui) if (ws.readyState === WebSocket.OPEN) ws.send(raw);
  }

  hubStatus() {
    return {
      watchdog_connected: this.watchdog.connected,
      watchdog_status: this.watchdog.status,
      bots_connected: [...this.bots.keys()],
    };
  }

  // ================================================================ Übersichten
  gameSummaries(): GameSummary[] {
    const cases = this.vault.exists() ? this.vault.listCases().filter((c) => c.status === 'open') : [];
    return this.vault.listGames().map((g) => {
      const issues: CompatIssue[] = [];
      const m = this.vault.readManifest(g, issues);
      const accounts = this.vault.listAccounts(g, issues);
      if (m) checkBotCompat(m, `${g}/manifest.yaml`, issues);
      const states = accounts.map((a) => this.stateOf(g, a.id));
      const alerts = this.watchdog.alerts.filter((x) => x.game === g && x.level >= 3 && !x.acknowledged);
      return {
        id: g,
        name: m?.name ?? g,
        icon: m?.icon && !isFileRef(m.icon) ? m.icon : undefined,
        icon_url: m?.icon && isFileRef(m.icon) ? `/api/games/${encodeURIComponent(g)}/icon` : undefined,
        color: m?.color,
        description: m?.description,
        accounts: accounts.length,
        running: states.filter((s) => s && ['running', 'starting', 'waiting', 'paused', 'question'].includes(s.status)).length,
        errors: states.filter((s) => s?.status === 'error').length + alerts.length,
        open_cases: cases.filter((c) => c.game === g).length,
        compat: issues,
        setup: this.setup.summary(g, m),
      };
    });
  }

  gameDetail(g: string) {
    const issues: CompatIssue[] = [];
    const manifest = this.vault.readManifest(g, issues);
    if (!manifest) return null;
    checkBotCompat(manifest, `${g}/manifest.yaml`, issues);
    const schema = this.vault.readSettingsSchema(g, manifest, issues);
    const data = this.vault.readAllData(g, manifest, issues);
    const presets: Record<string, unknown> = {};
    for (const p of manifest.presets ?? []) presets[p] = this.vault.readPreset(g, p, issues);
    const accounts = this.vault.listAccounts(g, issues).map((a) => ({
      meta: a,
      state: this.stateOf(g, a.id),
      connected: this.bots.has(key(g, a.id)),
      compat: this.bots.get(key(g, a.id))?.compat ?? [],
    }));
    const icon_url = manifest.icon && isFileRef(manifest.icon) ? `/api/games/${encodeURIComponent(g)}/icon` : undefined;
    return { manifest, icon_url, schema, data, presets, accounts, issues, setup: this.setup.summary(g, manifest) };
  }

  accountDetail(g: string, a: string) {
    const issues: CompatIssue[] = [];
    const manifest = this.vault.readManifest(g, issues);
    const meta = this.vault.readAccount(g, a, issues);
    if (!manifest || !meta) return null;
    const schema = this.vault.readSettingsSchema(g, manifest, issues);
    const defaults = schema ? defaultsFromSchema(schema) : {};
    const file = this.vault.readSettings(g, a, issues);
    const preset = (manifest.presets ?? []).length ? this.vault.readPreset(g, manifest.presets![0], issues) : null;
    // ohne eigene Datei startet Custom mit den Werten des Just-Play-Presets
    const values = deepMerge(deepMerge(defaults, file ? {} : preset?.values ?? {}), file?.values ?? {});
    return {
      meta,
      settings: {
        exists: !!file,
        active_profile: file?.active_profile ?? (preset ? preset.name : 'custom'),
        updated_at: file?.updated_at ?? null,
        values,
        mode_loop: file?.mode_loop ?? preset?.mode_loop ?? (schema?.defaults as Record<string, unknown> | undefined)?.mode_loop ?? null,
      },
      state: this.stateOf(g, a),
      connected: this.bots.has(key(g, a)),
      compat: [...issues, ...(this.bots.get(key(g, a))?.compat ?? [])],
    };
  }

  stateOf(g: string, a: string): BotState | null {
    return this.live.get(key(g, a)) ?? this.vault.readState(g, a);
  }

  // ================================================================ Settings / Presets schreiben
  saveSettings(g: string, a: string, body: { values: Record<string, unknown>; mode_loop?: SettingsFile['mode_loop']; active_profile?: string }): SettingsFile {
    const prev = this.vault.readSettings(g, a);
    const file: SettingsFile = {
      schema_version: 1,
      game: g,
      account: a,
      active_profile: body.active_profile ?? prev?.active_profile ?? 'custom',
      updated_at: new Date().toISOString(),
      updated_by: 'dashboard',
      values: body.values ?? prev?.values ?? {},
      ...(body.mode_loop !== undefined ? { mode_loop: body.mode_loop } : prev?.mode_loop ? { mode_loop: prev.mode_loop } : {}),
    };
    this.vault.writeSettings(g, a, file);
    this.sendToBot(g, a, msg('command', { action: 'reload_settings', requested_by: 'user' } satisfies CommandPayload));
    return file;
  }

  savePreset(g: string, name: string, body: { values?: Record<string, unknown>; mode_loop?: unknown }) {
    const p = this.vault.readPreset(g, name);
    if (!p) throw new HttpError(404, 'Preset nicht gefunden');
    if (body.values) p.values = body.values;
    if (body.mode_loop) p.mode_loop = body.mode_loop as typeof p.mode_loop;
    this.vault.writePreset(g, name, p);
    return p;
  }

  // ================================================================ Befehle
  async command(g: string, a: string, c: CommandPayload): Promise<{ ok: boolean; message: string }> {
    const m = this.vault.readManifest(g);
    if (!m) throw new HttpError(404, `Spiel ${g} unbekannt`);
    if (!this.vault.readAccount(g, a)) throw new HttpError(404, `Account ${a} unbekannt`);
    const k = key(g, a);
    const conn = this.bots.get(k);
    const state = this.stateOf(g, a);
    const by = c.requested_by ?? 'user';

    switch (c.action) {
      case 'start': {
        if (!this.setup.isComplete(g, m)) throw new HttpError(409, 'Einrichtung noch nicht abgeschlossen – bitte zuerst den Einrichtungs-Assistenten durchlaufen');
        // ohne Angabe: zuletzt aktives Profil, sonst erstes Preset (Just Play), sonst custom
        const profile = c.profile ?? this.vault.readSettings(g, a)?.active_profile ?? m.presets?.[0] ?? 'custom';
        this.setActiveProfile(g, a, profile);
        if (conn) { this.sendToBot(g, a, msg('command', { ...c, profile, requested_by: by })); return { ok: true, message: 'Startbefehl an Bot gesendet' }; }
        if (state?.pid && isAlive(state.pid)) return { ok: false, message: 'Bot-Prozess läuft bereits, ist aber nicht verbunden' };
        return this.launch(g, a, m, profile);
      }
      case 'stop': {
        if (conn) {
          this.sendToBot(g, a, msg('command', { ...c, requested_by: by }));
          // falls der Bot nicht reagiert: nach 8 s hart beenden
          clearTimeout(this.pendingStops.get(k));
          this.pendingStops.set(k, setTimeout(() => {
            const s = this.stateOf(g, a);
            if (s?.pid && isAlive(s.pid) && s.status !== 'stopped') {
              killPid(s.pid);
              this.patchState(g, a, { status: 'stopped', activity: 'Vom Dashboard hart beendet (keine Reaktion)', pid: null, loop_node_id: null });
            }
          }, 8000));
          return { ok: true, message: 'Stoppbefehl gesendet' };
        }
        const killed = killPid(state?.pid);
        this.patchState(g, a, { status: 'stopped', activity: killed ? 'Vom Dashboard beendet' : 'Gestoppt', pid: null, loop_node_id: null });
        return { ok: true, message: killed ? 'Prozess beendet' : 'War nicht aktiv' };
      }
      case 'restart': {
        const profile = c.profile ?? state?.profile ?? 'custom';
        if (c.profile) this.setActiveProfile(g, a, c.profile);   // Wechsel per Startknopf: gilt auch für den nächsten Start
        if (conn) conn.ws.close();
        killPid(state?.pid);
        this.patchState(g, a, { status: 'starting', activity: by === 'watchdog' ? 'Neustart durch Watchdog' : 'Neustart', pid: null });
        await new Promise((r) => setTimeout(r, 1500));
        return this.launch(g, a, m, profile);
      }
      default: {
        if (!conn) return { ok: false, message: 'Bot ist nicht verbunden' };
        this.sendToBot(g, a, msg('command', { ...c, requested_by: by }));
        return { ok: true, message: `Befehl ${c.action} gesendet` };
      }
    }
  }

  // ================================================================ Spiel-Aktionen (manifest.game_actions)
  private actionsFile() { return path.join(CONFIG_DIR, 'aktionen.json'); }

  private readActions(): Record<string, { pid: number; started_at: string; logFile: string; offset: number }> {
    try { return JSON.parse(fs.readFileSync(this.actionsFile(), 'utf8')); } catch { return {}; }
  }

  private writeActions(d: Record<string, unknown>) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(this.actionsFile(), JSON.stringify(d, null, 2));
  }

  // Windows vergibt PIDs neu. Eine alte Spiel-Aktion galt Tage spaeter noch als
  // "laeuft", weil 13080 inzwischen ein fremder Dienst war -> Start blockiert, Abbrechen haette den fremden
  // Prozess beendet. Eine Aktion lebt nur, wenn die PID noch zum gestarteten Programm gehoert.
  private actionAlive(pid: number | undefined, command: string | undefined): boolean {
    if (!pid || !isAlive(pid)) return false;
    if (process.platform !== 'win32' || !command) return true;
    try {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8', timeout: 3000 });
      const name = /^"([^"]+)"/m.exec(out)?.[1]?.toLowerCase();
      return !name || name === path.basename(command).toLowerCase();
    } catch {
      return true;
    }
  }

  gameActions(g: string): GameActionStatus[] {
    const m = this.vault.readManifest(g);
    const runs = this.readActions();
    return (m?.game_actions ?? []).map((a) => {
      const r = runs[`${g}/${a.id}`];
      let log: string[] = [];
      if (r?.logFile) {
        try {
          const buf = fs.readFileSync(r.logFile);
          log = buf.subarray(Math.min(r.offset ?? 0, buf.length)).toString('utf8').split(/\r?\n/).filter(Boolean).slice(-15);
        } catch { /* noch keine Ausgabe */ }
      }
      return {
        id: a.id, label: a.label, icon: a.icon, description: a.description, confirm: a.confirm,
        running: !!r && this.actionAlive(r.pid, m?.bot?.launch?.command), pid: r?.pid ?? null, started_at: r?.started_at ?? null, log,
      };
    });
  }

  runGameAction(g: string, id: string): { ok: boolean; message: string } {
    const m = this.vault.readManifest(g);
    const a = m?.game_actions?.find((x) => x.id === id);
    if (!m || !a) throw new HttpError(404, `Aktion ${id} unbekannt`);
    if (!m.bot?.launch) return { ok: false, message: 'Manifest hat keinen bot.launch-Eintrag' };
    const runs = this.readActions();
    const k = `${g}/${id}`;
    if (runs[k] && this.actionAlive(runs[k].pid, m.bot.launch.command)) return { ok: false, message: `${a.label} läuft bereits` };
    const account = `_aktion-${id}`;
    const logFile = path.join(CONFIG_DIR, 'logs', `bot-${g}-${account}.log`);
    let offset = 0;
    try { offset = fs.statSync(logFile).size; } catch { /* neu */ }
    const { pid } = launchBot({ ...m.bot.launch, args: a.args }, this.cfg, { game: g, account, profile: 'custom', vault: this.vault.root });
    runs[k] = { pid, started_at: new Date().toISOString(), logFile, offset };
    this.writeActions(runs);
    return { ok: true, message: `${a.label} gestartet (PID ${pid})` };
  }

  cancelGameAction(g: string, id: string): { ok: boolean; message: string } {
    const r = this.readActions()[`${g}/${id}`];
    const cmd = this.vault.readManifest(g)?.bot?.launch?.command;
    const killed = this.actionAlive(r?.pid, cmd) && killPid(r?.pid);
    return { ok: true, message: killed ? 'Aktion abgebrochen' : 'Aktion lief nicht' };
  }

  private launch(g: string, a: string, m: Manifest, profile: string) {
    if (!m.bot?.launch) return { ok: false, message: 'Manifest hat keinen bot.launch-Eintrag' };
    try {
      const { pid } = launchBot(m.bot.launch, this.cfg, { game: g, account: a, profile, vault: this.vault.root });
      this.patchState(g, a, { status: 'starting', activity: 'Bot wird gestartet …', pid, profile, started_at: new Date().toISOString(), last_error: null, question: null });
      return { ok: true, message: `Bot gestartet (PID ${pid})` };
    } catch (e) {
      this.patchState(g, a, { status: 'error', activity: 'Start fehlgeschlagen', last_error: { at: new Date().toISOString(), message: (e as Error).message } });
      return { ok: false, message: (e as Error).message };
    }
  }

  private setActiveProfile(g: string, a: string, profile: string) {
    const prev = this.vault.readSettings(g, a);
    if (prev?.active_profile === profile) return;
    const acc = this.accountDetail(g, a);
    this.saveSettings(g, a, { values: prev?.values ?? acc?.settings.values ?? {}, active_profile: profile });
  }

  answerQuestion(g: string, a: string, questionId: string, answer: string, caseId?: string) {
    this.sendToBot(g, a, msg('answer', { question_id: questionId, answer, answered_by: 'user' }));
    this.watchdog.send(msg('answer', { question_id: questionId, answer, answered_by: 'user', game: g, account: a, case_id: caseId }));
    this.patchState(g, a, { question: null });
  }

  sendToBot(g: string, a: string, e: Envelope): boolean {
    const c = this.bots.get(key(g, a));
    if (!c || c.ws.readyState !== WebSocket.OPEN) return false;
    c.ws.send(JSON.stringify(e));
    return true;
  }

  // ================================================================ State & Logs
  patchState(g: string, a: string, patch: Partial<BotState>, fromBot = false): BotState {
    const k = key(g, a);
    const prev = this.stateOf(g, a);
    const next: BotState = {
      schema_version: 1, game: g, account: a, status: 'unknown',
      ...(prev ?? {}), ...patch,
      updated_at: new Date().toISOString(),
    } as BotState;
    if (fromBot) next.heartbeat_at = next.updated_at;
    this.live.set(k, next);
    this.watcher?.expectWrite(this.vault.statePath(g, a));
    this.vault.writeState(g, a, next);
    this.broadcast(msg('state_update', next, { source: { kind: 'hub', game: g, account: a } }));
    return next;
  }

  /** State-Datei wurde von außen (Bot ohne WS) geändert. */
  onExternalState(g: string, a: string): void {
    const s = this.vault.readState(g, a);
    if (!s) return;
    this.live.set(key(g, a), s);
    this.broadcast(msg('state_update', s, { source: { kind: 'bot', game: g, account: a } }));
  }

  pushLog(g: string, a: string, e: LogEntry, writeFile: boolean): void {
    const k = key(g, a);
    const buf = this.logs.get(k) ?? [];
    buf.push(e);
    if (buf.length > LOG_BUFFER) buf.splice(0, buf.length - LOG_BUFFER);
    this.logs.set(k, buf);
    if (writeFile) {
      this.vault.appendLog(g, a, e);
      this.watcher?.syncLogOffset(this.vault.logPath(g, a, localDate(new Date(e.ts))));
    }
    this.broadcast(msg('log_event', { ...e, game: g, account: a }));
  }

  liveLog(g: string, a: string): LogEntry[] {
    const buf = this.logs.get(key(g, a));
    if (buf?.length) return buf;
    const tail = this.vault.tailLog(g, a, 150);
    this.logs.set(key(g, a), tail);
    return tail;
  }

  /** Prozesse, die als laufend markiert sind, aber nicht mehr existieren -> gestoppt. */
  /** Letztes Live-Bild (data-URL) als Datei in {game}/logs/screenshots sichern – für Fehler-/Watchdog-Fälle. */
  private persistScreen(g: string, a: string, tag: string): string | undefined {
    const m = /^data:image\/([\w+.-]+);base64,(.+)$/.exec(this.screens.get(key(g, a))?.data_url ?? '');
    if (!m) return this.screens.get(key(g, a))?.path;
    try {
      return this.vault.saveScreenshot(g, a, Buffer.from(m[2], 'base64'), m[1] === 'svg+xml' ? 'svg' : m[1], tag);
    } catch {
      return undefined;
    }
  }

  private sweepDeadProcesses(): void {
    for (const [k, s] of this.live) {
      if (this.bots.has(k)) continue;
      if (['running', 'starting', 'waiting', 'paused', 'question'].includes(s.status) && s.pid && !isAlive(s.pid)) {
        // nicht vom User gestoppt -> abgestürzt; Watchdog bleibt dran (heartbeat_lost -> Neustart)
        const at = new Date().toISOString();
        this.patchState(s.game, s.account, { status: 'error', activity: 'Prozess unerwartet beendet', pid: null, last_error: { at, message: 'Bot-Prozess unerwartet beendet (Absturz?)' } });
      }
    }
  }

  // ================================================================ Bot-Verbindungen
  attachBot(ws: WebSocket): void {
    let conn: BotConn | null = null;
    let k = '';
    ws.on('message', (raw) => {
      const e = parseMsg(raw);
      if (!e) return;
      const p = e.payload as Record<string, unknown>;
      if (e.type === 'hello') {
        const hello = p as unknown as HelloPayload;
        if (!hello.game || !hello.account) { ws.close(1008, 'game/account fehlt'); return; }
        k = key(hello.game, hello.account);
        const compat: CompatIssue[] = [];
        const m = this.vault.readManifest(hello.game, compat);
        if (m) checkBotCompat(m, `${hello.game}/bot`, compat, hello);
        this.bots.get(k)?.ws.close(4000, 'ersetzt durch neue Verbindung');
        conn = { ws, hello, compat };
        this.bots.set(k, conn);
        ws.send(JSON.stringify(msg('welcome', { protocol_version: PROTOCOL_VERSION, compat })));
        this.broadcast(msg('bot_connection', { game: hello.game, account: hello.account, connected: true, compat }));
        return;
      }
      if (!conn) return;
      const g = conn.hello.game!, a = conn.hello.account!;
      switch (e.type) {
        case 'state_update': {
          const { game: _g, account: _a, ...rest } = p;
          this.patchState(g, a, rest as Partial<BotState>, true);
          if (rest.status === 'stopped') clearTimeout(this.pendingStops.get(k));
          break;
        }
        case 'log_event':
          this.pushLog(g, a, { ts: e.ts, level: 'info', message: '', ...(p as object) } as LogEntry, true);
          break;
        case 'error': {
          // Beweisbild sichern: eigenes vom Bot, sonst das letzte Live-Bild
          const shot = (p.screenshot as string | undefined) ?? this.persistScreen(g, a, 'error');
          this.patchState(g, a, { last_error: { at: e.ts, message: String(p.message), screenshot: shot }, ...(shot ? { screenshot: shot } : {}) }, true);
          this.pushLog(g, a, { ts: e.ts, level: 'error', action: 'error', message: String(p.message) }, true);
          break;
        }
        case 'question': {
          const shot = (p.screenshot as string | undefined) ?? this.persistScreen(g, a, 'question');
          this.patchState(g, a, { status: 'question', question: { id: String(p.id), text: String(p.text), options: p.options as string[] | undefined }, ...(shot ? { screenshot: shot } : {}) }, true);
          break;
        }
        case 'screenshot':
          this.screens.set(k, { ...(p as unknown as ScreenshotPayload), ts: e.ts });
          this.broadcast(msg('screenshot', { ...p, game: g, account: a }));
          break;
      }
    });
    ws.on('close', () => {
      if (conn && this.bots.get(k)?.ws === ws) {
        this.bots.delete(k);
        this.broadcast(msg('bot_connection', { game: conn.hello.game, account: conn.hello.account, connected: false }));
      }
    });
    ws.on('error', () => { /* close folgt */ });
  }

  attachUi(ws: WebSocket): void {
    this.ui.add(ws);
    ws.send(JSON.stringify(msg('hub_status', this.hubStatus())));
    ws.on('close', () => this.ui.delete(ws));
    ws.on('error', () => this.ui.delete(ws));
  }

  configChecks() { return checkConfig(this.cfg); }

  alerts(): WatchdogAlert[] { return this.watchdog.alerts; }
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function isFileRef(icon: string): boolean {
  return /\.(svg|png|jpe?g|webp|gif|ico)$/i.test(icon);
}

export function createWsServers(hub: Hub) {
  const botWss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const uiWss = new WebSocketServer({ noServer: true });
  botWss.on('connection', (ws) => hub.attachBot(ws));
  uiWss.on('connection', (ws) => hub.attachUi(ws));
  return { botWss, uiWss };
}

export function readIcon(hub: Hub, g: string): { file: string } | null {
  const m = hub.vault.readManifest(g);
  if (!m?.icon || !isFileRef(m.icon)) return null;
  const file = hub.vault.resolveInside(path.join(g, m.icon));
  return file && fs.existsSync(file) ? { file } : null;
}
