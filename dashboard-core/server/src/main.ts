// Einstieg für die Web-Version: `node dist/hub.cjs` -> http://127.0.0.1:4790
// Die Desktop-App (Electron) lädt dieselbe Datei und ruft startServer() auf.
import path from 'node:path';
import { startServer } from './server';

export { startServer };

const repoRoot = path.resolve(__dirname, '..');

if (require.main === module) {
  startServer({ repoRoot }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'EADDRINUSE') console.error('[hub] Port belegt – läuft das Dashboard schon? Dann einfach im Browser öffnen.');
    else console.error('[hub] Start fehlgeschlagen:', e);
    process.exit(1);
  });
}
