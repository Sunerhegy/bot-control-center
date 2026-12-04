// Format der Tages-Logs logs/{acc}_{date}.md
// Eine Zeile pro Ereignis, in Obsidian lesbar:
//   - 14:03:12 | info | match_won | daily_event | n_daily_event | Sieg 2:1, +30 Pokale
//     Zeit     | Level| Aktion    | Modus    | Loop-Node  | Nachricht
import type { LogEntry } from './types';

export function formatLogLine(e: LogEntry): string {
  const t = new Date(e.ts);
  const hh = (n: number) => String(n).padStart(2, '0');
  const time = `${hh(t.getHours())}:${hh(t.getMinutes())}:${hh(t.getSeconds())}`;
  const clean = (s?: string) => (s ?? '').replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim() || '-';
  return `- ${time} | ${e.level} | ${clean(e.action)} | ${clean(e.mode)} | ${clean(e.node_id)} | ${clean(e.message)}`;
}

export function parseLogLine(line: string, date: string): LogEntry | null {
  const m = /^- (\d{2}:\d{2}:\d{2}) \| (\w+) \| ([^|]*) \| ([^|]*) \| ([^|]*) \| (.*)$/.exec(line.trim());
  if (!m) return null;
  const dash = (s: string) => (s.trim() === '-' ? undefined : s.trim());
  return {
    ts: new Date(`${date}T${m[1]}`).toISOString(),
    level: (['debug', 'info', 'warn', 'error'].includes(m[2]) ? m[2] : 'info') as LogEntry['level'],
    action: dash(m[3]),
    mode: dash(m[4]),
    node_id: dash(m[5]),
    message: m[6].trim(),
  };
}

export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function logFileHeader(game: string, account: string, date: string): string {
  return `---\nschema_version: 1\ngame: ${game}\naccount: ${account}\ndate: ${date}\n---\n\n# Log ${account} – ${date}\n\nFormat: \`- Zeit | Level | Aktion | Modus | Loop-Node | Nachricht\`\n\n`;
}
