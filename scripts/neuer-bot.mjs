#!/usr/bin/env node
// Neuen Bot aus der Vorlage erzeugen (templates/bot-vorlage).
//
//   npm run neuer-bot -- --id mein-spiel --name "Mein Spiel" --art android --paket com.firma.spiel
//   npm run neuer-bot -- --id mein-pc-spiel --name "Mein PC-Spiel" --art steam --steam-appid 123456
//   npm run neuer-bot -- --id test --name "Test" --art leer
//
// Optionen:
//   --id        Spiel-ID (klein, Bindestriche) = Ordnername = manifest.id        (Pflicht)
//   --name      Anzeigename                                                     (Pflicht)
//   --art       android | steam | leer   – bestimmt den Einrichtungs-Assistenten (Standard: leer)
//   --paket     Android-Paketname (bei --art android, z.B. com.firma.spiel)
//   --steam-appid  Steam-App-ID (bei --art steam)
//   --ziel      Zielordner (Standard: neben dem Dashboard-Ordner: ../<id>)
//
// Danach: im neuen Ordner Install.bat ausführen – der Bot erscheint im Dashboard, der Assistent führt weiter.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VORLAGE = path.join(REPO, 'templates', 'bot-vorlage');
const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); const v = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : 'true'; args[k] = v; }
}
const fehler = (t) => { console.error(`\n  FEHLER: ${t}\n`); process.exit(1); };
if (!args.id || !args.name) fehler('--id und --name sind Pflicht (siehe Kopf von scripts/neuer-bot.mjs).');
if (!/^[a-z0-9][a-z0-9-]*$/.test(args.id)) fehler('--id: nur Kleinbuchstaben, Ziffern und Bindestriche.');
const art = args.art ?? 'leer';
if (!['android', 'steam', 'leer'].includes(art)) fehler('--art muss android, steam oder leer sein.');
if (art === 'android' && !args.paket) fehler('--paket fehlt (Android-Paketname, z.B. com.firma.spiel).');
if (art === 'steam' && !args['steam-appid']) fehler('--steam-appid fehlt.');
const ziel = path.resolve(args.ziel ?? path.join(REPO, '..', args.id));
if (fs.existsSync(ziel) && fs.readdirSync(ziel).length) fehler(`Zielordner ist nicht leer: ${ziel}`);

const setup = fs.readFileSync(path.join(VORLAGE, 'setup', `${art}.yaml`), 'utf8').trimEnd();
const extra = art === 'android'
  ? '  - id: emulator\n    label: Emulator\n    icon: "📱"\n    description: Android-Emulator (MuMu Player).\n    fields:\n      - { key: emulator.instanz, type: number, label: MuMu-Instanz, default: 0, min: 0, max: 64 }'
  : '';
const ersatz = {
  __SETUP__: setup,               // zuerst: die Bausteine enthalten selbst Platzhalter
  __EXTRA_FIELDS__: extra,
  __ID__: args.id,
  __NAME__: args.name,
  __PAKET__: args.paket ?? '',
  __STEAM_APPID__: args['steam-appid'] ?? '',
  __DASHBOARD_REPO__: pkg.bcc?.repo ?? 'OWNER/bot-control-center',
  __INSTANZ__: art === 'android' ? '0' : 'pc',
};
const ersetzen = (s) => Object.entries(ersatz).reduce((acc, [k, v]) => acc.split(k).join(v), s);
const TEXT = /\.(py|ps1|yaml|yml|md|json|txt|bat)$/i;

function kopieren(von, nach) {
  fs.mkdirSync(nach, { recursive: true });
  for (const e of fs.readdirSync(von, { withFileTypes: true })) {
    if (e.name === 'setup' && von === VORLAGE) continue;          // Assistenten-Bausteine nur zum Einsetzen
    const s = path.join(von, e.name);
    const d = path.join(nach, ersetzen(e.name));
    if (e.isDirectory()) { kopieren(s, d); continue; }
    if (!TEXT.test(e.name)) { fs.copyFileSync(s, d); continue; }
    let t = ersetzen(fs.readFileSync(s, 'utf8'));
    if (/\.(ps1|bat)$/i.test(e.name)) t = t.replace(/\r?\n/g, '\r\n');
    // PowerShell 5.1 liest Umlaute nur mit BOM richtig
    fs.writeFileSync(d, /\.ps1$/i.test(e.name) ? '﻿' + t : t);
  }
}
kopieren(VORLAGE, ziel);

// Englische Texte der Assistenten-Schritte (setup/<art>.en.json) in die Übersetzungen des Bots übernehmen
const enBaustein = path.join(VORLAGE, 'setup', `${art}.en.json`);
if (fs.existsSync(enBaustein)) {
  const enDatei = path.join(ziel, 'obsidian', 'i18n', 'en.json');
  const en = JSON.parse(fs.readFileSync(enDatei, 'utf8'));
  Object.assign(en, JSON.parse(ersetzen(fs.readFileSync(enBaustein, 'utf8'))));
  fs.writeFileSync(enDatei, JSON.stringify(en, null, 1) + '\n');
}

const bat = (zeile) => `@echo off\r\nrem ${args.name}\r\n${zeile}\r\npause\r\n`;
fs.writeFileSync(path.join(ziel, 'Install.bat'), bat('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\\install.ps1" %*'));
fs.writeFileSync(path.join(ziel, 'Uninstall.bat'), bat('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\\uninstall.ps1" %*'));
fs.writeFileSync(path.join(ziel, '.gitignore'), '.venv/\n__pycache__/\n*.pyc\n');

console.log(`\n  Neuer Bot angelegt: ${ziel}`);
console.log(`  Art: ${art}${art === 'android' ? ` (Paket ${args.paket})` : art === 'steam' ? ` (App ${args['steam-appid']})` : ''}`);
console.log('\n  Nächste Schritte:');
console.log(`   1. Spiellogik schreiben: ${path.join(ziel, 'bot', 'spiel.py')}`);
console.log(`   2. Einstellungen/Assistent anpassen: ${path.join(ziel, 'obsidian')}`);
console.log(`   3. Installieren und testen: ${path.join(ziel, 'Install.bat')}\n`);
