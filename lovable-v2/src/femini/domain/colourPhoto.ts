/**
 * A photo for one colour of a model. It is kept by the colour's own item code without the size («BR1-GRY»), which never changes
 * when the model or the colour is renamed. A colour renamed and then given a new size may have items under two codes: the first
 * one with a photo is the colour's.
 */
import type { Sku } from './types';
import { sizeCode } from './freeSize';

export const colourKey = (s: Pick<Sku, 'id' | 'size'>): string => { const end = `-${sizeCode(s.size)}`; return end.length > 1 && s.id.endsWith(end) ? s.id.slice(0, -end.length) : s.id; };
/** the codes a colour of a model goes by, in the catalog's order */
export const colourKeys = (skus: Sku[], model: string, color: string): string[] => [...new Set(skus.filter((s) => s.model === model && s.color === color).map(colourKey))];
/** model → { colour: photo }, for the colours that have one */
export function photosByModel(skus: Sku[], pics: Record<string, string> = {}): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>(); if (!Object.keys(pics).length) return out;
  for (const s of skus) {
    const k = colourKey(s); if (!Object.hasOwn(pics, k) || !pics[k]) continue;
    const m = out.get(s.model) ?? {}; if (!Object.hasOwn(m, s.color)) m[s.color] = pics[k]; out.set(s.model, m);
  }
  return out;
}
