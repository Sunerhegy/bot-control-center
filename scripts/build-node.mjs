// Baut alle Node-Teile (Hub, Watchdog, Simulator-Bot, Tools) zu einzelnen CJS-Dateien.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  sourcemap: 'linked',
  logLevel: 'info',
  external: ['bufferutil', 'utf-8-validate', 'fsevents', 'electron'],
};

await Promise.all([
  build({ ...common, entryPoints: ['dashboard-core/server/src/main.ts'], outfile: 'dist/hub.cjs' }),
  build({ ...common, entryPoints: ['dashboard-core/server/src/vault-init-cli.ts'], outfile: 'dist/vault-init.cjs' }),
  build({ ...common, entryPoints: ['watchdog/src/main.ts'], outfile: 'dist/watchdog.cjs' }),
  build({ ...common, entryPoints: ['examples/_sim/src/fake-bot.ts'], outfile: 'examples/_sim/dist/fake-bot.cjs' }),
  build({ ...common, entryPoints: ['scripts/selftest.ts'], outfile: 'dist/selftest.cjs' }),
]);
