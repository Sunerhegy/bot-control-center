// Kleine Markdown-Helfer für Obsidian-Dateien: Frontmatter + Tabellen.
import YAML from 'yaml';

export interface Parsed<T> { data: T; body: string }

export function parseFrontmatter<T = Record<string, unknown>>(text: string): Parsed<T> {
  const src = text.replace(/^﻿/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(src);
  if (!m) return { data: {} as T, body: src };
  return { data: (YAML.parse(m[1]) ?? {}) as T, body: m[2] };
}

export function stringifyFrontmatter(data: Record<string, unknown>, body: string): string {
  return `---\n${YAML.stringify(data).trimEnd()}\n---\n${body.startsWith('\n') ? body : '\n' + body}`;
}

/**
 * Liest die ERSTE Markdown-Tabelle eines Textes.
 * Spaltennamen werden zu Keys (klein, Leerzeichen -> _). Zellen bleiben Strings.
 */
export function parseFirstTable(body: string): { columns: string[]; rows: Record<string, string>[] } {
  const lines = body.split(/\r?\n/);
  let i = 0;
  while (i < lines.length - 1) {
    if (isRow(lines[i]) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) break;
    i++;
  }
  if (i >= lines.length - 1) return { columns: [], rows: [] };
  const columns = splitRow(lines[i]).map(normKey);
  const rows: Record<string, string>[] = [];
  for (let j = i + 2; j < lines.length && isRow(lines[j]); j++) {
    const cells = splitRow(lines[j]);
    if (cells.every((c) => c === '')) continue;
    const row: Record<string, string> = {};
    columns.forEach((c, k) => { row[c] = cleanCell(cells[k] ?? ''); });
    rows.push(row);
  }
  return { columns, rows };
}

function isRow(l: string): boolean { return /^\s*\|.*\|\s*$/.test(l); }
function splitRow(l: string): string[] {
  return l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
}
export function normKey(s: string): string {
  return s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');
}
// [[Wikilinks]] und **Formatierung** entfernen, damit Obsidian-Links in Tabellen funktionieren.
function cleanCell(c: string): string {
  return c
    .replace(/\\\|/g, '|')     // in Obsidian-Tabellen wird | in Links als \| geschrieben
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();
}

export function tableToMarkdown(columns: string[], rows: Record<string, string>[]): string {
  const head = `| ${columns.join(' | ')} |`;
  const sep = `| ${columns.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${columns.map((c) => String(r[normKey(c)] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`);
  return [head, sep, ...body].join('\n');
}
