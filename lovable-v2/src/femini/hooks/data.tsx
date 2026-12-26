import { logActivity } from '@/femini/components/ActivityReport';
import { collectedOf } from '@/femini/domain/settle';
import { expand, marketDemand, marketShippers, marketWindow, scannersOf, type MkShipped, type Recipe } from '@/femini/domain/market';
import { storeDemand, storePieces, type StorePiece } from '@/femini/domain/shop';
import { marketQuery, type MarketData } from './marketSource';
import { lineBase } from '@/femini/domain/constants';
import { shareSwatches } from '@/femini/components/swatch';
import { serverEdition } from '@/femini/data';
import { useCallback, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { repo } from '@/femini/data';
import { useToast } from '@/femini/components/toast';
import { allocate, lateOrders } from '@/femini/domain/orders';
import { addDays, cairoToday } from '@/femini/domain/dates';
import { friendlyError } from '@/femini/data/errors';
import type { Balances, Model, Order, Snapshot, Sku } from '@/femini/domain/types';

export const SNAP_KEY = ['snapshot'] as const;
/** The withdrawal rate (سرعة السحب) looks at the pickups of the last 7 days. */
export const VELOCITY_DAYS = 7;
/** the days the shop's (المحل) and the marketplaces' pull is counted over: their supplies and orders come less often than pickups */
export const STORE_DAYS = 14;

function useSnapshot() {
  // server edition: useLiveSync pulls as soon as anyone changes anything; this is only the fallback
  // a page change never pulls (useLiveSync and every action already keep it current), so moving between pages is instant
  return useQuery({ queryKey: SNAP_KEY, queryFn: () => repo.snapshot(), staleTime: serverEdition ? 30_000 : 15_000, refetchOnMount: !serverEdition, // server edition: useLiveSync pulls when the revision moves and when the tab comes back into view, so a focus pull
    // would only fetch the same thing twice; the minute pull stays as a safety net if the revision check is failing
    refetchOnWindowFocus: !serverEdition, refetchInterval: serverEdition ? 60_000 : false });
}

/** How often an open page asks the server whether anything changed (a few bytes: the revision number only). */
const LIVE_EVERY_MS = 3_000;

/**
 * Live updates (server edition): while the page is in view it asks the server for its revision every few seconds, and pulls
 * what changed as soon as the number moves: a scan, a receipt, a pickup, an order made on another screen shows up on every
 * open page by itself, with no refresh. Mounted once, in the Shell.
 */
export function useLiveSync() {
  const qc = useQueryClient();
  useEffect(() => {
    if (!serverEdition) return;
    let last = -1; let busy = false;
    const tick = async () => {
      if (busy || document.visibilityState !== 'visible') return; busy = true;
      try {
        const r = await fetch('/api/sync/rev', { credentials: 'same-origin', cache: 'no-store' });
        if (r.ok) {
          const { rev } = (await r.json()) as { rev: number };
          if (last >= 0 && rev !== last) await qc.invalidateQueries({ queryKey: SNAP_KEY });
          last = rev;
        }
      } catch { /* offline for a moment: the next tick tries again */ } finally { busy = false; }
    };
    const t = setInterval(() => void tick(), LIVE_EVERY_MS);
    const onShow = () => { if (document.visibilityState === 'visible') { last = -1; void qc.invalidateQueries({ queryKey: SNAP_KEY }); void tick(); } };
    document.addEventListener('visibilitychange', onShow); void tick();
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
  }, [qc]);
}

/** Today in Cairo. Re-checked every 30 s so the work day rolls over at midnight by itself. */
function useToday(): string {
  const qc = useQueryClient();
  const { data } = useSnapshot();
  const now = cairoToday();
  useEffect(() => {
    const t = setInterval(() => { if (cairoToday() !== now) qc.invalidateQueries({ queryKey: SNAP_KEY }); }, 30_000);
    return () => clearInterval(t);
  }, [now, qc]);
  return data?.today && data.today > now ? data.today : now;
}

export interface Derived {
  snap: Snapshot;
  today: string;
  skuMap: Map<string, Sku>;
  modelMap: Map<string, Model>;
  orderMap: Map<string, Order>;
  /** orders of archived pickups: a reference for returns only (never part of the orders, the counts or the money) */
  archivedOrders: Map<string, Order>;
  pickupDate: Map<string, string>;
  /** orders the channel's settlement sheets say were collected (the money came), and returned per the courier */
  collected: Map<string, import('@/femini/domain/settle').Collected>; settleReturned: Map<string, string>;
  open: Order[];
  /** open orders from a pickup before today (late), the oldest pickup first: Today's «متأخر من أيام سابقة», the side menu and /late */
  late: Order[];
  blocked: ReturnType<typeof allocate>['blocked'];
  demand: Record<string, number>;
  /** pieces per day per sku over the last VELOCITY_DAYS days */
  velocity: Record<string, number>;
  velocityOK: boolean;
  days: number;
  /** the real pieces behind the rates: the shop's over its window, Amazon / noon over theirs (whole numbers, no averaging) */
  taken: Taken;
  /** what went out to the shop (المحل), one row per item per supply document: a channel beside Vendoor, Amazon and noon */
  storePieces: StorePiece[];
  /** the shop's pieces per day per item over its last STORE_DAYS days (in rateAll too) */
  storeVelocity: Record<string, number>;
  /** models sorted by pieces requested (most pulled first) */
  modelsByPull: string[];
  /** every model, grouped by product line (PAN, SH, BR…) and ordered by what is pulled: for the model pickers */
  modelOrder: string[];
  pull: Record<string, number>;
  /** the same with Amazon / noon added (confirmed codes, from the sales sheet): pieces per day, open demand (the shop's open
   * orders + marketplace orders not out yet) and the models' pull over 14 days. Equal to the shop's when the sheet is not there. */
  rateAll: Record<string, number>; openAll: Record<string, number>; pullAll: Record<string, number>;
  /** the sales sheet answered */
  mkOn: boolean;
  /** Amazon / noon orders that left between two days, each credited to that day's shipper (two or none: the supervisor) */
  mkShippers: (from: string, to: string) => MkShipped[];
  /** Amazon / noon orders asked, left and cancelled between two days (order day) */
  mkWindow: (from: string, to: string) => { orders: number; shipped: number; cancelled: number };
}

export function useDerived(): { d: Derived | null; isLoading: boolean; error: unknown } {
  const { data, isLoading, error } = useSnapshot();
  const today = useToday();
  const mk = useQuery(marketQuery);
  const d = useMemo<Derived | null>(() => {
    if (!data) return null;
    // one computation per snapshot, shared by every component (the menu, the page, its sheets): a page change reuses it
    const hit = derivedCache.get(data);
    if (hit && hit.today === today && hit.mk === mk.data) return hit.d;
    const d = computeDerived(data, today, mk.data);
    derivedCache.set(data, { today, mk: mk.data, d });
    return d;
  }, [data, today, mk.data]);
  return { d, isLoading, error };
}

/** pieces actually taken out per item, per channel group, and the days each was counted over */
export interface Taken { vendoor: Record<string, number>; vendoorDays: number; mk: Record<string, number> | null; mkDays: number; store: Record<string, number>; storeDays: number }
/** Amazon + noon pieces per item over the window of a marketDemand result */
export const mkTaken = (dm: { byCh: Record<string, Record<string, number>> }): Record<string, number> => {
  const out: Record<string, number> = {}; for (const ch of Object.values(dm.byCh)) for (const [k, n] of Object.entries(ch)) out[k] = (out[k] ?? 0) + n; return out;
};

const derivedCache = new WeakMap<Snapshot, { today: string; mk: unknown; d: Derived }>();

function computeDerived(data: Snapshot, today: string, mkData: MarketData | undefined): Derived {
  shareSwatches(data.hex);
  {
    const skuMap = new Map(data.skus.map((s) => [s.id, s]));
    const modelMap = new Map(data.models.map((m) => [m.code, m]));
    const orderMap = new Map(data.orders.map((o) => [o.ref, o]));
    const archivedOrders = new Map((data.archivedPickups ?? []).flatMap((a) => a.orders).filter((o) => !orderMap.has(o.ref)).map((o) => [o.ref, o] as const));
    const pickupDate = new Map(data.pickups.map((p) => [p.id, p.date]));
    const open = data.orders.filter((o) => o.status === 'open');
    const { blocked, demand } = allocate(open, data.pickups, data.balances);
    const late = lateOrders(open, pickupDate, today);
    // withdrawal rate = pieces picked up in the last VELOCITY_DAYS days ÷ days from the first pickup in that window to today;
    // the model order (pull) still looks at the last 14 days
    const from = addDays(today, -13); const vFrom = addDays(today, -(VELOCITY_DAYS - 1)); const dset = new Set<string>(); const velocity: Record<string, number> = {}; const pull: Record<string, number> = {};
    for (const o of data.orders) {
      if (o.status === 'cancelled') continue;
      const dt = pickupDate.get(o.pickupId); if (!dt || dt > today || dt < from) continue;
      const inV = dt >= vFrom; if (inV) dset.add(dt);
      for (const s of o.lines) { if (inV) velocity[s] = (velocity[s] ?? 0) + 1; const m = skuMap.get(s)?.model; if (m) pull[m] = (pull[m] ?? 0) + 1; }
    }
    const days = dset.size; const span = days ? Math.max(1, Math.round((Date.parse(today) - Date.parse([...dset].sort()[0])) / 864e5) + 1) : 1;
    const shopTaken: Record<string, number> = { ...velocity };
    for (const k in velocity) velocity[k] /= span;
    const modelsByPull = data.models.map((m) => m.code).sort((a, b) => (pull[b] ?? 0) - (pull[a] ?? 0) || a.localeCompare(b, 'en', { numeric: true }));
    // Amazon / noon from the sales sheet, added to the shop's numbers wherever the whole demand counts
    const rateAll: Record<string, number> = { ...velocity }; const openAll: Record<string, number> = { ...demand }; const pullAll: Record<string, number> = { ...pull };
    const recipes = new Map<string, Recipe>((data.recipes ?? []).map((r) => [r.id, r]));
    // the shop (المحل): its supplies are demand like any channel's, over the same 14 days as the marketplaces
    const storePcs = storePieces(data); const sd = storeDemand(storePcs, today, STORE_DAYS); const storeVelocity: Record<string, number> = {};
    for (const [k, n] of Object.entries(sd.taken)) { storeVelocity[k] = n / sd.span; rateAll[k] = (rateAll[k] ?? 0) + n / sd.span; }
    for (const p of storePcs) { if (p.date < from || p.date > today) continue; const m = skuMap.get(p.sku)?.model; if (m) pullAll[m] = (pullAll[m] ?? 0) + p.qty; }
    const lines = mkData?.lines ?? []; const taken: Taken = { vendoor: shopTaken, vendoorDays: span, mk: null, mkDays: 0, store: sd.taken, storeDays: sd.span };
    if (lines.length) {
      const { pieces } = expand(lines, recipes, (id) => skuMap.has(id));
      const dm = marketDemand(pieces, today, 14, addDays(today, -3));
      for (const [k, n] of Object.entries(dm.velocity)) rateAll[k] = (rateAll[k] ?? 0) + n;
      taken.mk = mkTaken(dm); taken.mkDays = dm.span;
      for (const [k, n] of Object.entries(dm.pending)) openAll[k] = (openAll[k] ?? 0) + n;
      for (const p of pieces) { if (p.state === 'cancel' || p.date < from || p.date > today) continue; const m = skuMap.get(p.sku)?.model; if (m) pullAll[m] = (pullAll[m] ?? 0) + p.qty; }
    }
    const { scanners, supervisor } = scannersOf(data.orders);
    const mkShippers = (a: string, b: string) => (lines.length ? marketShippers(lines, recipes, a, b, scanners, supervisor) : []);
    const modelOrder = orderModels(data.models.map((m) => m.code), pullAll, stockOf(data.skus, data.balances));
    const { collected, returned: settleReturned } = collectedOf(data.settles ?? []);
    return { snap: data, today, skuMap, modelMap, orderMap, archivedOrders, pickupDate, collected, settleReturned, open, late, blocked, demand, velocity, velocityOK: days >= 3, days, taken, storePieces: storePcs, storeVelocity, modelsByPull, modelOrder, pull, rateAll, openAll, pullAll, mkOn: lines.length > 0, mkShippers, mkWindow: (a: string, b: string) => marketWindow(lines, a, b) };
  }
}

/** Runs a command, refreshes the data, and reports the result as a toast. Safe to call after the caller unmounted (toast undo). */
export function useAct() {
  const qc = useQueryClient();
  const toast = useToast();
  return useCallback(
    async <T,>(fn: () => Promise<T>, ok: string | ((r: T) => string), opts?: { undo?: (r: T) => void }): Promise<T | undefined> => {
      try {
        const r = await fn();
        await qc.invalidateQueries({ queryKey: SNAP_KEY });
        const msg = typeof ok === 'function' ? ok(r) : ok;
        logActivity('save', msg);   // server edition: shown in the activity log
        toast(msg, opts?.undo ? { undo: () => opts.undo!(r) } : undefined);
        return r;
      } catch (e) {
        toast(friendlyError(e), { tone: 'err' });
        return undefined;
      }
    },
    [qc, toast],
  );
}

/** Ready-to-sell pieces per model. */
function stockOf(skus: { id: string; model: string }[], balances: Balances) {
  const r: Record<string, number> = {};
  for (const k of skus) r[k.model] = (r[k.model] ?? 0) + Math.max(0, balances[k.id]?.READY ?? 0);
  return r;
}

/** The product line of a model code: its letters before the number ("PAN6" → PAN, "BR12" → BR, "A1" → A). */
const lineCode = (m: string) => /^[A-Z]+/.exec(lineBase(m))?.[0] ?? m;

/** Models grouped by line, the most pulled line first (then stock); inside a line by the number, so similar models read PAN1, PAN2, PAN3. */
export function orderModels(codes: string[], pull: Record<string, number>, stock: Record<string, number>) {
  const linePull: Record<string, number> = {}; const lineStock: Record<string, number> = {};
  for (const c of codes) { const l = lineCode(c); linePull[l] = (linePull[l] ?? 0) + (pull[c] ?? 0); lineStock[l] = (lineStock[l] ?? 0) + (stock[c] ?? 0); }
  const num = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  return [...codes].sort((a, b) => {
    const la = lineCode(a); const lb = lineCode(b);
    if (la !== lb) return (linePull[lb] ?? 0) - (linePull[la] ?? 0) || (lineStock[lb] ?? 0) - (lineStock[la] ?? 0) || num(la, lb);
    return num(a, b);   // inside a line, by number: PAN1, PAN2, PAN3…
  });
}
