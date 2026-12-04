// Tab "Debug": Watchdog-Meldungen + offene Fälle (L4 "User-Eingriff nötig") dieses Accounts.
import { useEffect } from 'react';
import { api } from '../api';
import { Card, Empty, ErrorBox, Loading, time } from '../components/ui';
import { Icon } from '../components/icons';
import { useAsync } from '../hooks';
import { live, useLive, useVaultReload } from '../live';
import type { AccountCtx } from '../pages/AccountScreen';
import { AlertList, CaseCard } from '../pages/AlertsScreen';

export function DebugTab({ ctx }: { ctx: AccountCtx }) {
  const { game, account, acc } = ctx;
  const { data, error, loading, reload } = useAsync(() => api.watchdog(), []);
  // neue Watchdog-Meldung für diesen Account -> Fälle neu laden
  const alertCount = useLive((s) => s.alerts.length);
  useEffect(() => { void reload(); }, [alertCount, reload]);
  useVaultReload(reload);
  const alerts = live.alerts.filter((a) => a.game === game && a.account === account);
  const cases = (data?.cases ?? []).filter((c) => c.game === game && c.account === account);
  const open = cases.filter((c) => c.status === 'open');

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <div className="space-y-3">
        <h3 className="text-slate-200 flex items-center gap-2"><Icon name="case" className="text-slate-500" />{`Offene Fälle – User-Eingriff nötig (${open.length})`}</h3>
        {!open.length && <Empty>Keine offenen Fälle</Empty>}
        {open.map((c) => <CaseCard key={c.id} c={c} onChange={reload} />)}
        {acc.state?.last_error && (
          <Card className="p-4 text-sm space-y-1">
            <div className="text-slate-400 text-xs">Letzter Fehler (State)</div>
            <div className="text-rose-300"><span className="num">{time(acc.state.last_error.at)}</span> – {acc.state.last_error.message}</div>
          </Card>
        )}
        {cases.some((c) => c.status === 'resolved') && (
          <details className="text-sm">
            <summary className="cursor-pointer text-slate-400">Erledigte Fälle ({cases.filter((c) => c.status === 'resolved').length})</summary>
            <div className="space-y-2 mt-2">{cases.filter((c) => c.status === 'resolved').map((c) => <CaseCard key={c.id} c={c} onChange={reload} />)}</div>
          </details>
        )}
      </div>
      <div className="space-y-3">
        <h3 className="text-slate-200 flex items-center gap-2"><Icon name="watchdog" className="text-slate-500" />Watchdog-Meldungen</h3>
        <AlertList alerts={alerts} onCase={() => void reload()} />
      </div>
    </div>
  );
}
