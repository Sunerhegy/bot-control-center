// Gemeinsamer Ollama-Aufruf für Watchdog-Aufsicht, Spielanalyse und Watchdog-Chat.
// Nur lokale Endpunkte, harter Timeout. Die Antwort ist immer nur DATEN: Aufrufer prüfen sie gegen eine
// feste Whitelist – es wird nie Code oder ein freier Befehl aus der KI-Antwort ausgeführt.
//
// Modell bleibt geladen (keep_alive), Zeitlimit großzügig (bei voller Grafikkarte läuft
// Ollama auf dem Prozessor: ~40 s Laden, ~4 Wörter/s), begrenzte CPU-Threads, Bilder (Vision) und Werkzeuge.
import type { AppConfig } from './types';

export interface OllamaOpts {
  json?: boolean; maxTokens?: number; temperature?: number;
  /** Bilder als Base64 (ohne data:-Präfix) – nur für Modelle mit Vision. */
  images?: string[];
  timeoutMs?: number;
}

export interface OllamaMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: string[];
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
}
export interface OllamaToolCall { function: { name: string; arguments: Record<string, unknown> } }
export interface OllamaTool {
  type: 'function';
  function: { name: string; description: string; parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] } };
}

/** Letzter Stand der Verbindung – für Anzeige im Dashboard und Fehlersuche. */
export const ollamaStatus = { ok: null as boolean | null, last_error: '', last_ok_at: '', last_ms: 0 };

function baseUrl(cfg: AppConfig): string | null {
  if (!cfg.ai?.enabled || cfg.ai.provider !== 'ollama') return null;
  let url: URL;
  try { url = new URL(cfg.ai.base_url); } catch { return null; }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol)) return null;
  return url.toString().replace(/\/+$/, '');
}

const timeoutOf = (cfg: AppConfig, o?: { timeoutMs?: number }) => o?.timeoutMs ?? Math.max(cfg.ai?.timeout_ms || 0, 120_000);

async function post(cfg: AppConfig, body: Record<string, unknown>, timeoutMs: number): Promise<{ message?: OllamaMsg } | null> {
  const base = baseUrl(cfg);
  if (!base) { ollamaStatus.ok = false; ollamaStatus.last_error = 'KI aus oder keine lokale Ollama-Adresse'; return null; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.ai.model,
        stream: false,
        think: false,
        keep_alive: cfg.ai.keep_alive ?? '60m',
        ...body,
        options: { ...(cfg.ai.num_thread ? { num_thread: cfg.ai.num_thread } : {}), ...(body.options as object) },
      }),
    });
    if (!r.ok) {
      ollamaStatus.ok = false;
      ollamaStatus.last_error = `HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`;
      return null;
    }
    const d = (await r.json()) as { message?: OllamaMsg };
    Object.assign(ollamaStatus, { ok: true, last_error: '', last_ok_at: new Date().toISOString(), last_ms: Date.now() - t0 });
    return d;
  } catch (e) {
    ollamaStatus.ok = false;
    ollamaStatus.last_error = controller.signal.aborted ? `Zeitlimit (${Math.round(timeoutMs / 1000)} s) überschritten` : String((e as Error).message ?? e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function ollamaChat(cfg: AppConfig, system: string, user: string, o: OllamaOpts = {}): Promise<string | null> {
  const d = await post(cfg, {
    ...(o.json ? { format: 'json' } : {}),
    messages: [{ role: 'system', content: system }, { role: 'user', content: user, ...(o.images?.length ? { images: o.images } : {}) }],
    options: { temperature: o.temperature ?? 0.1, num_predict: o.maxTokens ?? 300 },
  }, timeoutOf(cfg, o));
  return d?.message?.content?.trim().slice(0, 6000) || null;
}

/** Ein Schritt mit Werkzeugen: liefert Text und/oder Werkzeug-Aufrufe (die der Aufrufer gegen seine Whitelist prüft). */
export async function ollamaToolStep(
  cfg: AppConfig, messages: OllamaMsg[], tools: OllamaTool[], o: { maxTokens?: number; temperature?: number; timeoutMs?: number } = {},
): Promise<OllamaMsg | null> {
  const d = await post(cfg, {
    messages, tools,
    options: { temperature: o.temperature ?? 0.2, num_predict: o.maxTokens ?? 400 },
  }, timeoutOf(cfg, o));
  return d?.message ?? null;
}

/** Läuft Ollama, ist das Modell da, kann es Bilder? */
export async function ollamaPing(cfg: AppConfig): Promise<{ ok: boolean; model: string; vision: boolean; geladen: boolean; error?: string }> {
  const base = baseUrl(cfg);
  const model = cfg.ai?.model ?? '';
  if (!base) return { ok: false, model, vision: false, geladen: false, error: 'KI aus (config.json → ai.enabled)' };
  try {
    const sig = AbortSignal.timeout(4000);
    const [show, ps] = await Promise.all([
      fetch(`${base}/api/show`, { method: 'POST', body: JSON.stringify({ model }), signal: sig }).then((r) => (r.ok ? r.json() : null)) as Promise<{ capabilities?: string[] } | null>,
      fetch(`${base}/api/ps`, { signal: sig }).then((r) => (r.ok ? r.json() : null)) as Promise<{ models?: { name: string }[] } | null>,
    ]);
    if (!show) return { ok: false, model, vision: false, geladen: false, error: `Modell ${model} nicht gefunden (ollama pull ${model})` };
    return { ok: true, model, vision: !!show.capabilities?.includes('vision'), geladen: !!ps?.models?.some((m) => m.name === model) };
  } catch (e) {
    return { ok: false, model, vision: false, geladen: false, error: `Ollama nicht erreichbar: ${(e as Error).message}` };
  }
}

/** Modell vorab laden, damit die erste echte Frage nicht am Laden scheitert. */
export async function ollamaWarmup(cfg: AppConfig): Promise<boolean> {
  return (await ollamaChat(cfg, 'Antworte nur mit OK.', 'OK?', { maxTokens: 3, timeoutMs: 180_000 })) !== null;
}

/** JSON aus einer KI-Antwort lesen (auch wenn sie in ```-Blöcke gepackt ist). null bei Unsinn. */
export function parseJsonAnswer<T>(raw: string | null): T | null {
  if (!raw) return null;
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as T; } catch { return null; }
}
