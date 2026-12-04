// Gemeinsame UI-Bausteine.
// Gestaltung: ruhige Graphit-Flächen mit Haarlinien, ein Akzent für Auswahl/Fokus,
// Grün/Gelb/Rot nur als Signallampe mit Bedeutung. Abstände auf dem 4-px-Raster.
import { useEffect, useState, type ReactNode } from 'react';
import type { BotState, BotStatus, CompatIssue } from '@shared/types';
import { Icon } from './icons';

export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' '); }

// ------------------------------------------------------------------ Status-Lampe
export const STATUS: Record<BotStatus | 'stale' | 'offline', { label: string; dot: string; text: string; ring: string }> = {
  running: { label: 'Läuft', dot: 'bg-emerald-400', text: 'text-emerald-300', ring: '' },
  starting: { label: 'Startet', dot: 'bg-emerald-400/50', text: 'text-slate-300', ring: '' },
  waiting: { label: 'Wartet', dot: 'bg-amber-400', text: 'text-amber-300', ring: '' },
  paused: { label: 'Pausiert', dot: 'bg-amber-400/50', text: 'text-amber-300', ring: '' },
  question: { label: 'Watchdog-Frage', dot: 'bg-sky-400', text: 'text-sky-300', ring: '' },
  error: { label: 'Fehler', dot: 'bg-rose-500', text: 'text-rose-300', ring: '' },
  stopped: { label: 'Gestoppt', dot: 'bg-slate-600', text: 'text-slate-400', ring: '' },
  unknown: { label: 'Unbekannt', dot: 'bg-slate-600', text: 'text-slate-400', ring: '' },
  stale: { label: 'Keine Rückmeldung', dot: 'bg-orange-400', text: 'text-orange-300', ring: '' },
  offline: { label: 'Nie gestartet', dot: 'bg-slate-700', text: 'text-slate-500', ring: '' },
};

const ACTIVE: BotStatus[] = ['running', 'starting', 'waiting', 'question'];

/** Effektiver Status inkl. "keine Rückmeldung", wenn ein aktiver Bot > 60 s nichts geschrieben hat. */
export function effectiveStatus(s: BotState | null | undefined, connected?: boolean): keyof typeof STATUS {
  if (!s) return 'offline';
  if (ACTIVE.includes(s.status) && !connected && Date.now() - new Date(s.updated_at).getTime() > 60_000) return 'stale';
  return s.status;
}
export const isActive = (s?: BotState | null) => !!s && [...ACTIVE, 'paused'].includes(s.status);

/** Signallampe: kleine runde Lampe mit dunklem Rand, leuchtet ruhig (kein Blinken). */
export function StatusLight({ status, size = 'md', label }: { status: keyof typeof STATUS; size?: 'sm' | 'md' | 'lg'; label?: boolean }) {
  const m = STATUS[status];
  const sz = size === 'lg' ? 'w-2.5 h-2.5' : size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2';
  return (
    <span className="inline-flex items-center gap-2" title={m.label}>
      <span className={cx('rounded-full shrink-0 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.3)]', sz, m.dot)} />
      {label && <span className={cx('text-sm', m.text)}>{m.label}</span>}
    </span>
  );
}

// ------------------------------------------------------------------ Buttons & Co.
type Variant = 'primary' | 'danger' | 'ghost' | 'subtle' | 'success' | 'warn';
export function Button({ variant = 'subtle', size = 'md', className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  const hell = 'bg-slate-100 text-slate-950 hover:bg-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]';
  const v: Record<Variant, string> = {
    primary: hell,
    success: hell,
    danger: 'bg-slate-900 text-rose-300 border border-rose-500/30 hover:bg-rose-950 hover:border-rose-500/50',
    warn: 'bg-slate-800 text-slate-100 border hairline hover:bg-slate-700',
    ghost: 'text-slate-400 hover:bg-slate-800 hover:text-slate-100',
    subtle: 'bg-slate-800 text-slate-100 border hairline hover:bg-slate-700',
  };
  const s = size === 'lg' ? 'h-12 px-5 text-base' : size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3.5 text-sm';
  return <button {...p} className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100', v[variant], s, className)} />;
}

export function Card({ className, children, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...p} className={cx('rounded-xl border hairline bg-slate-900', className)}>{children}</div>;
}

/** Leise Marke für Zähler und Zustände: kein Leuchten, keine Pille. */
export function Badge({ children, tone = 'slate', title }: { children: ReactNode; tone?: 'slate' | 'red' | 'green' | 'amber' | 'sky' | 'fuchsia'; title?: string }) {
  const t = {
    slate: 'bg-slate-800 text-slate-400',
    red: 'bg-rose-500/15 text-rose-300',
    green: 'bg-emerald-500/10 text-emerald-300',
    amber: 'bg-amber-500/10 text-amber-300',
    sky: 'bg-sky-500/10 text-sky-300',
    fuchsia: 'bg-sky-500/10 text-sky-300',
  }[tone];
  return <span title={title} className={cx('inline-flex items-center gap-1.5 rounded-md px-1.5 h-5 text-xs num', t)}>{children}</span>;
}

/** Kennzahl: Bezeichnung in Satzschreibung, Zahl in Mono mit festen Ziffernbreiten. */
export function Figure({ label, value, unit, size = 'md' }: { label: ReactNode; value: ReactNode; unit?: string; size?: 'md' | 'lg' }) {
  return (
    <div className="min-w-0">
      <div className={cx('num text-slate-100 leading-none', size === 'lg' ? 'text-3xl' : 'text-xl')}>
        {value}{unit ? <span className="text-xs text-slate-500"> {unit}</span> : null}
      </div>
      <div className="text-xs text-slate-500 mt-2 truncate">{label}</div>
    </div>
  );
}

export function Tabs({ tabs, active, onChange }: { tabs: { id: string; label: ReactNode; badge?: ReactNode }[]; active: string; onChange: (id: string) => void }) {
  return (
    <div className="flex gap-1 border-b hairline overflow-x-auto no-scrollbar">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)}
          className={cx('h-10 px-3 text-sm border-b-2 -mb-px whitespace-nowrap flex items-center gap-2 transition-colors duration-150',
            active === t.id ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200')}>
          {t.label}{t.badge}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-center text-slate-500 py-12 text-sm">{children}</div>;
}

export function Spinner() { return <div className="w-5 h-5 border-2 border-slate-700 border-t-slate-300 rounded-full animate-spin" />; }

export function Loading() { return <div className="flex justify-center py-16"><Spinner /></div>; }

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="rounded-lg border border-rose-500/30 bg-rose-950/40 text-rose-200 px-4 py-3 text-sm flex items-start gap-2">
      <Icon name="error" className="mt-0.5 text-rose-300" />{String((error as Error)?.message ?? error)}
    </div>
  );
}

export function CompatList({ issues }: { issues: CompatIssue[] }) {
  if (!issues.length) return null;
  return (
    <div className="rounded-lg border border-amber-500/25 bg-amber-950/30 px-4 py-3 text-sm space-y-1">
      <div className="text-amber-200">Schema-/Kompatibilitätshinweise</div>
      {issues.map((i, n) => (
        <div key={n} className={cx('flex items-start gap-2', i.severity === 'error' ? 'text-rose-300' : 'text-amber-200/90')}>
          <Icon name={i.severity === 'error' ? 'error' : 'warn'} className="mt-0.5" />
          <span><span className="font-mono text-xs">{i.file}</span> – {i.message}</span>
        </div>
      ))}
    </div>
  );
}

/** Spielkachel: eigenes Bild des Bots, sonst Monogramm. Die Spielfarbe erscheint als schmale Leiste unten. */
export function GameIcon({ url, size = 48, color, name }: { icon?: string; url?: string; size?: number; color?: string; name?: string }) {
  const zeichen = (name ?? '?').trim().split(/[\s-]+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return (
    <div className="relative rounded-xl bg-slate-800 border hairline flex items-center justify-center shrink-0 overflow-hidden" style={{ width: size, height: size }}>
      {url
        ? <img src={url} className="w-3/4 h-3/4 object-contain" />
        : <span className="text-slate-200" style={{ fontSize: Math.round(size * 0.34) }}>{zeichen}</span>}
      <span className="absolute inset-x-0 bottom-0 h-0.5" style={{ background: color ?? '#626268' }} />
    </div>
  );
}

// ------------------------------------------------------------------ Zeit
export function ago(iso?: string | null): string {
  if (!iso) return '–';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 5) return 'gerade eben';
  if (s < 60) return `vor ${s} s`;
  if (s < 3600) return `vor ${Math.round(s / 60)} min`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleString('de-DE');
}
export const time = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('de-DE') : '–');

/** Tickt jede Sekunde (für "vor x s"). */
export function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
}

// ------------------------------------------------------------------ Toast
let toastFn: ((t: { text: string; tone: 'ok' | 'err' }) => void) | null = null;
export function toast(text: string, tone: 'ok' | 'err' = 'ok') { toastFn?.({ text, tone }); }
export function ToastHost() {
  const [items, setItems] = useState<{ id: number; text: string; tone: 'ok' | 'err' }[]>([]);
  useEffect(() => {
    toastFn = (t) => {
      const id = Date.now() + Math.random();
      setItems((x) => [...x, { id, ...t }]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4000);
    };
    return () => { toastFn = null; };
  }, []);
  return (
    <div className="fixed bottom-20 right-6 space-y-2 z-50">
      {items.map((t) => (
        <div key={t.id} className={cx('rounded-lg px-4 py-2 text-sm border shadow-[0_8px_24px_rgb(0_0_0/0.35)]', t.tone === 'ok' ? 'bg-slate-800 hairline text-slate-100' : 'bg-rose-950 border-rose-500/40 text-rose-100')}>{t.text}</div>
      ))}
    </div>
  );
}

export async function run<T>(p: Promise<T>, okText?: string | ((r: T) => string)): Promise<T | undefined> {
  try {
    const r = await p;
    const t = typeof okText === 'function' ? okText(r) : okText;
    if (t) toast(t);
    return r;
  } catch (e) {
    toast((e as Error).message, 'err');
    return undefined;
  }
}
