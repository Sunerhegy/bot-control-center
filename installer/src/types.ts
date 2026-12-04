// Format der installer.json, die später jedem Bot-Repo beiliegt (Platzhalter).
export interface InstallerManifest {
  schema_version: 1;
  id: string;                         // = manifest.yaml id
  name: string;
  version: string;
  repo: string;                       // z.B. "owner/my-game-bot"
  asset_pattern?: string;             // Release-Asset, z.B. "my-game-bot-*.zip"
  requires: {
    dashboard: string;                // semver-Range, z.B. ">=0.1.0 <1.0.0"
    emulator?: { adapter: 'mumu'; min_version?: string };
    runtime?: { python?: string; node?: string };
  };
  install: {
    target: string;                   // relativ zu config.bots_path
    obsidian_defaults: string;        // Ordner im Release, der in den Vault kopiert wird (z.B. "obsidian")
    post_install?: string[];          // z.B. ["pip install -r requirements.txt"]
  };
}

export interface UpdateInfo {
  component: 'dashboard' | 'bot';
  id: string;
  current: string;
  latest: string;
  url?: string;
  notes?: string;
}
