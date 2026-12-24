/**
 * Production orders (أوردرات التصنيع): one a day, made by the system after the day's pickup, saying what the factory should make.
 *
 * - What to make: by demand (domain/mfgDemand.ts) since order #10. Before it: planMfg, still used to compare in «التخطيط»: the rule of Settings › «النواقص والتصنيع»: an item is short when what is left for it (ready − open
 *   orders + what the factory still owes on earlier production orders) covers fewer than `cover` days at its draw rate
 *   (Vendoor + the shop + Amazon + noon); then make enough for `target` days plus the open orders. Without enough history (fewer than
 *   3 pickup days) the item's minimum alert stands in for the draw rate.
 * - What the factory still owes is netted, so the same shortage is never ordered twice on two days.
 * - Progress is never typed in: the factory receipts (RCV, المصنع → جاهز) are given to the production orders oldest first
 *   (mfgProgress), each receipt only to orders of its day or before. A receipt undone on its day cancels itself out.
 * Pure: no React, no storage.
 */
import type { Balances, Move, Sku } from './types';
import { qty } from './ledger';
import { cairoDay } from './dates';

export interface MfgLine {
  sku: string; qty: number;
  /** stock levels: what was left was at the minimum or under it (made first, in red); otherwise up to the maximum (orange) */
  urgent?: boolean;
  /** why: ready stock, pieces on open orders, pieces per day, and what the factory still owed on earlier orders, when it was made */
  ready: number; open: number; rate: number; owed: number;
  /** an order by demand: the pieces its days need (with the safety margin), and the pieces expected back from customers by then */
  need?: number; back?: number;
}
/** the factory's state of an order; "done" is not here, it comes from the receipts */
export type MfgStatus = 'new' | 'working' | 'closed';
export interface MfgNote { at: string; by: string; text: string }
export interface MfgOrder {
  /** MFG-YYYY-MM-DD: one order a day */
  id: string; day: string; at: string; by: string; lines: MfgLine[];
  /** the planning days it was made with, and the pickups of the day it counted (today's order follows new pickups until the factory starts it) */
  cover: number; target: number; pickups: string[];
  /** the stock levels it was made with (orders made before the levels were made by days) */
  lv?: Levels;
  /** made by demand (domain/mfgDemand.ts): what it was set to, and what came out. Never together with `lv` */
  dm?: import('./mfgDemand').MfgDemand;
  status: MfgStatus; statusAt?: string; statusBy?: string;
  notes?: MfgNote[];
}

/** the planning days until someone sets their own: an item is short when it lasts fewer than COVER_DEFAULT days, and the
 * production order makes enough for TARGET_DEFAULT days (Settings › «النواقص والتصنيع», or the production page) */
export const COVER_DEFAULT = 7;
export const TARGET_DEFAULT = 7;

/**
 * Production by stock levels (pieces, not days): what is left for an item (ready − open orders + what the factory still owes)
 * at `min` or under is made first (urgent, red); over it up to `max` is made too (orange); the order brings it up to `goal`.
 */
export interface Levels { min: number; max: number; goal: number }
export const LEVELS_DEFAULT: Levels = { min: 10, max: 25, goal: 40 };
/** why levels cannot be saved, or '' */
export function levelsError(l: Levels): string {
  if (![l.min, l.max, l.goal].every((n) => Number.isInteger(n) && n >= 0 && n <= 100000)) return 'اكتب أرقام قطع صحيحة في الخانات التلاتة.';
  if (l.max <= l.min) return `الحد الأقصى (${l.max}) لازم يبقى أكبر من الحد الأدنى (${l.min}).`;
  if (l.goal <= l.max) return `الهدف (${l.goal}) لازم يبقى أكبر من الحد الأقصى (${l.max})، وإلا القطعة هتتطلب تاني على طول.`;
  return '';
}

export const mfgId = (day: string) => `MFG-${day}`;
export const MFG_STATUS_AR: Record<MfgStatus, string> = { new: 'جديد', working: 'المصنع شغال عليه', closed: 'اتقفل' };

/** Factory receipts (net) per item per day: RCV moves EXT_FACTORY → READY, minus their reversals READY → EXT_FACTORY. */
export function receiptsByDay(moves: Pick<Move, 'type' | 'from' | 'to' | 'sku' | 'qty' | 'date'>[]): Record<string, Record<string, number>> {
  const r: Record<string, Record<string, number>> = {};
  for (const m of moves) {
    if (m.type !== 'RCV') continue;
    const sign = m.from === 'EXT_FACTORY' && m.to === 'READY' ? 1 : m.from === 'READY' && m.to === 'EXT_FACTORY' ? -1 : 0;
    if (!sign) continue;
    const s = (r[m.sku] ??= {}); s[m.date] = (s[m.date] ?? 0) + sign * m.qty;
  }
  return r;
}

export interface MfgProgress {
  /** per order id, per item: pieces received against it */
  got: Record<string, Record<string, number>>;
  /** per order id: asked, received, left (closed orders leave nothing) */
  sum: Record<string, { asked: number; got: number; left: number }>;
  /** per item: pieces the factory still owes on open orders (not closed) */
  owed: Record<string, number>;
}

/**
 * Gives the factory receipts to the production orders, oldest first: a receipt counts for orders of its day or before, and
 * never more than an order asked for. Closed orders take nothing more after the day they were closed (Cairo's day, as the receipts'). `skip` leaves one order out
 * (today's, while it is made again).
 */
export function mfgProgress(orders: MfgOrder[], receipts: Record<string, Record<string, number>>, skip?: string): MfgProgress {
  const list = orders.filter((o) => o.id !== skip).sort((a, b) => a.day.localeCompare(b.day));
  const got: MfgProgress['got'] = {}; const sum: MfgProgress['sum'] = {}; const owed: Record<string, number> = {};
  for (const o of list) got[o.id] = {};
  const skus = new Set(list.flatMap((o) => o.lines.map((l) => l.sku)));
  for (const sku of skus) {
    const rows = list.filter((o) => o.lines.some((l) => l.sku === sku));
    const days = Object.entries(receipts[sku] ?? {}).filter(([, n]) => n > 0).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [day, n0] of days) {
      let n = n0;
      for (const o of rows) {
        if (n <= 0) break;
        if (o.day > day) break;   // orders are sorted: later ones cannot take this receipt
        if (o.status === 'closed' && o.statusAt && day > cairoDay(o.statusAt)) continue;
        const asked = o.lines.filter((l) => l.sku === sku).reduce((a, l) => a + l.qty, 0);
        const has = got[o.id][sku] ?? 0; const take = Math.min(n, asked - has);
        if (take > 0) { got[o.id][sku] = has + take; n -= take; }
      }
    }
  }
  for (const o of list) {
    const asked = o.lines.reduce((a, l) => a + l.qty, 0); const g = Object.values(got[o.id]).reduce((a, n) => a + n, 0);
    sum[o.id] = { asked, got: g, left: o.status === 'closed' ? 0 : asked - g };
    if (o.status !== 'closed') for (const l of o.lines) { const left = l.qty - Math.min(l.qty, got[o.id][l.sku] ?? 0); if (left > 0) owed[l.sku] = (owed[l.sku] ?? 0) + left; }
  }
  return { got, sum, owed };
}

export interface PlanInput {
  skus: Sku[]; balances: Balances;
  /** pieces on open orders per item (all channels) */
  open: Record<string, number>;
  /** pieces per day per item (all channels) */
  rate: Record<string, number>;
  /** enough history to trust the rate (else the minimum alert stands in) */
  rateOK: boolean;
  cover: number; target: number;
  /** stock levels: when given, the order is made by them (pieces) instead of the days */
  lv?: Levels;
  /** what the factory still owes on earlier production orders */
  owed: Record<string, number>;
  /** sized variants of a free-size model → its free-size variant: their pull and open orders count there, and they are never made
   * themselves (their old balances are not real stock) */
  fold?: Map<string, string>;
}

/** What to make today, per item (see the top of this file). The biggest amounts first. */
export function planMfg(i: PlanInput): MfgLine[] {
  const out: MfgLine[] = [];
  if (i.fold?.size) {   // the bundle's sizes are one item
    const rate = { ...i.rate }; const open = { ...i.open };
    for (const [from, to] of i.fold) { rate[to] = (rate[to] ?? 0) + (rate[from] ?? 0); open[to] = (open[to] ?? 0) + (open[from] ?? 0); }
    i = { ...i, rate, open, skus: i.skus.filter((s) => !i.fold!.has(s.id)) };
  }
  for (const s of i.skus) {
    const ready = qty(i.balances, s.id, 'READY'); const open = i.open[s.id] ?? 0; const rate = i.rate[s.id] ?? 0; const owed = i.owed[s.id] ?? 0;
    const left = ready - open + owed;   // what this item has once the open orders are served and the factory delivers
    if (i.lv) {
      if (left > i.lv.max) continue;
      const n = i.lv.goal - left;
      if (n > 0) out.push({ sku: s.id, qty: n, urgent: left <= i.lv.min, ready, open, rate: Math.round(rate * 100) / 100, owed });
      continue;
    }
    const low = i.rateOK ? rate * i.cover : s.minAlert;
    const want = i.rateOK ? rate * i.target : s.minAlert;
    if (!(left < 0 || (low > 0 && left <= low))) continue;   // at the minimum counts: «1 day» orders what lasts 1 day or less
    const n = Math.ceil(want - left - 1e-9);
    if (n > 0) out.push({ sku: s.id, qty: n, ready, open, rate: Math.round(rate * 100) / 100, owed });
  }
  return out.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent) || b.qty - a.qty || a.sku.localeCompare(b.sku, 'en', { numeric: true }));
}

/** The order's number in the row of orders (#1 the first day there was one). */
export function mfgNumbers(orders: Pick<MfgOrder, 'id' | 'day'>[]): Map<string, number> {
  return new Map([...orders].sort((a, b) => a.day.localeCompare(b.day)).map((o, i) => [o.id, i + 1]));
}

/** Today's order may still be made again (a new pickup came): it is today's, the factory has not started it, nothing came for it. */
export const canRemake = (o: MfgOrder, today: string, gotPieces: number) => o.day === today && o.status === 'new' && gotPieces === 0;

/** Days since an order was made (0 = today). */
export const mfgAge = (o: Pick<MfgOrder, 'day'>, today: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(o.day)) / 864e5));

/**
 * The sum behind one line of a saved order, from what the line kept (ready, open, rate, owed when it was made) and the order's
 * days: what was left, the line under which an item is short, and the amount. When the rate does not give the amount (fewer
 * than 3 pickup days then), the item's minimum alert stood in for it. Lines of Arabic text, for a hover. Pure.
 */
export function mfgExplain(l: MfgLine, cover: number, target: number, lv?: Levels): string[] {
  if (lv) {
    const left = l.ready - l.open + l.owed;
    return [
      `فاضل: جاهز ${l.ready} − على أوردرات ${l.open}${l.owed ? ` + لسه عند المصنع ${l.owed}` : ''} = ${left}`,
      left <= lv.min ? `${left} من ${lv.min} أو أقل ← مستعجل` : `${left} بين ${lv.min} و ${lv.max} ← تصنيع`,
      `الكمية = الهدف ${lv.goal} − ${left} = ${l.qty}`,
    ];
  }
  const r2 = (n: number) => String(Math.round(n * 100) / 100);
  const left = l.ready - l.open + l.owed;
  const byRate = l.rate > 0 && Math.abs(Math.ceil(l.rate * target - left - 1e-9) - l.qty) <= 1;
  const out = [
    `وقت الحساب: جاهز ${l.ready} − على أوردرات ${l.open}${l.owed ? ` + لسه عند المصنع من أوردرات قبله ${l.owed}` : ''} = فاضل ${left}`,
  ];
  if (byRate) {
    out.push(`بيتسحب ${r2(l.rate)} في اليوم ← الحد ${r2(l.rate)} × ${cover} يوم = ${r2(l.rate * cover)}: ${left < 0 ? 'الفاضل بالسالب' : `${left} مش أكتر منه`}، فالصنف ناقص`);
    out.push(`الكمية = ${r2(l.rate)} × ${target} يوم − الفاضل ${left} = ${r2(l.rate * target - left)} ← مقرّبة لفوق ${l.qty}`);
  } else {
    out.push(`مفيش تاريخ سحب كفاية (أقل من 3 أيام بيك أب) أو مفيش سحب: حد التنبيه بتاع الصنف اتحسب بداله`);
    out.push(`الكمية = حد التنبيه − الفاضل ${left} = ${l.qty}`);
  }
  return out;
}
