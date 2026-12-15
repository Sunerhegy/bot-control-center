// PLATZHALTER – GitHub-Verteilung (noch NICHT gebaut, nur Einhängepunkte).
// Der Hub ruft runStartupHooks() bei jedem Start auf. Solange config.distribution.mode === 'local',
// passiert nichts. Später hier einhängen – ohne den Kern-Code umzubauen:
//
//   1./2. Update-Suche für Dashboard und Bots: fertig, siehe dashboard-core/server/src/updates.ts (Knopf „Nach Updates suchen“).
//         checkDashboardUpdate()/checkBotUpdates() wären nur für eine automatische Prüfung beim Start nötig.
//   3. Erst-Installation: Dashboard + MuMu-Prüfung beim ersten Bot  -> installFirstBot()
//   4. Weiterer Bot: Dashboard NICHT neu installieren, nur Update-Check + installBotIntoVault()
import type { AppConfig } from '../../shared/src/types';
import type { InstallerManifest, UpdateInfo } from './types';

export async function runStartupHooks(cfg: AppConfig): Promise<UpdateInfo[]> {
  if (cfg.distribution.mode !== 'github' || !cfg.distribution.update_check_on_start) return [];
  return [...(await checkDashboardUpdate(cfg)), ...(await checkBotUpdates(cfg))];
}

export async function checkDashboardUpdate(_cfg: AppConfig): Promise<UpdateInfo[]> {
  // TODO(github): GET https://api.github.com/repos/<owner>/bot-control-center/releases/latest
  //               Version mit DASHBOARD_VERSION vergleichen, UpdateInfo liefern.
  return [];
}

export async function checkBotUpdates(_cfg: AppConfig): Promise<UpdateInfo[]> {
  // TODO(github): für jeden Eintrag in cfg.distribution.installed die installer.json des Bots laden
  //               (Feld "repo") und Release-Version vergleichen.
  return [];
}

/**
 * Ablauf "ersten Bot installieren" (später):
 *   - Dashboard vorhanden? nein -> Dashboard-Release laden + entpacken
 *   - MuMu vorhanden? (findMumu) nein -> Hinweis/Installer-Link anzeigen (Auto-Install optional)
 *   - Bot-Release laden -> nach config.bots_path/<id>
 *   - installBotIntoVault(vaultRoot, <bot>/obsidian)  (shared/src/install.ts – existiert schon)
 *   - cfg.distribution.installed[<id>] = { version, source }
 * Ablauf "weiteren Bot installieren": wie oben, aber Dashboard-Schritt = nur Update-Check.
 */
export async function installBot(_m: InstallerManifest, _cfg: AppConfig): Promise<never> {
  throw new Error('GitHub-Installation ist noch nicht implementiert (Platzhalter).');
}
