// OLLAMA-WATCHDOG (KI-Aufsicht): schaut laufend in alle laufenden Bots,
// analysiert die Spiele und greift bei Fehlern ein.
//
// Je Runde (alle `interval_s`, Standard 90 s):
//  1. Von der KI pausierte Bots nach Ablauf wieder fortsetzen (nur eigene Pausen, nie die des Nutzers).
//  2. Nachprüfung nach einem Eingriff (`pruef_s`): Symptom weg? → im Wissensspeicher als geprüft merken, sonst L3.
//  3. Feste Erkennung (ohne KI): lange still, Endlosschleife, viele Hänger-Warnungen. Normale Wiederholungen
//     (rules.yaml → aufsicht.normal, z.B. Elixier-Zeilen im Match) zählen nicht.
//  4. Bei einem Symptom: geprüfte Lösung aus wissen.json – sonst Ollama mit Logs + Zustand + Spielbild + Daueraufträgen.
//     Antwort = genau eine Aktion aus der Whitelist (nichts | neustart | pause | weiter | modus | melden), danach feste
//     Sicherheitsprüfung (shared/src/ki.ts → pruefeEingriff).
//  5. Spielanalyse: alle `analyse_min` (Standard 20) je laufendem Bot ein kurzer Bericht (Vault + Chat) – bei
//     Problemen mit Eingriff aus derselben Whitelist. Pro Runde höchstens eine Analyse (Ollama läuft auf der CPU).
// Nie: Code aus der KI ausführen, gestoppte Bots starten, Code-Abfragen/Anti-Bot-Prüfungen/Handy-Pause anfassen.
import fs from 'node:fs';
import {
  type Analyse, analyseSpeichern, auftraegeFuer, auftraegeText, befehlFuer, holeBild, KI_AKTIONEN, type KiAktion,
  leseLetzteAnalysen, logsText, moeglicheModi, pruefeEingriff, SICHERHEITSREGELN, zustandText,
} from '../../shared/src/ki';
import { ollamaChat, ollamaStatus, ollamaWarmup, parseJsonAnswer } from '../../shared/src/ollama';
import type { KiEreignisPayload } from '../../shared/src/protocol';
import type { AlertLevel, AppConfig, LogEntry, WatchdogAlert } from '../../shared/src/types';
import type { Vault } from '../../shared/src/vault';

export { KI_AKTIONEN as AKTIONEN };
type Aktion = KiAktion;

export interface AufsichtBot { game: string; account: string; status: string; restarts: number[] }
export interface AufsichtOpts { interval_s?: number; pruef_s?: number; analyse_min?: number; bilder?: boolean; normal?: string[]; pause_max_min?: number }
export interface AufsichtDeps {
  cfg: AppConfig;
  vault: Vault;
  bots: () => AufsichtBot[];
  restart: (b: AufsichtBot, reason: string) => string;
  /** Befehl direkt an den Bot (pause/resume/force_task). false = Bot nicht verbunden. */
  command: (b: AufsichtBot, action: 'pause' | 'resume' | 'force_task', reason: string, task?: string) => boolean;
  alert: (level: AlertLevel, code: string, title: string, message: string, extra?: Partial<WatchdogAlert>) => unknown;
  ereignis: (p: KiEreignisPayload) => void;
  log: (...a: unknown[]) => void;
}

interface Symptom { art: string; sig: string; text: string }
interface Wissen { [sig: string]: { aktion: Aktion; modus?: string; erfolge: number; fehlschlaege: number; zuletzt: string; beispiel: string } }
interface Offen { sig: string; aktion: Aktion; modus?: string; bis: number; symptom: Symptom }
interface Entscheidung { aktion: Aktion; modus?: string; minuten?: number; quelle: string; grund: string }

const SICHERHEIT = /AUTHENTIF|SICHERHEIT|HANDY|KONTO AUF ANDEREM|WARTUNG|CAPTCHA|CODE.?ABFRAGE/i;
const HAENGER = /HAENGT|HÄNGT|nicht erreicht|unklar|Standbild|unbekannter Bildschirm|wirkt nicht/i;
const AKTIV = ['running', 'starting'];

const norm = (m: string) => m.replace(/\d+([.,:]\d+)*/g, '#').replace(/\s+/g, ' ').trim().slice(0, 90);

export function symptomFinden(logs: LogEntry[], jetzt: number, status: string, normal: RegExp[] = []): Symptom | null {
  if (!logs.length) return null;
  const letzte = logs[logs.length - 1];
  if (SICHERHEIT.test(letzte.message) || letzte.action === 'sicherheit' || letzte.action === 'handy_pause') return null;
  // a) lange still, obwohl der Bot "läuft"
  const still = (jetzt - Date.parse(letzte.ts)) / 60000;
  if (status === 'running' && still > 12) {          // Royal Rumble: ~6 min ohne Logzeile ist normal
    return { art: 'still', sig: `still|${norm(letzte.message).slice(0, 40)}`, text: `${Math.round(still)} min keine Logzeile, letzte: ${letzte.message}` };
  }
  // b) Endlosschleife: dieselbe Meldung (Zahlen egal) in 8 der letzten 12 Zeilen – normale Wiederholungen ausgenommen
  const fenster = logs.slice(-12).map((e) => e.message).filter((m) => !normal.some((r) => r.test(m))).map(norm);
  if (fenster.length >= 10) {
    const zaehl = new Map<string, number>();
    for (const m of fenster) zaehl.set(m, (zaehl.get(m) ?? 0) + 1);
    const [haeufig, n] = [...zaehl.entries()].sort((a, b) => b[1] - a[1])[0];
    if (n >= 8) return { art: 'schleife', sig: `schleife|${haeufig.slice(0, 60)}`, text: `${n}× in Folge: ${haeufig}` };
  }
  // c) viele Hänger-Warnungen in den letzten 10 Minuten
  const neu = logs.filter((e) => jetzt - Date.parse(e.ts) < 600_000 && HAENGER.test(e.message));
  if (neu.length >= 3) {
    return { art: 'haenger', sig: `haenger|${norm(neu[neu.length - 1].message).slice(0, 60)}`, text: neu.slice(-3).map((e) => e.message).join(' / ') };
  }
  return null;
}

const AKTIONS_TEXT = 'Wähle GENAU EINE Aktion: "nichts" (Bot macht Fortschritt oder wartet berechtigt), "neustart" (Bot hängt, '
  + 'Neustart löst es meist), "pause" (Bot richtet Schaden an oder verschwendet Versuche – mit "minuten" 5–60), '
  + '"weiter" (nur wenn DU ihn pausiert hast und der Grund weg ist), "modus" (in einen anderen erlaubten Modus wechseln – '
  + 'mit "modus": id aus der Liste), "melden" (der Mensch muss schauen).';

export function startAufsicht(d: AufsichtDeps, o: AufsichtOpts = {}): { stop: () => void; status: () => unknown } {
  const intervalS = Math.max(30, o.interval_s ?? 90);
  const pruefS = o.pruef_s ?? 180;
  const analyseMs = Math.max(5, o.analyse_min ?? 20) * 60_000;
  const bilder = o.bilder !== false;
  const pauseMax = o.pause_max_min ?? 60;
  const normal = (o.normal ?? []).flatMap((s) => { try { return [new RegExp(s, 'i')]; } catch { return []; } });
  const datei = d.vault.p('watchdog', 'wissen.json');
  const offen = new Map<string, Offen>();
  const zuletzt = new Map<string, number>();
  const gemeldet = new Map<string, number>();          // sig -> Zeit: dasselbe nicht alle 90 s erneut melden
  const pausen = new Map<string, { bis: number; grund: string }>();
  const analysiert = new Map<string, number>();
  for (const a of leseLetzteAnalysen(d.vault)) analysiert.set(`${a.game}/${a.account}`, Date.parse(a.ts));
  let laeuft = false;
  let kiWarAn = !!d.cfg.ai.enabled;

  const lesen =(): Wissen => { try { return JSON.parse(fs.readFileSync(datei, 'utf8')) as Wissen; } catch { return {}; } };
  const merken = (sig: string, aktion: Aktion, modus: string | undefined, ok: boolean, beispiel: string) => {
    if (!['neustart', 'pause', 'modus'].includes(aktion)) return;        // „melden“/„nichts“ lösen nichts – nicht lernen
    const w = lesen();
    const e = w[sig] ?? { aktion, erfolge: 0, fehlschlaege: 0, zuletzt: '', beispiel };
    if (e.aktion !== aktion || e.modus !== modus) Object.assign(e, { aktion, modus, erfolge: 0, fehlschlaege: 0 });
    if (ok) e.erfolge++; else e.fehlschlaege++;
    e.zuletzt = new Date().toISOString();
    e.beispiel = beispiel.slice(0, 200);
    w[sig] = e;
    try { fs.writeFileSync(datei, JSON.stringify(w, null, 1), 'utf8'); } catch (x) { d.log('wissen.json nicht schreibbar', x); }
  };

  const sprache = () => (d.cfg.ui?.language === 'en' ? 'Englisch' : 'Deutsch');   // Umschalter DE/EN im Dashboard
  const bild = async (b: AufsichtBot) => (bilder ? holeBild(d.cfg, d.vault, b.game, b.account) : null);

  const kontext = (b: AufsichtBot, logs: LogEntry[], n: number) => {
    const modi = moeglicheModi(d.vault, b.game, b.account).map((m) => `${m.id} (${m.label})`).join(', ') || '–';
    return `Spiel/Account: ${b.game}/${b.account}\n${zustandText(d.vault.readState(b.game, b.account))}\n`
      + `Erlaubte Modi für "modus": ${modi}\n`
      + `Daueraufträge des Nutzers:\n${auftraegeText(auftraegeFuer(d.vault, b.game, b.account))}\n`
      + `Letzte Logzeilen:\n${logsText(logs, n)}`;
  };

  const leseEntscheidung = (raw: string | null): Omit<Entscheidung, 'quelle'> | null => {
    const a = parseJsonAnswer<{ aktion?: string; modus?: string; minuten?: number; grund?: string; bericht?: string; bewertung?: string }>(raw);
    if (!a || !(KI_AKTIONEN as readonly string[]).includes(String(a.aktion))) return null;
    return { aktion: a.aktion as Aktion, modus: a.modus ? String(a.modus) : undefined, minuten: Number(a.minuten) || undefined, grund: String(a.grund ?? '').slice(0, 200) };
  };

  async function entscheiden(b: AufsichtBot, s: Symptom, logs: LogEntry[]): Promise<Entscheidung & { bild?: boolean }> {
    const bekannt = lesen()[s.sig];
    if (bekannt && bekannt.erfolge >= 1 && bekannt.erfolge > bekannt.fehlschlaege) {
      return { aktion: bekannt.aktion, modus: bekannt.modus, quelle: 'wissen', grund: `geprüfte Lösung (${bekannt.erfolge}× geholfen)` };
    }
    const img = await bild(b);
    const raw = await ollamaChat(d.cfg,
      'Du bist der Watchdog über einen Spiele-Bot. Ein Problem wurde erkannt. Du bekommst Zustand, Logzeilen, '
      + `Daueraufträge des Nutzers${img ? ' und das aktuelle Spielbild' : ''}. ${AKTIONS_TEXT} `
      + 'Beachte die Daueraufträge, solange sie den festen Regeln nicht widersprechen.\n'
      + `${SICHERHEITSREGELN}\n`
      + `Antworte nur als JSON: {"aktion":"...","modus":"(nur bei modus)","minuten":0,"grund":"kurz auf ${sprache()}, was du siehst"}`,
      `Problem: ${s.art} – ${s.text}\n${kontext(b, logs, 15)}`,
      { json: true, maxTokens: 160, ...(img ? { images: [img.b64], timeoutMs: 240_000 } : {}) });
    const e = leseEntscheidung(raw);
    if (!e) {
      return { aktion: s.art === 'still' ? 'neustart' : 'melden', quelle: 'regel', grund: `KI ohne gültige Antwort (${ollamaStatus.last_error || 'kein JSON'})` };
    }
    return { ...e, quelle: 'ollama', bild: !!img };
  }

  /** Führt eine geprüfte Aktion aus. Liefert Ergebnistext oder null (nicht erlaubt). */
  function ausfuehren(b: AufsichtBot, e: Entscheidung, anlass: string): string | null {
    const key = `${b.game}/${b.account}`;
    const jetzt = Date.now();
    if (e.aktion === 'nichts' || e.aktion === 'melden') return null;
    if (e.aktion === 'neustart' && b.restarts.filter((x) => jetzt - x < 3_600_000).length >= 3) {
      e.grund = `3 Neustarts in der letzten Stunde – ${e.grund}`;
      e.aktion = 'melden';
      return null;
    }
    const p = pruefeEingriff(d.vault, b.game, b.account, e.aktion, b.status, { modus: e.modus, vonKi: true, pausiertVonKi: pausen.has(key) });
    if (!p.ok) {
      e.grund = `${e.aktion} abgelehnt: ${p.grund} – ${e.grund}`;
      e.aktion = 'melden';
      return null;
    }
    const grund = `KI-Watchdog: ${anlass.slice(0, 120)}`;
    switch (befehlFuer(e.aktion)) {
      case 'restart': return d.restart(b, grund);
      case 'pause': {
        const min = Math.min(pauseMax, Math.max(5, e.minuten ?? 15));
        if (!d.command(b, 'pause', grund)) return 'Bot nicht verbunden – Pause nicht möglich';
        pausen.set(key, { bis: jetzt + min * 60_000, grund: anlass });
        return `pausiert für ${min} min (geht danach selbst weiter)`;
      }
      case 'resume': pausen.delete(key); return d.command(b, 'resume', grund) ? 'fortgesetzt' : 'Bot nicht verbunden';
      case 'force_task': return d.command(b, 'force_task', grund, p.task) ? `Modus ${p.task} angefordert` : 'Bot nicht verbunden';
      default: return null;
    }
  }

  async function analysieren(b: AufsichtBot): Promise<void> {
    const key = `${b.game}/${b.account}`;
    analysiert.set(key, Date.now());
    const seit = Date.now() - analyseMs;
    const logs = d.vault.tailLog(b.game, b.account, 300).filter((e) => Date.parse(e.ts) >= seit);
    const vorher = leseLetzteAnalysen(d.vault).find((a) => a.game === b.game && a.account === b.account);
    const raw = await ollamaChat(d.cfg,
      'Du bist der Watchdog über einen Spiele-Bot und schreibst alle 20 Minuten eine kurze Spielanalyse für den Nutzer. '
      + 'Bewerte Fortschritt (Siege/Niederlagen, Ziele, Kennzahlen), Fehler und ob der Bot sinnvoll spielt. '
      + 'Beachte die Daueraufträge. Greife nur ein, wenn etwas klar schiefläuft. ' + AKTIONS_TEXT + '\n'
      + `${SICHERHEITSREGELN}\n`
      + `Antworte nur als JSON: {"bewertung":"gut|auffaellig|problem","bericht":"2–4 kurze Sätze auf ${sprache()} mit Zahlen",`
      + '"aktion":"nichts","modus":"","minuten":0,"grund":"kurz"}',
      `${kontext(b, logs, 40)}\nLogzeilen der letzten 20 min: ${logs.length}, davon Warnungen/Fehler: `
      + `${logs.filter((e) => e.level === 'warn' || e.level === 'error').length}\n`
      + (vorher ? `Vorige Analyse (${vorher.ts.slice(11, 16)} UTC): ${vorher.bericht}` : 'Keine vorige Analyse.'),
      { json: true, maxTokens: 260, temperature: 0.2 });
    const a = parseJsonAnswer<{ bewertung?: string; bericht?: string }>(raw);
    const e = leseEntscheidung(raw);
    if (!a?.bericht) { d.log(`[Aufsicht] Analyse ${key}: keine Antwort (${ollamaStatus.last_error || 'kein JSON'})`); return; }
    const bewertung = (['gut', 'auffaellig', 'problem'].includes(String(a.bewertung)) ? a.bewertung : 'auffaellig') as Analyse['bewertung'];
    const ent: Entscheidung = { ...(e ?? { aktion: 'nichts', grund: '' }), quelle: 'analyse' };
    const ergebnis = ausfuehren(b, ent, `Analyse: ${a.bericht}`);
    const analyse: Analyse = { ts: new Date().toISOString(), game: b.game, account: b.account, bewertung, bericht: String(a.bericht).slice(0, 700), aktion: ent.aktion, ...(ergebnis ? { ergebnis } : {}) };
    analyseSpeichern(d.vault, analyse);
    d.ereignis({ art: 'analyse', game: b.game, account: b.account, bewertung, text: analyse.bericht + (ent.aktion !== 'nichts' ? `\n→ ${ent.aktion}${ergebnis ? `: ${ergebnis}` : ''}${ent.grund ? ` (${ent.grund})` : ''}` : ''), aktion: ent.aktion });
    if (ergebnis) {
      d.alert(2, 'ki_eingriff', `KI-Watchdog: ${ent.aktion}`, `${analyse.bericht.slice(0, 160)} → ${ergebnis}`, { game: b.game, account: b.account, action_taken: ent.aktion === 'neustart' ? 'restart' : 'notify' });
      offen.set(key, { sig: `analyse|${ent.aktion}`, aktion: ent.aktion, modus: ent.modus, bis: Date.now() + pruefS * 1000, symptom: { art: 'analyse', sig: 'analyse', text: analyse.bericht } });
    } else if (bewertung === 'problem' || ent.aktion === 'melden') {
      d.alert(3, 'ki_analyse_problem', 'KI-Watchdog: Problem erkannt', `${analyse.bericht}${ent.grund ? ` – ${ent.grund}` : ''}`, { game: b.game, account: b.account, action_taken: 'notify' });
    }
    d.log(`[Aufsicht] Analyse ${key}: ${bewertung} – ${analyse.bericht.slice(0, 140)}${ergebnis ? ` → ${ergebnis}` : ''}`);
  }

  async function runde(): Promise<void> {
    if (laeuft) return;
    laeuft = true;
    try {
      const jetzt = Date.now();
      const bots = d.bots();
      // KI-Schalter (config.json → ai.enabled, im Dashboard-Chat umschaltbar)
      const kiAn = !!d.cfg.ai.enabled;
      if (kiAn !== kiWarAn) {
        kiWarAn = kiAn;
        d.log(`[Aufsicht] KI ${kiAn ? 'eingeschaltet' : 'ausgeschaltet – nur normaler Watchdog'}`);
        d.ereignis({ art: 'status', text: kiAn ? 'KI-Aufsicht eingeschaltet.' : 'KI-Aufsicht ausgeschaltet – Heartbeat/Hänger-Überwachung läuft weiter.' });
        if (kiAn) void ollamaWarmup(d.cfg);
        else { offen.clear(); }
      }
      for (const b of bots) {
        const key = `${b.game}/${b.account}`;
        // 1) eigene Pause abgelaufen -> fortsetzen (nur wenn der Bot noch pausiert ist)
        const pz = pausen.get(key);
        if (pz && jetzt >= pz.bis) {
          pausen.delete(key);
          if (b.status === 'paused' && d.command(b, 'resume', 'KI-Watchdog: Pause abgelaufen')) {
            d.ereignis({ art: 'eingriff', game: b.game, account: b.account, aktion: 'weiter', text: `Pause vorbei – fortgesetzt (${pz.grund.slice(0, 100)})` });
          }
        }
        if (!kiAn) continue;                    // KI aus: nur eigene Pausen beenden, sonst nichts
        const logs = d.vault.tailLog(b.game, b.account, 40);
        const s = AKTIV.includes(b.status) ? symptomFinden(logs, jetzt, b.status, normal) : null;
        // 2) Nachprüfung nach einer Maßnahme
        const o = offen.get(key);
        if (o && jetzt >= o.bis) {
          offen.delete(key);
          const geholfen = !s || s.sig !== o.sig;
          if (o.symptom.art !== 'analyse') merken(o.sig, o.aktion, o.modus, geholfen, o.symptom.text);
          if (geholfen) d.ereignis({ art: 'eingriff', game: b.game, account: b.account, aktion: o.aktion, text: `Nachprüfung: ${o.aktion} hat geholfen, Bot läuft wieder.` });
          else d.alert(3, 'aufsicht_fehlschlag', 'KI-Watchdog: Eingriff hat nicht geholfen', `${o.aktion} half nicht: ${s!.text.slice(0, 200)} – bitte prüfen.`, { game: b.game, account: b.account, action_taken: 'notify' });
          zuletzt.set(key, jetzt);
          continue;
        }
        if (!s || o) continue;
        if (jetzt - (zuletzt.get(key) ?? 0) < pruefS * 1000) continue;        // nach einer Maßnahme erst Ruhe
        if (jetzt - (gemeldet.get(`${key}|${s.sig}`) ?? 0) < 15 * 60_000) continue;  // gleiches Problem schon gemeldet
        const e = await entscheiden(b, s, logs);
        zuletzt.set(key, Date.now());
        const ergebnis = ausfuehren(b, e, s.text);
        d.log(`[Aufsicht] ${key}: ${s.art} – ${s.text.slice(0, 120)} -> ${e.aktion}${e.modus ? `:${e.modus}` : ''} (${e.quelle}${e.bild ? '+Bild' : ''}: ${e.grund})${ergebnis ? ` = ${ergebnis}` : ''}`);
        if (e.aktion === 'nichts') continue;
        if (ergebnis) {
          d.alert(2, 'aufsicht_eingriff', `KI-Watchdog: ${e.aktion}`, `${s.text.slice(0, 160)} – ${e.grund} (${e.quelle}${e.bild ? ', mit Bild' : ''}). ${ergebnis}`,
            { game: b.game, account: b.account, action_taken: e.aktion === 'neustart' ? 'restart' : 'notify' });
          d.ereignis({ art: 'eingriff', game: b.game, account: b.account, aktion: e.aktion, text: `${s.text.slice(0, 160)}\n→ ${e.aktion}: ${ergebnis}\n${e.grund}` });
          offen.set(key, { sig: s.sig, aktion: e.aktion, modus: e.modus, bis: Date.now() + pruefS * 1000, symptom: s });
        } else {
          gemeldet.set(`${key}|${s.sig}`, Date.now());
          d.alert(3, 'aufsicht_melden', 'KI-Watchdog: bitte ansehen', `${s.text.slice(0, 200)} – ${e.grund}`, { game: b.game, account: b.account, action_taken: 'notify' });
          d.ereignis({ art: 'meldung', game: b.game, account: b.account, text: `${s.text.slice(0, 200)}\n${e.grund}` });
        }
      }
      if (!kiAn) return;
      // 5) höchstens eine Spielanalyse pro Runde – der am längsten nicht analysierte laufende Bot
      const bereit = bots.filter((b) => ['running', 'starting', 'waiting'].includes(b.status) && !offen.has(`${b.game}/${b.account}`));
      for (const b of bereit) {     // neu gestarteter Bot: erste Analyse nach 5 min
        if (!analysiert.has(`${b.game}/${b.account}`)) analysiert.set(`${b.game}/${b.account}`, Date.now() - analyseMs + 5 * 60_000);
      }
      const faellig = bereit
        .map((b) => ({ b, t: analysiert.get(`${b.game}/${b.account}`) ?? 0 }))
        .filter((x) => Date.now() - x.t >= analyseMs)
        .sort((x, y) => x.t - y.t)[0];
      if (faellig) await analysieren(faellig.b);
    } catch (x) {
      d.log('[Aufsicht] Fehler', x);
    } finally {
      laeuft = false;
    }
  }

  // Modell vorab laden (bei voller Grafikkarte ~40 s), damit die erste Prüfung nicht am Zeitlimit scheitert
  if (kiWarAn) void ollamaWarmup(d.cfg).then((ok) => d.log(`[Aufsicht] Ollama ${ok ? `bereit (${d.cfg.ai.model})` : `nicht bereit: ${ollamaStatus.last_error}`}`));
  const t = setInterval(() => void runde(), intervalS * 1000);
  d.log(`[Aufsicht] aktiv: alle ${intervalS} s, Nachprüfung nach ${pruefS} s, Analyse alle ${analyseMs / 60000} min, Bilder ${bilder ? 'bei Problemen' : 'aus'}, Wissen: ${datei}`);
  return {
    stop: () => clearInterval(t),
    status: () => ({ offen: [...offen.keys()], pausen: [...pausen.keys()], wissen: Object.keys(lesen()).length, ollama: ollamaStatus }),
  };
}
