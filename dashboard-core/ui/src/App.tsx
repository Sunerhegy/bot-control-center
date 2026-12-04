import { WatchdogChat } from './components/WatchdogChat';
import { useEffect, useState } from 'react';
import { getLang, onLangChange, setLang, sprachVorgabe, zusatzLaden } from './i18n';
import { api } from './api';
import { cx, StatusLight, ToastHost } from './components/ui';
import { Icon } from './components/icons';
import { live, useLive } from './live';
import { AccountScreen } from './pages/AccountScreen';
import { AlertsScreen } from './pages/AlertsScreen';
import { GameScreen } from './pages/GameScreen';
import { SetupScreen } from './pages/SetupScreen';
import { SetupWizard } from './pages/SetupWizard';
import { StartScreen } from './pages/StartScreen';
import { href, useRoute } from './router';

export function App() {
  const route = useRoute();
  useEffect(() => {
    void api.bootstrap().then((b) => {
      live.notifyFromLevel = b.config.ui.notify_from_level;
      live.sound = b.config.ui.sound_on_alert;
      live.seedAlerts(b.alerts);
      sprachVorgabe(b.config.ui.language);
    }).catch(() => { /* Header zeigt Verbindungsstatus */ });
    // neue Bots bringen eigene Übersetzungen mit (<spiel>/i18n/en.json)
    return live.onEvent((e) => { if (e.type === 'vault_changed') void zusatzLaden(); });
  }, []);

  return (
    <div className="min-h-full flex flex-col">
      <Header crumbs={[
        { label: 'Spiele', to: href({ page: 'start' }) },
        ...(route.game ? [{ label: route.game, to: href({ page: 'game', game: route.game }) }] : []),
        ...(route.account ? [{ label: route.account, to: href({ page: 'account', game: route.game, account: route.account }) }] : []),
        ...(route.page === 'alerts' ? [{ label: 'Watchdog', to: '#/alerts' }] : []),
        ...(route.page === 'setup' ? [{ label: 'Einstellungen', to: '#/setup' }] : []),
      ]} />
      <main className="flex-1 w-full max-w-[1500px] mx-auto px-4 sm:px-8 py-8">
        {route.page === 'start' && <StartScreen />}
        {route.page === 'game' && <GameScreen key={route.game} game={route.game!} />}
        {route.page === 'account' && <AccountScreen key={`${route.game}/${route.account}`} game={route.game!} account={route.account!} tab={route.tab} />}
        {route.page === 'wizard' && <SetupWizard key={route.game} game={route.game!} />}
        {route.page === 'alerts' && <AlertsScreen />}
        {route.page === 'setup' && <SetupScreen />}
      </main>
      <ToastHost />
      <WatchdogChat />
    </div>
  );
}

function Header({ crumbs }: { crumbs: { label: string; to: string }[] }) {
  const { wsOpen, wd, open } = useLive((s) => ({
    wsOpen: s.wsOpen,
    wd: s.hub.watchdog_connected,
    open: s.alerts.filter((a) => a.level >= 3 && !a.acknowledged).length,
  }));
  return (
    <header className="sticky top-0 z-20 border-b hairline bg-slate-950/95 backdrop-blur">
      <div className="max-w-[1500px] mx-auto px-4 sm:px-8 h-14 flex items-center gap-6">
        <a href="#/" className="flex items-center gap-3 shrink-0 text-slate-100">
          <span className="w-7 h-7 rounded-lg bg-slate-800 border hairline flex items-center justify-center text-sky-400"><Icon name="gamepad" /></span>
          <span className="flex flex-col leading-tight" data-no-i18n>
            <span className="hidden sm:inline font-medium">Bot Control Center</span>
            <span className="text-xs text-slate-500">{WASSERZEICHEN}</span>
          </span>
        </a>
        <nav className="flex items-center gap-2 text-sm text-slate-500 min-w-0 overflow-hidden">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-2 min-w-0">
              {i > 0 && <span className="text-slate-600">/</span>}
              <a href={c.to} className={cx('truncate transition-colors duration-150 hover:text-slate-100', i === crumbs.length - 1 && 'text-slate-200')}>{c.label}</a>
            </span>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-4 shrink-0">
          <span className="hidden md:flex items-center gap-2 text-xs text-slate-500" title="Verbindung zum Dashboard-Kern (Hub)">
            <StatusLight status={wsOpen ? 'running' : 'error'} size="sm" /> Hub
          </span>
          <span className="hidden md:flex items-center gap-2 text-xs text-slate-500" title="Watchdog-Service">
            <StatusLight status={wd ? 'running' : 'waiting'} size="sm" /> Watchdog
          </span>
          <a href="#/alerts" className="relative flex items-center gap-1 h-8 px-2 rounded-lg text-slate-400 transition-colors duration-150 hover:text-slate-100 hover:bg-slate-800" title="Watchdog-Meldungen">
            <Icon name="bell" />{open > 0 && <span className="num text-xs text-rose-300">{open}</span>}
          </a>
          <SprachKnopf />
          <a href="#/setup" className="flex items-center h-8 px-2 rounded-lg text-slate-400 transition-colors duration-150 hover:text-slate-100 hover:bg-slate-800" title="Einstellungen / Pfade"><Icon name="settings" /></a>
        </div>
      </div>
    </header>
  );
}

/** Wasserzeichen des Projekts – fest im Code, steht immer oben im Dashboard. */
const WASSERZEICHEN = 'by Sunerhegy';

/** Umschalter Deutsch / Englisch (merkt sich die Wahl im Browser und in der Config). */
function SprachKnopf() {
  const [lang, setL] = useState(getLang());
  useEffect(() => onLangChange(() => setL(getLang())), []);
  return (
    <div className="flex items-center rounded-lg border hairline p-0.5 text-xs" title="Sprache wechseln" data-no-i18n>
      {(['de', 'en'] as const).map((l) => (
        <button key={l} onClick={() => void setLang(l)}
          className={cx('h-6 px-2 rounded-md transition-colors duration-150', lang === l ? 'bg-slate-800 text-slate-100' : 'text-slate-500 hover:text-slate-200')}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
