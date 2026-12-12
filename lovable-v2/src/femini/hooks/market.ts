import { useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { boot, repo, serverEdition } from '@/femini/data';
import { loadMarket, MARKET_KEY, marketQuery, type MarketData } from './marketSource';
import { qty } from '@/femini/domain/ledger';
import { expand, expectedReturns, marketDemand, MK_CHANNELS, recipeId, toShip, unconfirmed, type MkPost, type Recipe } from '@/femini/domain/market';
import { SNAP_KEY, mkTaken } from './data';
import { COVER_DEFAULT, TARGET_DEFAULT } from '@/femini/domain/mfg';
import type { Derived } from './data';

/** the marketplaces' demand looks at this many days (their orders are fewer than the shop's, so a longer window) */
export const MARKET_DAYS = 14;
/** a piece is short when its ready stock lasts fewer days than this */
export const COVER_DAYS = COVER_DEFAULT;
/** how many days of stock to make for, when a piece is short */
export const TARGET_DAYS = TARGET_DEFAULT;

export { MARKET_KEY, MarketNotSet, type MarketData } from './marketSource';

/** Amazon and noon sales from the sheet. The server reads it every 10 minutes (cron); an open page asks for that copy every 10 minutes too. */
export function useMarketData() {
  const qc = useQueryClient();
  const q = useQuery(marketQuery);
  const refresh = async () => { const data = await loadMarket(true); qc.setQueryData(MARKET_KEY, data); return data; };
  return { ...q, refresh };
}

export interface ShortRow {
  sku: string; amazon: number; noon: number; shop: number; /** pieces that went to the shop (المحل) in the window */ store: number;
  /** pieces per day from every channel */
  rate: number; ready: number;
  /** marketplace orders that have not left yet: still on the shelf, already sold */
  pending: number;
  cover: number | null; need: number;
}

/** The marketplaces' sales turned into catalog pieces, and how long the ready stock lasts with them and the shop together. */
export function useMarketView(d: Derived | null, data: MarketData | undefined) {
  return useMemo(() => (d && data ? marketViewOf(d, data) : null), [d, data]);
}

// one view per (snapshot, sheet): the page, its tabs and its sheets all ask for it, and it walks every line of the sheet
const viewCache = new WeakMap<Derived, { data: MarketData; v: ReturnType<typeof computeView> }>();
function marketViewOf(d: Derived, data: MarketData) {
  const hit = viewCache.get(d); if (hit && hit.data === data) return hit.v;
  const v = computeView(d, data); viewCache.set(d, { data, v }); return v;
}

function computeView(d: Derived, data: MarketData) {
  {
    const planCover = d.snap.plan?.cover ?? COVER_DAYS; const planTarget = d.snap.plan?.target ?? TARGET_DAYS;
    const recipes = new Map<string, Recipe>((d.snap.recipes ?? []).map((r) => [r.id, r]));
    const waiting = unconfirmed(data.lines, recipes);
    const ex = expand(data.lines, recipes, (id) => d.skuMap.has(id));
    const staleFrom = new Date(Date.parse(d.today + 'T00:00:00Z') - 3 * 864e5).toISOString().slice(0, 10);
    const dm = marketDemand(ex.pieces, d.today, MARKET_DAYS, staleFrom);
    // the shop's (Vendoor) pieces over the same window, for the table
    const from = new Date(Date.parse(d.today + 'T00:00:00Z') - (MARKET_DAYS - 1) * 864e5).toISOString().slice(0, 10);
    const shop: Record<string, number> = {};
    for (const o of d.snap.orders) { if (o.status === 'cancelled') continue; const dt = d.pickupDate.get(o.pickupId); if (!dt || dt < from || dt > d.today) continue; for (const s of o.lines) shop[s] = (shop[s] ?? 0) + 1; }
    const store: Record<string, number> = {}; for (const p of d.storePieces) if (p.date >= from && p.date <= d.today) store[p.sku] = (store[p.sku] ?? 0) + p.qty;
    const ids = new Set([...Object.keys(dm.velocity), ...Object.keys(dm.pending)]);
    const rows: ShortRow[] = [...ids].map((sku) => {
      const rate = (dm.velocity[sku] ?? 0) + (d.velocity[sku] ?? 0) + (d.storeVelocity[sku] ?? 0);
      const ready = qty(d.snap.balances, sku, 'READY'); const pending = dm.pending[sku] ?? 0; const free = ready - pending - (d.demand[sku] ?? 0);
      return { sku, amazon: dm.byCh.AMAZON[sku] ?? 0, noon: dm.byCh.NOON[sku] ?? 0, shop: shop[sku] ?? 0, store: store[sku] ?? 0, rate, ready, pending, cover: rate > 0 ? Math.max(0, free) / rate : null, need: Math.max(0, Math.ceil(rate * planTarget - free)) };
    }).sort((a, b) => (a.cover ?? 1e9) - (b.cover ?? 1e9) || b.rate - a.rate);
    const counts = { lines: data.lines.length, amazon: data.lines.filter((l) => l.ch === 'AMAZON').length, noon: data.lines.filter((l) => l.ch === 'NOON').length };
    const posts = new Map<string, MkPost>((d.snap.mkposts ?? []).map((p) => [p.id, p]));
    const ship = toShip(data.lines, recipes, new Set(posts.keys()), (id) => d.skuMap.has(id));
    const returns = expectedReturns(data.lines, data.refunds, posts);
    // a line still waiting to leave for days: the sheet was probably not refreshed (it left, or was cancelled)
    const stale = data.lines.filter((l) => l.state === 'pending' && l.date < staleFrom);
    return { posts, ship, returns, stale, recipes, waiting, pieces: ex.pieces, unmatched: ex.waiting, noSize: ex.noSize, missing: ex.missing, dm, rows, short: rows.filter((r) => r.cover !== null && r.cover <= planCover), planCover, planTarget, counts, other: (ch: 'AMAZON' | 'NOON', family: string) => recipes.get(recipeId(ch === 'AMAZON' ? 'NOON' : 'AMAZON', family)) };
  }
}

/** may the signed-in user post marketplace exits (the same permission as shipping with the scan) */
export const canPostMarket = (): boolean => serverEdition && (boot?.user?.role === 'admin' || (boot?.user?.perms ?? []).some((p) => p === '*' || p === 'scan'));

/**
 * Posts by itself, from any open page of someone who may, the Amazon / noon lines the sheet says left: out of READY, one
 * document per channel, once per line (the server refuses a second page posting the same lines). Lines of codes not confirmed
 * yet wait. Returns are never posted here: they are received by hand.
 */
export function useMarketAutoPost(d: Derived | null) {
  const qc = useQueryClient();
  const mk = useMarketData();
  const v = useMarketView(d, mk.data);
  const busy = useRef(false); const failedKey = useRef('');
  const key = v ? v.ship.ready.map((x) => x.id).join(',') : '';
  useEffect(() => {
    if (!v || !key || busy.current || !canPostMarket() || failedKey.current === key) return;
    busy.current = true;
    void (async () => {
      try {
        for (const ch of MK_CHANNELS) {
          const items = v.ship.ready.filter((x) => x.line.ch === ch).map((x) => ({ id: x.id, order: x.line.order, item: x.line.item, code: x.line.sku, date: x.line.date, qty: x.line.qty, pieces: x.pieces }));
          if (items.length) await repo.postMarketShip({ ch, items });
        }
        failedKey.current = '';
      } catch {
        failedKey.current = key;   // try again when the lines change (or the next page load), not in a loop
      } finally {
        busy.current = false;
        await qc.invalidateQueries({ queryKey: SNAP_KEY });
      }
    })();
  }, [key, v, qc]);
}

/**
 * Pieces per day and open demand per item from every channel (Vendoor, the shop, Amazon / noon). The shared data already
 * counts them all once the sales sheet is in (useDerived passes it), so this reads them from there instead of walking the
 * sheet a second time.
 */
export function useAllRates(d: Derived | null) {
  return useMemo(() => (d ? { rate: d.rateAll, open: d.openAll, withMarket: d.mkOn, taken: d.taken } : null), [d]);
}
