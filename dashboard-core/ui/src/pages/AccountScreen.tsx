// 3. ACCOUNT-DETAIL – Kopf mit Status/Steuerung + Tabs je nach manifest.features.
import { useEffect, useState } from 'react';
import { api, type AccountDetail, type GameDetail } from '../api';
import { ago, Badge, Button, CompatList, effectiveStatus, ErrorBox, GameIcon, isActive, Loading, run, StatusLight, Tabs, useTick } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { QuickStart } from '../components/QuickStart';
import { useAsync } from '../hooks';
import { k, live, useLive, useVaultReload } from '../live';
import { go } from '../router';
import { CustomTab } from '../tabs/CustomTab';
import { DebugTab } from '../tabs/DebugTab';
import { FlowTab } from '../tabs/FlowTab';
import { HistoryTab } from '../tabs/HistoryTab';
import { JustPlayTab } from '../tabs/JustPlayTab';
import { LiveTab, QuestionCard } from '../tabs/LiveTab';

export interface AccountCtx {
  game: string;
  account: string;
  detail: GameDetail;
  acc: AccountDetail;
  reload: () => Promise<void>;
}

const TAB_DEFS: readonly { id: string; label: string; icon: IconName; feature: string }[] = [
  { id: 'just_play', label: 'Just Play', icon: 'play', feature: 'just_play' },
  { id: 'custom', label: 'Custom', icon: 'custom', feature: 'custom' },
  { id: 'live', label: 'Live', icon: 'live', feature: 'live_control' },
  { id: 'flow', label: 'Flow', icon: 'flow', feature: 'flow' },
  { id: 'history', label: 'Verlauf', icon: 'history', feature: 'history' },
  { id: 'debug', label: 'Debug', icon: 'debug', feature: 'debug' },
];

export function AccountScreen({ game, account, tab }: { game: string; account: string; tab?: string }) {
  const g = useAsync(() => api.game(game), [game]);
  const a = useAsync(() => api.account(game, account), [game, account]);
  const reloadAll = async () => { await Promise.all([g.reload(), a.reload()]); };
  useVaultReload(g.reload, game);
  useEffect(() => {
    if (!a.data) return;
    live.seedState(a.data.state);
    live.connected.set(k(game, account), a.data.connected);
  }, [a.data, game, account]);

  // Live-Log + letzten Screenshot einmalig vom Hub holen (danach kommt alles per WS) – für Live-, Flow- und Debug-Tab
  useEffect(() => {
    void api.live(game, account).then((r) => {
      live.seedLogs(game, account, r.logs);
      if (r.screenshot && !live.screens.has(k(game, account))) live.screens.set(k(game, account), r.screenshot);
    }).catch(() => undefined);
  }, [game, account]);

  const alertCount = useLive((s) => s.alerts.filter((x) => x.game === game && x.account === account && x.level >= 3 && !x.acknowledged).length);

  if ((g.loading && !g.data) || (a.loading && !a.data)) return <Loading />;
  if (g.error && !g.data) return <ErrorBox error={g.error} />;
  if (a.error && !a.data) return <ErrorBox error={a.error} />;
  const detail = g.data!, acc = a.data!;
  const f: Record<string, boolean | undefined> = detail.manifest.features ?? {};
  const tabs = TAB_DEFS.filter((t) => f[t.feature] !== false);
  const active = tabs.find((t) => t.id === tab)?.id ?? tabs[0]?.id ?? 'just_play';
  const ctx: AccountCtx = { game, account, detail, acc, reload: reloadAll };

  return (
    <div className="space-y-6">
      <AccountHeader ctx={ctx} />
      <CompatList issues={acc.compat} />
      <OpenQuestion ctx={ctx} />
      <Tabs active={active} onChange={(id) => go({ page: 'account', game, account, tab: id })}
        tabs={tabs.map((t) => ({ id: t.id, label: <><Icon name={t.icon} className="text-slate-500" />{t.label}</>, badge: t.id === 'debug' && alertCount ? <Badge tone="red">{alertCount}</Badge> : undefined }))} />
      <div>
        {active === 'just_play' && <JustPlayTab ctx={ctx} />}
        {active === 'custom' && <CustomTab ctx={ctx} />}
        {active === 'live' && <LiveTab ctx={ctx} />}
        {active === 'flow' && <FlowTab ctx={ctx} />}
        {active === 'history' && <HistoryTab ctx={ctx} />}
        {active === 'debug' && <DebugTab ctx={ctx} />}
      </div>
    </div>
  );
}

/** Live-State dieses Accounts (WS-Store, Fallback REST-Stand). */
export function useAccountState(ctx: Pick<AccountCtx, 'game' | 'account' | 'acc'>) {
  return useLive((s) => ({
    state: s.states.get(k(ctx.game, ctx.account)) ?? ctx.acc.state,
    connected: s.connected.get(k(ctx.game, ctx.account)) ?? ctx.acc.connected,
  }));
}

/** Offene Bot-Frage (link.ask) gut sichtbar über allen Tabs. Anker #frage: GameScreen springt hierher. */
function OpenQuestion({ ctx }: { ctx: AccountCtx }) {
  const { state } = useAccountState(ctx);
  const q = state?.question;
  useEffect(() => {
    try {
      if (!q || sessionStorage.getItem('bcc.zurFrage') !== `${ctx.game}/${ctx.account}`) return;
      sessionStorage.removeItem('bcc.zurFrage');
    } catch { return; }
    document.getElementById('frage')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [q?.id, ctx.game, ctx.account]);
  if (!q) return null;
  return <QuestionCard key={q.id} id="frage" ctx={ctx} q={q} shot={state?.screenshot} title="Der Bot wartet auf deine Antwort" />;
}

/** An/Aus-Schalter aus manifest.quick_toggles: ändert genau eine Einstellung, das aktive Profil bleibt. */
function QuickToggle({ ctx, t }: { ctx: AccountCtx; t: { key: string; label: string; description?: string } }) {
  const [busy, setBusy] = useState(false);
  const { game, account, acc } = ctx;
  const path = t.key.split('.');
  const on = path.reduce<unknown>((v, p) => (v as Record<string, unknown> | undefined)?.[p], acc.settings.values) === true;
  const flip = async () => {
    setBusy(true);
    const values = structuredClone(acc.settings.values);
    let o = values;
    for (const p of path.slice(0, -1)) o = (o[p] ??= {}) as Record<string, unknown>;
    o[path[path.length - 1]] = !on;
    const r = await run(api.saveSettings(game, account, { values, active_profile: acc.settings.active_profile }), `${t.label}: ${on ? 'Aus' : 'An'}`);
    if (r !== undefined) await ctx.reload();
    setBusy(false);
  };
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={t.label} title={t.description} disabled={busy} onClick={() => void flip()}
      className="inline-flex items-center gap-2.5 h-9 px-3 rounded-lg border hairline bg-slate-900 text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50">
      <span>{t.label}</span>
      <span className={`relative w-9 h-5 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-700'}`}>
        <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${on ? 'translate-x-4' : ''}`} />
      </span>
      <span className={`w-7 text-left ${on ? 'text-emerald-300' : 'text-slate-400'}`}>{on ? 'An' : 'Aus'}</span>
    </button>
  );
}

function AccountHeader({ ctx }: { ctx: AccountCtx }) {
  useTick(5000);
  const { game, account, detail, acc } = ctx;
  const { state, connected } = useAccountState(ctx);
  const st = effectiveStatus(state, connected);
  const activeBot = isActive(state);
  const m = detail.manifest;
  const cmd = (action: 'start' | 'stop' | 'pause' | 'resume' | 'restart') => void run(api.command(game, account, { action }), (r) => r.message);

  return (
    <div className="flex flex-wrap items-center gap-4">
      <GameIcon name={m.name} url={detail.icon_url} color={m.color} size={56} />
      <div className="min-w-0 space-y-1">
        <h1 className="text-3xl text-slate-100">{acc.meta.name}</h1>
        <div className="text-sm text-slate-400 flex items-center gap-4 flex-wrap">
          <StatusLight status={st} label />
          {state?.activity && <span className="text-slate-300">{state.activity}</span>}
          <span className="text-slate-500">Profil: <span className="text-slate-300">{state?.profile ?? acc.settings.active_profile}</span></span>
          <span className="text-slate-500">{connected ? 'verbunden' : 'nicht verbunden'}</span>
          <span className="text-slate-500">aktualisiert {ago(state?.updated_at)}</span>
        </div>
      </div>
      <div className="ml-auto flex gap-2 flex-wrap">
        {(m.quick_toggles ?? []).filter((t) => !t.accounts || t.accounts.includes(account)).map((t) => <QuickToggle key={t.key} ctx={ctx} t={t} />)}
        {m.quick_start?.length
          ? <QuickStart game={game} account={account} items={m.quick_start} state={state} />
          : <Button variant="primary" disabled={activeBot} onClick={() => cmd('start')}><Icon name="play" />Start</Button>}
        {state?.status === 'paused'
          ? <Button onClick={() => cmd('resume')} disabled={!connected}><Icon name="play" />Weiter</Button>
          : <Button onClick={() => cmd('pause')} disabled={!connected || !activeBot}><Icon name="pause" />Pause</Button>}
        <Button onClick={() => cmd('restart')} disabled={!activeBot && st !== 'stale' && st !== 'error'}><Icon name="restart" />Neustart</Button>
        <Button variant="danger" disabled={!activeBot && st !== 'stale' && st !== 'error'} onClick={() => cmd('stop')}><Icon name="stop" />Stopp</Button>
      </div>
    </div>
  );
}
