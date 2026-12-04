import { useCallback, useEffect, useRef, useState } from 'react';

/** Lädt asynchron; reload() lädt neu, ohne den alten Stand zu verwerfen (kein Flackern). */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(fn, deps);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const d = await load();
      if (n === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (n === seq.current) setError(e);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [load]);
  useEffect(() => { setLoading(true); void reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}
