import { useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { repo, serverEdition } from '@/femini/data';
import { can, isAdminUser, me } from '@/femini/data/cpanel/ops';
import { SNAP_KEY } from '@/femini/hooks/data';
import { useMarketData } from '@/femini/hooks/market';
import type { Derived } from '@/femini/hooks/data';
import { freeFold, validSkuId, isFreeSize } from '@/femini/domain/freeSize';
import { demandOrder, nextSet, type DemandSet } from '@/femini/domain/mfgDemand';
import type { Base } from '@/femini/domain/planner';
import type { MkLine } from '@/femini/domain/market';
import { historyOf, type History } from './plannerBase';
import { canRemake, mfgId, mfgProgress, planMfg, receiptsByDay, type MfgOrder } from '@/femini/domain/mfg';

/** Factory receipts given to the production orders (who got what, what is still owed). */
export function useMfgProgress(d: Derived | null) {
  return useMemo(() => (d ? mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves)) : null), [d]);
}

/**
 * Today's production order as it would be made now: by demand (domain/mfgDemand.ts), netted by what the factory still owes on
 * earlier open orders. `set` = the numbers being tried on the page; without it, the last order's. null: no demand recorded yet.
 */
export function buildOrder(d: Derived, sheet: MkLine[] | undefined, set?: DemandSet): { order: MfgOrder; check: string[]; base: Base; market: History['market'] } | null {
  const { base, market } = historyOf(d, sheet); if (!base) return null;
  const s = set ?? nextSet(d.snap.mfg, d.snap.plan); const { lines, dm, check } = demandOrder(base, s);
  const pickups = d.snap.pickups.filter((p) => p.date === d.today).map((p) => p.id).sort();
  return { order: { id: mfgId(d.today), day: d.today, at: '', by: '', lines, cover: dm.lead, target: dm.target, dm, pickups, status: 'new' }, check, base, market };
}

/** What the levels rule (the orders before #10) would make today: only for «مقارنة بالقاعدة» in the planner. */
export function buildMfg(d: Derived): MfgOrder {
  const id = mfgId(d.today);
  const owed = mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves), id).owed;   // earlier orders only
  const lines = planMfg({ skus: d.snap.skus, balances: d.snap.balances, open: d.openAll, rate: d.rateAll, rateOK: d.velocityOK, cover: d.snap.plan.cover, target: d.snap.plan.target, lv: d.snap.plan.lv, owed, fold: freeFold(d.snap.skus) });
  const pickups = d.snap.pickups.filter((p) => p.date === d.today).map((p) => p.id).sort();
  return { id, day: d.today, at: '', by: '', lines, cover: d.snap.plan.cover, target: d.snap.plan.target, lv: { ...d.snap.plan.lv }, pickups, status: 'new' };
}

/** An account that holds only the factory's permission (role «المصنع»): it sees the production page and its own account only. */
export const isFactoryOnly = () => serverEdition && !isAdminUser() && (me()?.perms ?? []).length > 0 && (me()?.perms ?? []).every((p) => p === 'mfg' || p === 'fdsend' || p === 'mrp');

/** Whoever may upload pickups may make (and remake) the day's order; the factory only reads it. Server edition only. */
export const canMakeMfg = () => serverEdition && can('pickup');

/** A remade order keeps the pickups it was made after when the day has none of its own. */
export const withPickups = (o: MfgOrder, cur: MfgOrder | undefined): MfgOrder => (cur && !o.pickups.length ? { ...o, pickups: cur.pickups } : o);

/** sku:qty of an order's lines, to tell whether a fresh plan differs from what was saved */
export const mfgSig = (lines: MfgOrder['lines']) => lines.map((l) => `${l.sku}:${l.qty}`).sort().join(',');

/** how an order was made, to tell whether it has to be made again (an order by the old levels always is, while it is still today's and new) */
const setSig = (o: MfgOrder) => (o.dm ? `${o.dm.lead}/${o.dm.target}/${o.dm.cap}` : 'old');
const orderNow = (d: Derived, sheet: MkLine[] | undefined, cur: MfgOrder | undefined) => { const o = buildOrder(d, sheet)?.order; return o ? withPickups(o, cur) : null; };

/**
 * The system makes the day's production order by itself after the day's first pickup, from the browser of someone who runs
 * the day (permission pickup), and keeps it current: while the factory has not started it and nothing came for it, it is made
 * again whenever the plan changes (another pickup, a cancel, a return, other days). A scan moves stock and orders together, so it
 * leaves the plan nearly as it is; what came from the factory comes off the order by itself.
 * It waits for the Amazon / noon sheet (or its failure) so their demand counts, and for the data to stay still a few seconds.
 * One id a day (MFG-<day>): two browsers can never make two orders.
 */
export function useMfgAuto(d: Derived | null) {
  const qc = useQueryClient();
  const mk = useMarketData();
  const busy = useRef(false); const tried = useRef('');
  const ready = !!d && !mk.isLoading && canMakeMfg();
  const hasPickup = !!d && d.snap.pickups.some((p) => p.date === d.today);
  const cur = d?.snap.mfg.find((o) => o.id === mfgId(d.today));
  // a new order waits for the day's pickup; one that is already there (made by hand, or the pickup is dated another day)
  // is kept current all the same, so a change of the days reaches it
  const plan = useMemo(() => (d && ready && (hasPickup || !!cur) ? orderNow(d, mk.data?.lines, cur) : null), [d, ready, hasPickup, cur, mk.data]);
  const want = plan ? `${mfgSig(plan.lines)}|${setSig(plan)}` : '';
  const have = cur ? `${mfgSig(cur.lines)}|${setSig(cur)}` : '';
  const key = plan ? `${plan.day}|${want}|${cur?.status ?? '-'}|${have}` : '';
  useEffect(() => {
    if (!plan || !d || busy.current || tried.current === key) return;
    if (cur) {
      if (have === want) return;   // already what the plan says (lines and days)
      const got = mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves)).sum[cur.id]?.got ?? 0;
      if (!canRemake(cur, d.today, got)) return;   // the factory started it: it stays as it is, tomorrow's order catches up
    }
    if (!plan.lines.length) return;   // nothing to make today
    const t = setTimeout(() => {   // wait for a burst of changes (a pickup upload, many cancels) to settle
      tried.current = key; busy.current = true;
      void (async () => {
        try { await repo.saveMfg(plan); } catch { /* another browser made it first, or no permission: the next pull shows it */ }
        finally { busy.current = false; await qc.invalidateQueries({ queryKey: SNAP_KEY }); }
      })();
    }, 4_000);
    return () => clearTimeout(t);
  }, [plan, d, key, want, cur, qc]);
}

/**
 * Free-size models (the five-piece bundle): once per page, someone with the catalog permission gives an unused «FREE SIZE»
 * variant a code the server can move, and someone who may edit orders moves the open orders' sized lines onto it.
 */
export function useFreeSizeFix(d: Derived | null) {
  const qc = useQueryClient(); const busy = useRef(false); const tried = useRef('');
  const badCode = !!d && d.snap.skus.some((k) => isFreeSize(k.size) && !validSkuId(k.id));
  const fold = useMemo(() => (d ? freeFold(d.snap.skus) : new Map<string, string>()), [d]);
  const sized = !!d && fold.size > 0 && d.open.some((o) => o.lines.some((l) => fold.has(l)));
  const catalog = serverEdition && can('catalog'); const orders = serverEdition && ['pickup', 'scan', 'cancel'].some(can);
  const key = `${badCode}|${sized}`;
  useEffect(() => {
    if (busy.current || tried.current === key || !((badCode && catalog) || (sized && orders))) return;
    tried.current = key; busy.current = true;
    void (async () => {
      try { await repo.fixFreeSize({ catalog: badCode && catalog, orders: sized && orders }); } catch { /* the next page load tries again */ }
      finally { busy.current = false; await qc.invalidateQueries({ queryKey: SNAP_KEY }); }
    })();
  }, [key, badCode, sized, catalog, orders, qc]);
}
