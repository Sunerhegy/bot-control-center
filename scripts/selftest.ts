// Selbsttest (npm test): prüft Vault-Vorlage, Parser und Schema-Kompatibilität ohne laufende Dienste.
import crypto from 'node:crypto';
import { cmpVersion, latestLabel, parseRefs, sameAsTree } from '../dashboard-core/server/src/updates';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFieldTypes, KNOWN_FIELD_TYPES } from '../shared/src/compat';
import { auftraegeFuer, auftragLoeschen, auftragMerken, leseAuftraege, moeglicheModi, pruefeEingriff } from '../shared/src/ki';
import { symptomFinden } from '../watchdog/src/aufsicht';
import { initVault, installBotIntoVault } from '../shared/src/install';
import { formatLogLine, parseLogLine } from '../shared/src/logformat';
import { parseFirstTable } from '../shared/src/markdown';
import { defaultsFromSchema, evalCondition, getPath, setPath } from '../shared/src/values';
import { Vault } from '../shared/src/vault';
import { SetupManager } from '../dashboard-core/server/src/setup';
import type { Hub } from '../dashboard-core/server/src/hub';
import type { CompatIssue, LogEntry, SettingsSchema } from '../shared/src/types';

let fails = 0;
const ok = (cond: unknown, name: string) => {
  console.log(`${cond ? '✔' : '✘'} ${name}`);
  if (!cond) fails++;
};

const repo = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-selftest-'));
const rep = initVault(repo, tmp, { mitBots: false });      // nur das Dashboard selbst prüfen, keine installierten Bots
ok(rep.created.length >= 3, `Vault-Vorlage angelegt (${rep.created.length} Dateien)`);
ok(new Vault(tmp).listGames().length === 0, 'Frische Installation ist leer (keine Spiele)');
// Testdaten: das Beispiel-Spiel aus examples/ wie einen installierten Bot in den Test-Vault legen
const rep1 = installBotIntoVault(tmp, path.join(repo, 'examples', 'demo-game', 'obsidian'));
ok(rep1.created.length >= 8, `Beispiel-Bot angemeldet (${rep1.created.length} Dateien)`);
const rep2 = initVault(repo, tmp, { mitBots: false });
ok(rep2.created.length === 0, 'Zweites Init überschreibt nichts');

const v = new Vault(tmp);
const games = v.listGames();
ok(games.length >= 1, `Spiele gefunden: ${games.join(', ')}`);

for (const g of games) {
  const issues: CompatIssue[] = [];
  const m = v.readManifest(g, issues)!;
  const s = v.readSettingsSchema(g, m, issues)!;
  const data = v.readAllData(g, m, issues);
  const accs = v.listAccounts(g, issues);
  for (const p of m.presets ?? []) ok(v.readPreset(g, p, issues), `${g}: Preset ${p}`);
  ok(m && s, `${g}: Manifest + Schema lesbar`);
  ok(Object.values(data).every((d) => d.entries.length > 0), `${g}: Datendateien (${Object.entries(data).map(([k, d]) => `${k}=${d.entries.length}`).join(', ')})`);
  ok(accs.length > 0, `${g}: Accounts (${accs.map((a) => a.id).join(', ')})`);
  ok(issues.filter((i) => i.severity === 'error').length === 0, `${g}: keine Kompatibilitätsfehler ${issues.map((i) => i.message).join('; ')}`);
  const types = s.sections.flatMap((x) => x.fields.map((f) => f.type));
  ok(types.every((t) => (KNOWN_FIELD_TYPES as readonly string[]).includes(t)), `${g}: alle Feldtypen bekannt`);
  const d = defaultsFromSchema(s);
  ok(Object.keys(d).length > 0, `${g}: Defaults aus Schema (${Object.keys(d).join(', ')})`);
}
const all = new Set(games.flatMap((g) => v.readSettingsSchema(g, v.readManifest(g)!)!.sections.flatMap((x) => x.fields.map((f) => f.type))));
ok(KNOWN_FIELD_TYPES.filter((t) => !['entity-picker', 'textarea'].includes(t)).every((t) => all.has(t)), `Beispieldaten nutzen alle Feldtypen: ${[...all].join(', ')}`);

const t = parseFirstTable('x\n| ID | Name |\n|---|---|\n| a | [[Link\\|Alpha]] |\n| b | **Beta** |\n');
ok(t.rows.length === 2 && t.rows[0].name === 'Alpha' && t.rows[1].name === 'Beta', 'Markdown-Tabelle + Wikilinks');

const line = formatLogLine({ ts: new Date('2026-10-06T12:34:56').toISOString(), level: 'warn', action: 'x', mode: 'm', node_id: 'n', message: 'a | b' });
const back = parseLogLine(line, '2026-10-06');
ok(back && back.level === 'warn' && back.node_id === 'n' && back.message === 'a / b', 'Log-Zeile hin und zurück');

const o = setPath({}, 'a.b.c', 1);
ok(getPath(o, 'a.b.c') === 1, 'setPath/getPath');
ok(evalCondition({ all: [{ field: 'a.b.c', equals: 1 }, { field: 'x', truthy: false }] }, o), 'Bedingungen');

v.appendLog('demo-game', 'account-1', { ts: new Date().toISOString(), level: 'info', action: 'test', message: 'hallo' });
ok(v.tailLog('demo-game', 'account-1', 5).some((e) => e.message === 'hallo'), 'Log schreiben/lesen');

// ---- Feldtyp-Synonyme (Bot-KIs schreiben gern "boolean")
const sch = { schema_version: 1, sections: [{ id: 's', label: 'S', fields: [{ key: 'a', type: 'boolean', label: 'A' }] }] } as unknown as SettingsSchema;
const iss: CompatIssue[] = [];
checkFieldTypes(sch, 'x', iss);
ok(sch.sections[0].fields[0].type === 'toggle' && iss.length === 0, 'Feldtyp "boolean" wird als Schalter angezeigt');

// ---- Ollama-Watchdog: Erkennung + feste Sicherheitsregeln
const jetzt = Date.now();
const L = (m: string, i: number) => ({ ts: new Date(jetzt - (12 - i) * 5000).toISOString(), level: 'info', action: 'x', message: m }) as LogEntry;
const energie = Array.from({ length: 12 }, (_, i) => L(`IDLE energy=${i % 10} hand=['spark']`, i));
ok(symptomFinden(energie, jetzt, 'running')?.art === 'schleife', 'Aufsicht: 12 gleiche Zeilen = Schleife');
ok(symptomFinden(energie, jetzt, 'running', [/^IDLE energy=/i]) === null, 'Aufsicht: normale Wiederholung (rules.yaml normal) zählt nicht');
ok(symptomFinden([...energie.slice(0, 11), L('AUTHENTIFIZIERUNG: Code eingeben', 11)], jetzt, 'running') === null, 'Aufsicht: Code-Abfrage nie anfassen');
const acc = v.listAccounts('demo-game')[0].id;
ok(!pruefeEingriff(v, 'demo-game', acc, 'neustart', 'stopped', { vonKi: true }).ok, 'KI startet nie einen gestoppten Bot');
ok(!pruefeEingriff(v, 'demo-game', acc, 'stopp', 'running', { vonKi: true }).ok, 'KI stoppt nie selbst');
ok(!pruefeEingriff(v, 'demo-game', acc, 'weiter', 'paused', { vonKi: true }).ok, 'KI setzt fremde Pausen nicht fort');
ok(pruefeEingriff(v, 'demo-game', acc, 'weiter', 'paused', { vonKi: true, pausiertVonKi: true }).ok, 'KI setzt eigene Pause fort');
ok(pruefeEingriff(v, 'demo-game', acc, 'pause', 'running', { vonKi: true }).ok, 'KI darf pausieren');
ok(!pruefeEingriff(v, 'demo-game', acc, 'start', 'stopped', { vonKi: false }).ok, '„start“ ist kein KI-Eingriff');
ok(!pruefeEingriff(v, 'demo-game', acc, 'modus', 'running', { vonKi: true, modus: 'ladder' }).ok, 'Pokal/Ladder nie als KI-Modus');
ok(!moeglicheModi(v, 'demo-game', acc).some((m) => /ladder|pokal/i.test(`${m.id} ${m.label}`)), 'Modusliste ohne Pokal/Ladder');
fs.writeFileSync(v.p('demo-game', 'accounts', 'test-haupt.md'), [
  '---', 'schema_version: 1', 'id: test-haupt', 'name: Haupt', 'game: demo-game', 'enabled: true', 'tags: [hauptaccount, geschützt]', '---', '',
].join('\n'));
const modi = moeglicheModi(v, 'demo-game', 'test-haupt');
ok(modi.length > 0 && !pruefeEingriff(v, 'demo-game', 'test-haupt', 'modus', 'running', { vonKi: false, modus: modi[0].id }).ok, 'Geschützter Account: kein Moduswechsel');
const au = auftragMerken(v, 'wenn der Bot hängt, neu starten', 'other-game');
ok(auftraegeFuer(v, 'other-game', 'main').some((a) => a.id === au.id) && !auftraegeFuer(v, 'demo-game', acc).length, 'Daueraufträge je Spiel');
ok(auftragLoeschen(v, au.id) && leseAuftraege(v).length === 0, 'Dauerauftrag löschen');

// ---- Einrichtungs-Assistent: ein Bot, der schon lief, wird durch ein Update mit Assistent nicht gesperrt
const setup = new SetupManager({ vault: v, cfg: { bots_path: tmp } } as unknown as Hub);
const mitSetup = { ...v.readManifest('demo-game')!, setup: { steps: [{ id: 'a', title: 'A' }] } };
fs.rmSync(v.p('demo-game', 'setup'), { recursive: true, force: true });
for (const x of v.listAccounts('demo-game')) fs.rmSync(v.p('demo-game', 'state', `${x.id}.json`), { force: true });
ok(!setup.isComplete('demo-game', mitSetup), 'Assistent: neuer Bot ist gesperrt');
fs.mkdirSync(v.p('demo-game', 'state'), { recursive: true });
fs.writeFileSync(v.p('demo-game', 'state', `${acc}.json`), JSON.stringify({ schema_version: 1, game: 'demo-game', account: acc, status: 'stopped', started_at: new Date().toISOString() }));
ok(setup.isComplete('demo-game', mitSetup), 'Assistent: Bot, der schon lief, gilt als eingerichtet');
fs.mkdirSync(v.p('demo-game', 'setup'), { recursive: true });
fs.writeFileSync(v.p('demo-game', 'setup', 'status.json'), JSON.stringify({ schema_version: 1, steps: {}, completed_at: null }));
ok(!setup.isComplete('demo-game', mitSetup), 'Assistent: „erneut durchlaufen“ sperrt wieder');

// ---- Update-Suche
const a40 = 'a'.repeat(40), b40 = 'b'.repeat(40), c40 = 'c'.repeat(40);
const refs = parseRefs(`001e# service=git-upload-pack\n00000159${a40} HEAD\0multi_ack\n003d${a40} refs/heads/main\n003e${c40} refs/tags/v1.10.0\n0041${a40} refs/tags/v1.10.0^{}\n003e${b40} refs/tags/v1.9.0\n0000`);
ok(refs?.sha === a40 && refs.tags['v1.10.0'] === a40 && latestLabel(refs) === 'v1.10.0', 'Update: Version aus Git-Verweisen lesen');
ok(latestLabel({ sha: c40, tags: { 'v1.9.0': b40, 'v1.10.0': a40 } }) === 'v1.10.0+ccccccc', 'Update: Stand nach der letzten Version');
ok(cmpVersion('1.10.0', 'v1.9.3') > 0 && cmpVersion('v1.4.1', '1.4.1+abc') === 0, 'Update: Versionen vergleichen');
const bot = path.join(tmp, '_update'); fs.mkdirSync(path.join(bot, 'core'), { recursive: true });
fs.writeFileSync(path.join(bot, 'main.py'), 'print(1)\r\n'); fs.writeFileSync(path.join(bot, 'core', 'a.py'), 'x = 1\n');
const blob = (s: string) => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(s)}\0${s}`).digest('hex');
const baum = [{ path: 'main.py', sha: blob('print(1)\n') }, { path: 'core/a.py', sha: blob('x = 1\n') }, { path: 'installer/x.py', sha: a40 }];
ok(sameAsTree(bot, baum, 'bot'), 'Update: gleicher Stand trotz anderer Zeilenenden');
ok(!sameAsTree(bot, [...baum, { path: 'core/neu.py', sha: a40 }], 'bot'), 'Update: fehlende Datei = neue Version');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} Test(s) fehlgeschlagen` : '\nAlle Tests grün');
process.exit(fails ? 1 : 0);
