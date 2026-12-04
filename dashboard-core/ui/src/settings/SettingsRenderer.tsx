// GENERISCHER SETTINGS-RENDERER: rendert jedes settings-schema.yaml – ohne Spielwissen.
import { useState } from 'react';
import type { DataSet, FieldDef, SettingsSchema } from '@shared/types';
import { evalCondition, getPath, setPath } from '@shared/values';
import { cx } from '../components/ui';
import { Icon } from '../components/icons';
import { Ctx, validateField } from './common';
import { FieldInput, WIDE } from './registry';

export interface RendererProps {
  schema: SettingsSchema;
  data: Record<string, DataSet>;
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  disabled?: boolean;
  filter?: string;
}

/** Alle Validierungsfehler sichtbarer Felder. */
export function collectErrors(schema: SettingsSchema, values: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of schema.sections) {
    if (!evalCondition(s.visible_if, values)) continue;
    for (const f of s.fields) {
      if (!evalCondition(f.visible_if, values)) continue;
      const e = validateField(f, getPath(values, f.key));
      if (e) out[f.key] = e;
    }
  }
  return out;
}

export function SettingsRenderer({ schema, data, values, onChange, disabled, filter }: RendererProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => Object.fromEntries(schema.sections.map((s) => [s.id, !!s.collapsed])));
  const errors = collectErrors(schema, values);
  const q = filter?.trim().toLowerCase();
  const matches = (f: FieldDef) => !q || `${f.label} ${f.description ?? ''} ${f.key}`.toLowerCase().includes(q);

  return (
    <Ctx.Provider value={{ data, values }}>
      <div className="space-y-4">
        {schema.sections.filter((s) => evalCondition(s.visible_if, values)).map((s) => {
          const fields = s.fields.filter((f) => matches(f) || (q && s.label.toLowerCase().includes(q)));
          if (q && !fields.length) return null;
          const isCollapsed = collapsed[s.id] && !q;
          const errCount = s.fields.filter((f) => errors[f.key]).length;
          return (
            <section key={s.id} className="rounded-xl border hairline bg-slate-900">
              <button type="button" onClick={() => setCollapsed((c) => ({ ...c, [s.id]: !c[s.id] }))}
                className="w-full flex items-center gap-3 px-4 py-3 text-left">
                <span className="text-slate-100">{s.label}</span>
                {errCount > 0 && <span className="text-xs text-rose-300">{`${errCount} Fehler`}</span>}
                <Icon name={isCollapsed ? 'zu' : 'auf'} className="ml-auto text-slate-500" />
              </button>
              {!isCollapsed && (
                <div className="px-4 pb-4 space-y-1">
                  {s.description && <p className="text-sm text-slate-400 pb-2">{s.description}</p>}
                  {fields.map((f) => {
                    const visible = evalCondition(f.visible_if, values);
                    if (!visible) return null;
                    const dis = disabled || (f.disabled_if ? evalCondition(f.disabled_if, values) : false);
                    const wide = WIDE.has(f.type);
                    const indent = f.visible_if ? 'ml-4 pl-4 border-l hairline' : '';
                    return (
                      <div key={f.key} className={cx('py-2.5', indent)}>
                        <div className={cx('flex gap-3', wide ? 'flex-col' : 'items-center justify-between flex-wrap')}>
                          <div className="min-w-0">
                            <div className="text-sm text-slate-200 flex items-center gap-2">
                              {f.label}{f.required && <span className="text-rose-400">*</span>}
                              {f.help && <span className="text-slate-500 cursor-help" title={f.help}><Icon name="info" size={14} /></span>}
                            </div>
                            {f.description && <div className="text-xs text-slate-500">{f.description}</div>}
                          </div>
                          <FieldInput field={f} value={getPath(values, f.key) ?? f.default} disabled={dis}
                            onChange={(v) => onChange(setPath(values, f.key, v))} />
                        </div>
                        {errors[f.key] && <div className="text-xs text-rose-300 mt-1 flex items-center gap-1"><Icon name="warn" size={14} />{errors[f.key]}</div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}
