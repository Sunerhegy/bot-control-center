// Vault-Vorlage anlegen und Bot-Defaults in den Vault "installieren".
// Überschreibt NIE vorhandene Dateien (Obsidian ist Single Source of Truth).
// Dieselbe Funktion nutzt später der GitHub-Installer (installer/), siehe installer/install.ps1.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export interface InstallReport { created: string[]; skipped: string[] }

function copyTree(src: string, dst: string, rep: InstallReport, base: string): void {
  if (!fs.existsSync(src)) return;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyTree(s, d, rep, base);
    } else if (fs.existsSync(d)) {
      rep.skipped.push(path.relative(base, d));
    } else {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
      rep.created.push(path.relative(base, d));
    }
  }
}

/** Kopiert bots/<spiel>/obsidian in den Vault: presets/* -> <root>/presets, Rest -> <root>/<id>/ */
export function installBotIntoVault(vaultRoot: string, botObsidianDir: string, rep: InstallReport = { created: [], skipped: [] }): InstallReport {
  const manifestFile = path.join(botObsidianDir, 'manifest.yaml');
  if (!fs.existsSync(manifestFile)) throw new Error(`Kein manifest.yaml in ${botObsidianDir}`);
  const id = String((YAML.parse(fs.readFileSync(manifestFile, 'utf8')) ?? {}).id || path.basename(path.dirname(botObsidianDir)));
  const gameDir = path.join(vaultRoot, id);
  for (const e of fs.readdirSync(botObsidianDir, { withFileTypes: true })) {
    const s = path.join(botObsidianDir, e.name);
    if (e.name === 'presets') copyTree(s, path.join(vaultRoot, 'presets'), rep, vaultRoot);
    else if (e.isDirectory()) { fs.mkdirSync(path.join(gameDir, e.name), { recursive: true }); copyTree(s, path.join(gameDir, e.name), rep, vaultRoot); }
    else {
      const d = path.join(gameDir, e.name);
      fs.mkdirSync(gameDir, { recursive: true });
      if (fs.existsSync(d)) rep.skipped.push(path.relative(vaultRoot, d));
      else { fs.copyFileSync(s, d); rep.created.push(path.relative(vaultRoot, d)); }
    }
  }
  for (const sub of ['accounts', 'data', 'settings', 'state', 'logs', 'logs/screenshots']) {
    fs.mkdirSync(path.join(gameDir, sub), { recursive: true });
  }
  return rep;
}

/** Komplette Vorlage: gemeinsame Dateien + alle Bots aus <repo>/bots/* /obsidian */
export function initVault(repoRoot: string, vaultRoot: string, opts: { mitBots?: boolean } = {}): InstallReport {
  const rep: InstallReport = { created: [], skipped: [] };
  fs.mkdirSync(vaultRoot, { recursive: true });
  copyTree(path.join(repoRoot, 'vault-template', 'Bots'), vaultRoot, rep, vaultRoot);
  const proto = path.join(repoRoot, 'docs', 'WS-PROTOKOLL.md');
  const protoDst = path.join(vaultRoot, '_shared', 'ws-protocol.md');
  if (fs.existsSync(proto) && !fs.existsSync(protoDst)) {
    fs.mkdirSync(path.dirname(protoDst), { recursive: true });
    fs.copyFileSync(proto, protoDst);
    rep.created.push(path.relative(vaultRoot, protoDst));
  }
  for (const sub of ['presets', 'watchdog/logs', 'watchdog/cases']) fs.mkdirSync(path.join(vaultRoot, sub), { recursive: true });
  const botsDir = path.join(repoRoot, 'bots');
  if (opts.mitBots !== false && fs.existsSync(botsDir)) {
    for (const b of fs.readdirSync(botsDir, { withFileTypes: true })) {
      const ob = path.join(botsDir, b.name, 'obsidian');
      if (b.isDirectory() && fs.existsSync(path.join(ob, 'manifest.yaml'))) installBotIntoVault(vaultRoot, ob, rep);
    }
  }
  return rep;
}
