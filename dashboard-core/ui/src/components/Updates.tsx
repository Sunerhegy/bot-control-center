// „Nach Updates suchen“: prüft Dashboard und Bots gegen GitHub und spielt Neues gleich ein (Startseite: alle, Spielseite: nur dieses).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { UpdateItem, UpdateState } from '@shared/types';
import { Badge, Button, Card, Spinner, toast } from './ui';
import { Icon } from './icons';

const DASHBOARD = '_dashboard';
const MARKE: Record<UpdateItem['status'], { text: string; tone: 'slate' | 'red' | 'green' | 'amber' | 'sky' }> = {
  checking: { text: 'Prüft', tone: 'slate' },
  current: { text: 'Aktuell', tone: 'green' },
  outdated: { text: 'Update verfügbar', tone: 'amber' },
  updating: { text: 'Wird aktualisiert', tone: 'sky' },
  updated: { text: 'Aktualisiert', tone: 'green' },
  own: { text: 'Eigene Version', tone: 'slate' },
  unknown: { text: 'Nicht auf GitHub', tone: 'slate' },
  error: { text: 'Fehler', tone: 'red' },
};

/** Zustand der Update-Suche; fragt nur nach, solange etwas läuft. */
export function useUpdates() {
  const [s, setS] = useState<UpdateState | null>(null);
  const weg = useRef(false);                                  // Dashboard startet gerade neu
  useEffect(() => { api.updates().then(setS).catch(() => undefined); }, []);
  const busy = !!s?.busy;
  useEffect(() => {
    if (!busy) return;
    const i = setInterval(() => {
      api.updates().then((n) => { if (weg.current) location.reload(); else setS(n); }).catch(() => { weg.current = true; });
    }, 1200);
    return () => clearInterval(i);
  }, [busy]);
  const start = useCallback((b: { id?: string; dashboard?: boolean } = {}) => {
    api.updatesStart(b).then(setS).catch((e: Error) => toast(e.message, 'err'));
  }, []);
  return { s, busy, start };
}

export function UpdateButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return <Button onClick={onClick} disabled={busy}><Icon name="restart" />{busy ? 'Suche läuft …' : 'Nach Updates suchen'}</Button>;
}

export function UpdateList({ u, game }: { u: ReturnType<typeof useUpdates>; game?: string }) {
  const items = (u.s?.items ?? []).filter((i) => !game || i.id === game);
  if (!items.length) return null;
  const dashboard = () => {
    if (confirm('Das Dashboard wird neu gebaut und startet danach neu. Laufende Bots laufen weiter. Jetzt aktualisieren?')) u.start({ dashboard: true });
  };
  return (
    <Card className="divide-y divide-slate-800">
      {items.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
          <div className="w-44 min-w-0 truncate text-slate-100">{i.name}</div>
          <Badge tone={MARKE[i.status].tone}>{MARKE[i.status].text}</Badge>
          <div className="min-w-0 flex-1 basis-60 text-slate-400">{i.message !== MARKE[i.status].text && i.message}</div>
          <div className="num text-xs text-slate-500">
            {i.status !== 'own' && i.installed && i.installed !== i.latest && <span title="Installiert">{i.installed}</span>}
            {i.status !== 'own' && i.installed && i.latest && i.installed !== i.latest && ' → '}
            {i.latest && <span title="Neueste Version auf GitHub">{i.status === 'own' && 'GitHub: '}{i.latest}</span>}
          </div>
          {(i.status === 'checking' || i.status === 'updating') && <Spinner />}
          {i.id === DASHBOARD && i.status === 'outdated' && (
            <Button size="sm" variant="primary" disabled={u.busy} onClick={dashboard}>Aktualisieren und neu starten</Button>
          )}
        </div>
      ))}
    </Card>
  );
}
