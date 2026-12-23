import { useMemo } from 'react';
import type { Derived } from './data';
import { buildMfg } from './mfg';
import { useMarketData } from './market';
import { historyOf } from './plannerBase';
import { freeFold } from '@/femini/domain/freeSize';
import { planMfg } from '@/femini/domain/mfg';
import { withoutOrders } from '@/femini/domain/planner';

/**
 * The planner's reading of the history (domain/planner.ts), and what the levels rule would make today, to compare (the rule of the
 * orders before #10).
 * `skipOrders`: the open production orders count in neither (they are going to change); `orders` is still how many pieces they hold.
 */
export function usePlanner(d: Derived | null, skipOrders = false) {
  const mk = useMarketData();
  const all = useMemo(() => {
    if (!d) return null;
    const { base, market } = historyOf(d, mk.data?.lines);
    return { base, orders: base ? base.items.reduce((a, x) => a + x.owed - x.sent, 0) : 0, levels: buildMfg(d).lines, market };
  }, [d, mk.data]);
  return useMemo(() => {
    if (!d || !all?.base || !skipOrders) return all;
    const { cover, target, lv } = d.snap.plan;   // the same rule as buildMfg, with nothing owed
    return { ...all, base: withoutOrders(all.base), levels: planMfg({ skus: d.snap.skus, balances: d.snap.balances, open: d.openAll, rate: d.rateAll, rateOK: d.velocityOK, cover, target, lv, owed: {}, fold: freeFold(d.snap.skus) }) };
  }, [d, all, skipOrders]);
}
