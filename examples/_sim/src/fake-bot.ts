// SIMULATOR-BOT (Dummy) – spielt NICHT wirklich, berührt keinen Emulator.
// Generisch: läuft für jedes Spiel nur anhand von Manifest + Settings/Preset + mode_loop aus dem Vault.
// Zeigt, wie ein echter Bot das Protokoll spricht (siehe docs/BOT-ANBINDUNG.md).
//
//   node examples/_sim/dist/fake-bot.cjs --game demo-game --account demo-1 --profile just_play [--chaos 0..3]
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import WebSocket from 'ws';
import { loadConfig, vaultRoot } from '../../../shared/src/config';
import { msg, parseMsg, type CommandPayload, type Envelope } from '../../../shared/src/protocol';
import type { BotState, LogEntry, ModeLoop, LoopNode } from '../../../shared/src/types';
import { defaultsFromSchema, deepMerge, getPath } from '../../../shared/src/values';
import { Vault } from '../../../shared/src/vault';

const args = Object.fromEntries(process.argv.slice(2).reduce<[string, string][]>((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
  return acc;
}, []));
const GAME = args.game ?? process.env.DASHBOARD_GAME!;
const ACC = args.account ?? process.env.DASHBOARD_ACCOUNT!;
let profile = args.profile ?? process.env.DASHBOARD_PROFILE ?? 'custom';
const CHAOS = Number(args.chaos ?? 1);          // 0 = nie Störungen, 1 = selten, 3 = oft (Watchdog-Demo)
const cfg = loadConfig();
const vault = new Vault(vaultRoot(cfg));
const manifest = vault.readManifest(GAME);
// Meldungen folgen der UI-Sprache (config ui.language); Namen/Labels über i18n/en.json des Spiels.
const EN = cfg.ui?.language === 'en';
const L = (de: string, en: string): string => (EN ? en : de);
let i18n: Record<string, string> = {};
try { if (EN) i18n = JSON.parse(fs.readFileSync(path.join(vault.gameDir(GAME), 'i18n', 'en.json'), 'utf8')); } catch { /* keine Übersetzung vorhanden */ }
const tr = (s: string): string => i18n[s] ?? s;
if (!manifest || !vault.readAccount(GAME, ACC)) { console.error(`Unbekannt: ${GAME}/${ACC}`); process.exit(2); }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const chance = (p: number) => Math.random() < p * CHAOS;

// ------------------------------------------------------------------ Verbindungen
let hub: WebSocket | null = null;
let wd: WebSocket | null = null;
const hello = () => msg('hello', {
  role: 'bot', game: GAME, account: ACC, bot_version: manifest.bot.version ?? 'sim', protocol_version: 1, pid: process.pid,
  schemas: { settings: [1], state: [1], preset: [1], data: [1] },
}, { source: { kind: 'bot', game: GAME, account: ACC } });

function connectHub(): void {
  const ws = new WebSocket(`ws://127.0.0.1:${cfg.hub.port}/ws/bot`);
  ws.on('open', () => { hub = ws; ws.send(JSON.stringify(hello())); update({}); });
  ws.on('message', (raw) => onMessage(parseMsg(raw)));
  ws.on('close', () => { if (hub === ws) hub = null; setTimeout(connectHub, 3000); });
  ws.on('error', () => { /* close folgt */ });
}
function connectWatchdog(): void {
  const ws = new WebSocket(cfg.watchdog_url);
  ws.on('open', () => { wd = ws; ws.send(JSON.stringify(hello())); });
  ws.on('message', (raw) => onMessage(parseMsg(raw)));
  ws.on('close', () => { if (wd === ws) wd = null; setTimeout(connectWatchdog, 3000); });
  ws.on('error', () => { /* close folgt */ });
}
const send = (ws: WebSocket | null, e: Envelope) => { if (ws?.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(e)); return true; } return false; };

// ------------------------------------------------------------------ State + Log (WS, sonst direkt in die Dateien)
let state: BotState = {
  schema_version: 1, game: GAME, account: ACC, status: 'starting', activity: L('Simulator startet', 'Simulator starting'),
  loop_node_id: null, profile, pid: process.pid, started_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  progress: { matches_played: 0 }, metrics: {}, last_error: null, question: null, bot_version: manifest.bot.version,
};
// Gezaehlte Werte (Runden, Siege, Niederlagen) starten bei 0, damit sie zueinander passen; freie Demo-Werte zufaellig.
for (const m of manifest.status_metrics ?? []) state.metrics![m.key] = /played|matches|rounds|runden|gespielt|win|sieg|loss|niederl/i.test(m.key) ? 0 : Math.round(rnd(0, 30));

function update(patch: Partial<BotState>): void {
  state = { ...state, ...patch, updated_at: new Date().toISOString() };
  if (!send(hub, msg('state_update', state))) vault.writeState(GAME, ACC, state);
}
function log(level: LogEntry['level'], action: string, message: string, mode?: string): void {
  const e: LogEntry = { ts: new Date().toISOString(), level, action, mode, node_id: state.loop_node_id ?? undefined, message };
  if (!send(hub, msg('log_event', { ...e, game: GAME, account: ACC }))) vault.appendLog(GAME, ACC, e);
  console.log(`[${level}] ${action}: ${message}`);
}

// ------------------------------------------------------------------ Settings + Schleife laden
let values: Record<string, unknown> = {};
let loop: ModeLoop | null = null;
function loadSettings(): void {
  const schema = vault.readSettingsSchema(GAME, manifest!);
  const defaults = schema ? defaultsFromSchema(schema) : {};
  const file = vault.readSettings(GAME, ACC);
  const preset = profile !== 'custom' ? vault.readPreset(GAME, profile) : null;
  values = deepMerge(defaults, (preset?.values ?? file?.values ?? {}) as Record<string, unknown>);
  loop = (preset?.mode_loop ?? file?.mode_loop ?? vault.readPreset(GAME, manifest!.presets?.[0] ?? 'just_play')?.mode_loop) ?? null;
  if (!loop) {
    // Fallback: lineare Schleife aus der ersten ordered-list
    const order = Object.values(values).flatMap((v) => (v && typeof v === 'object' ? Object.values(v) : [])).find(Array.isArray) as { id: string; enabled: boolean }[] | undefined;
    const ids = (order ?? []).filter((x) => x?.enabled).map((x) => x.id);
    loop = { start: ids[0] ?? 'idle', nodes: (ids.length ? ids : ['idle']).map((id) => ({ id, label: id, kind: 'mode' as const, mode: id })), edges: ids.map((id, i) => ({ from: id, to: ids[(i + 1) % ids.length] })) };
  }
}

// ------------------------------------------------------------------ Befehle / Antworten
let running = false;
let paused = false;
let hangUntil = 0;
let forceNode: string | null = null;
let answer: { id: string; answer: string } | null = null;
let demo: string | null = null;   // Watchdog-Demo per force_task: _sim_question | _sim_error | _sim_hang

function onMessage(e: Envelope | null): void {
  if (!e) return;
  if (e.type === 'command') {
    const c = e.payload as CommandPayload;
    log('info', 'command', `${L('Befehl', 'Command')}: ${c.action}${c.task ? ` (${c.task})` : ''}${c.requested_by ? ` ${L('von', 'by')} ${c.requested_by}` : ''}`);
    switch (c.action) {
      case 'start': if (c.profile) profile = c.profile; if (!running) void run(); break;
      case 'stop': void shutdown(L('Vom User gestoppt', 'Stopped by the user')); break;
      case 'pause': paused = true; update({ status: 'paused', activity: L('Pausiert', 'Paused') }); break;
      case 'resume': paused = false; update({ status: 'running' }); break;
      case 'force_task':
        if (c.task?.startsWith('_sim_')) { demo = c.task.slice(5); break; }
        forceNode = c.task ?? null; hangUntil = 0; paused = false; break;
      case 'reload_settings': loadSettings(); log('info', 'settings', L('Einstellungen neu geladen', 'Settings reloaded')); break;
      case 'restart': void selfRestart(c.reason ?? ''); break;
    }
  } else if (e.type === 'answer') {
    const p = e.payload as { question_id: string; answer: string; answered_by: string };
    if (state.question?.id === p.question_id) answer = { id: p.question_id, answer: p.answer };
  } else if (e.type === 'db_diff') {
    const p = e.payload as { source: string; missing_in_db: string[] };
    if (p.missing_in_db.length) applyDbDiff(p.source, p.missing_in_db);
  }
}

async function shutdown(reason: string): Promise<void> {
  running = false;
  update({ status: 'stopped', activity: reason, loop_node_id: null, pid: null, question: null });
  log('info', 'stop', reason);
  await sleep(400);
  process.exit(0);
}

async function selfRestart(reason: string): Promise<void> {
  log('warn', 'restart', `${L('Neustart', 'Restart')}: ${reason}`);
  const child = spawn(process.execPath, process.argv.slice(1).map((a) => a), { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
  child.unref();
  update({ status: 'starting', activity: L('Neustart …', 'Restarting …'), pid: child.pid ?? null });
  await sleep(300);
  process.exit(0);
}

// ------------------------------------------------------------------ DB-Abgleich (Spiel vs. Obsidian)
function sessionReport(): void {
  const [source, rel] = Object.entries(manifest!.data_sources ?? {})[0] ?? [];
  if (!source) return;
  const ds = vault.readDataSet(GAME, source, rel);
  if (!ds) return;
  const seen = ds.entries.map((e) => e[ds.id_column]);
  if (chance(0.35)) seen.push('sim_neuer_eintrag');   // simuliert: im Spiel ist etwas Neues aufgetaucht
  log('info', 'db_sync', L(`Session-Start: ${seen.length} Einträge in "${source}" im Spiel gesehen, Abgleich mit Obsidian …`, `Session start: ${seen.length} entries in "${source}" seen in the game, syncing with Obsidian …`));
  send(wd, msg('session_report', { game: GAME, account: ACC, game_version: 'sim-1', seen: { [source]: seen } }));
}

function applyDbDiff(source: string, missing: string[]): void {
  const auto = Object.entries(values).some(([k, v]) => k.includes('db') && v && typeof v === 'object' && (v as Record<string, unknown>).auto_apply === true);
  if (!auto) { log('warn', 'db_sync', L(`${missing.length} neue Einträge in "${source}" – automatisches Einarbeiten ist aus`, `${missing.length} new entries in "${source}" – automatic merging is off`)); return; }
  const rel = manifest!.data_sources[source];
  const ds = vault.readDataSet(GAME, source, rel);
  if (!ds) return;
  const fresh = missing.filter((m) => !ds.entries.some((e) => e[ds.id_column] === m));
  if (!fresh.length) return;
  vault.appendDataRows(GAME, rel, fresh.map((id) => ({ [ds.id_column]: id, [ds.label_column]: L(`${id} (vom Bot ergänzt)`, `${id} (added by the bot)`) })));
  log('info', 'db_update', L(`In Obsidian eingetragen (${rel}): ${fresh.join(', ')}`, `Added to Obsidian (${rel}): ${fresh.join(', ')}`));
}

// ------------------------------------------------------------------ Schleife
function nodeById(id: string): LoopNode | undefined { return loop?.nodes.find((n) => n.id === id); }

function nextNode(cur: LoopNode): string | null {
  const out = loop!.edges.filter((e) => e.from === cur.id);
  if (!out.length) return null;
  if (out.length === 1) return out[0].to;
  const yes = out.find((e) => e.kind === 'if') ?? out[0];
  const no = out.find((e) => e.kind === 'else') ?? out[out.length - 1];
  return Math.random() < 0.6 ? yes.to : no.to;
}

async function waitWhile(cond: () => boolean): Promise<void> { while (cond() && running) await sleep(500); }

async function run(): Promise<void> {
  running = true;
  loadSettings();
  update({ status: 'running', activity: L(`Starte (${profile})`, `Starting (${profile})`), profile, last_error: null });
  log('info', 'start', L(`Simulator gestartet mit Profil "${profile}" (${loop!.nodes.length} Schritte in der Schleife)`, `Simulator started with profile "${profile}" (${loop!.nodes.length} steps in the loop)`));
  if (getPath(values, 'db_sync.on_session_start') !== false) sessionReport();

  let id: string | null = loop!.start;
  while (running && id) {
    if (forceNode) { id = nodeById(forceNode) ? forceNode : id; if (!nodeById(forceNode)) log('info', 'force_task', L(`Force-Task "${forceNode}" ausgeführt (simuliert)`, `Forced task "${forceNode}" run (simulated)`)); forceNode = null; }
    const node = nodeById(id);
    if (!node) { log('error', 'loop', L(`Schritt "${id}" fehlt in mode_loop`, `Step "${id}" missing in mode_loop`)); break; }
    await waitWhile(() => paused);
    update({ status: node.kind === 'wait' ? 'waiting' : 'running', loop_node_id: node.id, activity: tr(node.label) });

    // --- Störungen für Watchdog-Demo
    if (chance(0.006) || demo === 'hang') {
      demo = null;
      log('warn', 'sim', L('Simuliere Hänger (keine Heartbeats mehr) …', 'Simulating a hang (no more heartbeats) …'));
      hangUntil = Date.now() + 120_000;
      await waitWhile(() => Date.now() < hangUntil);
      continue;
    }
    if (chance(0.025) || demo === 'error') {
      demo = null;
      update({ status: 'error', last_error: { at: new Date().toISOString(), message: L(`Unerwarteter Bildschirm bei "${node.label}" (simuliert)`, `Unexpected screen at "${tr(node.label)}" (simulated)`) } });
      send(wd, msg('error', { game: GAME, account: ACC, message: L(`Unerwarteter Bildschirm bei "${node.label}"`, `Unexpected screen at "${tr(node.label)}"`), recoverable: true }));
      log('error', 'unexpected_screen', L(`Unerwarteter Bildschirm bei "${node.label}" – zurück zur Lobby, erneuter Versuch`, `Unexpected screen at "${tr(node.label)}" – back to the lobby, retrying`));
      await sleep(4000);
      update({ status: 'running' });
    }
    if (chance(0.012) || demo === 'question') {
      demo = null;
      const q = { id: `q-${Date.now().toString(36)}`, text: L(`Unbekanntes Popup bei "${node.label}" – was tun?`, `Unknown popup at "${tr(node.label)}" – what now?`), options: EN ? ['Close', 'Confirm', 'Skip'] : ['Schließen', 'Bestätigen', 'Überspringen'] };
      update({ status: 'question', question: q, activity: `${L('Wartet auf Antwort', 'Waiting for an answer')}: ${q.text}` });
      const payload = { game: GAME, account: ACC, ...q, context: [`Schritt ${node.id}`] };
      send(hub, msg('question', payload));
      send(wd, msg('question', payload));
      log('warn', 'question', q.text);
      answer = null;
      await waitWhile(() => answer?.id !== q.id);
      if (!running) break;
      log('info', 'answer', `${L('Antwort erhalten', 'Answer received')}: ${answer!.answer}`);
      update({ status: 'running', question: null });
    }

    // --- eigentlicher Schritt
    await stepNode(node);
    if (!running) break;
    if (node.kind === 'end') { await shutdown(L('Session beendet (Ende der Schleife)', 'Session ended (end of the loop)')); return; }
    id = nextNode(node);
  }
  running = false;
}

async function stepNode(node: LoopNode): Promise<void> {
  const dur = node.kind === 'wait' ? rnd(8000, 14000) : rnd(2500, 6500);
  const until = Date.now() + dur;
  while (Date.now() < until && running) { await sleep(400); await waitWhile(() => paused); if (forceNode) return; }
  switch (node.kind) {
    case 'mode': {
      const won = Math.random() < 0.55;
      const p = state.progress!;
      p.matches_played = Number(p.matches_played ?? 0) + 1;
      for (const m of manifest!.status_metrics ?? []) {
        const v = Number(state.metrics![m.key] ?? 0);
        if (/played|matches|rounds|runden|gespielt/i.test(m.key)) state.metrics![m.key] = v + 1;
        else if (/win|sieg/i.test(m.key)) state.metrics![m.key] = v + (won ? 1 : 0);
        else if (/loss|niederl/i.test(m.key)) state.metrics![m.key] = v + (won ? 0 : 1);
        else state.metrics![m.key] = Math.max(0, v + Math.round(rnd(-2, 3)));
      }
      update({ progress: { ...p }, metrics: { ...state.metrics } });
      log('info', won ? 'match_won' : 'match_lost', `${tr(node.label)}: ${won ? L('Sieg', 'win') : L('Niederlage', 'loss')} (Match #${p.matches_played})`, node.mode);
      break;
    }
    case 'check': log('info', 'check', L(`${node.label} geprüft`, `${tr(node.label)} checked`)); break;
    case 'wait': log('info', 'wait', L(`${node.label} vorbei`, `${tr(node.label)} over`)); break;
    case 'start': case 'end': break;
    default: log('info', node.id, L(`${node.label} erledigt`, `${tr(node.label)} done`));
  }
}

// ------------------------------------------------------------------ Heartbeat + Screenshot-Stream
setInterval(() => {
  if (Date.now() < hangUntil) return;   // simulierter Hänger: keine Heartbeats
  send(wd, msg('heartbeat', { game: GAME, account: ACC, status: state.status, loop_node_id: state.loop_node_id, progress: state.progress }));
}, (manifest.bot.heartbeat_interval_s ?? 10) * 1000);

setInterval(() => {
  if (!hub) return;
  send(hub, msg('screenshot', { game: GAME, account: ACC, data_url: fakeScreen(), width: 270, height: 480 }));
}, 2000);

function fakeScreen(): string {
  const color = manifest!.color ?? '#3b82f6';
  const node = state.loop_node_id ? nodeById(state.loop_node_id)?.label ?? state.loop_node_id : '–';
  const t = new Date().toLocaleTimeString(EN ? 'en-GB' : 'de-DE');
  const esc = (s: string) => s.replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
  const bar = (Date.now() / 50) % 230;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="270" height="480" viewBox="0 0 270 480">
<rect width="270" height="480" rx="18" fill="#0b1220"/><rect x="10" y="10" width="250" height="460" rx="12" fill="${color}" opacity=".18"/>
<text x="135" y="60" fill="#fff" font-family="Segoe UI,Arial" font-size="18" text-anchor="middle" font-weight="700">${esc(tr(manifest!.name))}</text>
<text x="135" y="84" fill="#cbd5e1" font-family="Segoe UI,Arial" font-size="12" text-anchor="middle">${esc(ACC)} · SIMULATOR</text>
<circle cx="135" cy="200" r="58" fill="${color}" opacity=".35"/><text x="135" y="214" font-size="44" text-anchor="middle">${esc(manifest!.icon ?? '🎮')}</text>
<text x="135" y="300" fill="#fff" font-family="Segoe UI,Arial" font-size="15" text-anchor="middle">${esc(tr(String(node)))}</text>
<text x="135" y="324" fill="#94a3b8" font-family="Segoe UI,Arial" font-size="12" text-anchor="middle">${esc(state.status)}</text>
<rect x="20" y="380" width="230" height="8" rx="4" fill="#1e293b"/><rect x="20" y="380" width="${bar.toFixed(0)}" height="8" rx="4" fill="${color}"/>
<text x="135" y="440" fill="#64748b" font-family="Consolas,monospace" font-size="12" text-anchor="middle">${t}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

// ------------------------------------------------------------------ Start
process.on('SIGTERM', () => void shutdown(L('Prozess beendet', 'Process ended')));
connectHub();
connectWatchdog();
update({ status: 'starting', activity: L('Verbinde …', 'Connecting …') });
setTimeout(() => { if (!running) void run(); }, 1500);
