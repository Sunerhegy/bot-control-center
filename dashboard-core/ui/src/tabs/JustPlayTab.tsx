// Tab "Just Play": Preset-Übersicht + großer START.
import { useState } from 'react';
import { allFields } from '@shared/values';
import { getPath } from '@shared/values';
import { api } from '../api';
import { Button, Card, cx, Empty, isActive, run } from '../components/ui';
import { Icon } from '../components/icons';
import { valueText } from '../settings/common';
import { go } from '../router';
import { useAccountState, type AccountCtx } from '../pages/AccountScreen';

export function JustPlayTab({ ctx }: { ctx: AccountCtx }) {
  const { game, account, detail, acc } = ctx;
  const names = detail.manifest.presets ?? [];
  const [sel, setSel] = useState(names.includes(acc.settings.active_profile) ? acc.settings.active_profile : names[0]);
  const { state } = useAccountState(ctx);
  const preset = sel ? detail.presets[sel] : null;
  const fields = detail.schema ? allFields(detail.schema) : [];
  const fieldOf = (key: string) => fields.find((f) => f.key === key);

  if (!names.length) return <Empty>Für dieses Spiel ist kein Preset definiert (manifest.yaml → presets).</Empty>;

  const start = () => void run(api.command(game, account, { action: 'start', profile: sel }), (r) => r.message);
  const toCustom = async () => {
    if (!preset) return;
    const ok = await run(api.saveSettings(game, account, { values: preset.values, mode_loop: preset.mode_loop, active_profile: 'custom' }), 'Preset in Custom übernommen');
    if (ok !== undefined) { await ctx.reload(); go({ page: 'account', game, account, tab: 'custom' }); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <Card className="p-6 space-y-5">
        {names.length > 1 && (
          <div className="flex gap-2 flex-wrap">
            {names.map((n) => (
              <button key={n} onClick={() => setSel(n)}
                className={cx('h-8 px-3 rounded-lg text-sm border transition-colors duration-150', n === sel ? 'border-sky-500/60 bg-slate-800 text-slate-100' : 'hairline text-slate-400 hover:text-slate-200')}>
                {detail.presets[n]?.label ?? n}
              </button>
            ))}
          </div>
        )}
        {!preset && <div className="text-amber-300 text-sm">Preset-Datei presets/{game}_{sel}.yaml fehlt im Vault.</div>}
        {preset && (
          <>
            <div>
              <h2 className="text-xl text-slate-100">{preset.label}</h2>
              {preset.description && <p className="text-sm text-slate-400 mt-1 whitespace-pre-line">{preset.description}</p>}
            </div>
            <div className="divide-y divide-slate-800 border-y hairline">
              {(preset.highlights?.length ? preset.highlights : Object.keys(preset.values).slice(0, 8)).map((key) => {
                const f = fieldOf(key);
                return (
                  <div key={key} className="flex gap-4 py-3 text-sm">
                    <div className="w-56 shrink-0 text-slate-400">{f?.label ?? key}</div>
                    <div className="text-slate-100">{valueText(f, getPath(preset.values, key), detail.data)}</div>
                  </div>
                );
              })}
            </div>
            {preset.mode_loop && (
              <div className="text-xs text-slate-500">
                Ablauf: <span className="num text-slate-400">{preset.mode_loop.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end').map((n) => n.label).join(' → ')}</span>
              </div>
            )}
          </>
        )}
      </Card>
      <div className="space-y-3">
        <Button variant="primary" size="lg" className="w-full" disabled={!preset || isActive(state)} onClick={start}>
          <Icon name="play" size={18} />Start
        </Button>
        <div className="text-xs text-slate-500 text-center">
          {isActive(state) ? `Läuft bereits (Profil ${state?.profile ?? '?'})` : `Startet „${preset?.label ?? sel}“ mit diesen Einstellungen`}
        </div>
        <Button className="w-full" disabled={!preset} onClick={() => void toCustom()}>In „Custom“ übernehmen & anpassen</Button>
        <p className="text-xs text-slate-500">Presets kommen aus dem Vault: <span className="font-mono">presets/{game}_{sel}.yaml</span>. Änderungen in Obsidian erscheinen hier sofort.</p>
      </div>
    </div>
  );
}
