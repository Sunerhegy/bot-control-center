// Tab "Custom": vollständiger, dynamischer Settings-Renderer -> settings/{acc}.yaml
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { Button, Card, Empty, isActive, run } from '../components/ui';
import { Icon } from '../components/icons';
import { collectErrors, SettingsRenderer } from '../settings/SettingsRenderer';
import { useAccountState, type AccountCtx } from '../pages/AccountScreen';

export function CustomTab({ ctx }: { ctx: AccountCtx }) {
  const { game, account, detail, acc } = ctx;
  const saved = acc.settings.values;
  const [values, setValues] = useState(saved);
  const [filter, setFilter] = useState('');
  const { state } = useAccountState(ctx);
  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(saved), [values, saved]);
  // Vault-Änderung von außen: übernehmen, solange hier nichts ungespeichert ist.
  useEffect(() => { if (!dirty) setValues(saved); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!detail.schema) return <Empty>Kein settings-schema gefunden ({detail.manifest.settings_schema}).</Empty>;
  const errors = collectErrors(detail.schema, values);
  const errCount = Object.keys(errors).length;

  const save = async (profile?: string) => {
    const r = await run(api.saveSettings(game, account, { values, active_profile: profile ?? 'custom' }), 'Gespeichert → Vault');
    if (r !== undefined) await ctx.reload();
    return r !== undefined;
  };
  const saveAndStart = async () => {
    if (!(await save('custom'))) return;
    await run(api.command(game, account, isActive(state) ? { action: 'restart', profile: 'custom' } : { action: 'start', profile: 'custom' }), (r) => r.message);
  };

  return (
    <div className="space-y-4">
      <Card className="p-3 flex flex-wrap items-center gap-3 sticky top-16 z-10 bg-slate-900/95 backdrop-blur">
        <input type="search" placeholder="Einstellung suchen …" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-64" />
        <span className="text-sm text-slate-400">
          {dirty ? <span className="text-amber-300 inline-flex items-center gap-2"><span className="w-1.5 h-1.5 rounded-full bg-amber-400" />ungespeicherte Änderungen</span> : acc.settings.exists ? `gespeichert ${acc.settings.updated_at ? new Date(acc.settings.updated_at).toLocaleString('de-DE') : ''}` : 'noch keine eigene Datei – Standardwerte'}
          {acc.settings.active_profile !== 'custom' && <span className="text-slate-500"> · aktives Profil: {acc.settings.active_profile}</span>}
        </span>
        {errCount > 0 && <span className="text-sm text-rose-400">{errCount} Fehler</span>}
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" disabled={!dirty} onClick={() => setValues(saved)}>Verwerfen</Button>
          <Button variant="primary" disabled={!dirty || errCount > 0} onClick={() => void save()}><Icon name="save" />Speichern</Button>
          <Button disabled={errCount > 0} onClick={() => void saveAndStart()}><Icon name={isActive(state) ? 'restart' : 'play'} />{isActive(state) ? 'Speichern & neu starten' : 'Speichern & starten'}</Button>
        </div>
      </Card>
      <SetupBar game={game} values={values} onLoad={setValues}
        onLoadStart={async (v) => {
          setValues(v);
          const r = await run(api.saveSettings(game, account, { values: v, active_profile: 'custom' }), 'Setup geladen → Vault');
          if (r === undefined) return;
          await ctx.reload();
          await run(api.command(game, account, isActive(state) ? { action: 'restart', profile: 'custom' } : { action: 'start', profile: 'custom' }), (x) => x.message);
        }} />
      <SettingsRenderer schema={detail.schema} data={detail.data} values={values} onChange={setValues} filter={filter} />
      <p className="text-xs text-slate-500">
        Felder kommen komplett aus <span className="font-mono">{game}/{detail.manifest.settings_schema}</span>, Auswahllisten aus <span className="font-mono">{game}/data/*.md</span>. Gespeichert wird in <span className="font-mono">{game}/settings/{account}.yaml</span>; ein laufender Bot bekommt <span className="font-mono">reload_settings</span>.
      </p>
    </div>
  );
}

// Setups: komplette Einstellungen unter einem Namen speichern und mit einem Klick wieder laden.
function SetupBar({ game, values, onLoad, onLoadStart }: {
  game: string; values: Record<string, unknown>;
  onLoad: (v: Record<string, unknown>) => void; onLoadStart: (v: Record<string, unknown>) => Promise<void>;
}) {
  const [list, setList] = useState<{ name: string; updated_at: string | null }[]>([]);
  const [sel, setSel] = useState('');
  const [name, setName] = useState('');
  const reload = async () => { const l = await run(api.setups(game)); if (l) setList(l); };
  useEffect(() => { void reload(); }, [game]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = async (start: boolean) => {
    if (!sel) return;
    const s = await run(api.setup(game, sel));
    if (!s) return;
    if (start) await onLoadStart(s.values); else onLoad(s.values);
  };
  const save = async () => {
    const n = name.trim() || sel;
    if (!n) return;
    if (list.some((x) => x.name === n) && !window.confirm(`Setup „${n}“ überschreiben?`)) return;
    if (await run(api.saveSetup(game, n, values), `Setup „${n}“ gespeichert`) !== undefined) { setName(''); setSel(n); await reload(); }
  };
  const del = async () => {
    if (!sel || !window.confirm(`Setup „${sel}“ löschen?`)) return;
    if (await run(api.deleteSetup(game, sel), 'Setup gelöscht') !== undefined) { setSel(''); await reload(); }
  };

  return (
    <Card className="p-3 flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-200 mr-2 flex items-center gap-2"><Icon name="folder" className="text-slate-500" />Setups</span>
      <select value={sel} onChange={(e) => setSel(e.target.value)} className="min-w-[180px]">
        <option value="">– Setup wählen –</option>
        {list.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
      </select>
      <Button variant="ghost" disabled={!sel} onClick={() => void load(false)}>Laden</Button>
      <Button disabled={!sel} onClick={() => void load(true)}><Icon name="play" />Laden &amp; starten</Button>
      <Button variant="ghost" disabled={!sel} onClick={() => void del()} title="Setup löschen"><Icon name="trash" /></Button>
      <span className="mx-2 h-6 w-px bg-slate-800" />
      <input placeholder="Name für aktuelles Setup" value={name} onChange={(e) => setName(e.target.value)} className="w-56"
        onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
      <Button disabled={!name.trim() && !sel} onClick={() => void save()}><Icon name="save" />Als Setup speichern</Button>
    </Card>
  );
}
