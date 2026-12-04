// Schema-Versionierung: welche Versionen versteht DIESER Dashboard-Code?
import type { CompatIssue, FieldDef, FileKind, Manifest, SettingsSchema } from './types';

export const DASHBOARD_VERSION = '1.0.0';
export const PROTOCOL_VERSION = 1;

export const SUPPORTED_SCHEMAS: Record<FileKind, number[]> = {
  manifest: [1],
  settings_schema: [1],
  settings: [1],
  state: [1],
  preset: [1],
  data: [1],
  account: [1],
  ws: [1],
  watchdog_case: [1],
};

/** Feldtypen, die der generische Settings-Renderer kann. Neue Typen: hier + UI-Registry ergänzen. */
export const KNOWN_FIELD_TYPES = [
  'toggle', 'dropdown', 'multi-select', 'number', 'time-range', 'schedule',
  'ordered-list', 'troop-picker', 'card-picker', 'entity-picker', 'text', 'textarea',
  'condition-builder',
] as const;

export function checkVersion(kind: FileKind, file: string, v: unknown, issues: CompatIssue[]): void {
  const supported = SUPPORTED_SCHEMAS[kind];
  if (typeof v !== 'number') {
    issues.push({ severity: 'warn', file, kind, message: `schema_version fehlt (erwartet: ${supported.join('/')})` });
  } else if (!supported.includes(v)) {
    issues.push({
      severity: v > Math.max(...supported) ? 'error' : 'warn', file, kind,
      message: `schema_version ${v} wird nicht unterstützt (Dashboard kann ${supported.join('/')}). ${v > Math.max(...supported) ? 'Dashboard-Update nötig.' : 'Datei ist veraltet.'}`,
    });
  }
}

/** Prüft, ob der Bot (laut Manifest bzw. hello-Nachricht) dieselben Schema-Versionen spricht. */
export function checkBotCompat(
  m: Manifest, file: string, issues: CompatIssue[],
  hello?: { protocol_version?: number; schemas?: Partial<Record<FileKind, number[]>> },
): void {
  const proto = hello?.protocol_version ?? m.bot?.protocol_version;
  if (proto !== undefined && proto !== PROTOCOL_VERSION) {
    issues.push({ severity: 'error', file, kind: 'bot', message: `Bot spricht WS-Protokoll v${proto}, Dashboard v${PROTOCOL_VERSION}` });
  }
  const botSchemas = hello?.schemas ?? m.bot?.compatible_schemas ?? {};
  for (const [kind, versions] of Object.entries(botSchemas) as [FileKind, number[]][]) {
    const ours = SUPPORTED_SCHEMAS[kind];
    if (!ours || !versions?.length) continue;
    if (!versions.some((v) => ours.includes(v))) {
      issues.push({
        severity: 'error', file, kind: 'bot',
        message: `Bot-KI versteht ${kind} v${versions.join('/')}, Dashboard schreibt v${ours.join('/')} – Mismatch!`,
      });
    }
  }
}

/** Gängige Synonyme, die Bot-KIs gern schreiben → kanonischer Feldtyp. */
export const FIELD_TYPE_ALIASES: Record<string, (typeof KNOWN_FIELD_TYPES)[number]> = {
  boolean: 'toggle', bool: 'toggle', checkbox: 'toggle', switch: 'toggle',
  select: 'dropdown', enum: 'dropdown', multiselect: 'multi-select', multi_select: 'multi-select',
  int: 'number', integer: 'number', float: 'number', string: 'text', str: 'text',
};

export function checkFieldTypes(schema: SettingsSchema, file: string, issues: CompatIssue[]): void {
  const walk = (fields: FieldDef[], where: string) => {
    for (const f of fields ?? []) {
      const alias = FIELD_TYPE_ALIASES[String(f.type).toLowerCase()];
      if (alias) f.type = alias;
      if (!(KNOWN_FIELD_TYPES as readonly string[]).includes(f.type)) {
        issues.push({ severity: 'warn', file, kind: 'settings_schema', message: `Unbekannter Feldtyp "${f.type}" bei ${where}.${f.key} – wird als Rohdaten-Editor angezeigt` });
      }
      if (f.item_fields) walk(f.item_fields, `${where}.${f.key}[]`);
    }
  };
  for (const s of schema.sections ?? []) walk(s.fields, s.id);
}
