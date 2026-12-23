import { useMemo } from 'react';
import type { Derived } from './data';
import { buildMfg } from './mfg';
import { useMarketData } from './market';
import { expand, recordedPieces, type Recipe } from '@/femini/domain/market';
import { freeFold } from '@/femini/domain/freeSize';
import { mfgId, mfgProgress, receiptsByDay } from '@/femini/domain/mfg';
import { plannerBase, plannerHistory } from '@/femini/domain/planner';

/** The planner's reading of the history (domain/planner.ts), and today's production order as the levels rule makes it, to compare. */
export function usePlanner(d: Derived | null) {
  const mk = useMarketData();
  return useMemo(() => {
    if (!d) return null;
    const recipes = new Map<string, Recipe>((d.snap.recipes ?? []).map((r) => [r.id, r]));
    // Amazon / noon: the sheet, and what was recorded here as left for the orders the sheet does not have
    const lines = mk.data?.lines ?? []; const market = [...expand(lines, recipes, (id) => d.skuMap.has(id)).pieces, ...recordedPieces(d.snap.mkposts ?? [], lines)];
    // what the factory owes on earlier orders; today's is still being decided here
    const owed = { ...mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves), mfgId(d.today)).owed };
    // sent and not received yet: it answers those orders, so it is a part of what is owed, never on top of it
    const sent: Record<string, number> = {}; for (const x of d.snap.deliveries) if (x.status === 'sent') for (const l of x.lines) sent[l.sku] = (sent[l.sku] ?? 0) + l.q;
    const base = plannerBase({ skus: d.snap.skus, balances: d.snap.balances, ...plannerHistory(d.snap, market), open: d.openAll, owed, sent, today: d.today, fold: freeFold(d.snap.skus) });
    return { base, levels: buildMfg(d).lines, market: lines.length ? 'sheet' as const : market.length ? 'recorded' as const : 'none' as const };
  }, [d, mk.data]);
}
