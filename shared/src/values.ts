// Helfer für Settings-Werte: Punkt-Pfade, Defaults aus dem Schema, Sichtbarkeitsbedingungen.
import type { Condition, FieldDef, SettingsSchema } from './types';

export function getPath(obj: unknown, key: string): unknown {
  let cur: unknown = obj;
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Unveränderlich: gibt ein neues Objekt zurück. */
export function setPath<T extends Record<string, unknown>>(obj: T, key: string, value: unknown): T {
  const parts = key.split('.');
  const root: Record<string, unknown> = { ...obj };
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const nxt = cur[parts[i]];
    cur[parts[i]] = nxt && typeof nxt === 'object' && !Array.isArray(nxt) ? { ...(nxt as object) } : {};
    cur = cur[parts[i]] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
  return root as T;
}

export function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) {
    const b = out[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)
      ? deepMerge(b as Record<string, unknown>, v as Record<string, unknown>)
      : v;
  }
  return out;
}

export function allFields(schema: SettingsSchema): FieldDef[] {
  return (schema.sections ?? []).flatMap((s) => s.fields ?? []);
}

/** Defaults = schema.defaults + field.default jedes Feldes. */
export function defaultsFromSchema(schema: SettingsSchema): Record<string, unknown> {
  let out: Record<string, unknown> = { ...(schema.defaults ?? {}) };
  for (const f of allFields(schema)) {
    if (f.default !== undefined && getPath(out, f.key) === undefined) out = setPath(out, f.key, f.default);
  }
  return out;
}

export function evalCondition(c: Condition | undefined, values: unknown): boolean {
  if (!c) return true;
  if (c.all) return c.all.every((x) => evalCondition(x, values));
  if (c.any) return c.any.some((x) => evalCondition(x, values));
  const v = getPath(values, c.field ?? '');
  if ('equals' in c) return v === c.equals;
  if ('not_equals' in c) return v !== c.not_equals;
  if (c.in) return c.in.includes(v);
  if (c.truthy !== undefined) return Boolean(Array.isArray(v) ? v.length : v) === c.truthy;
  return Boolean(v);
}
