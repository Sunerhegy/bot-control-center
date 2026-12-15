// HTTP-API + WebSocket-Endpunkte + Auslieferung der UI (Web-Version).
import { chat, type ChatZeile } from './chat';
import { auftragLoeschen, leseAuftraege, leseLetzteAnalysen } from '../../../shared/src/ki';
import { ollamaPing, ollamaStatus } from '../../../shared/src/ollama';
import { ollamaAn, ollamaAus } from '../../../shared/src/ollama-dienst';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DASHBOARD_VERSION } from '../../../shared/src/compat';
import { saveConfig, vaultRoot } from '../../../shared/src/config';
import { initVault } from '../../../shared/src/install';
import { localDate } from '../../../shared/src/logformat';
import { msg, type CommandPayload } from '../../../shared/src/protocol';
import type { AppConfig } from '../../../shared/src/types';
import { createWsServers, Hub, HttpError, readIcon } from './hub';
import { runStartupHooks } from '../../../installer/src/hooks';

type Handler = (req: http.IncomingMessage, params: Record<string, string>, query: URLSearchParams, body: unknown) => unknown | Promise<unknown>;
interface Route { method: string; re: RegExp; keys: string[]; h: Handler }

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8',
};

export interface StartedServer { hub: Hub; server: http.Server; url: string; close: () => Promise<void> }

export async function startServer(opts: { repoRoot: string; port?: number; quiet?: boolean }): Promise<StartedServer> {
  const hub = new Hub(opts.repoRoot);
  hub.start();
  void runStartupHooks(hub.cfg).catch(() => { /* Platzhalter */ });
  const routes: Route[] = [];
  const add = (method: string, pattern: string, h: Handler) => {
    const keys: string[] = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, h });
  };

  // ---------------------------------------------------------------- Übersicht
  add('GET', '/api/bootstrap', () => ({
    version: DASHBOARD_VERSION,
    config: hub.cfg,
    checks: hub.configChecks(),
    vault_root: hub.vault.root,
    vault_exists: hub.vault.exists(),
    shared_schema: hub.vault.exists() ? hub.vault.readSharedSchema() : null,
    games: hub.vault.exists() ? hub.gameSummaries() : [],
    hub: hub.hubStatus(),
    alerts: hub.alerts().slice(0, 100),
  }));

  add('GET', '/api/games/:game', (_r, p) => hub.gameDetail(p.game) ?? notFound('Spiel'));

  add('GET', '/api/games/:game/accounts/:acc', (_r, p) => hub.accountDetail(p.game, p.acc) ?? notFound('Account'));

  add('PUT', '/api/games/:game/accounts/:acc/settings', (_r, p, _q, body) => {
    const b = body as { values: Record<string, unknown>; mode_loop?: never; active_profile?: string };
    if (!b || typeof b.values !== 'object') throw new HttpError(400, 'values fehlt');
    return hub.saveSettings(p.game, p.acc, b);
  });

  add('POST', '/api/watchdog/chat', async (_r, _p, _q, body) => {
    const b = body as { text?: string; verlauf?: ChatZeile[] };
    if (!b || typeof b.text !== 'string') throw new HttpError(400, 'text fehlt');
    return chat(hub, b.text, Array.isArray(b.verlauf) ? b.verlauf.filter((z) => z && typeof z.text === 'string') : []);
  });

  // Ollama-Watchdog: Verbindung, Daueraufträge, letzte Analysen
  add('POST', '/api/watchdog/ki/schalter', async (_r, _p, _q, body) => {
    const an = !!(body as { an?: boolean })?.an;
    const r = an ? await ollamaAn(hub.cfg) : await ollamaAus(hub.cfg);
    hub.broadcast(msg('ki_ereignis', { art: 'status', text: r.text }));
    return { ...r, an: hub.cfg.ai.enabled, ollama: await ollamaPing(hub.cfg) };
  });
  add('GET', '/api/watchdog/ki', async () => ({
    an: !!hub.cfg.ai.enabled,
    ollama: await ollamaPing(hub.cfg),
    letzter_aufruf: ollamaStatus,
    auftraege: hub.vault.exists() ? leseAuftraege(hub.vault) : [],
    analysen: hub.vault.exists() ? leseLetzteAnalysen(hub.vault) : [],
  }));
  add('DELETE', '/api/watchdog/ki/auftraege/:id', (_r, p) => ({ ok: auftragLoeschen(hub.vault, p.id) }));

  add('GET', '/api/games/:game/setups', (_r, p) => hub.vault.listSetups(p.game));
  add('GET', '/api/games/:game/setups/:name', (_r, p) => hub.vault.readSetup(p.game, p.name) ?? notFound('Setup'));
  add('PUT', '/api/games/:game/setups/:name', (_r, p, _q, body) => {
    const b = body as { values?: Record<string, unknown> };
    if (!b || typeof b.values !== 'object') throw new HttpError(400, 'values fehlt');
    if (!p.name.trim()) throw new HttpError(400, 'Name fehlt');
    hub.vault.writeSetup(p.game, p.name.trim(), b.values);
    return { ok: true };
  });
  add('DELETE', '/api/games/:game/setups/:name', (_r, p) => ({ ok: hub.vault.deleteSetup(p.game, p.name) }));

  add('PUT', '/api/games/:game/presets/:name', (_r, p, _q, body) => hub.savePreset(p.game, p.name, body as never));

  add('POST', '/api/games/:game/accounts/:acc/command', (_r, p, _q, body) => {
    const c = body as CommandPayload;
    if (!c?.action) throw new HttpError(400, 'action fehlt');
    return hub.command(p.game, p.acc, { ...c, requested_by: 'user' });
  });

  // ---------------------------------------------------------------- Einrichtungs-Assistent
  add('GET', '/api/games/:game/einrichtung', (_r, p, q) => hub.setup.view(p.game, q.get('check') === '1'));
  add('POST', '/api/games/:game/einrichtung', (_r, p, _q, body) => {
    if ((body as { action?: string })?.action !== 'reset') throw new HttpError(400, 'action: reset erwartet');
    return hub.setup.reset(p.game);
  });
  add('POST', '/api/games/:game/einrichtung/:step', (_r, p, _q, body) => {
    const b = body as { action?: string; value?: string };
    if (!b?.action) throw new HttpError(400, 'action fehlt');
    return hub.setup.act(p.game, p.step, b.action, b.value);
  });

  add('GET', '/api/games/:game/actions', (_r, p) => hub.gameActions(p.game));
  add('POST', '/api/games/:game/actions/:id', (_r, p, _q, body) => {
    const b = body as { action?: 'start' | 'cancel' };
    return b?.action === 'cancel' ? hub.cancelGameAction(p.game, p.id) : hub.runGameAction(p.game, p.id);
  });

  add('POST', '/api/games/:game/accounts/:acc/answer', (_r, p, _q, body) => {
    const b = body as { question_id: string; answer: string; case_id?: string };
    hub.answerQuestion(p.game, p.acc, b.question_id, b.answer, b.case_id);
    return { ok: true };
  });

  add('GET', '/api/games/:game/accounts/:acc/logs', (_r, p, q) => {
    const dates = hub.vault.listLogDates(p.game, p.acc);
    const date = q.get('date') || dates[0] || localDate();
    return { dates, date, entries: hub.vault.readLog(p.game, p.acc, date) };
  });

  add('GET', '/api/games/:game/accounts/:acc/live', (_r, p) => ({
    logs: hub.liveLog(p.game, p.acc),
    screenshot: hub.screens.get(`${p.game}/${p.acc}`) ?? null,
  }));

  // ---------------------------------------------------------------- Watchdog
  add('GET', '/api/watchdog', () => ({
    connected: hub.watchdog.connected,
    status: hub.watchdog.status,
    alerts: hub.alerts(),
    cases: hub.vault.exists() ? hub.vault.listCases() : [],
  }));
  add('POST', '/api/watchdog/alerts/:id/ack', (_r, p) => { hub.watchdog.ack(p.id); return { ok: true }; });
  add('POST', '/api/watchdog/alerts/ack-all', () => { for (const a of hub.alerts()) if (!a.acknowledged) hub.watchdog.ack(a.id); return { ok: true }; });
  add('POST', '/api/watchdog/cases/:id/resolve', (_r, p, _q, body) => {
    const c = hub.vault.readCase(p.id);
    if (!c) notFound('Fall');
    const resolution = String((body as { resolution?: string })?.resolution ?? 'vom User erledigt');
    const done = { ...c!, status: 'resolved' as const, resolved_at: new Date().toISOString(), resolution };
    hub.vault.writeCase(done);
    hub.watchdog.send(msg('case_resolved', { case_id: p.id, resolution }));
    if (c!.question) hub.answerQuestion(c!.game, c!.account, c!.question.id, resolution, c!.id);
    return done;
  });

  // ---------------------------------------------------------------- Update-Suche (GitHub)
  add('GET', '/api/updates', () => hub.updates.state());
  add('POST', '/api/updates', (_r, _p, _q, body) => {
    const b = (body ?? {}) as { id?: string; install?: boolean; dashboard?: boolean };
    return b.dashboard ? hub.updates.startDashboard() : hub.updates.start({ id: b.id, install: b.install !== false });
  });

  // ---------------------------------------------------------------- Übersetzungen (Umschalter DE/EN)
  // Jeder Bot darf im Vault <spiel>/i18n/<sprache>.json mitliefern: { "Deutscher Text": "English text" }.
  // Die UI legt das über ihr eigenes Wörterbuch (dashboard-core/ui/src/i18n-en.ts).
  add('GET', '/api/i18n/:lang', (_r, p) => {
    const lang = String(p.lang).replace(/[^a-z-]/gi, '').slice(0, 8) || 'en';
    const out: Record<string, string> = {};
    for (const g of hub.vault.listGames()) {
      try {
        const f = path.join(hub.vault.root, g, 'i18n', `${lang}.json`);
        if (!fs.existsSync(f)) continue;
        const d = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')) as Record<string, unknown>;
        for (const [k, v] of Object.entries(d)) if (typeof v === 'string' && k) out[k] = v;
      } catch { /* kaputte Datei ignorieren */ }
    }
    return out;
  });

  // ---------------------------------------------------------------- Config / Setup
  add('GET', '/api/config', () => ({ config: hub.cfg, checks: hub.configChecks(), vault_root: hub.vault.root }));
  add('PUT', '/api/config', (_r, _p, _q, body) => {
    const next = { ...hub.cfg, ...(body as Partial<AppConfig>) } as AppConfig;
    saveConfig(next);
    hub.reloadVault();
    hub.broadcast(msg('vault_changed', { paths: ['config.json'], games: [], kinds: ['config'] }));
    return { config: hub.cfg, checks: hub.configChecks() };
  });
  add('POST', '/api/vault/init', () => {
    const rep = initVault(opts.repoRoot, vaultRoot(hub.cfg));
    hub.reloadVault();
    hub.broadcast(msg('vault_changed', { paths: ['*'], games: hub.vault.listGames(), kinds: ['init'] }));
    return rep;
  });

  // ---------------------------------------------------------------- Server
  const uiDist = path.join(opts.repoRoot, 'dashboard-core', 'ui', 'dist');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    try {
      // Dateien aus dem Vault (Screenshots, Icons)
      if (req.method === 'GET' && url.pathname === '/api/vault-file') {
        const rel = url.searchParams.get('path') ?? '';
        const game = url.searchParams.get('game');
        const abs = hub.vault.resolveInside(game ? path.join(game, rel) : rel);
        if (!abs || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) throw new HttpError(404, 'Datei nicht gefunden');
        return sendFile(res, abs);
      }
      const icon = /^\/api\/games\/([^/]+)\/icon$/.exec(url.pathname);
      if (req.method === 'GET' && icon) {
        const f = readIcon(hub, decodeURIComponent(icon[1]));
        if (!f) throw new HttpError(404, 'kein Icon');
        return sendFile(res, f.file);
      }
      const shot = /^\/api\/games\/([^/]+)\/einrichtung\/([^/]+)\/screenshot$/.exec(url.pathname);
      if (req.method === 'GET' && shot) {
        const png = await hub.setup.screenshot(decodeURIComponent(shot[1]), decodeURIComponent(shot[2]));
        if (!png) throw new HttpError(404, 'kein Live-Bild');
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
        res.end(png);
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = r.re.exec(url.pathname);
          if (!m) continue;
          const params: Record<string, string> = {};
          r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
          const body = ['POST', 'PUT'].includes(req.method ?? '') ? await readBody(req) : undefined;
          const out = await r.h(req, params, url.searchParams, body);
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify(out ?? null));
          return;
        }
        throw new HttpError(404, `Unbekannte API: ${req.method} ${url.pathname}`);
      }
      // UI (gebaute Web-App)
      let file = path.join(uiDist, decodeURIComponent(url.pathname));
      if (!file.startsWith(uiDist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(uiDist, 'index.html');
      if (!fs.existsSync(file)) {
        res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('UI ist noch nicht gebaut: npm run build:ui');
        return;
      }
      sendFile(res, file);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error('[server]', e);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: (e as Error).message }));
    }
  });

  const { botWss, uiWss } = createWsServers(hub);
  server.on('upgrade', (req, socket, head) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname;
    if (p === '/ws/bot') botWss.handleUpgrade(req, socket, head, (ws) => botWss.emit('connection', ws, req));
    else if (p === '/ws/ui') uiWss.handleUpgrade(req, socket, head, (ws) => uiWss.emit('connection', ws, req));
    else socket.destroy();
  });

  const port = opts.port ?? hub.cfg.hub.port;
  const host = hub.cfg.hub.open_lan ? '0.0.0.0' : hub.cfg.hub.host;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
  if (!opts.quiet) console.log(`[hub] Dashboard läuft auf ${url}  (Vault: ${hub.vault.root})`);
  return {
    hub, server, url,
    close: () => new Promise((r) => { hub.stop(); botWss.close(); uiWss.close(); server.close(() => r()); }),
  };
}

function notFound(what: string): never { throw new HttpError(404, `${what} nicht gefunden`); }

function sendFile(res: http.ServerResponse, file: string): void {
  res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 5 * 1024 * 1024) { reject(new HttpError(413, 'Body zu groß')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined);
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Ungültiges JSON')); }
    });
    req.on('error', reject);
  });
}
