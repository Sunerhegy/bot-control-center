// Update-Suche: vergleicht Dashboard und installierte Bots mit dem Stand auf GitHub und spielt Neues ein.
//
// Woher das Repo kommt: manifest.bot.repo ("Besitzer/Name"), sonst "<Besitzer des Dashboards>/<spiel-id>-bot".
// Woran man „aktuell“ erkennt:
//   1. Marker .bcc-version.json im Bot-Ordner (schreibt diese Update-Funktion) mit derselben Commit-ID, sonst
//   2. Vergleich der Programmdateien mit den Git-Prüfsummen des Repos – klappt auch bei Installationen per ZIP.
// Eigene Entwicklungsversionen (Datei „.entwicklung“ im Bot-Ordner oder direkt in bots/) werden nie überschrieben.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, CONFIG_DIR } from '../../../shared/src/config';
import type { UpdateItem, UpdateState } from '../../../shared/src/types';
import type { Hub } from './hub';

const AGENT = { 'user-agent': 'bot-control-center' };
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const MARKER = '.bcc-version.json';
const OWN = '.entwicklung';
const STATUS_FILE = path.join(CONFIG_DIR, 'update-status.json');
const DASHBOARD = '_dashboard';

export interface Refs { sha: string; tags: Record<string, string> }        // tags: Name -> Commit

/** Antwort von info/refs (Git-Protokoll) lesen: Commit von main + alle Tags. Braucht keine GitHub-API. */
export function parseRefs(text: string): Refs | null {
  const refs = new Map<string, string>();
  for (const m of text.matchAll(/([0-9a-f]{40}) (HEAD|refs\/(?:heads|tags)\/[^\s\0]+)/g)) refs.set(m[2], m[1]);
  const sha = refs.get('refs/heads/main') ?? refs.get('HEAD');
  if (!sha) return null;
  const tags: Record<string, string> = {};
  for (const [name, s] of refs) {
    const t = /^refs\/tags\/(.+?)(\^\{\})?$/.exec(name);
    if (t && (t[2] || !(t[1] in tags))) tags[t[1]] = s;                      // ^{} = eigentlicher Commit des Tags
  }
  return { sha, tags };
}

export function cmpVersion(a: string, b: string): number {
  const z = (v: string) => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0);
  const x = z(a), y = z(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

export function latestLabel(r: Refs): string {
  const versions = Object.keys(r.tags).filter((t) => /^v?\d+\.\d+/.test(t)).sort(cmpVersion);
  const exact = versions.filter((t) => r.tags[t] === r.sha).pop();
  if (exact) return exact;
  return versions.length ? `${versions[versions.length - 1]}+${r.sha.slice(0, 7)}` : r.sha.slice(0, 7);
}

function gitHash(data: Buffer): string {
  return crypto.createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

export interface TreeFile { path: string; sha: string }

/** Gehört die Datei zum Programm? Daten, Installer und Vorlagen können sich nach der Installation ändern. */
export function isProgramFile(p: string, kind: 'bot' | 'dashboard'): boolean {
  if (kind === 'dashboard') return /^(dashboard-core|shared|watchdog|installer)\/.+\.(ts|tsx|cjs|mts|css|html|ps1|py|json)$/.test(p) || p === 'package.json';
  return /\.py$/.test(p) && !/^(installer|daten|runtime|obsidian|tools|tests?|discovery|\.[^/]+)\//.test(p);
}

/** true = alle Programmdateien stimmen mit dem Repo überein (Zeilenenden egal). */
export function sameAsTree(dir: string, files: TreeFile[], kind: 'bot' | 'dashboard'): boolean {
  let n = 0;
  for (const f of files) {
    if (!isProgramFile(f.path, kind)) continue;
    n++;
    let data: Buffer;
    try { data = fs.readFileSync(path.join(dir, f.path)); } catch { return false; }
    if (gitHash(data) === f.sha) continue;
    const lf = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    if (gitHash(lf) === f.sha) continue;
    if (gitHash(Buffer.from(lf.toString('latin1').replace(/\n/g, '\r\n'), 'latin1')) !== f.sha) return false;
  }
  return n > 0;
}

function readJson<T>(f: string): T | null {
  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) as T; } catch { return null; }
}

interface Marker { repo: string; sha: string; version: string; at: string }

export class Updates {
  private items = new Map<string, UpdateItem>();
  private busy = false;
  private checkedAt: string | null = null;
  private refs = new Map<string, Refs>();
  private trees = new Map<string, TreeFile[]>();

  constructor(private hub: Hub) {
    // Ergebnis eines Dashboard-Updates (das Programm wurde dafür neu gestartet) einmal anzeigen
    const s = readJson<{ ok: boolean; message: string; at: string }>(STATUS_FILE);
    if (s && Date.now() - Date.parse(s.at) < 15 * 60_000) {
      this.items.set(DASHBOARD, { id: DASHBOARD, name: 'Dashboard', kind: 'dashboard', repo: this.dashboardRepo(), installed: this.dashboardVersion(), latest: null, status: s.ok ? 'updated' : 'error', message: s.message });
      this.checkedAt = s.at;
    }
  }

  state(): UpdateState {
    return { busy: this.busy, checked_at: this.checkedAt, items: [...this.items.values()] };
  }

  private dashboardRepo(): string {
    const p = readJson<{ bcc?: { repo?: string } }>(path.join(APP_ROOT, 'package.json'));
    return p?.bcc?.repo && REPO_RE.test(p.bcc.repo) ? p.bcc.repo : '';
  }

  private dashboardVersion(): string {
    return readJson<{ version?: string }>(path.join(APP_ROOT, 'package.json'))?.version ?? '?';
  }

  private set(id: string, patch: Partial<UpdateItem>): UpdateItem {
    const next = { ...(this.items.get(id) as UpdateItem), ...patch };
    this.items.set(id, next);
    return next;
  }

  /** Startet Suche (und auf Wunsch das Einspielen) im Hintergrund; Fortschritt über state(). */
  start(opt: { id?: string; install?: boolean }): UpdateState {
    if (this.busy) return this.state();
    this.busy = true;
    void this.run(opt).catch((e) => console.error('[updates]', e)).finally(() => {
      this.busy = false;
      this.checkedAt = new Date().toISOString();
    });
    return this.state();
  }

  private async run(opt: { id?: string; install?: boolean }): Promise<void> {
    const games = this.hub.vault.exists() ? this.hub.vault.listGames() : [];
    const ids = opt.id ? [opt.id] : [DASHBOARD, ...games];
    if (!opt.id) this.items.clear();
    for (const id of ids) {
      if (id !== DASHBOARD && !games.includes(id)) continue;
      const m = id === DASHBOARD ? null : this.hub.vault.readManifest(id);
      const repo = id === DASHBOARD ? this.dashboardRepo() : this.botRepo(id, m?.bot?.repo);
      this.items.set(id, {
        id, name: id === DASHBOARD ? 'Dashboard' : m?.name ?? id, kind: id === DASHBOARD ? 'dashboard' : 'bot', repo,
        installed: id === DASHBOARD ? this.dashboardVersion() : this.marker(id)?.version ?? null, latest: null, status: 'checking', message: 'Wird geprüft …',
      });
    }
    await Promise.all(ids.filter((id) => this.items.has(id)).map((id) => this.check(id)));
    if (!opt.install) return;
    // Bots nacheinander einspielen. Das Dashboard nur auf eigenen Knopfdruck, weil es dafür neu startet.
    for (const id of ids) if (id !== DASHBOARD && this.items.get(id)?.status === 'outdated') await this.installBot(id);
  }

  private botRepo(id: string, fromManifest?: string): string {
    if (fromManifest && REPO_RE.test(fromManifest)) return fromManifest;
    const owner = this.dashboardRepo().split('/')[0];
    return owner ? `${owner}/${id}-bot` : '';
  }

  private botDir(id: string): string { return path.join(this.hub.cfg.bots_path, id); }
  private marker(id: string): Marker | null { return readJson<Marker>(path.join(this.botDir(id), MARKER)); }

  private async check(id: string): Promise<void> {
    const it = this.items.get(id)!;
    const dir = id === DASHBOARD ? APP_ROOT : this.botDir(id);
    try {
      if (id !== DASHBOARD && !fs.existsSync(path.join(dir, 'main.py'))) { this.set(id, { status: 'unknown', message: 'Der Bot-Ordner wurde nicht gefunden.' }); return; }
      if (!it.repo) { this.set(id, { status: 'unknown', message: 'Für diesen Bot ist kein GitHub-Repo bekannt.' }); return; }
      const refs = await this.loadRefs(it.repo);
      if (!refs) { this.set(id, { status: 'unknown', message: 'Dieser Bot ist nicht auf GitHub.' }); return; }
      const latest = latestLabel(refs);
      this.set(id, { latest });
      if (fs.existsSync(path.join(dir, OWN)) || (id !== DASHBOARD && fs.existsSync(path.join(this.hub.cfg.bots_path, OWN)))) {
        this.set(id, { status: 'own', message: 'Eigene Entwicklungsversion, wird nicht überschrieben.' }); return;
      }
      const same = (id !== DASHBOARD && this.marker(id)?.sha === refs.sha) || sameAsTree(dir, await this.loadTree(it.repo, refs.sha), it.kind);
      if (same) { this.set(id, { status: 'current', installed: latest, message: 'Aktuell' }); return; }
      if (id === DASHBOARD && cmpVersion(it.installed ?? '0', latest) > 0) { this.set(id, { status: 'own', message: 'Neuer als die Version auf GitHub.' }); return; }
      this.set(id, { status: 'outdated', message: 'Neue Version verfügbar' });
    } catch (e) {
      this.set(id, { status: 'error', message: `Prüfung fehlgeschlagen: ${(e as Error).message}` });
    }
  }

  private async loadRefs(repo: string): Promise<Refs | null> {
    const r = await fetch(`https://github.com/${repo}.git/info/refs?service=git-upload-pack`, { headers: AGENT, signal: AbortSignal.timeout(20_000) });
    if (r.status === 401 || r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub antwortet mit ${r.status}`);
    const refs = parseRefs(await r.text());
    if (refs) this.refs.set(repo, refs);
    return refs;
  }

  private async loadTree(repo: string, sha: string): Promise<TreeFile[]> {
    const k = `${repo}@${sha}`;
    const cached = this.trees.get(k);
    if (cached) return cached;
    const r = await fetch(`https://api.github.com/repos/${repo}/git/trees/${sha}?recursive=1`, { headers: AGENT, signal: AbortSignal.timeout(30_000) });
    if (r.status === 403 || r.status === 429) throw new Error('GitHub lässt gerade keine weiteren Anfragen zu, bitte in einer Stunde erneut versuchen');
    if (!r.ok) throw new Error(`GitHub antwortet mit ${r.status}`);
    const d = await r.json() as { tree: { path: string; sha: string; type: string }[] };
    const files = d.tree.filter((x) => x.type === 'blob').map((x) => ({ path: x.path, sha: x.sha }));
    this.trees.set(k, files);
    return files;
  }

  /** Stand von GitHub laden und entpacken; liefert den Ordner mit dem Inhalt des Repos. */
  private async download(repo: string, sha: string): Promise<{ root: string; tmp: string }> {
    const base = path.join(CONFIG_DIR, 'updates');
    fs.mkdirSync(base, { recursive: true });
    for (const alt of fs.readdirSync(base)) fs.rmSync(path.join(base, alt), { recursive: true, force: true, maxRetries: 3 });
    const tmp = fs.mkdtempSync(path.join(base, 'neu-'));
    const r = await fetch(`https://codeload.github.com/${repo}/zip/${sha}`, { headers: AGENT, signal: AbortSignal.timeout(300_000) });
    if (!r.ok) throw new Error(`Download fehlgeschlagen (${r.status})`);
    const zip = path.join(tmp, 'neu.zip');
    fs.writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
    await exec('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:BCC_ZIP -DestinationPath $env:BCC_ZIEL -Force'], { BCC_ZIP: zip, BCC_ZIEL: path.join(tmp, 'x') }, 300_000);
    const sub = fs.readdirSync(path.join(tmp, 'x'));
    if (sub.length !== 1) throw new Error('Unerwarteter Inhalt im Paket');
    return { root: path.join(tmp, 'x', sub[0]), tmp };
  }

  private isRunning(id: string): boolean {
    return this.hub.vault.listAccounts(id).some((a) => {
      const s = this.hub.stateOf(id, a.id);
      return this.hub.bots.has(`${id}/${a.id}`) || (!!s && ['running', 'starting', 'waiting', 'paused', 'question'].includes(s.status));
    });
  }

  private async installBot(id: string): Promise<void> {
    const it = this.items.get(id)!;
    if (this.isRunning(id)) { this.set(id, { message: 'Neue Version verfügbar. Der Bot läuft gerade, bitte erst stoppen.' }); return; }
    const dir = this.botDir(id);
    const refs = this.refs.get(it.repo)!;
    let backup = '';
    try {
      this.set(id, { status: 'updating', message: 'Lade die neue Version …' });
      const { root, tmp } = await this.download(it.repo, refs.sha);
      const script = path.join(root, 'installer', 'install.ps1');
      if (!fs.existsSync(script) || !fs.existsSync(path.join(root, 'main.py'))) throw new Error('Im Paket fehlt der Installer');
      const text = fs.readFileSync(script, 'utf8');
      // Der Bot-Installer würde ein zu altes oder unvollständiges Dashboard selbst neu installieren. Das laufende nie anfassen.
      const min = /\$MinDashboard\s*=\s*\[version\]'([\d.]+)'/.exec(text)?.[1];
      if (min && cmpVersion(this.dashboardVersion(), min) < 0) {
        this.set(id, { status: 'outdated', message: 'Neue Version verfügbar. Bitte zuerst das Dashboard aktualisieren.' }); return;
      }
      const fehlt = this.installProblem();
      if (fehlt) throw new Error(fehlt);
      if (this.isRunning(id)) { this.set(id, { status: 'outdated', message: 'Neue Version verfügbar. Der Bot läuft gerade, bitte erst stoppen.' }); return; }
      backup = this.backupBot(id, dir, root);
      this.set(id, { message: 'Spiele die neue Version ein …' });
      const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-OhneStart'];
      // Der Spielername steht schon in den Bot-Daten; ohne ihn würde der Installer danach fragen.
      const name = readJson<{ name?: string }>(path.join(dir, 'daten', 'spieler.json'))?.name;
      if (name && /\[string\]\$Spielername/.test(text)) args.push('-Spielername', name);
      await exec('powershell', args, { DASHBOARD_CONTROL_HOME: CONFIG_DIR }, 30 * 60_000);
      // Nie „aktualisiert“ melden, ohne nachzusehen
      if (!sameAsTree(dir, await this.loadTree(it.repo, refs.sha), 'bot')) throw new Error('Die neuen Dateien sind nicht im Bot-Ordner angekommen.');
      const version = latestLabel(refs);
      const m: Marker = { repo: it.repo, sha: refs.sha, version, at: new Date().toISOString() };
      fs.writeFileSync(path.join(dir, MARKER), JSON.stringify(m, null, 2));
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      this.set(id, { status: 'updated', installed: version, message: 'Aktualisiert' });
    } catch (e) {
      let zusatz = '';
      if (backup) {
        try { fs.cpSync(backup, dir, { recursive: true, force: true }); zusatz = ' Die alte Version ist wiederhergestellt.'; } catch { zusatz = ` Sicherung der alten Version: ${backup}`; }
      }
      this.set(id, { status: 'error', message: `Update fehlgeschlagen: ${(e as Error).message}${zusatz}` });
    }
  }

  /** Passt der Installations-Marker zu diesem Dashboard? Sonst würde der Bot-Installer woanders hin installieren. */
  private installProblem(): string | null {
    const m = readJson<{ app_dir?: string; config?: string }>(path.join(CONFIG_DIR, 'install.json'));
    const gleich = (a: string | undefined, b: string) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    if (!m || !gleich(m.app_dir, APP_ROOT) || !gleich(m.config, path.join(CONFIG_DIR, 'config.json'))) return 'Dieses Dashboard wurde nicht mit dem Installer eingerichtet. Bitte den Bot mit seiner Install.bat aktualisieren.';
    for (const f of ['shared/python/dashboard_link.py', 'shared/python/kein_fenster.py', 'dist/hub.cjs', 'node_modules/electron/dist/electron.exe']) {
      if (!fs.existsSync(path.join(APP_ROOT, f))) return `Das Dashboard ist unvollständig (${f} fehlt).`;
    }
    return null;
  }

  /** Programmdateien des Bots sichern (nur was das Repo auch enthält, ohne Python-Umgebung und Daten). Die letzten 2 bleiben. */
  private backupBot(id: string, dir: string, root: string): string {
    const base = path.join(CONFIG_DIR, 'backups', id);
    const ziel = path.join(base, new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(ziel, { recursive: true });
    for (const n of fs.readdirSync(root)) {
      const von = path.join(dir, n);
      if (['daten', 'runtime', 'installer', '.git'].includes(n) || !fs.existsSync(von)) continue;
      fs.cpSync(von, path.join(ziel, n), { recursive: true, filter: (s) => !/__pycache__/.test(s) });
    }
    for (const alt of fs.readdirSync(base).sort().slice(0, -2)) fs.rmSync(path.join(base, alt), { recursive: true, force: true });
    return ziel;
  }

  /** Neues Dashboard neben dem laufenden bauen und testen; erst danach schließt sich das Programm und startet neu. */
  startDashboard(): UpdateState {
    if (this.busy) return this.state();
    this.busy = true;
    void this.installDashboard().catch((e) => {
      this.set(DASHBOARD, { status: 'error', message: `Update fehlgeschlagen: ${(e as Error).message} Das bisherige Dashboard läuft unverändert weiter.` });
    }).finally(() => { this.busy = false; });
    return this.state();
  }

  private async installDashboard(): Promise<void> {
    if (!this.items.has(DASHBOARD)) this.items.set(DASHBOARD, { id: DASHBOARD, name: 'Dashboard', kind: 'dashboard', repo: this.dashboardRepo(), installed: this.dashboardVersion(), latest: null, status: 'checking', message: 'Wird geprüft …' });
    await this.check(DASHBOARD);
    const it = this.items.get(DASHBOARD)!;
    if (it.status !== 'outdated') return;
    this.set(DASHBOARD, { status: 'updating', message: 'Lade die neue Version …' });
    const { root } = await this.download(it.repo, this.refs.get(it.repo)!.sha);
    this.set(DASHBOARD, { message: 'Baue und teste die neue Version (einige Minuten) …' });
    const sh = (c: string) => exec('cmd', ['/d', '/s', '/c', c], {}, 15 * 60_000, root);
    await sh('npm install --no-audit --no-fund --loglevel=error');
    await sh('npm run build --silent');
    await sh('node dist\\selftest.cjs');
    const script = path.join(root, 'installer', 'update.ps1');
    if (!fs.existsSync(script)) throw new Error('Im Paket fehlt das Update-Skript.');
    this.set(DASHBOARD, { message: 'Das Dashboard startet jetzt neu. Laufende Bots laufen weiter.' });
    const electron = !!process.versions.electron;
    const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-Quelle', root, '-Ziel', APP_ROOT, '-Warten', String(process.pid), '-Daten', CONFIG_DIR, ...(electron ? [] : ['-Web'])],
    { detached: true, stdio: 'ignore', windowsHide: true, cwd: CONFIG_DIR });
    child.unref();
    if (!child.pid) throw new Error('Das Update-Skript ließ sich nicht starten.');
    await new Promise((r) => setTimeout(r, 2500));            // die Oberfläche zeigt die Meldung noch an
    if (electron) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { app } = require('electron') as { app: { quit: () => void } };
      app.quit();
    } else process.exit(0);
  }
}

/** Programm ohne Fenster ausführen; bei Fehlern die letzten Ausgabezeilen als Meldung. */
function exec(cmd: string, args: string[], env: Record<string, string>, timeout: number, cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const e: Record<string, string> = { ...process.env as Record<string, string>, ...env };
    delete e.ELECTRON_RUN_AS_NODE;
    const p = spawn(cmd, args, { env: e, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout });
    let out = '';
    const add = (b: Buffer) => { out = (out + b.toString('utf8')).slice(-8000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) { resolve(out); return; }
      const z = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const fehler = z.filter((l) => /FEHLER|ERROR|error/i.test(l)).slice(0, 2);
      reject(new Error((fehler.length ? fehler : z.slice(-2)).join(' ').slice(0, 400) || `Exitcode ${code}`));
    });
  });
}
