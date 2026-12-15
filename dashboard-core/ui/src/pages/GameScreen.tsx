// 2. SPIEL-AUSWAHL – Account-Liste mit Signallampe, Live-Zeile und Start/Stopp direkt hier.
import { useEffect, useState } from 'react';
import { api, type AccountRow, type GameDetail } from '../api';
import type { GameActionStatus } from '@shared/types';
import { ago, Badge, Button, Card, CompatList, effectiveStatus, Empty, ErrorBox, Figure, GameIcon, isActive, Loading, run, StatusLight, STATUS, useTick } from '../components/ui';
import { QuickStart } from '../components/QuickStart';
import { UpdateButton, UpdateList, useUpdates } from '../components/Updates';
import { Icon } from '../components/icons';
import { useAsync } from '../hooks';
import { k, live, useLive, useVaultReload } from '../live';
import { go, href } from '../router';

export function GameScreen({ game }: { game: string }) {
  const { data, error, loading, reload } = useAsync(() => api.game(game), [game]);
  useVaultReload(reload, game);
  const u = useUpdates();
  useEffect(() => { data?.accounts.forEach((a) => { live.seedState(a.state); live.connected.set(k(game, a.meta.id), a.connected); }); }, [data, game]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;
  const d = data!;
  const m = d.manifest;

  const einrichten = d.setup && !d.setup.complete;
  const startAll = () => einrichten ? go({ page: 'wizard', game }) : d.accounts.forEach((a) => void run(api.command(game, a.meta.id, { action: 'start' })));
  const stopAll = () => d.accounts.forEach((a) => void run(api.command(game, a.meta.id, { action: 'stop' })));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <GameIcon name={m.name} url={d.icon_url} color={m.color} size={56} />
        <div className="min-w-0 space-y-1">
          <h1 className="text-3xl text-slate-100">{m.name}</h1>
          <p className="text-sm text-slate-400 max-w-3xl">{m.description}</p>
        </div>
        <div className="ml-auto flex gap-2">
          <UpdateButton busy={u.busy} onClick={() => u.start({ id: game })} />
          <Button variant="primary" onClick={startAll}><Icon name="play" />Alle starten</Button>
          <Button variant="danger" onClick={stopAll}><Icon name="stop" />Alle stoppen</Button>
        </div>
      </div>
      <UpdateList u={u} game={game} />
      {einrichten && (
        <Card className="p-4 flex flex-wrap items-center gap-4">
          <Icon name="setup" size={18} className="text-sky-400" />
          <div className="min-w-0">
            <div className="text-slate-100">{`Einrichtung noch nicht abgeschlossen (${d.setup!.done}/${d.setup!.total})`}</div>
            <div className="text-sm text-slate-400">Der Assistent führt dich Schritt für Schritt durch alles, was der Bot vor dem ersten Start braucht.</div>
          </div>
          <Button variant="primary" className="ml-auto" onClick={() => go({ page: 'wizard', game })}>Einrichtung fortsetzen</Button>
        </Card>
      )}
      {d.setup?.complete && (
        <div className="text-xs text-slate-500">Einrichtung abgeschlossen · <a className="underline hover:text-slate-300" href={`#/einrichtung/${encodeURIComponent(game)}`}>Assistent erneut öffnen</a></div>
      )}
      {(m.game_actions?.length ?? 0) > 0 && <GameActions game={game} />}
      <CompatList issues={d.issues} />
      {!d.accounts.length && <Empty>Keine Accounts. Lege <span className="font-mono">{game}/accounts/&lt;id&gt;.md</span> im Vault an.</Empty>}
      <div className="space-y-2">
        {d.accounts.map((a) => <AccountRowView key={a.meta.id} game={game} row={a} detail={d} />)}
      </div>
    </div>
  );
}

// Spiel-Aktionen aus manifest.game_actions (z.B. ein Event-Modus): ein Knopf, der Rest läuft im Bot.
function GameActions({ game }: { game: string }) {
  const [t, setT] = useState(0);
  useEffect(() => { const i = setInterval(() => setT((x) => x + 1), 4000); return () => clearInterval(i); }, []);
  const [list, setList] = useState<GameActionStatus[]>([]);
  const [neu, setNeu] = useState(0);
  useEffect(() => {
    let aus = false;
    api.actions(game).then((l) => { if (!aus) setList(l); }).catch(() => { /* Hub kurz weg */ });
    return () => { aus = true; };
  }, [game, t, neu]);
  const reload = () => setNeu((n) => n + 1);
  const stopAll = () => api.game(game).then((d) => d.accounts.forEach((a) => void api.command(game, a.meta.id, { action: 'stop' })));
  const starten = (a: GameActionStatus) => {
    if (a.confirm && !confirm(a.confirm)) return;
    void run(api.action(game, a.id, 'start').then((r) => { reload(); return r; }), (r) => r.message);
  };
  const abbrechen = (a: GameActionStatus) => {
    if (!confirm(`${a.label} abbrechen? Alle Accounts dieses Spiels werden gestoppt.`)) return;
    void run(api.action(game, a.id, 'cancel').then((r) => { void stopAll(); reload(); return r; }), (r) => r.message);
  };
  return (
    <div className="space-y-2">
      {list.map((a) => (
        <Card key={a.id}>
          <div className="flex flex-wrap items-center gap-4 p-4">
            <StatusLight status={a.running ? 'running' : 'stopped'} size="lg" />
            <div className="flex-1 min-w-[220px]">
              <div className="text-slate-100 flex items-center gap-2 flex-wrap">
                {a.label}
                {a.running && <span className="text-xs text-emerald-300">{`läuft seit ${ago(a.started_at ?? undefined).replace('vor ', '')}`}</span>}
              </div>
              <div className="text-sm text-slate-400">{a.description}</div>
            </div>
            {a.running
              ? <Button variant="danger" onClick={() => abbrechen(a)}><Icon name="stop" />Abbrechen</Button>
              : <Button onClick={() => starten(a)}><Icon name="play" />{a.label}</Button>}
          </div>
          {a.log.length > 0 && (
            <pre data-no-i18n className="mx-4 mb-4 max-h-48 overflow-auto rounded-lg bg-slate-950 border hairline p-3 text-xs text-slate-300 whitespace-pre-wrap">{a.log.join('\n')}</pre>
          )}
        </Card>
      ))}
    </div>
  );
}

function AccountRowView({ game, row, detail }: { game: string; row: AccountRow; detail: GameDetail }) {
  useTick(5000);
  const { state, connected } = useLive((s) => ({ state: s.states.get(k(game, row.meta.id)) ?? row.state, connected: s.connected.get(k(game, row.meta.id)) ?? row.connected }));
  const st = effectiveStatus(state, connected);
  const active = isActive(state);
  const metrics = detail.manifest.status_metrics ?? [];
  const nodeLabel = state?.loop_node_id ? detail.presets[detail.manifest.presets?.[0] ?? '']?.mode_loop?.nodes.find((n) => n.id === state.loop_node_id)?.label ?? state.loop_node_id : null;

  return (
    <Card className="hover:bg-slate-800/50 transition-colors duration-150 cursor-pointer" onClick={() => go({ page: 'account', game, account: row.meta.id })}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4 px-5 py-4">
        <div className="flex items-center gap-4 min-w-[200px]">
          <StatusLight status={st} size="lg" />
          <div className="min-w-0">
            <div className="text-slate-100 truncate">{row.meta.name}</div>
            <div className="text-xs text-slate-500 font-mono">{row.meta.id}{connected ? ' · verbunden' : ''}</div>
          </div>
        </div>
        <div className="flex-1 min-w-[220px] space-y-1">
          <div className="text-sm flex items-center gap-2 min-w-0">
            <span className={STATUS[st].text}>{STATUS[st].label}</span>
            {nodeLabel && <span className="num text-xs text-slate-300 bg-slate-800 rounded-md px-1.5 h-5 inline-flex items-center">{nodeLabel}</span>}
            <span className="text-slate-300 truncate">{state?.activity ?? '—'}</span>
          </div>
          <div className="text-xs text-slate-500">{state?.profile ? `${state.profile} · ` : ''}aktualisiert {ago(state?.updated_at)}</div>
          {state?.question && (
            <a href={href({ page: 'account', game, account: row.meta.id })}
              onClick={(e) => { e.stopPropagation(); try { sessionStorage.setItem('bcc.zurFrage', `${game}/${row.meta.id}`); } catch { /* ohne Sprung */ } }}
              title="Zur Frage springen und antworten"
              className="mt-1.5 flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-950/40 px-2.5 py-1.5 text-xs hover:border-sky-400 hover:bg-sky-900/40 transition-colors duration-150">
              <Icon name="question" size={14} className="text-sky-300 shrink-0" />
              <span className="font-medium text-sky-200 shrink-0">Antwort nötig</span>
              <span className="text-slate-200 truncate">{state.question.text}</span>
              <span className="ml-auto shrink-0 text-sky-300">Antworten</span>
            </a>
          )}
          {state?.status === 'error' && state.last_error && <div className="text-xs text-rose-300 flex items-center gap-2"><Icon name="warn" size={14} />{state.last_error.message}</div>}
        </div>
        <div className="hidden lg:flex gap-8">
          {metrics.slice(0, 3).map((m) => <Figure key={m.key} label={m.label} value={state?.metrics?.[m.key] ?? '–'} />)}
        </div>
        {row.compat.length > 0 && <Badge tone="amber" title={row.compat.map((c) => c.message).join('\n')}>Schema</Badge>}
        <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
          {detail.manifest.quick_start?.length
            ? <QuickStart game={game} account={row.meta.id} items={detail.manifest.quick_start} state={state} />
            : <Button variant="primary" disabled={active} onClick={() => void run(api.command(game, row.meta.id, { action: 'start' }), (r) => r.message)}><Icon name="play" />Start</Button>}
          <Button variant="danger" disabled={!active && st !== 'stale' && st !== 'error'} onClick={() => void run(api.command(game, row.meta.id, { action: 'stop' }), (r) => r.message)}><Icon name="stop" />Stopp</Button>
        </div>
      </div>
    </Card>
  );
}
