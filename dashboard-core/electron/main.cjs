// Desktop-Hülle (Electron): startet den Hub im selben Prozess und zeigt die UI.
// Läuft der Hub schon (z.B. als Web-Version), verbindet sich das Fenster einfach damit.
const { app, BrowserWindow, shell, Menu } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// --home=<Ordner>: eigene Konfiguration statt ~/.bot-control-center (z.B. zweites Dashboard neben einer Testinstallation).
// Muss vor dem Laden von dist/hub.cjs gesetzt sein; Watchdog und Bots erben die Variable.
const homeArg = process.argv.find((a) => a.startsWith('--home='));
if (homeArg) {
  process.env.DASHBOARD_CONTROL_HOME = path.resolve(homeArg.slice('--home='.length));
  app.setPath('userData', path.join(process.env.DASHBOARD_CONTROL_HOME, 'app'));   // eigene Einzelinstanz-Sperre
}

const repoRoot = path.resolve(__dirname, '..', '..');
const hubBundle = path.join(repoRoot, 'dist', 'hub.cjs');
let started = null;

function configuredUrl() {
  try {
    const home = process.env.DASHBOARD_CONTROL_HOME || path.join(os.homedir(), '.bot-control-center');
    const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    return `http://127.0.0.1:${cfg.hub?.port ?? 4790}`;
  } catch {
    return 'http://127.0.0.1:4790';
  }
}

async function startHub() {
  if (!fs.existsSync(hubBundle)) throw new Error(`dist/hub.cjs fehlt – bitte zuerst "npm run build" ausführen.`);
  const { startServer } = require(hubBundle);
  try {
    started = await startServer({ repoRoot });
    return started.url;
  } catch (e) {
    if (e && e.code === 'EADDRINUSE') return configuredUrl();   // Hub läuft bereits
    throw e;
  }
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    title: 'Bot Control Center · By:Sunerhegy',
    backgroundColor: '#020617',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  let url;
  try {
    url = await startHub();
  } catch (e) {
    const html = `<body style="background:#020617;color:#fecaca;font:15px system-ui;padding:40px"><h2>Dashboard konnte nicht starten</h2><pre>${String(e && e.stack || e).replace(/</g, '&lt;')}</pre></body>`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    return;
  }
  const origin = new URL(url).origin;
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith(origin)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#020617' } };
    void shell.openExternal(target);
    return { action: 'deny' };
  });
  await win.loadURL(url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('Bot Control Center');   // Windows-Benachrichtigungen
  Menu.setApplicationMenu(null);
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', async () => {
    // Bots und Watchdog laufen als eigene Prozesse weiter – nur der Hub endet mit dem Fenster.
    if (started) await started.close().catch(() => undefined);
    app.quit();
  });
}
