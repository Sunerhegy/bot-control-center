// Sprachumschalter DE/EN für die ganze Oberfläche.
//
// Die UI ist auf Deutsch geschrieben. Bei „EN“ übersetzt ein MutationObserver alle sichtbaren Texte (Textknoten,
// title, placeholder, aria-label) über das Wörterbuch in i18n-en.ts – plus die Übersetzungen, die jeder Bot im Vault
// unter <spiel>/i18n/en.json mitliefert (GET /api/i18n/en). Zurück auf „DE“ stellt die Originaltexte wieder her.
// Bereiche mit data-no-i18n (z.B. Bot-Logs) bleiben unverändert.
import { EN_EXACT, EN_PATTERNS } from './i18n-en';

export type Lang = 'de' | 'en';
const KEY = 'bcc.lang';

let lang: Lang = lesen();
let extra: Record<string, string> = {};
let exact: Map<string, string> = new Map(Object.entries(EN_EXACT));
let phraseRe: RegExp | null = null;
const listeners = new Set<() => void>();
const textRec = new WeakMap<Text, { de: string; en: string }>();
const attrRec = new WeakMap<Element, Record<string, { de: string; en: string }>>();
const ATTRS = ['title', 'placeholder', 'aria-label'];
let observer: MutationObserver | null = null;

function lesen(): Lang {
  try { const v = localStorage.getItem(KEY); return v === 'en' || v === 'de' ? v : 'de'; } catch { return 'de'; }
}

export const englisch = () => lang === 'en';
export const getLang = () => lang;
export function onLangChange(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }
/** Für Texte, die im Code zusammengesetzt werden: t('Deutsch') liefert bei EN die Übersetzung. */
export function t(de: string): string { return lang === 'en' ? uebersetzen(de) : de; }

function neuBauen(): void {
  exact = new Map([...Object.entries(EN_EXACT), ...Object.entries(extra)]);
  // Icons sind SVG statt Emoji: Einträge mit Symbol vorne ("▶ Alle starten") gelten auch ohne Symbol.
  for (const [de, en] of [...exact]) {
    const d = ohneSymbol(de), e = ohneSymbol(en);
    if (d !== de && d && !exact.has(d)) exact.set(d, e);
  }
  const phrasen = [...exact.keys()].filter((k) => k.length >= 4).sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  phraseRe = phrasen.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${phrasen.join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
}
function ohneSymbol(s: string): string {
  return s.replace(/^[^\p{L}\p{N}„"(]+/u, '').trim();
}
neuBauen();

export function uebersetzen(s: string): string {
  const kern = s.trim();
  if (!kern || !/\p{L}/u.test(kern)) return s;
  const vorn = s.slice(0, s.indexOf(kern[0]));
  const hinten = s.slice(s.lastIndexOf(kern[kern.length - 1]) + 1);
  const ex = exact.get(kern);
  if (ex !== undefined) return vorn + ex + hinten;
  let r = kern;
  for (const [re, rep] of EN_PATTERNS) r = r.replace(re, rep as string);
  if (phraseRe) r = r.replace(phraseRe, (m) => exact.get(m) ?? m);
  return r === kern ? s : vorn + r + hinten;
}

function gesperrt(n: Node | null): boolean {
  for (let e = n instanceof Element ? n : n?.parentElement ?? null; e; e = e.parentElement) {
    const tag = e.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'CODE') return true;
    if (e.hasAttribute('data-no-i18n') || e.getAttribute('translate') === 'no') return true;
  }
  return false;
}

function textKnoten(n: Text): void {
  if (gesperrt(n)) return;
  const cur = n.nodeValue ?? '';
  const rec = textRec.get(n);
  if (lang === 'en') {
    if (rec && cur === rec.en) return;
    const en = uebersetzen(cur);
    textRec.set(n, { de: cur, en });
    if (en !== cur) n.nodeValue = en;
  } else if (rec && cur === rec.en && rec.en !== rec.de) {
    n.nodeValue = rec.de;
  }
}

function attribute(e: Element): void {
  if (gesperrt(e)) return;
  for (const a of ATTRS) {
    const cur = e.getAttribute(a);
    if (cur == null) continue;
    const recs = attrRec.get(e) ?? {};
    const rec = recs[a];
    if (lang === 'en') {
      if (rec && cur === rec.en) continue;
      const en = uebersetzen(cur);
      recs[a] = { de: cur, en };
      attrRec.set(e, recs);
      if (en !== cur) e.setAttribute(a, en);
    } else if (rec && cur === rec.en && rec.en !== rec.de) {
      e.setAttribute(a, rec.de);
    }
  }
}

function baum(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) { textKnoten(root as Text); return; }
  if (!(root instanceof Element) && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root instanceof Element) attribute(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) textKnoten(n as Text); else attribute(n as Element);
  }
}

function alles(): void {
  baum(document.body);
  document.documentElement.lang = lang;
  document.title = `Bot Control Center · By:Sunerhegy`;
}

/** Startet den Übersetzer (einmal in main.tsx). */
export function i18nStarten(): void {
  if (observer) return;
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') textKnoten(m.target as Text);
      else if (m.type === 'attributes') attribute(m.target as Element);
      else m.addedNodes.forEach((n) => baum(n));
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  alles();
  void zusatzLaden();
}

/** Übersetzungen der Bots aus dem Vault (<spiel>/i18n/en.json) nachladen. */
export async function zusatzLaden(): Promise<void> {
  try {
    const r = await fetch('/api/i18n/en');
    if (!r.ok) return;
    extra = await r.json() as Record<string, string>;
    neuBauen();
    if (lang === 'en') alles();
  } catch { /* Hub nicht erreichbar – Kern-Wörterbuch reicht */ }
}

/** Sprache umschalten; `speichern` schreibt sie auch in die Config (Watchdog-KI antwortet dann in dieser Sprache). */
export async function setLang(l: Lang, speichern = true): Promise<void> {
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* privates Fenster */ }
  alles();
  for (const fn of listeners) fn();
  if (!speichern) return;
  try {
    const r = await fetch('/api/config');
    const { config } = await r.json() as { config: { ui: Record<string, unknown> } };
    await fetch('/api/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ui: { ...config.ui, language: l } }) });
  } catch { /* nur lokal umgestellt */ }
}

/** Beim ersten Start ohne gespeicherte Wahl: Sprache aus der Config übernehmen. */
export function sprachVorgabe(cfgLang: string | undefined): void {
  let gespeichert: string | null = null;
  try { gespeichert = localStorage.getItem(KEY); } catch { /* egal */ }
  if (!gespeichert && (cfgLang === 'en' || cfgLang === 'de') && cfgLang !== lang) void setLang(cfgLang, false);
}
