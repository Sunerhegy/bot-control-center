// File-Watcher + Obsidian-Sync.
// Jede Änderung im Vault erscheint live im UI – ohne Neustart, ohne Code-Änderung.
//  - state/*.json      -> state_update (Bots, die nur Dateien schreiben)
//  - logs/*.md         -> neue Zeilen als log_event (Tail mit Byte-Offset)
//  - alles andere      -> vault_changed (gebündelt), UI lädt betroffene Daten neu
import { watch, type FSWatcher } from 'chokidar';
import fs from 'node:fs';
import path from 'node:path';
import { parseLogLine } from '../../../shared/src/logformat';
import { msg } from '../../../shared/src/protocol';
import type { Hub } from './hub';

export class VaultWatcher {
  private w: FSWatcher | null = null;
  private pending = new Map<string, { games: Set<string>; kinds: Set<string> }>();
  private flushTimer: NodeJS.Timeout | null = null;
  private ownWrites = new Map<string, number>();     // Datei -> Zeitpunkt eigener Schreibvorgang
  private logOffsets = new Map<string, number>();

  constructor(private hub: Hub) {}

  start(): void {
    const root = this.hub.vault.root;
    this.w = watch(root, {
      ignoreInitial: true,
      ignored: (p: string) => /[\\/]\.(obsidian|git|trash)([\\/]|$)/.test(p) || p.endsWith('.tmp') || /[\\/]screenshots[\\/]/.test(p),
      awaitWriteFinish: false,
      depth: 6,
    });
    this.w.on('all', (ev, file) => this.onEvent(ev, file));
    this.w.on('error', (e) => console.error('[watcher]', e));
    // Log-Offsets initialisieren: nur NEUE Zeilen sollen live erscheinen
    for (const g of this.hub.vault.listGames()) {
      const dir = path.join(root, g, 'logs');
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.md')) this.syncLogOffset(path.join(dir, f));
    }
  }

  close(): void {
    void this.w?.close();
    this.w = null;
  }

  /** Hub kündigt eigenen Schreibvorgang an -> Echo unterdrücken. */
  expectWrite(file: string): void { this.ownWrites.set(path.resolve(file), Date.now()); }

  syncLogOffset(file: string): void {
    try { this.logOffsets.set(path.resolve(file), fs.statSync(file).size); } catch { /* fehlt noch */ }
  }

  private onEvent(ev: string, file: string): void {
    const abs = path.resolve(file);
    const rel = path.relative(this.hub.vault.root, abs);
    const parts = rel.split(path.sep);
    const own = this.ownWrites.get(abs);
    if (own && Date.now() - own < 1500) return;

    const game = this.hub.vault.listGames().includes(parts[0]) ? parts[0] : null;
    const sub = parts[1];

    if (game && sub === 'state' && abs.endsWith('.json') && ev !== 'unlink') {
      this.hub.onExternalState(game, path.basename(abs, '.json'));
      return;
    }
    if (game && sub === 'logs' && abs.endsWith('.md') && ev !== 'unlink') {
      this.tailLog(game, abs);
      return;
    }
    // Rest: gebündelt melden
    const kind = classify(parts, game);
    const entry = this.pending.get(rel) ?? { games: new Set(), kinds: new Set() };
    if (game) entry.games.add(game);
    if (parts[0] === 'presets') {
      const m = /^(.+)_[^_]+\.yaml$/.exec(parts[1] ?? '');
      if (m) entry.games.add(m[1]);
    }
    entry.kinds.add(kind);
    this.pending.set(rel, entry);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => this.flush(), 250);
  }

  private flush(): void {
    const paths = [...this.pending.keys()];
    const games = new Set<string>(), kinds = new Set<string>();
    for (const e of this.pending.values()) { e.games.forEach((g) => games.add(g)); e.kinds.forEach((k) => kinds.add(k)); }
    this.pending.clear();
    if (paths.length) {
      console.log(`[watcher] Vault geändert: ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ' …' : ''}`);
      this.hub.broadcast(msg('vault_changed', { paths: paths.map((p) => p.replace(/\\/g, '/')), games: [...games], kinds: [...kinds] }));
    }
  }

  private tailLog(game: string, abs: string): void {
    const m = /^(.+)_(\d{4}-\d{2}-\d{2})\.md$/.exec(path.basename(abs));
    if (!m) return;
    const [, account, date] = m;
    let size = 0;
    try { size = fs.statSync(abs).size; } catch { return; }
    const from = this.logOffsets.get(abs) ?? 0;
    if (size <= from) { this.logOffsets.set(abs, size); return; }
    const fd = fs.openSync(abs, 'r');
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    fs.closeSync(fd);
    this.logOffsets.set(abs, size);
    for (const line of buf.toString('utf8').split(/\r?\n/)) {
      const e = parseLogLine(line, date);
      if (e) this.hub.pushLog(game, account, e, false);
    }
  }
}

function classify(parts: string[], game: string | null): string {
  if (parts[0] === '_shared') return 'shared';
  if (parts[0] === 'presets') return 'preset';
  if (parts[0] === 'watchdog') return parts[1] === 'cases' ? 'cases' : 'watchdog';
  if (!game) return 'other';
  if (parts.length === 2 && parts[1] === 'manifest.yaml') return 'manifest';
  if (parts.length === 2 && parts[1].startsWith('settings-schema')) return 'settings_schema';
  return parts[1] ?? 'other';    // data | accounts | settings | ...
}
