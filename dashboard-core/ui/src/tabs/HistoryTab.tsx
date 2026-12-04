// Tab "Verlauf": logs/{acc}_{datum}.md – filterbar.
import { useMemo, useState } from 'react';
import { api } from '../api';
import { Badge, Card, ErrorBox, Loading } from '../components/ui';
import { useAsync } from '../hooks';
import { useVaultReload } from '../live';
import type { AccountCtx } from '../pages/AccountScreen';
import { LogLine } from './LiveTab';

export function HistoryTab({ ctx }: { ctx: AccountCtx }) {
  const { game, account, acc } = ctx;
  const [date, setDate] = useState<string | undefined>();
  const { data, error, loading, reload } = useAsync(() => api.logs(game, account, date), [game, account, date]);
  useVaultReload(reload, game);
  const [level, setLevel] = useState('');
  const [action, setAction] = useState('');
  const [mode, setMode] = useState('');
  const [q, setQ] = useState('');
  const entries = data?.entries ?? [];
  const actions = useMemo(() => [...new Set(entries.map((e) => e.action).filter(Boolean))] as string[], [entries]);
  const modes = useMemo(() => [...new Set(entries.map((e) => e.mode).filter(Boolean))] as string[], [entries]);
  const shown = entries.filter((e) => (!level || e.level === level) && (!action || e.action === action) && (!mode || e.mode === mode)
    && (!q || `${e.message} ${e.action} ${e.node_id}`.toLowerCase().includes(q.toLowerCase())));
  const nodeLabel = (id?: string | null) => (id ? acc.settings.mode_loop?.nodes.find((n) => n.id === id)?.label ?? id : '');
  const stats = { warn: entries.filter((e) => e.level === 'warn').length, error: entries.filter((e) => e.level === 'error').length };

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b hairline">
        <select value={data?.date ?? ''} onChange={(e) => setDate(e.target.value)}>
          {(data?.dates.length ? data.dates : [data?.date ?? '']).map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">alle Level</option><option value="info">info</option><option value="warn">warn</option><option value="error">error</option><option value="debug">debug</option>
        </select>
        <select value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">alle Aktionen</option>{actions.map((a) => <option key={a}>{a}</option>)}
        </select>
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="">alle Modi</option>{modes.map((a) => <option key={a}>{a}</option>)}
        </select>
        <input type="search" placeholder="Text …" value={q} onChange={(e) => setQ(e.target.value)} className="w-48" />
        <span className="ml-auto flex gap-2 text-xs">
          <Badge>{shown.length}/{entries.length}</Badge>
          {stats.warn > 0 && <Badge tone="amber">{stats.warn} warn</Badge>}
          {stats.error > 0 && <Badge tone="red">{stats.error} error</Badge>}
        </span>
      </div>
      <div className="max-h-[65vh] overflow-y-auto px-4 py-3 bg-slate-950">
        {shown.map((e, i) => <LogLine key={i} e={e} nodeLabel={nodeLabel} />)}
        {!shown.length && <div className="text-sm text-slate-600 py-4">Keine Einträge {data?.date ? `am ${data.date}` : ''}.</div>}
      </div>
      <div className="px-4 h-8 flex items-center text-xs text-slate-500 border-t hairline font-mono">{game}/logs/{account}_{data?.date}.md</div>
    </Card>
  );
}
