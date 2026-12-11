import { useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { repo, serverEdition } from '@/femini/data';
import { can, isAdminUser, me } from '@/femini/data/cpanel/ops';
import { SNAP_KEY } from '@/femini/hooks/data';
import { useMarketData } from '@/femini/hooks/market';
import type { Derived } from '@/femini/hooks/data';
import { freeFold, validSkuId, isFreeSize } from '@/femini/domain/freeSize';
import { canRemake, mfgId, mfgProgress, planMfg, receiptsByDay, type MfgOrder } from '@/femini/domain/mfg';

/** Factory receipts given to the production orders (who got what, what is still owed). */
export function useMfgProgress(d: Derived | null) {
  return useMemo(() => (d ? mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves)) : null), [d]);
}

/** Today's production order as it would be made now: the plan of Settings › «النواقص والتصنيع», netted by what the factory owes. */
export function buildMfg(d: Derived): MfgOrder {
  const id = mfgId(d.today);
  const owed = mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves), id).owed;   // earlier orders only
  const lines = planMfg({ skus: d.snap.skus, balances: d.snap.balances, open: d.openAll, rate: d.rateAll, rateOK: d.velocityOK, cover: d.snap.plan.cover, target: d.snap.plan.target, owed, fold: freeFold(d.snap.skus) });
  const pickups = d.snap.pickups.filter((p) => p.date === d.today).map((p) => p.id).sort();
  return { id, day: d.today, at: '', by: '', lines, cover: d.snap.plan.cover, target: d.snap.plan.target, pickups, status: 'new' };
}

/** An account that holds only the factory's permission (role «المصنع»): it sees the production page and its own account only. */
export const isFactoryOnly = () => serverEdition && !isAdminUser() && (me()?.perms ?? []).length > 0 && (me()?.perms ?? []).every((p) => p === 'mfg');

/** Whoever may upload pickups may make (and remake) the day's order; the factory only reads it. Server edition only. */
export const canMakeMfg = () => serverEdition && can('pickup');

/**
 * The system makes the day's production order by itself after the day's pickup, from the browser of someone who runs the
 * day (permission pickup). While the factory has not started it and nothing came for it, a later pickup of the same day makes
 * it again. It waits for the Amazon / noon sheet (or its failure) so their demand counts. One id a day (MFG-<day>): two
 * browsers can never make two orders.
 */
export function useMfgAuto(d: Derived | null) {
  const qc = useQueryClient();
  const mk = useMarketData();
  const busy = useRef(false); const tried = useRef('');
  const ready = !!d && !mk.isLoading && canMakeMfg();
  const todayPk = d ? d.snap.pickups.filter((p) => p.date === d.today).map((p) => p.id).sort().join(',') : '';
  const cur = d?.snap.mfg.find((o) => o.id === mfgId(d.today));
  const key = d ? `${d.today}|${todayPk}|${cur?.status ?? '-'}|${cur?.pickups.join(',') ?? ''}` : '';
  useEffect(() => {
    if (!ready || !d || !todayPk || busy.current || tried.current === key) return;
    if (cur) {
      if (cur.pickups.join(',') === todayPk) return;   // already made from today's pickups
      const got = mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves)).sum[cur.id]?.got ?? 0;
      if (!canRemake(cur, d.today, got)) return;      // the factory started it: it stays as it is
    }
    const o = buildMfg(d);
    tried.current = key;
    if (!o.lines.length) return;   // nothing to make today
    busy.current = true;
    void (async () => {
      try { await repo.saveMfg(o); } catch { /* another browser made it first, or no permission: the next pull shows it */ }
      finally { busy.current = false; await qc.invalidateQueries({ queryKey: SNAP_KEY }); }
    })();
  }, [ready, d, todayPk, key, cur, qc]);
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
