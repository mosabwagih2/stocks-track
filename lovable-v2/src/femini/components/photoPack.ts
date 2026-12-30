import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Model } from '@/femini/domain/types';

const numberOf = (v?: string | null) => /^srvfile:(\d+)$/.exec(v ?? '')?.[1] ?? null;
/** a file of the server by its number: its address is known at once, so changing the colour never shows an empty box in between */
export const served = (v: string) => { const n = numberOf(v); return n ? `/api/files/${n}` : null; };
export const savesData = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

/**
 * The colours' photos, small, by file number: all of them in one request. Asked for one by one they took the host about a second
 * each. An Image of each is held, so the browser keeps it ready and a changed `src` shows in the same frame.
 */
const small = new Map<string, string>(); const asked = new Set<string>(); const held: HTMLImageElement[] = [];
const watchers = new Set<() => void>(); const watch = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f); }; };

export async function loadPack(ids: string[]): Promise<void> {
  const want = [...new Set(ids)].filter((x) => !asked.has(x)).sort((a, b) => +a - +b); if (!want.length) return;
  for (const x of want) asked.add(x);
  try {
    const r = await fetch(`/api/files/pack?ids=${want.join(',')}`, { credentials: 'same-origin' }); if (!r.ok) throw new Error(String(r.status));
    const { pics } = await r.json() as { pics: Record<string, string> };
    for (const [id, url] of Object.entries(pics)) { small.set(id, url); const i = new Image(); i.src = url; held.push(i); }
    watchers.forEach((f) => f());
  } catch { for (const x of want) asked.delete(x); }   // the photos themselves show meanwhile, and the next form asks again
}

export const photoIds = (d: { modelOrder: string[]; modelMap: Map<string, Pick<Model, 'image' | 'photos'>> }): string[] =>
  d.modelOrder.flatMap((c) => { const m = d.modelMap.get(c); return [m?.image, ...Object.values(m?.photos ?? {})].flatMap((v) => numberOf(v) ?? []); });

export function usePhotoPack(d?: Parameters<typeof photoIds>[0] | null) {
  const ids = useMemo(() => (d ? photoIds(d).join(',') : ''), [d]);
  useEffect(() => { if (ids) void loadPack(ids.split(',')); }, [ids]);
}

/** the small copy of a photo, or null while there is none */
export const useSmallPhoto = (v?: string | null): string | null => { const n = numberOf(v); return useSyncExternalStore(watch, () => (n ? small.get(n) ?? null : null), () => null); };
