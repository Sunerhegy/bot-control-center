// Gemeinsame Helfer für den generischen Settings-Renderer.
import { createContext, useContext } from 'react';
import type { DataSet, FieldDef, OptionDef, OptionsFrom } from '@shared/types';

export interface SettingsCtx {
  data: Record<string, DataSet>;
  values: Record<string, unknown>;     // komplette Werte (für visible_if)
}
export const Ctx = createContext<SettingsCtx>({ data: {}, values: {} });
export const useSettingsCtx = () => useContext(Ctx);

export interface FieldProps<T = unknown> {
  field: FieldDef;
  value: T;
  onChange: (v: T) => void;
  compact?: boolean;
  disabled?: boolean;
}

/** Optionen aus options + options_from (Datendatei) zusammenführen. */
export function resolveOptions(data: Record<string, DataSet>, options?: OptionDef[], from?: OptionsFrom): OptionDef[] {
  const out: OptionDef[] = [...(options ?? [])];
  if (from) {
    const ds = data[from.source];
    if (ds) {
      const vc = from.value_column ?? ds.id_column;
      const lc = from.label_column ?? ds.label_column;
      for (const e of ds.entries) {
        if (from.filter && !Object.entries(from.filter).every(([col, want]) => (Array.isArray(want) ? want : [want]).map(String).includes(String(e[col])))) continue;
        out.push({ value: e[vc], label: e[lc] || e[vc], description: e.description });
      }
    }
  }
  return out;
}

export function dataSourceOf(field: FieldDef): string | undefined {
  if (field.source) return field.source;
  // Konvention, falls source fehlt: troop-picker -> troops, card-picker -> cards
  if (field.type === 'troop-picker') return 'troops';
  if (field.type === 'card-picker') return 'cards';
  return undefined;
}

export function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

export function validateField(f: FieldDef, v: unknown): string | null {
  if (f.required && isEmpty(v)) return 'Pflichtfeld';
  if (f.type === 'number' && typeof v === 'number') {
    if (f.min !== undefined && v < f.min) return `mindestens ${f.min}`;
    if (f.max !== undefined && v > f.max) return `höchstens ${f.max}`;
  }
  if ((f.type === 'text' || f.type === 'textarea') && typeof v === 'string' && v) {
    if (f.pattern && !new RegExp(f.pattern).test(v)) return 'Format ungültig';
    if (f.max_length && v.length > f.max_length) return `max. ${f.max_length} Zeichen`;
  }
  if (Array.isArray(v) && f.max_items && v.length > f.max_items) return `max. ${f.max_items} Einträge`;
  if (f.type === 'schedule' && v && typeof v === 'object') {
    const s = v as { mode: string; cron?: string; every?: number };
    if (s.mode === 'cron' && s.cron && s.cron.trim().split(/\s+/).length !== 5) return 'Cron braucht 5 Felder';
    if ((s.mode === 'interval' || s.mode === 'days') && !(Number(s.every) > 0)) return 'Intervall > 0 nötig';
  }
  return null;
}

/** Lesbarer Kurztext eines Werts (Just-Play-Übersicht). */
export function valueText(f: FieldDef | undefined, v: unknown, data: Record<string, DataSet>): string {
  if (v === undefined || v === null || v === '') return '–';
  if (typeof v === 'boolean') return v ? 'Ja' : 'Nein';
  const opts = f ? resolveOptions(data, f.options ?? f.items, f.options_from ?? f.items_from) : [];
  const ds = f ? data[dataSourceOf(f) ?? ''] : undefined;
  const labelOf = (id: string) => opts.find((o) => o.value === id)?.label ?? ds?.entries.find((e) => e[ds.id_column] === id)?.[ds.label_column] ?? id;
  if (Array.isArray(v)) {
    if (!v.length) return f?.empty_hint ?? 'keine';
    return v.map((x) => (typeof x === 'object' && x ? `${(x as { enabled?: boolean }).enabled === false ? '(aus) ' : ''}${labelOf(String((x as { id: string }).id))}` : labelOf(String(x)))).join(' → ');
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('from' in o && 'to' in o) return `${o.from} – ${o.to}`;
    if ('mode' in o) return scheduleText(o as never);
    return JSON.stringify(v);
  }
  if (f?.unit) return `${v} ${f.unit}`;
  return labelOf(String(v));
}

export function scheduleText(s: { mode: string; every?: number; unit?: string; cron?: string; times?: string[] }): string {
  const u = { m: 'Minuten', h: 'Stunden', d: 'Tage' }[s.unit ?? 'h'] ?? s.unit;
  switch (s.mode) {
    case 'interval': return `alle ${s.every ?? '?'} ${u}`;
    case 'days': return `alle ${s.every ?? '?'} Tage`;
    case 'times': return s.times?.length ? `täglich um ${s.times.join(', ')}` : 'keine Uhrzeit';
    case 'cron': return `Cron: ${s.cron ?? ''}`;
    default: return JSON.stringify(s);
  }
}
