// 1. STARTSCREEN – Grid aller Spiele, die im Vault ein manifest.yaml haben.
import { useEffect } from 'react';
import { api } from '../api';
import { Badge, Button, Card, CompatList, Empty, ErrorBox, GameIcon, Loading, run, StatusLight } from '../components/ui';
import { UpdateButton, UpdateList, useUpdates } from '../components/Updates';
import { useAsync } from '../hooks';
import { useLive, useVaultReload } from '../live';
import { go } from '../router';

export function StartScreen() {
  const { data, error, loading, reload } = useAsync(() => api.bootstrap(), []);
  useVaultReload(reload);
  const u = useUpdates();
  // Badges live aktualisieren, wenn sich Bot-Status ändert
  useLive((s) => s.version);
  const tick = useLive((s) => [...s.states.values()].map((x) => x.status).join());
  useAsyncRefresh(tick, reload);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;
  const b = data!;
  const laufend = b.games.reduce((n, g) => n + g.running, 0);
  const accounts = b.games.reduce((n, g) => n + g.accounts, 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl text-slate-100">Spiele</h1>
          {b.games.length > 0 && <p className="text-sm text-slate-400">{`${laufend} von ${accounts} Accounts laufen`}</p>}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-4 text-xs text-slate-500">
          {b.checks.filter((c) => c.ok || c.key !== 'mumu_path').map((c) => (   /* MuMu ist optional: nur zeigen, wenn vorhanden */
            <span key={c.key} title={c.message} className="flex items-center gap-2">
              <StatusLight status={c.ok ? 'running' : 'waiting'} size="sm" />{labelOf(c.key)}
            </span>
          ))}
          <UpdateButton busy={u.busy} onClick={() => u.start()} />
        </div>
      </div>
      <UpdateList u={u} />

      {!b.vault_exists && (
        <Card className="p-6 space-y-4">
          <div className="text-lg text-slate-100">Vault-Bereich nicht gefunden</div>
          <p className="text-sm text-slate-400">Unter <span className="font-mono">{b.vault_root}</span> liegt noch nichts. Die Vorlage mit den Beispielspielen anlegen? (Es wird nichts überschrieben.)</p>
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => void run(api.initVault(), (r) => `${r.created.length} Dateien angelegt`).then(reload)}>Vorlage anlegen</Button>
            <Button onClick={() => go({ page: 'setup' })}>Pfad ändern</Button>
          </div>
        </Card>
      )}

      {b.vault_exists && !b.games.length && <Empty>Noch keine Spiele installiert. Installiere einen Bot (z. B. ShellShock Live) mit seiner Install.bat – er erscheint hier automatisch.</Empty>}

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {b.games.map((g) => (
          <button key={g.id} onClick={() => go({ page: g.setup && !g.setup.complete ? 'wizard' : 'game', game: g.id })}
            className="text-left rounded-xl border hairline bg-slate-900 hover:bg-slate-800/70 transition-colors duration-150 p-5 flex flex-col gap-4 group">
            <div className="flex items-center gap-4">
              <GameIcon name={g.name} url={g.icon_url} color={g.color} size={48} />
              <div className="min-w-0">
                <div className="text-base text-slate-100 truncate">{g.name}</div>
                <div className="text-xs text-slate-500 font-mono">{g.id}</div>
              </div>
            </div>
            {g.description && <p className="text-sm text-slate-400 line-clamp-2">{g.description}</p>}
            <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
              <span className="flex items-center gap-2">
                <StatusLight status={g.running ? 'running' : 'stopped'} size="sm" />
                <span className="num">{`${g.running} von ${g.accounts} Accounts laufen`}</span>
              </span>
              {g.errors > 0 && <Badge tone="red">{`${g.errors} Fehler`}</Badge>}
              {g.open_cases > 0 && <Badge tone="sky">{`${g.open_cases} Eingriff nötig`}</Badge>}
              {g.compat.some((c) => c.severity === 'error') && <Badge tone="amber">Schema-Fehler</Badge>}
              {g.setup && !g.setup.complete && <Badge tone="sky">{`Einrichtung ${g.setup.done}/${g.setup.total}`}</Badge>}
            </div>
            {g.compat.length > 0 && <div className="hidden group-hover:block"><CompatList issues={g.compat} /></div>}
          </button>
        ))}
      </div>
    </div>
  );
}

function labelOf(k: string) {
  return ({ obsidian_vault: 'Vault', bots_path: 'Bots', mumu_path: 'MuMu' } as Record<string, string>)[k] ?? k;
}

function useAsyncRefresh(tick: string, reload: () => void) {
  useEffect(() => { const t = setTimeout(reload, 300); return () => clearTimeout(t); }, [tick, reload]);
}
