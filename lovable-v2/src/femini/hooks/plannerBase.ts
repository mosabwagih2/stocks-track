import type { Derived } from './data';
import { expand, recordedPieces, type MkLine, type Recipe } from '@/femini/domain/market';
import { freeFold } from '@/femini/domain/freeSize';
import { mfgId, mfgProgress, receiptsByDay } from '@/femini/domain/mfg';
import { plannerBase, plannerHistory, type Base } from '@/femini/domain/planner';

export interface History { base: Base | null; market: 'sheet' | 'recorded' | 'none' }
const cache = new WeakMap<Derived, { lines: unknown; v: History }>();

/** The history the planner and the day's production order both read, worked out once per data and sheet. */
export function historyOf(d: Derived, sheet: MkLine[] | undefined): History {
  const hit = cache.get(d); if (hit && hit.lines === sheet) return hit.v;
  const recipes = new Map<string, Recipe>((d.snap.recipes ?? []).map((r) => [r.id, r]));
  // Amazon / noon: the sheet, and what was recorded here as left for the orders the sheet does not have
  const lines = sheet ?? []; const market = [...expand(lines, recipes, (id) => d.skuMap.has(id)).pieces, ...recordedPieces(d.snap.mkposts ?? [], lines)];
  // what the factory owes on earlier orders; today's is still being decided here
  const owed = { ...mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves), mfgId(d.today)).owed };
  // sent and not received yet: it answers those orders, so it is a part of what is owed, never on top of it
  const sent: Record<string, number> = {}; for (const x of d.snap.deliveries) if (x.status === 'sent') for (const l of x.lines) sent[l.sku] = (sent[l.sku] ?? 0) + l.q;
  const base = plannerBase({ skus: d.snap.skus, balances: d.snap.balances, ...plannerHistory(d.snap, market), open: d.openAll, owed, sent, today: d.today, fold: freeFold(d.snap.skus) });
  const v: History = { base, market: lines.length ? 'sheet' : market.length ? 'recorded' : 'none' };
  cache.set(d, { lines: sheet, v }); return v;
}
