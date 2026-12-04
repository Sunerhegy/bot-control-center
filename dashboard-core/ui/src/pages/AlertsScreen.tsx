// Watchdog-Zentrale: alle Meldungen (L1–L4) + offene Fälle über alle Spiele.
import { useEffect, useState } from 'react';
import type { WatchdogAlert, WatchdogCase } from '@shared/types';
import { api, vaultRootFileUrl } from '../api';
import { ago, Badge, Button, Card, cx, Empty, ErrorBox, Loading, run, StatusLight } from '../components/ui';
import { Icon } from '../components/icons';
import { useAsync } from '../hooks';
import { live, useLive, useVaultReload } from '../live';
import { href } from '../router';
import { QuestionCard } from '../tabs/LiveTab';

const LEVEL: Record<number, { label: string; tone: 'slate' | 'sky' | 'amber' | 'red'; text: string }> = {
  1: { label: 'L1 · Retry', tone: 'slate', text: 'nur geloggt / erneut versucht' },
  2: { label: 'L2 · Neustart', tone: 'sky', text: 'Bot neu gestartet' },
  3: { label: 'L3 · Hinweis', tone: 'amber', text: 'Dashboard-Push' },
  4: { label: 'L4 · Eingriff', tone: 'red', text: 'User-Eingriff nötig' },
};

export function AlertsScreen() {
  const { data, error, loading, reload } = useAsync(() => api.watchdog(), []);
  const alertCount = useLive((s) => s.alerts.length);
  useEffect(() => { void reload(); }, [alertCount, reload]);
  useVaultReload(reload);
  const [minLevel, setMinLevel] = useState(1);
  const connected = useLive((s) => s.hub.watchdog_connected);
  const alerts = live.alerts.filter((a) => a.level >= minLevel);
  const open = (data?.cases ?? []).filter((c) => c.status === 'open');

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="text-3xl text-slate-100">Watchdog</h1>
        <span className="flex items-center gap-2 text-sm text-slate-400"><StatusLight status={connected ? 'running' : 'waiting'} size="sm" />{connected ? 'verbunden' : 'nicht verbunden – Hub startet ihn automatisch'}</span>
        <div className="ml-auto flex gap-2 items-center">
          <select value={minLevel} onChange={(e) => setMinLevel(Number(e.target.value))}>
            <option value={1}>ab L1 (alles)</option><option value={2}>ab L2</option><option value={3}>ab L3</option><option value={4}>nur L4</option>
          </select>
          <Button onClick={() => void run(api.ackAll().then(() => live.seedAlerts(live.alerts.map((a) => ({ ...a, acknowledged: true })))), 'Alle als gelesen markiert')}>Alle gelesen</Button>
        </div>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-slate-200">{`Offene Fälle (${open.length})`}</h3>
          {!open.length && <Empty>Keine offenen Fälle.</Empty>}
          {open.map((c) => <CaseCard key={c.id} c={c} onChange={reload} showAccount />)}
        </div>
        <div className="space-y-3">
          <h3 className="text-slate-200">{`Meldungen (${alerts.length})`}</h3>
          <AlertList alerts={alerts} showAccount onCase={() => void reload()} />
        </div>
      </div>
    </div>
  );
}

export function AlertList({ alerts, showAccount, onCase }: { alerts: WatchdogAlert[]; showAccount?: boolean; onCase?: () => void }) {
  if (!alerts.length) return <Empty>Keine Meldungen.</Empty>;
  const ack = (a: WatchdogAlert) => void run(api.ackAlert(a.id).then(() => live.seedAlerts(live.alerts.map((x) => (x.id === a.id ? { ...x, acknowledged: true } : x)))));
  return (
    <div className="space-y-2">
      {alerts.slice(0, 200).map((a) => (
        <Card key={a.id} className={cx('px-4 py-3 text-sm space-y-1', a.acknowledged && 'opacity-50', a.level >= 4 && !a.acknowledged && 'border-rose-500/40')}>
          <div className="flex items-center gap-2 flex-wrap">
            <Badge tone={LEVEL[a.level]?.tone ?? 'slate'} title={LEVEL[a.level]?.text}>{LEVEL[a.level]?.label ?? `L${a.level}`}</Badge>
            <span className="text-slate-100">{a.title}</span>
            {showAccount && a.game && <a className="text-xs font-mono text-slate-400 underline decoration-slate-700 underline-offset-2 hover:text-slate-200" href={href({ page: 'account', game: a.game, account: a.account, tab: 'debug' })}>{a.game}/{a.account}</a>}
            <span className="ml-auto text-xs text-slate-500 num">{ago(a.ts)}</span>
            {!a.acknowledged && a.level >= 3 && <button className="text-xs text-slate-400 hover:text-slate-100 flex items-center gap-1" onClick={() => ack(a)}><Icon name="check" size={14} />gelesen</button>}
          </div>
          <div className="text-slate-300">{a.message}</div>
          <div className="text-xs text-slate-500">{a.code}{a.action_taken ? ` · Aktion: ${a.action_taken}` : ''}{a.case_id ? <> · <button className="text-slate-300 underline decoration-slate-700 underline-offset-2" onClick={onCase}>Fall {a.case_id}</button></> : null}</div>
        </Card>
      ))}
    </div>
  );
}

export function CaseCard({ c, onChange, showAccount }: { c: WatchdogCase; onChange: () => void; showAccount?: boolean }) {
  const [note, setNote] = useState('');
  const resolve = async () => { if (await run(api.resolveCase(c.id, note || 'erledigt'), 'Fall geschlossen')) onChange(); };
  return (
    <Card className={cx('p-5 space-y-4', c.status === 'open' ? 'border-rose-500/30' : 'opacity-70')}>
      <div className="flex items-start gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="text-slate-100 flex items-center gap-2"><Icon name={c.status === 'open' ? 'case' : 'check'} className={c.status === 'open' ? 'text-rose-300' : 'text-emerald-300'} />{c.title}</div>
          <div className="text-xs text-slate-500">{c.id} · {ago(c.created_at)}
            {showAccount && <> · <a className="font-mono text-slate-400 underline decoration-slate-700 underline-offset-2 hover:text-slate-200" href={href({ page: 'account', game: c.game, account: c.account, tab: 'debug' })}>{c.game}/{c.account}</a></>}
          </div>
        </div>
      </div>
      <div className="text-sm text-slate-300 whitespace-pre-line">{c.description}</div>
      {c.suggestion && <div className="text-sm text-slate-200 bg-slate-800 border hairline rounded-lg px-3 py-2"><span className="text-slate-500">Vorschlag:</span> {c.suggestion}</div>}
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        {c.screenshot
          ? <a href={vaultRootFileUrl(c.screenshot)} target="_blank" rel="noreferrer"><img src={vaultRootFileUrl(c.screenshot)} className="rounded-lg border hairline max-h-64 object-contain bg-slate-950" /></a>
          : <div className="text-xs text-slate-600">kein Screenshot</div>}
        <div data-no-i18n className="bg-slate-950 border hairline rounded-lg p-3 max-h-64 overflow-y-auto font-mono text-xs text-slate-400 whitespace-pre-wrap">
          {c.last_log?.length ? c.last_log.join('\n') : 'kein Log'}
        </div>
      </div>
      {c.status === 'open' && c.question && <QuestionCard ctx={{ game: c.game, account: c.account }} q={c.question} caseId={c.id} />}
      {c.status === 'open' ? (
        <div className="flex gap-2 flex-wrap">
          <input type="text" className="flex-1 min-w-[200px]" placeholder="Was hast du gemacht? (landet im Fall im Vault)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button variant="primary" onClick={() => void resolve()}><Icon name="check" />Erledigt</Button>
        </div>
      ) : (
        <div className="text-xs text-slate-500">Erledigt {ago(c.resolved_at)}: {c.resolution}</div>
      )}
    </Card>
  );
}
