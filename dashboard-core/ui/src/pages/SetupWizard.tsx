// EINRICHTUNGS-ASSISTENT – führt den Nutzer vor dem ersten Start Schritt für Schritt durch alles, was ein Bot braucht
// (z.B. Emulator installieren → im Play Store anmelden → Spiel installieren → Konto anlegen → Spielername eintragen).
// Die Schritte kommen komplett aus manifest.setup des Bots; das Dashboard prüft, führt aus, zeigt Live-Bilder
// und merkt sich den Fortschritt. Offene Schritte mit Prüfbefehl werden automatisch neu geprüft.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SetupStepState, SetupView } from '@shared/types';
import { api } from '../api';
import { Badge, Button, Card, cx, ErrorBox, GameIcon, Loading, run, Spinner, toast } from '../components/ui';
import { Icon } from '../components/icons';
import { useAsync } from '../hooks';
import { englisch, t } from '../i18n';
import { go } from '../router';

// Schritt-Zustand als ruhige Markierung statt Emoji
function Zustand({ status }: { status: SetupStepState['status'] }) {
  if (status === 'running') return <Spinner />;
  if (status === 'done') return <Icon name="check" className="text-emerald-300" />;
  if (status === 'failed') return <Icon name="error" className="text-rose-300" />;
  if (status === 'skipped') return <Icon name="jump" className="text-slate-500" />;
  return <span className="h-2 w-2 rounded-full border border-slate-500" />;
}

export function SetupWizard({ game }: { game: string }) {
  const detail = useAsync(() => api.game(game), [game]);
  const [v, setV] = useState<SetupView | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [offen, setOffen] = useState<string | null>(null);      // aufgeklappter Schritt (Standard: aktueller)
  const autoGestartet = useRef(new Set<string>());
  const [aktiv, setAktiv] = useState(false);                 // hat der Nutzer im Assistenten schon etwas getan?

  const laden = useCallback(async (check = false) => {
    try { setV(await api.einrichtung(game, check)); setErr(null); } catch (e) { setErr(e); }
  }, [game]);
  useEffect(() => { void laden(true); }, [laden]);

  const aktuell = v?.steps.find((s) => s.id === v.current) ?? null;
  const sichtbar = offen ?? v?.current ?? null;

  // Laufende Aktionen verfolgen, offenen Schritt mit Prüfbefehl regelmäßig neu prüfen
  useEffect(() => {
    if (!v || !aktuell) return;
    const laeuft = v.steps.some((s) => s.status === 'running');
    const ms = laeuft ? 1500 : aktuell.check ? (aktuell.poll_s ?? 5) * 1000 : 0;
    if (!ms) return;
    const t = setTimeout(() => {
      if (laeuft) void laden();
      else void api.einrichtungAct(game, aktuell.id, 'check').then(setV).catch(() => { /* nächster Versuch */ });
    }, ms);
    return () => clearTimeout(t);
  }, [v, aktuell, game, laden]);

  // Automatische Schritte starten von selbst, sobald sie an der Reihe sind – aber nur, nachdem der Nutzer im
  // Assistenten selbst etwas getan hat (nie schon beim bloßen Öffnen der Seite), und einmal je Aufruf.
  useEffect(() => {
    if (!aktiv || !aktuell || aktuell.kind !== 'auto' || !aktuell.run || aktuell.status !== 'open') return;
    if (autoGestartet.current.has(aktuell.id)) return;
    autoGestartet.current.add(aktuell.id);
    void api.einrichtungAct(game, aktuell.id, 'run').then(setV).catch((e) => toast((e as Error).message, 'err'));
  }, [aktiv, aktuell, game]);

  const tun = async (s: SetupStepState, action: string, value?: string) => {
    setAktiv(true);
    try {
      const r = await api.einrichtungAct(game, s.id, action, value);
      setV(r);
      if (!r.ok && r.info) toast(r.info, 'err');
      if (action !== 'open') setOffen(null);
    } catch (e) { toast((e as Error).message, 'err'); }
  };

  const allesStarten = () => {
    const accs = detail.data?.accounts ?? [];
    accs.forEach((a) => void run(api.command(game, a.meta.id, { action: 'start' })));
    go({ page: 'game', game });
  };

  const kiFragen = (s: SetupStepState) => {
    window.dispatchEvent(new CustomEvent('bcc-chat', {
      detail: englisch()
        ? `I'm setting up ${detail.data?.manifest.name ?? game} and I'm stuck at the step “${t(s.title)}”. ${s.message ? `Message: ${s.message}. ` : ''}What do I have to do?`
        : `Ich richte ${detail.data?.manifest.name ?? game} ein und hänge bei Schritt „${s.title}“. ${s.message ? `Meldung: ${s.message}. ` : ''}Was muss ich tun?`,
    }));
  };

  if (err && !v) return <ErrorBox error={err} />;
  if (!v || detail.loading) return <Loading />;
  const m = detail.data?.manifest;
  const pflicht = v.steps.filter((s) => !s.optional);
  const erledigt = pflicht.filter((s) => s.status === 'done' || s.status === 'skipped').length;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        {m && <GameIcon name={m.name} url={detail.data?.icon_url} color={m.color} size={56} />}
        <div className="min-w-0 space-y-1">
          <h1 className="text-3xl text-slate-100">Einrichtung: {m?.name ?? game}</h1>
          <p className="text-sm text-slate-400">{v.intro ?? 'Der Assistent führt dich durch alles, was der Bot vor dem ersten Start braucht. Automatische Schritte laufen von selbst, bei den anderen sagt er dir genau, was zu tun ist.'}</p>
        </div>
      </div>

      <div>
        <div className="flex justify-between text-xs text-slate-400 mb-2"><span>Fortschritt</span><span className="num">{`${erledigt} / ${pflicht.length}`}</span></div>
        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div className="h-full bg-emerald-400 transition-[width] duration-300" style={{ width: `${pflicht.length ? (100 * erledigt) / pflicht.length : 100}%` }} />
        </div>
      </div>

      {v.complete && (
        <Card className="p-5 space-y-4">
          <div className="text-lg text-slate-100 flex items-center gap-2"><Icon name="check" size={18} className="text-emerald-300" />Alles eingerichtet</div>
          <p className="text-sm text-slate-300">Der Bot ist startklar. Du kannst ihn jetzt starten oder erst die Einstellungen ansehen.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={allesStarten}><Icon name="play" />Bot starten</Button>
            <Button onClick={() => go({ page: 'game', game })}>Zur Spielseite</Button>
          </div>
        </Card>
      )}

      <ol className="space-y-3">
        {v.steps.map((s, i) => {
          const auf = sichtbar === s.id;
          return (
            <li key={s.id}>
              <Card className={cx('p-4 space-y-4', s.id === v.current && 'border-sky-400/40', s.status === 'done' && !auf && 'opacity-80')}>
                <button className="w-full flex items-center gap-3 text-left" onClick={() => setOffen(auf ? '' : s.id)}>
                  <span className="w-5 flex justify-center">{<Zustand status={s.status} />}</span>
                  <span className="num text-slate-500 text-sm w-5">{i + 1}</span>
                  <span className="text-slate-100 flex-1">{s.title}</span>
                  {s.optional && <Badge>optional</Badge>}
                  {s.id === v.current && !v.complete && <Badge tone="sky">jetzt</Badge>}
                </button>
                {auf && <Schritt game={game} s={s} tun={tun} kiFragen={kiFragen} />}
              </Card>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap gap-2 justify-between text-sm">
        <Button size="sm" onClick={() => void laden(true)}><Icon name="recheck" size={14} />Alles neu prüfen</Button>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => go({ page: 'game', game })}>Später weitermachen</Button>
          <Button size="sm" variant="danger" onClick={() => { if (confirm(t('Assistent zurücksetzen? Bestätigungen gehen verloren, Einstellungen bleiben.'))) void api.einrichtungReset(game).then(setV); }}>Zurücksetzen</Button>
        </div>
      </div>
    </div>
  );
}

function Schritt({ game, s, tun, kiFragen }: {
  game: string; s: SetupStepState;
  tun: (s: SetupStepState, action: string, value?: string) => Promise<void>;
  kiFragen: (s: SetupStepState) => void;
}) {
  const [wert, setWert] = useState(s.value ?? '');
  useEffect(() => { setWert(s.value ?? ''); }, [s.value]);
  const fertig = s.status === 'done' || s.status === 'skipped';
  return (
    <div className="pl-16 space-y-4">
      {s.description && <Text text={s.description} />}
      {s.screenshot && !fertig && !s.locked && <LiveBild game={game} step={s.id} />}
      {s.kind === 'input' && s.field && (
        <div className="flex flex-wrap gap-2 items-center">
          <input className="flex-1 min-w-[200px]"
            type={s.field.type === 'number' ? 'number' : 'text'} placeholder={s.field.placeholder ?? s.field.label ?? ''}
            value={wert} onChange={(e) => setWert(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void tun(s, 'input', wert); }} />
          <Button variant="primary" onClick={() => void tun(s, 'input', wert)}>Speichern</Button>
        </div>
      )}
      {s.locked ? <div className="text-sm text-slate-400 flex items-center gap-2"><Icon name="lock" size={14} />Bitte zuerst die Schritte davor erledigen</div> : <>
      {s.message && <div className={cx('text-sm', s.status === 'done' ? 'text-emerald-300' : 'text-amber-300')}>{s.message}</div>}
      {s.log && s.log.length > 0 && (
        <pre data-no-i18n className="text-xs bg-slate-950 border hairline rounded-lg p-3 max-h-40 overflow-auto whitespace-pre-wrap text-slate-400">{s.log.join('\n')}</pre>
      )}
      <div className="flex flex-wrap gap-2">
        {s.open && <Button variant="primary" onClick={() => void tun(s, 'open')}><Icon name="external" />{s.open_label ?? 'Öffnen'}</Button>}
        {s.run && s.status !== 'running' && <Button variant={s.open ? 'subtle' : 'primary'} onClick={() => void tun(s, 'run')}>{s.status === 'failed' ? <><Icon name="restart" />Nochmal versuchen</> : <><Icon name="play" />{s.run_label ?? 'Automatisch erledigen'}</>}</Button>}
        {s.kind === 'manual' && !fertig && <Button variant="primary" onClick={() => void tun(s, 'confirm')}><Icon name="check" />{s.confirm_label ?? 'Erledigt'}</Button>}
        {s.check && s.status !== 'running' && <Button size="sm" onClick={() => void tun(s, 'check')}><Icon name="recheck" size={14} />Erneut prüfen</Button>}
        {s.optional && !fertig && <Button size="sm" onClick={() => void tun(s, 'skip')}>Überspringen</Button>}
        {fertig && <Button size="sm" onClick={() => void tun(s, 'reopen')}>Nochmal machen</Button>}
        {!fertig && <Button size="sm" onClick={() => kiFragen(s)}><Icon name="question" size={14} />KI fragen</Button>}
      </div>
      {s.check && !fertig && s.status !== 'running' && <div className="text-xs text-slate-500">Das Dashboard prüft alle {s.poll_s ?? 5} s automatisch, ob der Schritt erledigt ist.</div>}
      </>}
    </div>
  );
}

/** Beschreibungstext: Zeilenumbrüche, **fett** und Links (http…). */
function Text({ text }: { text: string }) {
  return (
    // Ganzer Text wird vorab übersetzt (Schlüssel in i18n/en.json = komplette Beschreibung inkl. Absätzen
    // und **fett**), der DOM-Übersetzer fasst ihn danach nicht mehr an.
    <div data-no-i18n className="text-sm text-slate-300 space-y-1.5">
      {t(text).split(/\n{2,}/).map((abs, i) => (
        <p key={i} className="whitespace-pre-line">
          {abs.split(/(\*\*[^*]+\*\*|https?:\/\/\S+)/g).map((t, j) =>
            t.startsWith('**') ? <strong key={j} className="text-slate-100 font-medium">{t.slice(2, -2)}</strong>
              : /^https?:\/\//.test(t) ? <a key={j} href={t} target="_blank" rel="noreferrer" className="text-slate-100 underline decoration-slate-600 underline-offset-2 hover:decoration-slate-300">{t}</a>
                : t)}
        </p>
      ))}
    </div>
  );
}

/** Live-Bild des Schritts (z.B. Emulator-Bildschirm mit der Play-Store-Anmeldung), alle 2 s neu. */
function LiveBild({ game, step }: { game: string; step: string }) {
  const [url, setUrl] = useState(api.einrichtungBildUrl(game, step));
  const [fehler, setFehler] = useState(false);
  useEffect(() => { const t = setInterval(() => setUrl(api.einrichtungBildUrl(game, step)), 2000); return () => clearInterval(t); }, [game, step]);
  return (
    <div>
      {fehler && <div className="text-xs text-slate-500">Live-Bild noch nicht verfügbar – wird weiter versucht …</div>}
      <img src={url} alt="Live" className={cx('max-h-[420px] rounded-lg border hairline', fehler && 'hidden')}
        onError={() => setFehler(true)} onLoad={() => setFehler(false)} />
    </div>
  );
}
