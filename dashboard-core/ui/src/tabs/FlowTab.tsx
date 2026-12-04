// Tab "Flow": mode_loop als Graph (React Flow), Live-Highlight des aktuellen Schritts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, useNodesState,
  type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import type { LoopNode, ModeLoop } from '@shared/types';
import { api } from '../api';
import { Badge, Button, Card, cx, Empty, run, time } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { k, useLive } from '../live';
import { useAccountState, type AccountCtx } from '../pages/AccountScreen';
import { LogLine } from './LiveTab';

// Knoten wie Stationen auf einem Gleisplan: alle gleich ruhig, die Art zeigt nur das Symbol.
const KIND: Record<NonNullable<LoopNode['kind']>, { icon: IconName; cls: string }> = {
  start: { icon: 'start', cls: '' },
  mode: { icon: 'gamepad', cls: '' },
  action: { icon: 'settings', cls: '' },
  check: { icon: 'question', cls: 'rounded-2xl' },
  wait: { icon: 'wait', cls: '' },
  end: { icon: 'flag', cls: '' },
};

type LoopNodeData = { node: LoopNode; active: boolean; visited: boolean };

function LoopNodeView({ data, selected }: NodeProps<Node<LoopNodeData>>) {
  const n = data.node;
  const kd = KIND[n.kind ?? 'action'] ?? KIND.action;
  return (
    <div className={cx('px-3 py-2 rounded-lg border bg-slate-900 min-w-[152px] max-w-[220px] transition-colors duration-150', kd.cls,
      data.active ? 'node-active bg-slate-800 border-transparent' : 'hairline', selected && 'outline outline-1 outline-slate-300', !data.active && !data.visited && 'opacity-70')}>
      <Handle type="target" position={Position.Top} className="!bg-slate-500 !border-slate-900" />
      <div className="flex items-center gap-2 text-sm text-slate-100">
        <Icon name={kd.icon} size={14} className={data.active ? 'text-emerald-300' : 'text-slate-500'} />
        <span className="truncate">{n.label}</span>
        {data.active && <span className="ml-auto w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="Jetzt" />}
      </div>
      {n.mode && <div className="text-xs text-slate-500 font-mono mt-1 pl-6">{n.mode}</div>}
      <Handle type="source" position={Position.Bottom} className="!bg-slate-500 !border-slate-900" />
    </div>
  );
}
const nodeTypes = { loop: LoopNodeView };

/** Ebenen-Layout (BFS ab Start), gespeicherte Positionen haben Vorrang. */
export function layout(loop: ModeLoop): Record<string, { x: number; y: number }> {
  const depth: Record<string, number> = {};
  const q = [loop.start];
  depth[loop.start] = 0;
  while (q.length) {
    const id = q.shift()!;
    for (const e of loop.edges.filter((x) => x.from === id)) {
      if (depth[e.to] === undefined) { depth[e.to] = depth[id] + 1; q.push(e.to); }
    }
  }
  let maxD = Math.max(0, ...Object.values(depth));
  for (const n of loop.nodes) if (depth[n.id] === undefined) depth[n.id] = ++maxD;
  const rows: Record<number, string[]> = {};
  for (const n of loop.nodes) (rows[depth[n.id]] ??= []).push(n.id);
  const out: Record<string, { x: number; y: number }> = {};
  for (const [d, ids] of Object.entries(rows)) {
    ids.forEach((id, i) => { out[id] = { x: (i - (ids.length - 1) / 2) * 250, y: Number(d) * 120 }; });
  }
  for (const n of loop.nodes) if (n.pos) out[n.id] = n.pos;
  return out;
}

export function FlowTab({ ctx }: { ctx: AccountCtx }) {
  const { game, account, acc } = ctx;
  const loop = acc.settings.mode_loop;
  const { state } = useAccountState(ctx);
  const logs = useLive((s) => s.logs.get(k(game, account)) ?? []);
  const activeId = state?.loop_node_id ?? null;
  const visited = useMemo(() => new Set(logs.map((l) => l.node_id).filter(Boolean)), [logs]);
  const [sel, setSel] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);

  const build = useCallback((): Node<LoopNodeData>[] => {
    if (!loop) return [];
    const pos = layout(loop);
    return loop.nodes.map((n) => ({ id: n.id, type: 'loop', position: pos[n.id], data: { node: n, active: false, visited: false } }));
  }, [loop]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<LoopNodeData>>(build());
  useEffect(() => { setNodes(build()); setMoved(false); }, [build, setNodes]);
  // Live-Highlight ohne Positionen zu verlieren
  useEffect(() => {
    setNodes((ns) => ns.map((n) => ({ ...n, data: { ...n.data, active: n.id === activeId, visited: visited.has(n.id) } })));
  }, [activeId, visited, setNodes]);

  const edges: Edge[] = useMemo(() => (loop?.edges ?? []).map((e, i) => {
    const color = e.kind === 'if' ? '#4cc38a' : e.kind === 'else' ? '#d9ad52' : '#626268';
    return {
      id: `e${i}`, source: e.from, target: e.to, label: e.label ?? e.when, animated: e.from === activeId,
      style: { stroke: e.from === activeId ? '#4cc38a' : color, strokeWidth: e.from === activeId ? 2 : 1.5 },
      labelStyle: { fill: '#a1a1a6', fontSize: 12 }, labelBgStyle: { fill: '#19191b' },
      markerEnd: { type: MarkerType.ArrowClosed, color },
    };
  }), [loop, activeId]);

  if (!loop) return <Empty>Kein mode_loop definiert – weder in den Account-Settings noch im Preset oder Schema.</Empty>;

  const selNode = loop.nodes.find((n) => n.id === (sel ?? activeId));
  const nodeLogs = selNode ? logs.filter((l) => l.node_id === selNode.id).slice(-30) : [];
  const out = selNode ? loop.edges.filter((e) => e.from === selNode.id) : [];
  const label = (id: string) => loop.nodes.find((n) => n.id === id)?.label ?? id;

  const saveLayout = async () => {
    const pos = Object.fromEntries(nodes.map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
    const ml: ModeLoop = { ...loop, nodes: loop.nodes.map((n) => ({ ...n, pos: pos[n.id] })) };
    if (await run(api.saveSettings(game, account, { values: acc.settings.values, mode_loop: ml }), 'Layout im Account gespeichert')) { setMoved(false); await ctx.reload(); }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
      <Card className="h-[70vh] overflow-hidden relative">
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView colorMode="dark" minZoom={0.2}
          onNodesChange={(c) => { onNodesChange(c); if (c.some((x) => x.type === 'position' && x.dragging === false)) setMoved(true); }}
          onNodeClick={(_, n) => setSel(n.id)} onPaneClick={() => setSel(null)} proOptions={{ hideAttribution: true }}>
          <Background color="#29292c" gap={24} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable bgColor="#141415" nodeColor={(n) => ((n.data as LoopNodeData).active ? '#4cc38a' : '#333336')} maskColor="rgba(20,20,21,.7)" />
        </ReactFlow>
        <div className="absolute top-3 left-3 flex gap-2 z-10">
          {moved && <Button size="sm" variant="primary" onClick={() => void saveLayout()}>Layout speichern</Button>}
          <Button size="sm" onClick={() => { setNodes(build()); setMoved(false); }}>Layout zurücksetzen</Button>
        </div>
      </Card>
      <Card className="p-5 space-y-4 h-[70vh] overflow-y-auto">
        <div className="text-xs text-slate-500">
          {sel ? 'Ausgewählter Schritt' : 'Aktueller Schritt'} · Quelle: {acc.settings.exists && acc.settings.mode_loop ? `settings/${account}.yaml bzw. Preset` : 'Preset/Schema'}
        </div>
        {!selNode && <div className="text-sm text-slate-500">Bot steht – klicke einen Knoten an.</div>}
        {selNode && (
          <>
            <div>
              <div className="text-lg text-slate-100 flex items-center gap-2"><Icon name={KIND[selNode.kind ?? 'action']?.icon ?? 'settings'} className="text-slate-500" />{selNode.label}</div>
              <div className="flex gap-2 mt-1 flex-wrap">
                <Badge>{selNode.kind ?? 'action'}</Badge>
                {selNode.mode && <Badge tone="sky">{selNode.mode}</Badge>}
                {selNode.id === activeId && <Badge tone="green">läuft gerade</Badge>}
                <span className="text-xs font-mono text-slate-500">{selNode.id}</span>
              </div>
            </div>
            {selNode.description && <p className="text-sm text-slate-300">{selNode.description}</p>}
            {selNode.params && Object.keys(selNode.params).length > 0 && (
              <div className="text-xs bg-slate-950 border hairline rounded-lg p-3 font-mono text-slate-400">
                {Object.entries(selNode.params).map(([a, b]) => <div key={a}>{a}: {JSON.stringify(b)}</div>)}
              </div>
            )}
            {out.length > 0 && (
              <div className="text-sm space-y-1">
                <div className="text-xs text-slate-500">Weiter zu</div>
                {out.map((e, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className={cx('text-xs', e.kind === 'if' ? 'text-emerald-300' : e.kind === 'else' ? 'text-amber-300' : 'text-slate-500')}>{e.kind === 'if' ? 'wenn' : e.kind === 'else' ? 'sonst' : '→'}</span>
                    {e.when && <span className="text-xs font-mono text-slate-400">{e.when}</span>}
                    <button className="text-slate-200 underline decoration-slate-600 underline-offset-2 hover:decoration-slate-300" onClick={() => setSel(e.to)}>{label(e.to)}</button>
                  </div>
                ))}
              </div>
            )}
            <div>
              <div className="text-xs text-slate-500 mb-1">Letzte Logs dieses Schritts ({nodeLogs.length})</div>
              <div className="bg-slate-950 border hairline rounded-lg p-3 space-y-0.5">
                {nodeLogs.map((l, i) => <LogLine key={i} e={l} />)}
                {!nodeLogs.length && <div className="text-xs text-slate-600">Noch nichts geloggt{state?.updated_at ? ` (Stand ${time(state.updated_at)})` : ''}.</div>}
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
