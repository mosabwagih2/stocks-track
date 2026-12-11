/**
 * Free-size models (the five-piece bundle FC-PAN6-Bundle): one size whatever size the order says. When a model + colour has a
 * «FREE SIZE» variant, every size of that model + colour is that variant: in a new pickup, in open orders, and in the plan.
 * Pure.
 */
import type { Sku } from './types';

/** «FREE SIZE», «FREESIZE», «Free-Size», «FREE», «فري سايز» */
export const isFreeSize = (size: string) => /^(free[\s_-]*size|free|فري\s*سايز)$/i.test(String(size).trim());
/** an item code the server accepts in a stock move (Rules.php: [A-Za-z0-9_.-], up to 40) */
export const validSkuId = (id: string) => /^[A-Za-z0-9_.-]{1,40}$/.test(id);
/** a size as it may appear in an item code: no spaces or other characters the server refuses («FREE SIZE» → FREESIZE) */
export const sizeCode = (size: string) => String(size).trim().replace(/[^A-Za-z0-9_.-]/g, '');

/** model|colour → the free-size variant (only one the server can move) */
export function freeTargets(skus: Sku[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of skus) if (isFreeSize(s.size) && validSkuId(s.id)) m.set(`${s.model}|${s.color}`, s.id);
  return m;
}

/** a sized variant of a free-size model + colour → its free-size variant */
export function freeFold(skus: Sku[]): Map<string, string> {
  const t = freeTargets(skus); const m = new Map<string, string>();
  for (const s of skus) { const f = t.get(`${s.model}|${s.color}`); if (f && f !== s.id) m.set(s.id, f); }
  return m;
}
