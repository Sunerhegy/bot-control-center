// Tab "Live Control": Screenshot-Stream, Zustand, Metriken, Frage beantworten, Overrides, Live-Log.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogEntry } from '@shared/types';
import { api, vaultFileUrl } from '../api';
import { ago, Badge, Button, Card, cx, effectiveStatus, Figure, isActive, run, StatusLight, time, useTick } from '../components/ui';
import { Icon } from '../components/icons';
import { k, useLive } from '../live';
import { useAccountState, type AccountCtx } from '../pages/AccountScreen';

export function LiveTab({ ctx }: { ctx: AccountCtx }) {
  const { game, account, detail, acc } = ctx;
  useTick(2000);
  const { state, connected } = useAccountState(ctx);
  const screen = useLive((s) => s.screens.get(k(game, account)));
  const st = effectiveStatus(state, connected);
  const m = detail.manifest;
  const loop = acc.settings.mode_loop;
  const nodeLabel = (id?: string | null) => (id ? loop?.nodes.find((n) => n.id === id)?.label ?? id : '–');

  const cmd = (c: Parameters<typeof api.command>[2]) => void run(api.command(game, account, c), (r) => r.message);
  const shotUrl = screen?.data_url ?? (screen?.path ? vaultFileUrl(game, screen.path) : state?.screenshot ? vaultFileUrl(game, state.screenshot) : null);
  const metrics = m.status_metrics ?? [];
  const tasks = m.force_tasks ?? [];
  const loopTasks = (loop?.nodes ?? []).filter((n) => n.kind !== 'start' && n.kind !== 'end' && !tasks.some((t) => t.id === n.id));

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(320px,400px)_1fr]">
      <div className="space-y-4">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between h-10 px-4 text-xs text-slate-400 border-b hairline">
            <span className="flex items-center gap-2"><Icon name="phone" className="text-slate-500" />Emulator-Bild</span>
            <span>{screen?.ts ? ago(screen.ts) : 'kein Bild'}</span>
          </div>
          <div className="bg-slate-950 aspect-[9/16] max-h-[70vh] mx-auto flex items-center justify-center">
            {shotUrl ? <img src={shotUrl} className="max-h-full max-w-full object-contain" /> : <span className="text-slate-600 text-sm">Bot sendet noch keine Screenshots</span>}
          </div>
        </Card>
      </div>

      <div className="space-y-4 min-w-0">
        {/* Offene Frage steht für alle Tabs oben im AccountScreen */}

        <Card className="p-5 space-y-5">
          <div className="flex items-center gap-4 flex-wrap">
            <StatusLight status={st} size="lg" label />
            <span className="text-slate-300">{state?.activity ?? '—'}</span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            <Info label="Loop-Schritt" value={<span className="num text-slate-100">{nodeLabel(state?.loop_node_id)}</span>} />
            <Info label="Profil" value={state?.profile ?? '–'} />
            <Info label="Heartbeat" value={ago(state?.heartbeat_at)} />
            <Info label="Läuft seit" value={state?.started_at ? ago(state.started_at).replace('vor ', '') : '–'} />
          </div>
          {state?.last_error && (
            <div className="text-sm text-rose-300 bg-rose-950/40 border border-rose-500/25 rounded-lg px-3 py-2 flex items-start gap-2">
              <Icon name="warn" className="mt-0.5" /><span><span className="num">{time(state.last_error.at)}</span> – {state.last_error.message}</span>
            </div>
          )}
          {metrics.length > 0 && (
            <div className="flex flex-wrap gap-x-12 gap-y-4 border-t hairline pt-5">
              {metrics.map((x) => <Figure key={x.key} size="lg" label={x.label} value={state?.metrics?.[x.key] ?? '–'} unit={x.unit} />)}
            </div>
          )}
          {state?.progress && Object.keys(state.progress).length > 0 && (
            <div className="text-xs text-slate-500">Fortschritt: {Object.entries(state.progress).map(([a, b]) => `${a}=${b}`).join(' · ')}</div>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <div className="text-sm text-slate-200">Steuerung</div>
          <div className="flex flex-wrap gap-2">
            {state?.status === 'paused'
              ? <Button disabled={!connected} onClick={() => cmd({ action: 'resume' })}><Icon name="play" />Fortsetzen</Button>
              : <Button disabled={!connected || !isActive(state)} onClick={() => cmd({ action: 'pause' })}><Icon name="pause" />Pause</Button>}
            <Button onClick={() => cmd({ action: 'restart' })}><Icon name="restart" />Neustart</Button>
            <Button variant="danger" onClick={() => cmd({ action: 'stop' })}><Icon name="stop" />Stopp</Button>
          </div>
          {(tasks.length > 0 || loopTasks.length > 0) && (
            <div className="space-y-2">
              <div className="text-xs text-slate-500">Task erzwingen {!connected && <span className="text-amber-400">(Bot nicht verbunden)</span>}</div>
              <div className="flex flex-wrap gap-2">
                {tasks.map((t) => <Button key={t.id} size="sm" title={t.description} disabled={!connected} onClick={() => cmd({ action: 'force_task', task: t.id })}><Icon name="force" size={14} />{t.label}</Button>)}
                {loopTasks.map((n) => <Button key={n.id} size="sm" variant="ghost" title="Loop-Schritt sofort ausführen" disabled={!connected} onClick={() => cmd({ action: 'force_task', task: n.id })}><Icon name="jump" size={14} />{n.label}</Button>)}
              </div>
            </div>
          )}
        </Card>

        <LiveLog game={game} account={account} nodeLabel={nodeLabel} />
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="min-w-0"><div className="text-xs text-slate-500 mb-1">{label}</div><div className="text-slate-200 truncate">{value}</div></div>;
}

export function QuestionCard({ ctx, q, caseId, shot, id, title = 'Der Bot fragt' }: {
  ctx: Pick<AccountCtx, 'game' | 'account'>; q: { id: string; text: string; options?: string[] }; caseId?: string;
  /** Vault-Pfad eines Screenshots zur Frage (optional). */
  shot?: string | null; id?: string; title?: string;
}) {
  const [free, setFree] = useState('');
  const answer = (a: string) => void run(api.answer(ctx.game, ctx.account, q.id, a, caseId), 'Antwort gesendet');
  return (
    <div id={id} className="rounded-xl border border-sky-500/40 bg-sky-950/40 p-5 scroll-mt-4">
      <div className={cx('gap-4', shot && 'grid sm:grid-cols-[minmax(0,1fr)_auto]')}>
        <div className="space-y-3 min-w-0">
          <div className="text-sm text-sky-200 flex items-center gap-2"><Icon name="question" />{title}</div>
          <div className="text-slate-100">{q.text}</div>
          <div className="flex flex-wrap gap-2">
            {(q.options ?? []).map((o) => <Button key={o} variant="primary" onClick={() => answer(o)}>{o}</Button>)}
            <input type="text" placeholder="eigene Antwort …" value={free} onChange={(e) => setFree(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && free) answer(free); }} />
            <Button disabled={!free} onClick={() => answer(free)}>Senden</Button>
          </div>
        </div>
        {shot && (
          <a href={vaultFileUrl(ctx.game, shot)} target="_blank" rel="noreferrer" title="Screenshot in voller Größe öffnen" className="block justify-self-start">
            <img src={vaultFileUrl(ctx.game, shot)} alt="Screenshot zur Frage" className="max-h-64 max-w-full sm:max-w-[220px] rounded-lg border border-slate-700 bg-black object-contain" />
          </a>
        )}
      </div>
    </div>
  );
}

const LEVEL_CLS: Record<LogEntry['level'], string> = { debug: 'text-slate-500', info: 'text-slate-300', warn: 'text-amber-300', error: 'text-rose-300' };

export function LogLine({ e, nodeLabel }: { e: LogEntry; nodeLabel?: (id?: string | null) => string }) {
  return (
    <div data-no-i18n className={cx('font-mono text-xs leading-5 whitespace-pre-wrap break-words', LEVEL_CLS[e.level])}>
      <span className="text-slate-600">{time(e.ts)}</span>{' '}
      {e.level !== 'info' && <span>[{e.level}] </span>}
      {e.action && <span className="text-slate-200">{e.action} </span>}
      {e.node_id && <span className="text-slate-500">@{nodeLabel ? nodeLabel(e.node_id) : e.node_id} </span>}
      {e.message}
    </div>
  );
}

function LiveLog({ game, account, nodeLabel }: { game: string; account: string; nodeLabel: (id?: string | null) => string }) {
  const logs = useLive((s) => s.logs.get(k(game, account)) ?? []);
  const [level, setLevel] = useState<'all' | 'warn'>('all');
  const [q, setQ] = useState('');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => logs.filter((e) => (level === 'all' || e.level === 'warn' || e.level === 'error') && (!q || `${e.action} ${e.message} ${e.mode}`.toLowerCase().includes(q.toLowerCase()))), [logs, level, q]);
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [shown.length, follow]);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 h-12 px-4 border-b hairline flex-wrap">
        <span className="text-sm text-slate-200">Live-Log</span>
        <Badge>{logs.length}</Badge>
        <select value={level} onChange={(e) => setLevel(e.target.value as 'all' | 'warn')} className="text-xs">
          <option value="all">alles</option><option value="warn">nur Warnungen/Fehler</option>
        </select>
        <input type="search" placeholder="filtern …" className="text-xs w-40" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="ml-auto text-xs text-slate-400 flex items-center gap-1"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> mitlaufen</label>
      </div>
      <div ref={box} className="h-80 overflow-y-auto px-4 py-3 bg-slate-950">
        {shown.map((e, i) => <LogLine key={i} e={e} nodeLabel={nodeLabel} />)}
        {!shown.length && <div className="text-sm text-slate-600">Noch keine Einträge.</div>}
      </div>
    </Card>
  );
}
