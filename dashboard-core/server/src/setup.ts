// Einrichtungs-Assistent (manifest.setup): führt den Nutzer vor dem ersten Start durch alle Schritte,
// die ein Bot braucht – z.B. Emulator installieren, im Play Store anmelden, Spiel installieren, Konto anlegen.
//
// Das Dashboard kennt dabei kein Spiel: Jeder Schritt ist nur eine Beschreibung plus optionale Befehle des Bots
// (check = „ist das schon erledigt?“, run = „automatisch erledigen“, screenshot = Live-Bild für den Nutzer).
// Fortschritt: <vault>/<spiel>/setup/status.json (manuelle Bestätigungen, übersprungene Schritte, Abschluss).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, CONFIG_DIR } from '../../../shared/src/config';
import { fill } from '../../../shared/src/launcher';
import { getPath, setPath } from '../../../shared/src/values';
import type { Manifest, SetupStep, SetupStepState, SetupView } from '../../../shared/src/types';
import { HttpError, type Hub } from './hub';

interface StepRecord { status?: 'done' | 'skipped'; at?: string; message?: string; checked_at?: string; check_ok?: boolean; value?: string }
interface StatusFile { schema_version: 1; steps: Record<string, StepRecord>; completed_at?: string | null }
interface RunInfo { running: boolean; code: number | null; log: string[] }

const kindOf = (s: SetupStep) => s.kind ?? (s.run ? 'auto' : s.field ? 'input' : 'manual');

export class SetupManager {
  private runs = new Map<string, RunInfo>();
  private shots = new Map<string, { at: number; busy: Promise<Buffer | null> | null; png: Buffer | null }>();

  constructor(private hub: Hub) {}

  // ------------------------------------------------------------ Datei
  private file(g: string) { return this.hub.vault.p(g, 'setup', 'status.json'); }

  private read(g: string): StatusFile {
    try {
      const d = JSON.parse(fs.readFileSync(this.file(g), 'utf8')) as StatusFile;
      return { schema_version: 1, steps: d.steps ?? {}, completed_at: d.completed_at ?? null };
    } catch { return { schema_version: 1, steps: {}, completed_at: fs.existsSync(this.file(g)) ? null : this.ranBefore(g) }; }
  }

  /** Bot lief schon, bevor er einen Assistenten bekam (noch keine status.json): gilt als eingerichtet.
   *  „Erneut durchlaufen“ schreibt status.json und macht die Einrichtung damit wieder Pflicht. */
  private ranBefore(g: string): string | null {
    for (const a of this.hub.vault.listAccounts(g)) {
      const at = this.hub.vault.readState(g, a.id)?.started_at;
      if (at) return at;
    }
    return null;
  }

  private write(g: string, d: StatusFile) {
    const f = this.file(g);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(d, null, 2) + '\n');
  }

  private spec(g: string): { m: Manifest; steps: SetupStep[] } {
    const m = this.hub.vault.readManifest(g);
    if (!m) throw new HttpError(404, `Spiel ${g} unbekannt`);
    return { m, steps: m.setup?.steps ?? [] };
  }

  // ------------------------------------------------------------ Befehle der Schritte
  private vars(g: string) { return { game: g, account: '_setup', profile: 'custom', vault: this.hub.vault.root }; }

  private fillX(s: string, g: string, extra: Record<string, string> = {}): string {
    const venvPy = path.join(this.hub.cfg.bots_path, g, '.venv', 'Scripts', 'python.exe');
    let r = s
      .replace(/\{shared\}/g, path.join(APP_ROOT, 'shared', 'python'))
      .replace(/\{python\}/g, fs.existsSync(venvPy) ? venvPy : 'python');
    for (const [k, v] of Object.entries(extra)) r = r.split(`{${k}}`).join(v);
    r = r.replace(/\{setting:([\w.-]+)\}/g, (_, key: string) => this.settingValue(g, key));
    return fill(r, this.hub.cfg, this.vars(g));
  }

  private exec(g: string, m: Manifest, step: SetupStep, args: string[], timeoutS: number,
               onLine?: (l: string) => void, extra: Record<string, string> = {}): Promise<{ code: number | null; out: string[] }> {
    const cmdRaw = step.command ?? m.bot?.launch?.command;
    if (!cmdRaw) return Promise.resolve({ code: -1, out: ['Kein Befehl: weder step.command noch bot.launch.command gesetzt'] });
    const cmd = this.fillX(cmdRaw, g, extra);
    const a = args.map((x) => this.fillX(x, g, extra));
    const cwdRaw = m.bot?.launch?.cwd ? this.fillX(m.bot.launch.cwd, g) : path.join(this.hub.cfg.bots_path, g);
    const env: Record<string, string> = { ...process.env as Record<string, string>, PYTHONIOENCODING: 'utf-8' };
    for (const [k, v] of Object.entries(m.bot?.launch?.env ?? {})) env[k] = this.fillX(v, g);
    env.DASHBOARD_GAME = g;
    env.DASHBOARD_CONFIG = path.join(CONFIG_DIR, 'config.json');
    env.DASHBOARD_LANG = this.hub.cfg.ui?.language === 'en' ? 'en' : 'de';
    if (cmdRaw.includes('{node}') && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
    return new Promise((resolve) => {
      const out: string[] = [];
      let rest = '';
      const push = (chunk: Buffer) => {
        const parts = (rest + chunk.toString('utf8')).split(/\r?\n/);
        rest = parts.pop() ?? '';
        for (const l of parts) if (l.trim()) { out.push(l); onLine?.(l); }
      };
      let child;
      try {
        child = spawn(cmd, a, { cwd: fs.existsSync(cwdRaw) ? cwdRaw : undefined, env, windowsHide: true });
      } catch (e) { resolve({ code: -1, out: [(e as Error).message] }); return; }
      const t = setTimeout(() => { try { child.kill(); } catch { /* schon weg */ } out.push(`Zeitlimit (${timeoutS} s) überschritten`); }, timeoutS * 1000);
      child.stdout?.on('data', push);
      child.stderr?.on('data', push);
      child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: [...out, e.message] }); });
      child.on('close', (code) => { clearTimeout(t); if (rest.trim()) out.push(rest); resolve({ code, out }); });
    });
  }

  // ------------------------------------------------------------ Eingabe-Schritte
  private inputValue(g: string, step: SetupStep): string {
    return step.field ? this.settingValue(g, step.field.key) : '';
  }

  /** Wert einer Einstellung: erster Account mit gesetztem Wert, sonst Standardwert aus dem Schema. */
  private settingValue(g: string, key: string): string {
    const m = this.hub.vault.readManifest(g);
    const accs = this.hub.vault.listAccounts(g);
    for (const a of accs) {
      const v = getPath(this.hub.vault.readSettings(g, a.id)?.values ?? {}, key);
      if (v !== undefined && v !== null && String(v).trim()) return String(v);
    }
    const schema = m ? this.hub.vault.readSettingsSchema(g, m) : null;
    const f = schema?.sections.flatMap((s) => s.fields).find((x) => x.key === key);
    return f?.default !== undefined && f.default !== null ? String(f.default) : '';
  }

  // ------------------------------------------------------------ Ansicht
  private build(g: string, steps: SetupStep[], d: StatusFile): SetupView {
    const out: SetupStepState[] = steps.map((s) => {
      const r = d.steps[s.id] ?? {};
      const run = this.runs.get(`${g}/${s.id}`);
      const kind = kindOf(s);
      let status: SetupStepState['status'] = 'open';
      const value = kind === 'input' ? this.inputValue(g, s) : undefined;
      if (r.status === 'skipped') status = 'skipped';
      else if (run?.running) status = 'running';
      // Eingaben zählen erst, wenn der Nutzer sie selbst gespeichert hat – ein passender Standardwert reicht nie
      else if (kind === 'input') status = value && r.status === 'done' && (!s.check || r.check_ok) ? 'done' : 'open';
      else if (s.check) status = r.check_ok ? 'done' : (run && run.code !== null && run.code !== 0 ? 'failed' : 'open');
      else if (r.status === 'done') status = 'done';
      else if (kind === 'auto' && run && run.code === 0) status = 'done';
      else if (kind === 'auto' && run && run.code !== null) status = 'failed';
      return { ...s, kind, status, message: r.message, checked_at: r.checked_at, value, log: run?.log.slice(-12) };
    });
    // Reihenfolge erzwingen: Solange ein früherer Pflichtschritt offen ist, sind spätere Schritte gesperrt
    // (sonst könnte z.B. „Emulator starten“ laufen, bevor die Instanz gewählt ist).
    let offenDavor = false;
    for (const s of out) {
      s.locked = offenDavor && s.status !== 'done' && s.status !== 'skipped';
      if (!s.optional && s.status !== 'done' && s.status !== 'skipped') offenDavor = true;
    }
    const pflicht = out.filter((s) => !s.optional);
    const complete = pflicht.every((s) => s.status === 'done' || s.status === 'skipped');
    const current = out.find((s) => !s.optional && s.status !== 'done' && s.status !== 'skipped')?.id
      ?? out.find((s) => s.status === 'open' || s.status === 'running' || s.status === 'failed')?.id ?? null;
    return { game: g, intro: this.hub.vault.readManifest(g)?.setup?.intro, steps: out, current, complete, completed_at: d.completed_at ?? null };
  }

  /** Kurzfassung für die Spielkachel (ohne Prüfbefehle auszuführen). */
  summary(g: string, m: Manifest | null): { total: number; done: number; complete: boolean } | undefined {
    const steps = m?.setup?.steps ?? [];
    if (!steps.length) return undefined;
    const d = this.read(g);
    const v = this.build(g, steps, d);
    const pflicht = v.steps.filter((s) => !s.optional);
    return { total: pflicht.length, done: pflicht.filter((s) => s.status === 'done' || s.status === 'skipped').length, complete: !!d.completed_at };
  }

  /** Ist die Einrichtung abgeschlossen (oder gibt es keine)? Bots starten erst danach. */
  isComplete(g: string, m: Manifest | null): boolean {
    if (!m?.setup?.steps?.length) return true;
    return !!this.read(g).completed_at;
  }

  async view(g: string, recheck = false): Promise<SetupView> {
    const { m, steps } = this.spec(g);
    const d = this.read(g);
    if (recheck) await Promise.all(steps.filter((s) => s.check && !this.runs.get(`${g}/${s.id}`)?.running).map((s) => this.check(g, m, s, d)));
    this.write(g, d);
    return this.finish(g, steps, d);
  }

  private finish(g: string, steps: SetupStep[], d: StatusFile): SetupView {
    const v = this.build(g, steps, d);
    if (v.complete && !d.completed_at) { d.completed_at = new Date().toISOString(); this.write(g, d); v.completed_at = d.completed_at; }
    return v;
  }

  private async check(g: string, m: Manifest, s: SetupStep, d: StatusFile): Promise<boolean> {
    const r = await this.exec(g, m, s, s.check!, s.timeout_s ?? 20);
    const rec = d.steps[s.id] ?? (d.steps[s.id] = {});
    rec.check_ok = r.code === 0;
    rec.message = r.out[r.out.length - 1] ?? (r.code === 0 ? '' : `Prüfung: Exitcode ${r.code}`);
    rec.checked_at = new Date().toISOString();
    return rec.check_ok;
  }

  // ------------------------------------------------------------ Aktionen
  async act(g: string, id: string, action: string, value?: string): Promise<SetupView & { ok: boolean; info?: string }> {
    const { m, steps } = this.spec(g);
    const s = steps.find((x) => x.id === id);
    if (!s) throw new HttpError(404, `Schritt ${id} unbekannt`);
    const d = this.read(g);
    const rec = d.steps[s.id] ?? (d.steps[s.id] = {});
    let ok = true; let info: string | undefined;
    if (['run', 'open', 'confirm', 'input', 'skip'].includes(action) && this.build(g, steps, d).steps.find((x) => x.id === s.id)?.locked)
      throw new HttpError(409, 'Bitte zuerst die Schritte davor erledigen');

    switch (action) {
      case 'check':
        if (s.check) ok = await this.check(g, m, s, d);
        break;
      case 'run': {
        if (!s.run) throw new HttpError(400, 'Schritt hat keine automatische Aktion');
        const k = `${g}/${s.id}`;
        if (this.runs.get(k)?.running) return { ...this.finish(g, steps, d), ok: false, info: 'läuft bereits' };
        const info_: RunInfo = { running: true, code: null, log: [] };
        this.runs.set(k, info_);
        delete rec.status;
        void this.exec(g, m, s, s.run, s.timeout_s ?? 600, (l) => { info_.log.push(l); if (info_.log.length > 200) info_.log.shift(); })
          .then(async (r) => {
            info_.running = false; info_.code = r.code ?? -1;
            const d2 = this.read(g);
            const rec2 = d2.steps[s.id] ?? (d2.steps[s.id] = {});
            rec2.message = r.out[r.out.length - 1] ?? '';
            if (s.check) await this.check(g, m, s, d2); else if (r.code === 0) { rec2.status = 'done'; rec2.at = new Date().toISOString(); }
            this.write(g, d2);
            this.finish(g, steps, d2);
          });
        info = 'gestartet';
        break;
      }
      case 'open': {
        if (!s.open) throw new HttpError(400, 'Schritt hat keinen Link');
        const url = this.fillX(s.open, g);
        if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) throw new HttpError(400, 'Ungültiger Link');
        spawn(process.platform === 'win32' ? 'explorer.exe' : 'xdg-open', [url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        info = 'geöffnet';
        break;
      }
      case 'confirm':
        if (s.check) {
          ok = await this.check(g, m, s, d);
          if (!ok) info = rec.message || 'Noch nicht erkannt';
        }
        if (ok) { rec.status = 'done'; rec.at = new Date().toISOString(); }
        break;
      case 'input': {
        if (!s.field) throw new HttpError(400, 'Schritt hat kein Eingabefeld');
        const v = String(value ?? '').trim();
        if (!v) { ok = false; info = 'Bitte einen Wert eingeben'; break; }
        const val: unknown = s.field.type === 'number' ? Number(v) : v;
        for (const a of this.hub.vault.listAccounts(g)) {
          const prev = this.hub.vault.readSettings(g, a.id);
          const values = setPath({ ...(prev?.values ?? {}) }, s.field.key, val);
          this.hub.saveSettings(g, a.id, { values });
        }
        rec.status = 'done'; rec.at = new Date().toISOString(); rec.value = v;
        if (s.check) ok = await this.check(g, m, s, d);
        break;
      }
      case 'skip':
        rec.status = 'skipped'; rec.at = new Date().toISOString();
        break;
      case 'reopen':
        delete rec.status; delete rec.check_ok; d.completed_at = null;
        break;
      default:
        throw new HttpError(400, `Unbekannte Aktion ${action}`);
    }
    this.write(g, d);
    return { ...this.finish(g, steps, d), ok, info };
  }

  /** Assistent erneut durchlaufen: Bestätigungen und Abschluss zurücksetzen. */
  reset(g: string): SetupView {
    const { steps } = this.spec(g);
    const d: StatusFile = { schema_version: 1, steps: {}, completed_at: null };
    this.write(g, d);
    return this.build(g, steps, d);
  }

  /** Live-Bild eines Schritts (z.B. Emulator-Bildschirm), höchstens alle 1,5 s neu. */
  async screenshot(g: string, id: string): Promise<Buffer | null> {
    const { m, steps } = this.spec(g);
    const s = steps.find((x) => x.id === id);
    if (!s?.screenshot) return null;
    const k = `${g}/${id}`;
    const c = this.shots.get(k) ?? { at: 0, busy: null, png: null };
    this.shots.set(k, c);
    if (c.busy) return c.busy;
    if (Date.now() - c.at < 1500 && c.png) return c.png;
    const out = path.join(CONFIG_DIR, 'setup', `${g}-${id}.png`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    c.busy = this.exec(g, m, s, s.screenshot, 15, undefined, { out }).then((r) => {
      c.busy = null; c.at = Date.now();
      try { c.png = r.code === 0 ? fs.readFileSync(out) : null; } catch { c.png = null; }
      return c.png;
    });
    return c.busy;
  }
}

