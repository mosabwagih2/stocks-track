import { useCallback, useEffect, useRef, useState } from 'react';
import { opsApi } from '@/femini/data/cpanel/ops';

/** Loads one server endpoint (GET), with reload, and optional polling. Nothing is loaded while `path` is null. */
export function useServer<T>(path: string | null, every = 0): { data: T | null; error: string; loading: boolean; reload: () => Promise<void>; set: (v: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!!path);
  const cur = useRef(path);
  cur.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const r = await opsApi<T>('GET', path);
      if (cur.current === path) { setData(r); setError(''); }
    } catch (e) {
      if (cur.current === path) setError((e as Error).message);
    } finally {
      if (cur.current === path) setLoading(false);
    }
  }, [path]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!path || !every) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, every);
    return () => clearInterval(t);
  }, [path, every, reload]);
  return { data, error, loading, reload, set: setData };
}
