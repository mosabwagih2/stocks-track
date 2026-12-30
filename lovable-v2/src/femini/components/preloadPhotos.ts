import { useEffect, useMemo } from 'react';
import type { Model } from '@/femini/domain/types';

/** a file of the server by its number: its address is known at once, so changing the colour never shows an empty box in between */
export const served = (v: string) => { const n = /^srvfile:(\d+)$/.exec(v)?.[1]; return n ? `/api/files/${n}` : null; };
/** the addresses of a model's photos that come from the server: its own first, then its colours' */
export const photoUrls = (m?: Pick<Model, 'image' | 'photos'>): string[] => [m?.image, ...Object.values(m?.photos ?? {})].flatMap((v) => (v ? served(v) ?? [] : []));

/** Photos asked for ahead of time. They are held here, so the browser keeps them ready and a changed `src` shows in the same frame. */
const held = new Map<string, Promise<void>>();
function hold(url: string, low = false): Promise<void> {
  const had = held.get(url); if (had) return had;
  const p = new Promise<void>((done) => {
    const i = new Image(); keep.push(i); if (low) (i as { fetchPriority?: string }).fetchPriority = 'low';
    i.onload = () => { void (i.decode ? i.decode().catch(() => undefined) : Promise.resolve()).then(() => done()); };
    i.onerror = () => { held.delete(url); keep.splice(keep.indexOf(i), 1); done(); };   // asked for again the next time it is needed
    i.src = url;
  });
  held.set(url, p); return p;
}
const keep: HTMLImageElement[] = [];

/** Every model's photos, asked for as soon as a page that has the picker opens: they are there before its form is. */
const NONE: string[] = [];
export function usePreloadAll(d?: { modelOrder: string[]; modelMap: Map<string, Pick<Model, 'image' | 'photos'>> } | null) { usePreload(NONE, useMemo(() => (d ? d.modelOrder.flatMap((m) => photoUrls(d.modelMap.get(m))) : NONE), [d])); }

/** `now`: what the next choice may show, all at once; `later`: the rest, three at a time after them (not when the phone saves data). */
export function usePreload(now: string[], later: string[]) {
  const a = now.join('\n'); const b = later.join('\n');
  useEffect(() => {
    let on = true;
    void (async () => {
      await Promise.all(a.split('\n').filter(Boolean).map((u) => hold(u)));
      if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
      const rest = b.split('\n').filter((u) => u && !held.has(u));
      await Promise.all([0, 1, 2].map(async () => { while (on && rest.length) await hold(rest.shift()!, true); }));
    })();
    return () => { on = false; };
  }, [a, b]);
}
