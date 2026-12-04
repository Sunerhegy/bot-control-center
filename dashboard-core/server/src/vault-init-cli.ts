// `npm run vault:init` – legt die Vault-Vorlage an (überschreibt nichts).
import path from 'node:path';
import { loadConfig, vaultRoot, CONFIG_FILE } from '../../../shared/src/config';
import { initVault } from '../../../shared/src/install';

const cfg = loadConfig();
const root = vaultRoot(cfg);
const rep = initVault(path.resolve(__dirname, '..'), root);
console.log(`Config:  ${CONFIG_FILE}`);
console.log(`Vault:   ${root}`);
console.log(`Angelegt: ${rep.created.length} Dateien, übersprungen (existierten schon): ${rep.skipped.length}`);
for (const f of rep.created) console.log(`  + ${f}`);
