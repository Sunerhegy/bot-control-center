// Einstellungen: ~/.bot-control-center/config.json bearbeiten, Pfade prüfen, Vault anlegen.
import { useEffect, useState } from 'react';
import type { AppConfig } from '@shared/types';
import { api } from '../api';
import { Button, Card, ErrorBox, Loading, run, StatusLight } from '../components/ui';
import { Icon } from '../components/icons';
import { useAsync } from '../hooks';
import { live } from '../live';

export function SetupScreen() {
  const { data, error, loading, reload } = useAsync(() => api.config(), []);
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  useEffect(() => { if (data) setCfg(data.config); }, [data]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;
  if (!cfg || !data) return null;
  const set = <K extends keyof AppConfig>(key: K, v: AppConfig[K]) => setCfg({ ...cfg, [key]: v });
  const check = (key: string) => data.checks.find((c) => c.key === key);

  const save = async () => {
    const r = await run(api.saveConfig(cfg), 'Gespeichert – Hub lädt neu');
    if (r) { live.notifyFromLevel = r.config.ui.notify_from_level; live.sound = r.config.ui.sound_on_alert; await reload(); }
  };

  // als Funktion (nicht Komponente), sonst verliert das Eingabefeld bei jedem Tastendruck den Fokus
  const path = (k: 'obsidian_vault' | 'bots_path' | 'mumu_path', label: string, hint: string) => {
    const c = check(k);
    return (
      <label key={k} className="block space-y-1">
        <div className="text-sm text-slate-200 flex items-center gap-2">{label}{c && <span className="flex items-center gap-2 text-xs text-slate-500"><StatusLight status={c.ok ? 'running' : 'waiting'} size="sm" />{c.ok ? 'ok' : 'prüfen'}</span>}</div>
        <input type="text" className="w-full font-mono text-sm" value={cfg[k]} onChange={(e) => set(k, e.target.value)} />
        <div className="text-xs text-slate-500">{c?.message ?? hint}</div>
      </label>
    );
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <h1 className="text-3xl text-slate-100">Einstellungen</h1>
      <Card className="p-5 space-y-4">
        <div className="text-xs text-slate-500">Datei: <span className="font-mono">~/.bot-control-center/config.json</span></div>
        {path('obsidian_vault', 'Obsidian-Vault', 'Ordner des Vaults')}
        <label className="block space-y-1">
          <div className="text-sm text-slate-200">Unterordner im Vault</div>
          <input type="text" className="w-60 font-mono text-sm" value={cfg.vault_root_folder} onChange={(e) => set('vault_root_folder', e.target.value)} />
          <div className="text-xs text-slate-500">Vault-Wurzel: <span className="font-mono">{data.vault_root}</span></div>
        </label>
        {path('bots_path', 'Bot-Ordner', 'Ordner mit den Bot-Programmen')}
        {path('mumu_path', 'MuMu-Player', 'wird nur geprüft, nie installiert')}
        <label className="block space-y-1">
          <div className="text-sm text-slate-200">Watchdog-URL</div>
          <input type="text" className="w-80 font-mono text-sm" value={cfg.watchdog_url} onChange={(e) => set('watchdog_url', e.target.value)} />
        </label>
      </Card>
      <Card className="p-5 space-y-3">
        <div className="text-slate-200">Hub & Benachrichtigungen</div>
        <div className="flex flex-wrap gap-4 items-center text-sm">
          <label className="flex items-center gap-2">Port <input type="number" className="w-24" value={cfg.hub.port} onChange={(e) => set('hub', { ...cfg.hub, port: Number(e.target.value) })} /></label>
          <label className="flex items-center gap-2" title="Erlaubt Zugriff vom Handy/anderen PCs im WLAN (Neustart nötig)">
            <input type="checkbox" checked={cfg.hub.open_lan} onChange={(e) => set('hub', { ...cfg.hub, open_lan: e.target.checked })} /> im LAN erreichbar (Web-Fernsteuerung)
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.ui.sound_on_alert} onChange={(e) => set('ui', { ...cfg.ui, sound_on_alert: e.target.checked })} /> Ton bei Alarm</label>
          <label className="flex items-center gap-2">Push ab
            <select value={cfg.ui.notify_from_level} onChange={(e) => set('ui', { ...cfg.ui, notify_from_level: Number(e.target.value) as AppConfig['ui']['notify_from_level'] })}>
              <option value={2}>L2</option><option value={3}>L3</option><option value={4}>L4</option>
            </select>
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.watchdog.autostart} onChange={(e) => set('watchdog', { ...cfg.watchdog, autostart: e.target.checked })} /> Watchdog automatisch starten</label>
        </div>
        <div className="text-xs text-slate-500">Port- und LAN-Änderungen gelten nach Neustart des Dashboards.</div>
      </Card>
      <Card className="p-5 space-y-2">
        <div className="text-slate-200">Verteilung (GitHub – vorbereitet)</div>
        <div className="text-sm text-slate-400">Modus: <span className="font-mono">{cfg.distribution.mode}</span> · Kanal: <span className="font-mono">{cfg.distribution.channel}</span> · Update-Check beim Start: {cfg.distribution.update_check_on_start ? 'an' : 'aus'}</div>
        <div className="text-xs text-slate-500">Installation und Deinstallation: Install.bat / Uninstall.bat (siehe README.md).</div>
      </Card>
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => void save()}><Icon name="save" />Speichern</Button>
        <Button onClick={() => setCfg(data.config)}>Verwerfen</Button>
        <Button className="ml-auto" onClick={() => void run(api.initVault(), (r) => `Vault: ${r.created.length} angelegt, ${r.skipped.length} schon vorhanden`)}>Vault-Vorlage ergänzen</Button>
      </div>
    </div>
  );
}
