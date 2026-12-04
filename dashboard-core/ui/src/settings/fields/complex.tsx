// Komplexe Feldtypen: ordered-list, troop-/card-/entity-picker, condition-builder
import { useMemo, useState } from 'react';
import type { ConditionOp, ConditionRule, ConditionSubject, OrderedListItem } from '@shared/types';
import { getPath, evalCondition } from '@shared/values';
import { Badge, cx } from '../../components/ui';
import { Icon } from '../../components/icons';
import { dataSourceOf, resolveOptions, useSettingsCtx, type FieldProps } from '../common';
import { FieldInput } from '../registry';
import { SortableList, SortableRow } from './sortable';

// ====================================================================== ordered-list
export function OrderedListField({ field, value, onChange, disabled }: FieldProps<OrderedListItem[]>) {
  const { data } = useSettingsCtx();
  const source = resolveOptions(data, field.items, field.items_from);
  const [open, setOpen] = useState<string | null>(null);

  // Wert + Quelle zusammenführen: gespeicherte Reihenfolge behalten, neue Einträge aus der DB hinten anhängen.
  const items = useMemo(() => {
    const cur = Array.isArray(value) ? value : [];
    const known = new Set(cur.map((x) => x.id));
    const defaults = Object.fromEntries((field.item_fields ?? []).filter((f) => f.default !== undefined).map((f) => [f.key, f.default]));
    // leere Liste = Erststart: alles aktiv, ohne "neu"-Markierung. Sonst kommen neue DB-Einträge deaktiviert dazu.
    const initial = cur.length === 0;
    const added = source.filter((o) => !known.has(o.value)).map((o) => ({ id: o.value, enabled: initial || !field.allow_disable, ...defaults, __new: !initial }));
    return [...cur, ...added] as (OrderedListItem & { __new?: boolean })[];
  }, [value, source, field.item_fields, field.allow_disable]);

  const commit = (next: (OrderedListItem & { __new?: boolean })[]) => onChange(next.map(({ __new: _n, ...x }) => x));
  const label = (id: string) => source.find((o) => o.value === id)?.label ?? id;
  const update = (id: string, patch: Record<string, unknown>) => commit(items.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  return (
    <div className="space-y-1.5 w-full">
      <SortableList ids={items.map((x) => x.id)} onReorder={(ids) => commit(ids.map((id) => items.find((x) => x.id === id)!))}>
        {items.map((it, idx) => {
          const missing = !source.some((o) => o.value === it.id);
          const summary = (field.item_fields ?? []).map((f) => {
            const v = it[f.key];
            if (v === undefined || v === '' || v === false || v === 0) return null;
            return `${f.label}: ${v === true ? 'ja' : v}`;
          }).filter(Boolean).join(' · ');
          return (
            <SortableRow key={it.id} id={it.id} className={cx('rounded-lg border bg-slate-900', it.enabled ? 'hairline' : 'hairline opacity-60')}>
              {(handle) => (
                <div>
                  <div className="flex items-center gap-2 px-2 py-1.5">
                    {handle}
                    <span className="text-xs text-slate-500 w-5 text-right">{idx + 1}.</span>
                    {field.allow_disable && <input type="checkbox" disabled={disabled} checked={it.enabled} onChange={(e) => update(it.id, { enabled: e.target.checked })} />}
                    <span className="font-medium text-slate-100">{label(it.id)}</span>
                    {it.__new && <Badge tone="sky">neu aus DB</Badge>}
                    {missing && <Badge tone="amber">nicht mehr in DB</Badge>}
                    <span className="text-xs text-slate-400 truncate">{summary}</span>
                    {(field.item_fields?.length ?? 0) > 0 && (
                      <button type="button" className="ml-auto text-xs text-sky-400 hover:text-sky-300 px-2" onClick={() => setOpen(open === it.id ? null : it.id)}>
                        {open === it.id ? 'schließen' : 'Bedingungen'}
                      </button>
                    )}
                    {missing && <button type="button" className="text-slate-500 hover:text-rose-400 px-1" onClick={() => commit(items.filter((x) => x.id !== it.id))}><Icon name="close" size={14} /></button>}
                  </div>
                  {open === it.id && (
                    <div className="border-t hairline px-4 py-3 grid gap-3 sm:grid-cols-2">
                      {field.item_fields!.filter((f) => evalCondition(f.visible_if, it)).map((f) => (
                        <label key={f.key} className="flex flex-col gap-1">
                          <span className="text-xs text-slate-400">{f.label}{f.help && <span className="text-slate-600"> – {f.help}</span>}</span>
                          <FieldInput field={f} value={it[f.key] ?? f.default} onChange={(v) => update(it.id, { [f.key]: v })} compact disabled={disabled} />
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </SortableRow>
          );
        })}
      </SortableList>
      {!items.length && <div className="text-sm text-slate-500">Keine Einträge in der Datenquelle.</div>}
    </div>
  );
}

// ====================================================================== troop-picker / card-picker / entity-picker
export function EntityPickerField({ field, value, onChange, disabled }: FieldProps<string[] | string>) {
  const { data } = useSettingsCtx();
  const srcName = dataSourceOf(field);
  const ds = srcName ? data[srcName] : undefined;
  const [q, setQ] = useState('');
  const multiple = field.multiple !== false;
  const selected: string[] = multiple ? (Array.isArray(value) ? value : []) : value ? [String(value)] : [];
  const byId = (id: string) => ds?.entries.find((e) => e[ds.id_column] === id);
  const cols = field.show_columns ?? [];

  if (!ds) return <div className="text-sm text-amber-300">Datenquelle „{srcName}“ fehlt im Manifest (data_sources) oder im Vault.</div>;

  const set = (ids: string[]) => onChange(multiple ? ids : ids[ids.length - 1] ?? '');
  const toggle = (id: string) => set(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const filtered = ds.entries.filter((e) => !q || Object.values(e).some((v) => v.toLowerCase().includes(q.toLowerCase())));
  const full = field.max_items !== undefined && selected.length >= field.max_items;

  return (
    <div className="w-full space-y-2">
      {/* Auswahl */}
      <div className="rounded-lg border hairline bg-slate-950 p-2 min-h-[44px]">
        {!selected.length && <div className="text-sm text-slate-500 px-1 py-1">{field.empty_hint ?? 'Nichts ausgewählt'}</div>}
        {field.ordered && multiple ? (
          <SortableList ids={selected} onReorder={set}>
            <div className="space-y-1">
              {selected.map((id, i) => (
                <SortableRow key={id} id={id} className="rounded-md bg-slate-800 border hairline">
                  {(handle) => (
                    <div className="flex items-center gap-2 px-2 py-1 text-sm">
                      {handle}<span className="text-xs text-slate-500 w-5">{i + 1}.</span>
                      <EntityLabel e={byId(id)} id={id} labelCol={ds.label_column} cols={cols} />
                      <button type="button" disabled={disabled} className="ml-auto text-slate-500 hover:text-rose-300" onClick={() => toggle(id)}><Icon name="close" size={14} /></button>
                    </div>
                  )}
                </SortableRow>
              ))}
            </div>
          </SortableList>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((id) => (
              <span key={id} className="inline-flex items-center gap-1.5 rounded-full bg-sky-600/25 border border-sky-600 px-2.5 py-0.5 text-sm">
                <EntityLabel e={byId(id)} id={id} labelCol={ds.label_column} cols={[]} />
                <button type="button" disabled={disabled} className="text-sky-300 hover:text-rose-300" onClick={() => toggle(id)}><Icon name="close" size={14} /></button>
              </span>
            ))}
          </div>
        )}
      </div>
      {/* Katalog */}
      <div className="rounded-lg border hairline">
        <div className="flex items-center gap-2 p-2 border-b hairline">
          <input type="search" placeholder={`In ${srcName} suchen … (${ds.entries.length})`} className="flex-1" value={q} onChange={(e) => setQ(e.target.value)} />
          {selected.length > 0 && <button type="button" className="text-xs text-slate-400 hover:text-rose-300" onClick={() => set([])}>Auswahl leeren</button>}
        </div>
        <div className="max-h-48 overflow-y-auto grid sm:grid-cols-2 lg:grid-cols-3 gap-1 p-2">
          {filtered.map((e) => {
            const id = e[ds.id_column];
            const on = selected.includes(id);
            return (
              <button key={id} type="button" disabled={disabled || (!on && full && multiple)} onClick={() => toggle(id)}
                className={cx('text-left rounded-md px-2 py-1 text-sm border transition-colors disabled:opacity-30', on ? 'border-sky-400/40 bg-sky-500/15' : 'border-transparent hover:bg-slate-800')}>
                {on && <Icon name="check" size={14} className="inline mr-1 -mt-0.5" />}<EntityLabel e={e} id={id} labelCol={ds.label_column} cols={cols} />
              </button>
            );
          })}
          {!filtered.length && <div className="text-sm text-slate-500 p-1">Nichts gefunden</div>}
        </div>
      </div>
    </div>
  );
}

function EntityLabel({ e, id, labelCol, cols }: { e?: Record<string, string>; id: string; labelCol: string; cols: string[] }) {
  if (!e) return <span className="text-amber-300" title="nicht mehr in der Datenbank"><Icon name="warn" size={14} className="inline mr-1 -mt-0.5" />{id}</span>;
  return (
    <span>
      {e[labelCol] || id}
      {cols.map((c) => e[c] && <span key={c} className="ml-2 text-xs text-slate-400">{e[c]}</span>)}
    </span>
  );
}

// ====================================================================== condition-builder
const OPS: Record<ConditionSubject['type'], { op: ConditionOp; label: string }[]> = {
  number: [{ op: 'gte', label: '≥' }, { op: 'gt', label: '>' }, { op: 'lte', label: '≤' }, { op: 'lt', label: '<' }, { op: 'eq', label: '=' }, { op: 'neq', label: '≠' }],
  boolean: [{ op: 'is_true', label: 'ist wahr' }, { op: 'is_false', label: 'ist falsch' }],
  enum: [{ op: 'eq', label: 'ist' }, { op: 'neq', label: 'ist nicht' }],
  text: [{ op: 'contains', label: 'enthält' }, { op: 'eq', label: 'ist' }, { op: 'neq', label: 'ist nicht' }],
};

export function ConditionBuilderField({ field, value, onChange, disabled }: FieldProps<ConditionRule[]>) {
  const { data } = useSettingsCtx();
  const rules = Array.isArray(value) ? value : [];
  const subjects = field.subjects ?? [];
  const actions = resolveOptions(data, field.actions, field.actions_from);
  const set = (i: number, r: ConditionRule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  const newRule = (): ConditionRule => ({
    id: `r${Date.now().toString(36)}`, match: 'all',
    when: [{ subject: subjects[0]?.id ?? '', op: OPS[subjects[0]?.type ?? 'number'][0].op }],
    then: { action: actions[0]?.value ?? '' }, else: null,
  });
  const actLabel = (v?: string) => actions.find((a) => a.value === v)?.label ?? v ?? '?';
  const subj = (id: string) => subjects.find((s) => s.id === id);
  const valLabel = (s: ConditionSubject | undefined, v: unknown) => {
    if (!s || v === undefined) return '';
    if (s.type === 'enum') return resolveOptions(data, s.options, s.options_from).find((o) => o.value === v)?.label ?? String(v);
    return `${v}${s.unit ? ` ${s.unit}` : ''}`;
  };

  return (
    <div className="space-y-3 w-full">
      {rules.map((r, i) => (
        <div key={r.id} className="rounded-lg border hairline bg-slate-900 p-3 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-sky-300 w-12">Wenn</span>
            {r.when.length > 1 && (
              <select value={r.match} disabled={disabled} onChange={(e) => set(i, { ...r, match: e.target.value as 'all' | 'any' })}>
                <option value="all">alle zutreffen</option><option value="any">eine zutrifft</option>
              </select>
            )}
            <button type="button" className="ml-auto text-slate-500 hover:text-rose-400 text-sm" disabled={disabled} onClick={() => onChange(rules.filter((_, j) => j !== i))}>Regel löschen</button>
          </div>
          {r.when.map((c, ci) => {
            const s = subj(c.subject);
            const ops = OPS[s?.type ?? 'number'];
            const setC = (p: Partial<typeof c>) => set(i, { ...r, when: r.when.map((x, j) => (j === ci ? { ...x, ...p } : x)) });
            return (
              <div key={ci} className="flex items-center gap-2 flex-wrap pl-14">
                {ci > 0 && <span className="text-xs text-slate-500 -ml-10 w-8">{r.match === 'all' ? 'und' : 'oder'}</span>}
                <select value={c.subject} disabled={disabled} onChange={(e) => { const ns = subj(e.target.value); setC({ subject: e.target.value, op: OPS[ns?.type ?? 'number'][0].op, value: undefined }); }}>
                  {subjects.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
                <select value={c.op} disabled={disabled} onChange={(e) => setC({ op: e.target.value as ConditionOp })}>
                  {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
                </select>
                {s && s.type === 'number' && <input type="number" className="w-24" disabled={disabled} value={(c.value as number) ?? ''} onChange={(e) => setC({ value: Number(e.target.value) })} />}
                {s && s.type === 'text' && <input type="text" disabled={disabled} value={(c.value as string) ?? ''} onChange={(e) => setC({ value: e.target.value })} />}
                {s && s.type === 'enum' && (
                  <select value={(c.value as string) ?? ''} disabled={disabled} onChange={(e) => setC({ value: e.target.value })}>
                    <option value="">– wählen –</option>
                    {resolveOptions(data, s.options, s.options_from).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                )}
                {s?.unit && <span className="text-xs text-slate-400">{s.unit}</span>}
                {r.when.length > 1 && <button type="button" className="text-slate-500 hover:text-rose-400" onClick={() => set(i, { ...r, when: r.when.filter((_, j) => j !== ci) })}><Icon name="close" size={14} /></button>}
              </div>
            );
          })}
          <div className="pl-14">
            <button type="button" className="text-xs text-sky-400" disabled={disabled}
              onClick={() => set(i, { ...r, when: [...r.when, { subject: subjects[0]?.id ?? '', op: OPS[subjects[0]?.type ?? 'number'][0].op }] })}>+ Bedingung</button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-emerald-300 w-12">Dann</span>
            <select value={r.then.action} disabled={disabled} onChange={(e) => set(i, { ...r, then: { action: e.target.value } })}>
              {actions.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          </div>
          {field.allow_else !== false && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-amber-300 w-12">Sonst</span>
              <select value={r.else?.action ?? ''} disabled={disabled} onChange={(e) => set(i, { ...r, else: e.target.value ? { action: e.target.value } : null })}>
                <option value="">– nichts / weiter –</option>
                {actions.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
            </div>
          )}
          <div className="text-xs text-slate-500 border-t hairline pt-2">
            → Wenn {r.when.map((c) => { const s = subj(c.subject); return `${s?.label ?? c.subject} ${OPS[s?.type ?? 'number'].find((o) => o.op === c.op)?.label ?? c.op} ${valLabel(s, c.value)}`.trim(); }).join(r.match === 'all' ? ' und ' : ' oder ')}, dann „{actLabel(r.then.action)}“{r.else ? `, sonst „${actLabel(r.else.action)}“` : ''}.
          </div>
        </div>
      ))}
      {(field.max_rules === undefined || rules.length < field.max_rules) && (
        <button type="button" disabled={disabled || !subjects.length} className="text-sm text-sky-400 hover:text-sky-300" onClick={() => onChange([...rules, newRule()])}>+ Regel hinzufügen</button>
      )}
      {!subjects.length && <div className="text-xs text-amber-300">Schema definiert keine subjects für diesen condition-builder.</div>}
    </div>
  );
}

// Nur um getPath als genutzt zu markieren (für spätere Feldtypen mit Pfadbezug)
void getPath;
