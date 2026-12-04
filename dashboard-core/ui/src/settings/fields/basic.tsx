// Einfache Feldtypen: toggle, dropdown, multi-select, number, text, textarea, time-range, schedule, raw
import { useState } from 'react';
import type { ScheduleValue, TimeRangeValue } from '@shared/types';
import { cx } from '../../components/ui';
import { Icon } from '../../components/icons';
import { resolveOptions, scheduleText, useSettingsCtx, type FieldProps } from '../common';

export function ToggleField({ value, onChange, disabled }: FieldProps<boolean>) {
  const on = Boolean(value);
  return (
    <button type="button" disabled={disabled} onClick={() => onChange(!on)}
      className={cx('relative w-11 h-6 rounded-full transition-colors shrink-0', on ? 'bg-sky-500' : 'bg-slate-700')}>
      <span className={cx('absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all', on ? 'left-[22px]' : 'left-0.5')} />
    </button>
  );
}

export function DropdownField({ field, value, onChange, disabled }: FieldProps<string>) {
  const { data } = useSettingsCtx();
  const opts = resolveOptions(data, field.options, field.options_from);
  const unknown = value !== undefined && value !== '' && !opts.some((o) => o.value === value);
  return (
    <select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="min-w-[200px]">
      {!field.required && <option value="">– nichts –</option>}
      {unknown && <option value={value}>{value} (nicht mehr in DB)</option>}
      {opts.map((o) => <option key={o.value} value={o.value} title={o.description}>{o.label}</option>)}
    </select>
  );
}

export function MultiSelectField({ field, value, onChange, disabled }: FieldProps<string[]>) {
  const { data } = useSettingsCtx();
  const opts = resolveOptions(data, field.options, field.options_from);
  const sel = new Set(Array.isArray(value) ? value : []);
  const toggle = (v: string) => { const n = new Set(sel); if (n.has(v)) n.delete(v); else n.add(v); onChange([...n]); };
  return (
    <div className="flex flex-wrap gap-2">
      {opts.map((o) => (
        <button key={o.value} type="button" disabled={disabled} onClick={() => toggle(o.value)} title={o.description}
          className={cx('px-3 h-7 rounded-md text-sm border transition-colors inline-flex items-center gap-1', sel.has(o.value) ? 'bg-sky-500/15 border-sky-400/40 text-sky-100' : 'hairline text-slate-400 hover:text-slate-200')}>
          {sel.has(o.value) && <Icon name="check" size={14} />}{o.label}
        </button>
      ))}
      {[...sel].filter((v) => !opts.some((o) => o.value === v)).map((v) => (
        <button key={v} type="button" onClick={() => toggle(v)} className="px-3 h-7 rounded-md text-sm border border-amber-400/40 text-amber-300 inline-flex items-center gap-1" title="nicht mehr in der Datenbank"><Icon name="warn" size={14} />{v}<Icon name="close" size={14} /></button>
      ))}
      {!opts.length && <span className="text-sm text-slate-500">Keine Optionen in der Datenquelle</span>}
    </div>
  );
}

export function NumberField({ field, value, onChange, disabled, compact }: FieldProps<number>) {
  const step = field.step ?? 1;
  const set = (n: number) => onChange(Number.isFinite(n) ? n : 0);
  return (
    <div className="flex items-center gap-1">
      {!compact && <button type="button" disabled={disabled} className="h-8 w-8 inline-flex items-center justify-center rounded-md bg-slate-800 border hairline text-slate-300" onClick={() => set((value ?? 0) - step)}><Icon name="minus" size={14} /></button>}
      <input type="number" disabled={disabled} className={compact ? 'w-20' : 'w-28 text-center'} value={value ?? ''} min={field.min} max={field.max} step={step}
        onChange={(e) => set(e.target.value === '' ? 0 : Number(e.target.value))} />
      {!compact && <button type="button" disabled={disabled} className="h-8 w-8 inline-flex items-center justify-center rounded-md bg-slate-800 border hairline text-slate-300" onClick={() => set((value ?? 0) + step)}><Icon name="plus" size={14} /></button>}
      {field.unit && <span className="text-sm text-slate-400 ml-1">{field.unit}</span>}
    </div>
  );
}

export function TextField({ field, value, onChange, disabled }: FieldProps<string>) {
  if (field.type === 'textarea') {
    return <textarea disabled={disabled} rows={4} className="w-full" value={value ?? ''} placeholder={field.placeholder} maxLength={field.max_length} onChange={(e) => onChange(e.target.value)} />;
  }
  return <input type="text" disabled={disabled} className="w-full max-w-sm" value={value ?? ''} placeholder={field.placeholder} maxLength={field.max_length} onChange={(e) => onChange(e.target.value)} />;
}

export function TimeRangeField({ value, onChange, disabled }: FieldProps<TimeRangeValue>) {
  const v = value ?? { from: '00:00', to: '23:59' };
  const overnight = v.to < v.from;
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-sm text-slate-400">von</span>
      <input type="time" disabled={disabled} value={v.from} onChange={(e) => onChange({ ...v, from: e.target.value })} />
      <span className="text-sm text-slate-400">bis</span>
      <input type="time" disabled={disabled} value={v.to} onChange={(e) => onChange({ ...v, to: e.target.value })} />
      {overnight && <span className="text-xs text-amber-300">über Mitternacht</span>}
    </div>
  );
}

const MODE_LABEL = { interval: 'Alle X Stunden/Minuten', days: 'Alle X Tage', times: 'Feste Uhrzeiten', cron: 'Cron' } as const;

export function ScheduleField({ field, value, onChange, disabled }: FieldProps<ScheduleValue>) {
  const modes = field.modes?.length ? field.modes : (['interval', 'days', 'times', 'cron'] as const);
  const v: ScheduleValue = value ?? { mode: modes[0], every: 1, unit: 'h' };
  const set = (p: Partial<ScheduleValue>) => onChange({ ...v, ...p });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {modes.map((m) => (
          <button key={m} type="button" disabled={disabled}
            onClick={() => set({ mode: m, ...(m === 'days' ? { unit: 'd', every: v.every ?? 14 } : m === 'times' ? { times: v.times ?? ['08:00'] } : m === 'cron' ? { cron: v.cron ?? '0 */7 * * *' } : { unit: v.unit && v.unit !== 'd' ? v.unit : 'h', every: v.every ?? 1 }) })}
            className={cx('px-2.5 py-1 rounded-md text-xs border', v.mode === m ? 'bg-sky-500/15 border-sky-400/40 text-sky-100' : 'hairline text-slate-400')}>
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      {v.mode === 'interval' && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-400">alle</span>
          <input type="number" min={1} className="w-20" disabled={disabled} value={v.every ?? 1} onChange={(e) => set({ every: Number(e.target.value) })} />
          <select value={v.unit ?? 'h'} disabled={disabled} onChange={(e) => set({ unit: e.target.value as ScheduleValue['unit'] })}>
            <option value="m">Minuten</option><option value="h">Stunden</option><option value="d">Tage</option>
          </select>
        </div>
      )}
      {v.mode === 'days' && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-400">alle</span>
          <input type="number" min={1} className="w-20" disabled={disabled} value={v.every ?? 14} onChange={(e) => set({ every: Number(e.target.value), unit: 'd' })} />
          <span className="text-sm text-slate-400">Tage</span>
        </div>
      )}
      {v.mode === 'times' && (
        <div className="flex flex-wrap items-center gap-2">
          {(v.times ?? []).map((t, i) => (
            <span key={i} className="flex items-center gap-1">
              <input type="time" disabled={disabled} value={t} onChange={(e) => set({ times: v.times!.map((x, j) => (j === i ? e.target.value : x)) })} />
              <button type="button" className="text-slate-500 hover:text-rose-400" onClick={() => set({ times: v.times!.filter((_, j) => j !== i) })}><Icon name="close" size={14} /></button>
            </span>
          ))}
          <button type="button" className="text-sm text-slate-300 underline decoration-slate-600 underline-offset-2" onClick={() => set({ times: [...(v.times ?? []), '12:00'] })}>+ Uhrzeit</button>
        </div>
      )}
      {v.mode === 'cron' && (
        <div className="flex items-center gap-2">
          <input type="text" className="font-mono w-48" disabled={disabled} value={v.cron ?? ''} placeholder="0 */7 * * *" onChange={(e) => set({ cron: e.target.value })} />
          <span className="text-xs text-slate-500">Min Std Tag Monat Wochentag</span>
        </div>
      )}
      <div className="text-xs text-slate-500">{scheduleText(v)}</div>
    </div>
  );
}

/** Fallback für unbekannte Feldtypen: JSON-Editor (vorwärtskompatibel, nichts geht verloren). */
export function RawField({ field, value, onChange, disabled }: FieldProps) {
  const [text, setText] = useState(() => JSON.stringify(value ?? null, null, 2));
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-1 w-full">
      <div className="text-xs text-amber-300">Feldtyp „{field.type}“ kennt dieses Dashboard noch nicht – Rohdaten-Editor (JSON).</div>
      <textarea disabled={disabled} rows={4} className="w-full font-mono text-xs" value={text}
        onChange={(e) => { setText(e.target.value); try { onChange(JSON.parse(e.target.value)); setErr(null); } catch { setErr('ungültiges JSON'); } }} />
      {err && <div className="text-xs text-rose-400">{err}</div>}
    </div>
  );
}
