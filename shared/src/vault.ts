// Obsidian-Adapter: reiner Dateisystemzugriff auf den Vault-Bereich (z.B. <vault>/Bots).
// Kennt KEIN Spiel – ein Spiel ist jeder Unterordner mit manifest.yaml.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { checkFieldTypes, checkVersion } from './compat';
import { formatLogLine, localDate, logFileHeader, parseLogLine } from './logformat';
import { parseFirstTable, parseFrontmatter, stringifyFrontmatter } from './markdown';
import type {
  AccountMeta, BotState, CompatIssue, DashboardSchemaFile, DataSet, LogEntry, Manifest,
  PresetFile, SettingsFile, SettingsSchema, WatchdogAlert, WatchdogCase,
} from './types';

export class Vault {
  constructor(public readonly root: string) {}

  // ------------------------------------------------------------ Pfade
  p(...parts: string[]): string { return path.join(this.root, ...parts); }
  gameDir(game: string): string { return this.p(safeName(game)); }

  /** Löst einen relativen Pfad sicher im Vault auf (kein Ausbruch per ..). */
  resolveInside(rel: string): string | null {
    const abs = path.resolve(this.root, rel);
    const root = path.resolve(this.root);
    return abs === root || abs.startsWith(root + path.sep) ? abs : null;
  }

  exists(): boolean { return fs.existsSync(this.root); }

  // ------------------------------------------------------------ Dashboard-Schema
  readSharedSchema(): DashboardSchemaFile | null {
    return readJson<DashboardSchemaFile>(this.p('_shared', 'schema.json'));
  }

  // ------------------------------------------------------------ Spiele
  listGames(): string[] {
    if (!this.exists()) return [];
    return fs.readdirSync(this.root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && fs.existsSync(this.p(d.name, 'manifest.yaml')))
      .map((d) => d.name)
      .sort();
  }

  readManifest(game: string, issues: CompatIssue[] = []): Manifest | null {
    const file = path.join(game, 'manifest.yaml');
    const m = readYaml<Manifest>(this.p(file), issues, file);
    if (!m) return null;
    checkVersion('manifest', file, m.schema_version, issues);
    m.id = m.id || game;
    m.features = m.features ?? {};
    m.data_sources = m.data_sources ?? {};
    return m;
  }

  readSettingsSchema(game: string, m: Manifest, issues: CompatIssue[] = []): SettingsSchema | null {
    const file = path.join(game, m.settings_schema || 'settings-schema.yaml');
    const s = readYaml<SettingsSchema>(this.p(file), issues, file);
    if (!s) return null;
    checkVersion('settings_schema', file, s.schema_version, issues);
    s.sections = s.sections ?? [];
    checkFieldTypes(s, file, issues);
    return s;
  }

  // ------------------------------------------------------------ data/*.md
  readDataSet(game: string, name: string, rel: string, issues: CompatIssue[] = []): DataSet | null {
    const file = this.p(game, rel);
    if (!fs.existsSync(file)) {
      issues.push({ severity: 'warn', file: path.join(game, rel), kind: 'data', message: 'Datendatei fehlt' });
      return null;
    }
    const { data, body } = parseFrontmatter<Record<string, unknown>>(fs.readFileSync(file, 'utf8'));
    checkVersion('data', path.join(game, rel), data.schema_version, issues);
    const { columns, rows } = parseFirstTable(body);
    const idCol = String(data.id_column ?? (columns.includes('id') ? 'id' : columns[0] ?? 'id'));
    const labelCol = String(data.label_column ?? (columns.includes('name') ? 'name' : idCol));
    return {
      name,
      schema_version: Number(data.schema_version ?? 0),
      id_column: idCol,
      label_column: labelCol,
      columns,
      entries: rows.filter((r) => r[idCol]),
      updated_at: data.updated_at ? String(data.updated_at) : undefined,
      game_version: data.game_version ? String(data.game_version) : undefined,
    };
  }

  readAllData(game: string, m: Manifest, issues: CompatIssue[] = []): Record<string, DataSet> {
    const out: Record<string, DataSet> = {};
    for (const [name, rel] of Object.entries(m.data_sources ?? {})) {
      const ds = this.readDataSet(game, name, rel, issues);
      if (ds) out[name] = ds;
    }
    return out;
  }

  /** Neue Zeilen an eine Datentabelle anhängen (für Bots, die die DB selbst pflegen). */
  appendDataRows(game: string, rel: string, rows: Record<string, string>[]): void {
    const file = this.p(game, rel);
    const text = fs.readFileSync(file, 'utf8');
    const { columns } = parseFirstTable(parseFrontmatter(text).body);
    const lines = rows.map((r) => `| ${columns.map((c) => (r[c] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`);
    // nach der letzten Tabellenzeile einfügen
    const all = text.split(/\r?\n/);
    let last = -1;
    all.forEach((l, i) => { if (/^\s*\|.*\|\s*$/.test(l)) last = i; });
    all.splice(last + 1, 0, ...lines);
    writeAtomic(file, all.join('\n'));
  }

  // ------------------------------------------------------------ Accounts
  listAccounts(game: string, issues: CompatIssue[] = []): AccountMeta[] {
    const dir = this.p(game, 'accounts');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .map((f) => this.readAccount(game, f.replace(/\.md$/, ''), issues))
      .filter((a): a is AccountMeta => !!a && a.enabled !== false)
      .sort((a, b) => a.id.localeCompare(b.id, 'de', { numeric: true }));
  }

  readAccount(game: string, acc: string, issues: CompatIssue[] = []): AccountMeta | null {
    const rel = path.join(game, 'accounts', `${safeName(acc)}.md`);
    const file = this.p(rel);
    if (!fs.existsSync(file)) return null;
    const { data, body } = parseFrontmatter<AccountMeta>(fs.readFileSync(file, 'utf8'));
    checkVersion('account', rel, data.schema_version, issues);
    return { ...data, id: data.id ?? acc, name: data.name ?? acc, game, notes: body.trim() };
  }

  // ------------------------------------------------------------ Settings
  settingsPath(game: string, acc: string): string { return this.p(game, 'settings', `${safeName(acc)}.yaml`); }

  readSettings(game: string, acc: string, issues: CompatIssue[] = []): SettingsFile | null {
    const rel = path.join(game, 'settings', `${safeName(acc)}.yaml`);
    const s = readYaml<SettingsFile>(this.p(rel), issues, rel, true);
    if (s) checkVersion('settings', rel, s.schema_version, issues);
    return s;
  }

  writeSettings(game: string, acc: string, s: SettingsFile): void {
    const header = '# Vom Dashboard geschrieben. Der Bot liest diese Datei.\n# Manuelle Änderungen sind erlaubt – das Dashboard lädt sie live nach.\n';
    writeAtomic(this.settingsPath(game, acc), header + YAML.stringify(s));
  }

  // ------------------------------------------------------------ Presets
  presetPath(game: string, name: string): string { return this.p('presets', `${safeName(game)}_${safeName(name)}.yaml`); }

  readPreset(game: string, name: string, issues: CompatIssue[] = []): PresetFile | null {
    const rel = path.join('presets', `${game}_${name}.yaml`);
    const p = readYaml<PresetFile>(this.p(rel), issues, rel, true);
    if (p) checkVersion('preset', rel, p.schema_version, issues);
    return p;
  }

  writePreset(game: string, name: string, p: PresetFile): void {
    writeAtomic(this.presetPath(game, name), YAML.stringify(p));
  }

  // ------------------------------------------------------------ Setups (vom Nutzer gespeicherte Einstellungen)
  setupPath(game: string, name: string): string { return this.p(game, 'setups', `${safeName(name)}.yaml`); }

  listSetups(game: string): { name: string; updated_at: string | null }[] {
    const dir = this.p(game, 'setups');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => {
      const s = readYaml<{ name?: string; updated_at?: string }>(path.join(dir, f), [], f, true);
      return { name: s?.name ?? f.slice(0, -5), updated_at: s?.updated_at ?? null };
    }).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  readSetup(game: string, name: string): { name: string; values: Record<string, unknown> } | null {
    return readYaml(this.setupPath(game, name), [], `${game}/setups/${name}.yaml`, true);
  }

  writeSetup(game: string, name: string, values: Record<string, unknown>): void {
    writeAtomic(this.setupPath(game, name), '# Setup aus dem Control Center (Custom → Setups)\n'
      + YAML.stringify({ name, updated_at: new Date().toISOString(), values }));
  }

  deleteSetup(game: string, name: string): boolean {
    const f = this.setupPath(game, name);
    if (!fs.existsSync(f)) return false;
    fs.unlinkSync(f);
    return true;
  }

  // ------------------------------------------------------------ State
  statePath(game: string, acc: string): string { return this.p(game, 'state', `${safeName(acc)}.json`); }

  readState(game: string, acc: string, issues: CompatIssue[] = []): BotState | null {
    const s = readJson<BotState>(this.statePath(game, acc));
    if (s) checkVersion('state', path.join(game, 'state', `${acc}.json`), s.schema_version, issues);
    return s;
  }

  writeState(game: string, acc: string, s: BotState): void {
    writeAtomic(this.statePath(game, acc), JSON.stringify(s, null, 2));
  }

  // ------------------------------------------------------------ Logs
  logPath(game: string, acc: string, date: string): string {
    return this.p(game, 'logs', `${safeName(acc)}_${date}.md`);
  }

  appendLog(game: string, acc: string, e: LogEntry): void {
    const date = localDate(new Date(e.ts));
    const file = this.logPath(game, acc, date);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, logFileHeader(game, acc, date), 'utf8');
    }
    fs.appendFileSync(file, formatLogLine(e) + '\n', 'utf8');
  }

  listLogDates(game: string, acc: string): string[] {
    const dir = this.p(game, 'logs');
    if (!fs.existsSync(dir)) return [];
    const prefix = `${safeName(acc)}_`;
    return fs.readdirSync(dir)
      .filter((f) => f.startsWith(prefix) && /_\d{4}-\d{2}-\d{2}\.md$/.test(f))
      .map((f) => f.slice(prefix.length, -3))
      .sort()
      .reverse();
  }

  readLog(game: string, acc: string, date: string): LogEntry[] {
    const file = this.logPath(game, acc, date);
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split(/\r?\n/)
      .map((l) => parseLogLine(l, date))
      .filter((e): e is LogEntry => !!e);
  }

  /** Letzte n Logzeilen (heute, ggf. gestern). */
  tailLog(game: string, acc: string, n: number): LogEntry[] {
    const dates = this.listLogDates(game, acc).slice(0, 2);
    let out: LogEntry[] = [];
    for (const d of dates) {
      out = [...this.readLog(game, acc, d), ...out];
      if (out.length >= n) break;
    }
    return out.slice(-n);
  }

  saveScreenshot(game: string, acc: string, data: Buffer, ext: string, tag = 'shot'): string {
    const rel = path.join('logs', 'screenshots', `${safeName(acc)}_${stamp()}_${safeName(tag)}.${ext}`);
    const abs = this.p(game, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
    return rel.replace(/\\/g, '/');
  }

  // ------------------------------------------------------------ Watchdog
  appendWatchdogLog(a: WatchdogAlert): void {
    const date = localDate(new Date(a.ts));
    const file = this.p('watchdog', 'logs', `${date}.md`);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `---\nschema_version: 1\ndate: ${date}\n---\n\n# Watchdog ${date}\n\nFormat: \`- Zeit | L-Stufe | Code | Spiel/Account | Maßnahme | Meldung\`\n\n`, 'utf8');
    }
    const t = new Date(a.ts).toTimeString().slice(0, 8);
    const who = a.game ? `${a.game}/${a.account ?? '-'}` : '-';
    fs.appendFileSync(file, `- ${t} | L${a.level} | ${a.code} | ${who} | ${a.action_taken ?? '-'} | ${a.title}: ${a.message.replace(/\r?\n/g, ' ')}\n`, 'utf8');
  }

  writeCase(c: WatchdogCase): void {
    const file = this.p('watchdog', 'cases', `${safeName(c.id)}.md`);
    const { last_log, description, suggestion, ...front } = c;
    const shot = c.screenshot ? `\n## Screenshot\n\n![[${c.screenshot}]]\n` : '';
    const body = `\n# ${c.title}\n\n${description}\n\n## Vorschlag\n\n${suggestion ?? '–'}\n${shot}\n## Letztes Log\n\n\`\`\`\n${last_log.join('\n')}\n\`\`\`\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, stringifyFrontmatter({ ...front, description, suggestion: suggestion ?? null, last_log } as Record<string, unknown>, body));
  }

  listCases(): WatchdogCase[] {
    const dir = this.p('watchdog', 'cases');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
      const { data } = parseFrontmatter<WatchdogCase>(fs.readFileSync(path.join(dir, f), 'utf8'));
      return { ...data, last_log: data.last_log ?? [] };
    }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }

  readCase(id: string): WatchdogCase | null {
    const file = this.p('watchdog', 'cases', `${safeName(id)}.md`);
    if (!fs.existsSync(file)) return null;
    const { data } = parseFrontmatter<WatchdogCase>(fs.readFileSync(file, 'utf8'));
    return { ...data, last_log: data.last_log ?? [] };
  }
}

// ------------------------------------------------------------ Helfer
export function safeName(s: string): string {
  return String(s).replace(/[^\p{L}\p{N}_\-. ]/gu, '_').replace(/\.\.+/g, '_');
}

export function stamp(d = new Date()): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
}

function readYaml<T>(file: string, issues: CompatIssue[], rel: string, optional = false): T | null {
  if (!fs.existsSync(file)) {
    if (!optional) issues.push({ severity: 'error', file: rel, kind: 'manifest', message: 'Datei fehlt' });
    return null;
  }
  try {
    return YAML.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as T;
  } catch (e) {
    issues.push({ severity: 'error', file: rel, kind: 'manifest', message: `YAML-Fehler: ${(e as Error).message.split('\n')[0]}` });
    return null;
  }
}

export function readJson<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as T;
  } catch {
    return null;   // halb geschriebene Datei – beim nächsten Event erneut lesen
  }
}

/** Schreibt über eine temporäre Datei; unter Windows mit Fallback, falls die Zieldatei gesperrt ist. */
export function writeAtomic(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  for (let i = 0; i < 5; i++) {
    try { fs.renameSync(tmp, file); return; } catch { /* gesperrt – kurz erneut */ }
    const until = Date.now() + 20; while (Date.now() < until) { /* busy wait */ }
  }
  fs.writeFileSync(file, content);
  try { fs.unlinkSync(tmp); } catch { /* egal */ }
}
