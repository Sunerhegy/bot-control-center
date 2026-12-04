// Chat-Fenster unten rechts: mit dem Ollama-Watchdog schreiben, Spiele analysieren lassen, eingreifen.
// Feste Befehle: status · start · stopp · neustart · starte <modus> · merk dir: … · aufträge · analysen (englisch: stop · restart · remember: … · tasks · analyses)
// Alles andere beantwortet Ollama (mit Werkzeugen: Status, Logs, Spielbild, Eingriff, Daueraufträge).
// Was der Watchdog selbst analysiert oder tut, erscheint hier live (Schild-Symbol).
import { englisch } from '../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KiEreignisPayload } from '@shared/protocol';
import { api, type KiInfo } from '../api';
import { live } from '../live';
import { Icon } from './icons';
import { Button, cx } from './ui';

interface Zeile { von: 'du' | 'wd' | 'auf'; text: string; quelle?: string; ts?: string; bewertung?: string }
const SPEICHER = 'wd-chat-verlauf';
type Ansicht = 'chat' | 'auftraege' | 'analysen';

function laden(): Zeile[] {
  try { return JSON.parse(localStorage.getItem(SPEICHER) ?? '[]') as Zeile[]; } catch { return []; }
}
const zeit = (ts?: string) => (ts ? new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '');
// Bewertung als ruhige Lampe statt Emoji-Ampel; ohne Bewertung das Watchdog-Schild
function Ampel({ b }: { b?: string }) {
  if (b !== 'gut' && b !== 'problem' && b !== 'auffaellig') return <Icon name="watchdog" size={14} className="text-slate-500" />;
  const farbe = b === 'gut' ? 'bg-emerald-400' : b === 'problem' ? 'bg-rose-400' : 'bg-amber-400';
  return <span className={cx('inline-block h-2 w-2 rounded-full shrink-0', farbe)} />;
}

export function WatchdogChat() {
  const [offen, setOffen] = useState(false);
  const [ansicht, setAnsicht] = useState<Ansicht>('chat');
  const [verlauf, setVerlauf] = useState<Zeile[]>(laden);
  const [text, setText] = useState('');
  const [warte, setWarte] = useState(0);
  const [ki, setKi] = useState<KiInfo | null>(null);
  const [neu, setNeu] = useState(0);
  const [schaltet, setSchaltet] = useState(false);
  const unten = useRef<HTMLDivElement>(null);

  const kiLaden = useCallback(() => { api.ki().then(setKi).catch(() => setKi(null)); }, []);
  useEffect(() => { if (offen) kiLaden(); }, [offen, ansicht, kiLaden]);
  useEffect(() => { const t = setInterval(kiLaden, 60_000); kiLaden(); return () => clearInterval(t); }, [kiLaden]);

  // Live: was der Watchdog selbst analysiert / tut
  useEffect(() => live.onEvent((e) => {
    if (e.type !== 'ki_ereignis') return;
    const p = e.payload as KiEreignisPayload;
    if (p.art === 'status') { kiLaden(); return; }     // KI an/aus: nur Anzeige auffrischen
    setVerlauf((v) => [...v, { von: 'auf', ts: e.ts, bewertung: p.bewertung, quelle: p.art, text: `${p.game ? `${p.game}/${p.account}: ` : ''}${p.text}` }]);
    setNeu((n) => n + 1);
  }), [kiLaden]);

  // Andere Seiten (z.B. der Einrichtungs-Assistent) können eine Frage vorschlagen: Chat öffnen, Text vorbelegen
  useEffect(() => {
    const h = (e: Event) => { setOffen(true); setAnsicht('chat'); setText(String((e as CustomEvent).detail ?? '')); };
    window.addEventListener('bcc-chat', h);
    return () => window.removeEventListener('bcc-chat', h);
  }, []);

  // KI-Schalter: AN startet Ollama + lädt das Modell, AUS entlädt es und beendet Ollama
  const umschalten = async () => {
    if (schaltet || !ki) return;
    const an = !ki.an;
    setSchaltet(true);
    try {
      const r = await api.kiSchalter(an);
      setVerlauf((v) => [...v, { von: 'wd', text: r.text, quelle: 'befehl', ts: new Date().toISOString() }]);
    } catch (e) {
      setVerlauf((v) => [...v, { von: 'wd', text: `KI-Schalter fehlgeschlagen: ${(e as Error).message}`, quelle: 'hinweis' }]);
    } finally {
      setSchaltet(false);
      kiLaden();
    }
  };

  useEffect(() => {
    try { localStorage.setItem(SPEICHER, JSON.stringify(verlauf.slice(-80))); } catch { /* egal */ }
    unten.current?.scrollIntoView({ block: 'end' });
  }, [verlauf, offen, ansicht]);
  useEffect(() => { if (offen) setNeu(0); }, [offen, verlauf]);

  // Sekunden-Zähler, solange Ollama denkt (auf der CPU dauert eine Antwort 20–90 s)
  useEffect(() => {
    if (!warte) return;
    const t = setInterval(() => setWarte((w) => (w ? w + 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [warte > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const senden = async (t = text) => {
    const msg = t.trim();
    if (!msg || warte) return;
    setText('');
    setAnsicht('chat');
    const vorher = verlauf.filter((z) => z.von !== 'auf').slice(-8).map((z) => ({ von: z.von as 'du' | 'wd', text: z.text }));
    setVerlauf((v) => [...v, { von: 'du', text: msg, ts: new Date().toISOString() }]);
    setWarte(1);
    try {
      const r = await api.chat(msg, vorher);
      const extra = r.aktionen?.length && !r.text.includes(r.aktionen[0]) ? `\n\n– ${r.aktionen.join('\n– ')}` : '';
      setVerlauf((v) => [...v, { von: 'wd', text: r.text + extra, quelle: r.aktionen?.length ? 'befehl' : r.quelle, ts: new Date().toISOString() }]);
      if (r.aktion === 'auftrag' || r.aktion === 'ki_an' || r.aktion === 'ki_aus' || r.aktionen?.some((a) => a.startsWith('Auftrag'))) kiLaden();
    } catch (e) {
      setVerlauf((v) => [...v, { von: 'wd', text: `Fehler: ${(e as Error).message}`, quelle: 'hinweis' }]);
    } finally {
      setWarte(0);
    }
  };

  const punkt = !ki || !ki.an ? 'bg-slate-500' : !ki.ollama.ok ? 'bg-rose-400' : ki.letzter_aufruf.ok === false ? 'bg-amber-400' : 'bg-emerald-400';
  const punktTitel = !ki ? 'Hub nicht erreichbar'
    : !ki.an ? 'KI ausgeschaltet – normaler Watchdog läuft weiter'
    : !ki.ollama.ok ? (ki.ollama.error ?? 'Ollama aus')
      : `Ollama ${ki.ollama.model}${ki.ollama.vision ? ' · sieht Bilder' : ''}${ki.ollama.geladen ? ' · geladen' : ' · lädt beim ersten Aufruf (~40 s)'}`
        + (ki.letzter_aufruf.ok === false ? `\nLetzter Fehler: ${ki.letzter_aufruf.last_error}` : ki.letzter_aufruf.last_ms ? `\nLetzte Antwort: ${(ki.letzter_aufruf.last_ms / 1000).toFixed(0)} s` : '');

  if (!offen) {
    return (
      <button onClick={() => setOffen(true)} title="Mit dem Ollama-Watchdog schreiben"
        className="fixed bottom-6 right-6 z-30 h-10 rounded-lg border hairline bg-slate-800 hover:bg-slate-700 text-slate-200 px-4 text-sm flex items-center gap-2 shadow-[0_8px_24px_rgb(0_0_0/0.35)] transition-colors">
        <span className={`inline-block h-2 w-2 rounded-full ${punkt}`} />
        <Icon name="chat" className="text-slate-400" />Watchdog{ki && !ki.an && <span className="text-xs text-slate-500">· KI aus</span>}
        {neu > 0 && <span className="num text-xs text-amber-300">{neu}</span>}
      </button>
    );
  }
  const tab = (id: Ansicht, label: string) => (
    <button onClick={() => setAnsicht(id)} className={`px-2 h-6 rounded-md text-xs ${ansicht === id ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>{label}</button>
  );
  return (
    <div className="fixed bottom-6 right-6 z-30 w-[min(420px,calc(100vw-3rem))] h-[min(560px,calc(100vh-3rem))] flex flex-col rounded-xl border hairline bg-slate-900 shadow-[0_16px_48px_rgb(0_0_0/0.45)]">
      <div className="flex items-center gap-2 px-4 h-12 border-b hairline">
        <span className={`inline-block h-2 w-2 rounded-full ${punkt}`} title={punktTitel} />
        <span className="text-slate-100 text-sm whitespace-nowrap" title={punktTitel}>Watchdog</span>
        <div className="flex gap-1 ml-1 whitespace-nowrap">
          {tab('chat', 'Chat')}
          {tab('auftraege', `Aufträge${ki?.auftraege.length ? ` (${ki.auftraege.length})` : ''}`)}
          {tab('analysen', 'Analysen')}
        </div>
        <button onClick={() => void umschalten()} disabled={!ki || schaltet}
          title={ki?.an ? 'KI ausschalten: Modell entladen, Ollama beenden (Grafikkarte frei). Normaler Watchdog läuft weiter.' : 'KI einschalten: Ollama starten und Modell laden'}
          className="ml-auto flex items-center gap-2 text-xs text-slate-300 whitespace-nowrap disabled:opacity-50">
          <span className={`relative inline-block h-4 w-7 rounded-full transition-colors ${ki?.an ? 'bg-emerald-500' : 'bg-slate-600'}`}>
            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-slate-100 transition-[left] ${ki?.an ? 'left-3.5' : 'left-0.5'}`} />
          </span>
          {schaltet ? (ki?.an ? 'schaltet aus …' : 'startet …') : ki?.an ? 'KI an' : 'KI aus'}
        </button>
        {ansicht === 'chat' && <button className="text-slate-500 hover:text-slate-100 transition-colors" onClick={() => setVerlauf([])} title="Verlauf leeren"><Icon name="trash" size={14} /></button>}
        <button className="text-slate-500 hover:text-slate-100 transition-colors" onClick={() => setOffen(false)} title="Schließen"><Icon name="close" /></button>
      </div>

      {ansicht === 'chat' && (
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-sm">
          {!verlauf.length && (
            <div className="text-slate-500 text-xs space-y-1">
              <p>Schreib mir, z. B.:</p>
              {(englisch() ? ['status', 'what should I do next?', 'what is the bot doing? look at the screen', 'analyse my bot', 'remember: if the bot hangs in the queue, restart it'] : ['status', 'wie geht es weiter?', 'was macht der Bot gerade? schau aufs Bild', 'analysiere meinen Bot', 'merk dir: wenn der Bot in der Warteschlange hängt, neu starten']).map((b) => (
                <button key={b} onClick={() => void senden(b)} className="mr-2 mb-2 rounded-md border hairline hover:bg-slate-800 px-2 h-6 text-slate-300 text-left transition-colors">{b}</button>
              ))}
              <p className="pt-2">Der Watchdog prüft alle 90 s selbst, greift bei Fehlern ein (Neustart, Pause, Modus) und schreibt alle 20 min eine Analyse je Bot. Das erscheint hier mit dem Schild-Symbol.</p>
            </div>
          )}
          {verlauf.map((z, i) => (
            <div key={i} className={z.von === 'du' ? 'text-right' : ''}>
              <div className={`inline-block max-w-[92%] whitespace-pre-wrap rounded-lg px-3 py-2 text-left ${
                z.von === 'du' ? 'bg-slate-700 text-slate-100' : z.von === 'auf' ? 'border hairline text-slate-300 text-xs' : 'bg-slate-800 text-slate-200'}`}>
                {z.von === 'auf' && <span className="mr-2 inline-flex align-middle"><Ampel b={z.bewertung} /></span>}
                {z.text}
                {z.von !== 'du' && (
                  <div className="text-xs text-slate-500 mt-1">
                    {zeit(z.ts)}{' '}
                    {z.von === 'auf' ? (z.quelle === 'analyse' ? 'Analyse' : z.quelle === 'eingriff' ? 'Eingriff' : 'Meldung')
                      : z.quelle === 'befehl' ? 'ausgeführt' : z.quelle === 'ollama' ? 'Ollama' : z.quelle}
                  </div>
                )}
              </div>
            </div>
          ))}
          {warte > 0 && <div className="text-xs text-slate-500">Watchdog denkt nach … {warte} s{warte > 25 ? ' (Ollama läuft auf dem Prozessor, das dauert)' : ''}</div>}
          <div ref={unten} />
        </div>
      )}

      {ansicht === 'auftraege' && (
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-sm">
          <p className="text-xs text-slate-500">Daueraufträge beachtet der Watchdog bei jeder Prüfung. Neu: im Chat „merk dir: wenn …, dann …“. Feste Sicherheitsregeln (nie starten, nie kaufen, Code-Abfragen nie anfassen) gelten immer.</p>
          {!ki?.auftraege.length && <p className="text-slate-400 text-sm">Noch keine Aufträge.</p>}
          {ki?.auftraege.map((a) => (
            <div key={a.id} className={`rounded-lg border hairline px-3 py-2 flex gap-3 items-start ${a.aktiv ? '' : 'opacity-50'}`}>
              <span className="num text-slate-500 text-xs pt-0.5">#{a.id}</span>
              <div className="flex-1">
                <div className="text-slate-200">{a.text}</div>
                <div className="text-xs text-slate-500">{a.game ? `${a.game}${a.account ? `/${a.account}` : ''}` : 'alle Bots'} · {new Date(a.erstellt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}{a.aktiv ? '' : ' · pausiert'}</div>
              </div>
              <button className="text-slate-500 hover:text-rose-300 text-xs transition-colors" title="Auftrag löschen"
                onClick={() => { void api.deleteAuftrag(a.id).then(kiLaden); }}>löschen</button>
            </div>
          ))}
        </div>
      )}

      {ansicht === 'analysen' && (
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-sm">
          <p className="text-xs text-slate-500">Neueste Analyse je Bot (alle 20 min). Verlauf im Vault unter Bots/watchdog/analysen/.</p>
          {!ki?.analysen.length && <p className="text-slate-400 text-sm">Noch keine Analysen. Die erste kommt etwa 5 min nach dem Start eines Bots.</p>}
          {ki?.analysen.map((a) => (
            <div key={`${a.game}/${a.account}`} className="rounded-lg border hairline px-3 py-2 space-y-1">
              <div className="text-xs text-slate-400 flex items-center gap-2"><Ampel b={a.bewertung} /><span className="font-mono">{`${a.game}/${a.account}`}</span><span className="num text-slate-500">{zeit(a.ts)}</span></div>
              <div className="text-slate-200 whitespace-pre-wrap">{a.bericht}</div>
              {a.aktion && a.aktion !== 'nichts' && <div className="text-xs text-amber-300"><span className="text-slate-500">Eingriff</span> {a.aktion}{a.ergebnis ? ` – ${a.ergebnis}` : ''}</div>}
            </div>
          ))}
        </div>
      )}

      <form className="flex gap-2 p-3 border-t hairline" onSubmit={(e) => { e.preventDefault(); void senden(); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Frage, Befehl oder „merk dir: …“" className="flex-1" autoFocus />
        <Button type="submit" variant="primary" disabled={warte > 0 || !text.trim()}>Senden</Button>
      </form>
    </div>
  );
}
