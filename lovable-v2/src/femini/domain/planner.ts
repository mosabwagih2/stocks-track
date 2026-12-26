/**
 * The planner (التخطيط): looks forward from the stock's own history. For every item: how much will be asked, how much of what
 * already left will come back, which day it runs out, and what to order today. Everything is computed from the ledger and the
 * orders; nothing is stored, and nothing here moves stock.
 *
 * - Demand: pieces asked per day (Vendoor pickups + the shop + Amazon / noon), the mean of the last 14 and the last 28 days.
 *   Whole weeks only, so a quiet Friday or a heavy Saturday never tilts it. The window ends on the last day that has a pickup.
 * - Range: the same forecast is run on past weeks and compared with what was really asked (`backtest`); the ratios
 *   actual ÷ forecast give the high and the low side. No accuracy is assumed.
 * - Returns: the share of shipped pieces back by each age in days (`returnCurve`), counting pieces still on their way properly
 *   (a piece shipped yesterday says nothing about day 20).
 * - What the factory still owes is not on the shelf: it is counted from the day after `lead`, so it lowers what to order but never
 *   hides an item that runs out before it comes. Only what the factory already sent (`sent`) counts from now.
 * - An order made today arrives after `lead` days and should last `target` days more, on the high side of the range.
 * Pure: no React, no storage.
 */
import { keptOf, returnMarksOf } from './ops';
import type { Balances, Order, Sku, Snapshot } from './types';
import type { MfgLine } from './mfg';
import { qty } from './ledger';
import { storePieces } from './shop';
import { addDays, cairoDay, dayDiff } from './dates';

/** `comesBack`: asked through Vendoor, whose returns are the ones measured (the shop's and the marketplaces' come back another way) */
export type SaleChannel = 'vendoor' | 'amazon' | 'noon' | 'store';
export interface DemandEvent { sku: string; day: string; qty: number; comesBack?: boolean; ch?: SaleChannel }
/** a piece that left on a day, and the day it came back (null: not back). `kept`: the day the rest of its order came back and the
 *  customer kept this one (a partial delivery): sold for good, it will not come back */
export interface ShipEvent { sku: string; day: string; back: string | null; kept?: string }

const WINDOW = 28; const HORIZON = 60;
/** the last day something was asked, up to today: the demand window ends there */
export const lastDemandDay = (ev: DemandEvent[], today: string) => ev.reduce((a, e) => (e.day <= today && e.day > a ? e.day : a), '');

type Series = Map<string, number[]>;
/** pieces per item per day from `from` to `to` */
function series(ev: DemandEvent[], from: string, to: string, key: (sku: string) => string = (s) => s): Series {
  const n = dayDiff(from, to) + 1; const out: Series = new Map();
  for (const e of ev) {
    if (e.day < from || e.day > to) continue;
    const k = key(e.sku); let r = out.get(k); if (!r) out.set(k, (r = Array(n).fill(0))); r[dayDiff(from, e.day)] += e.qty;
  }
  return out;
}
const sum = (a: number[], i: number, j: number) => { let t = 0; for (let k = Math.max(0, i); k < Math.min(a.length, j); k++) t += a[k]; return t; };

/** pieces per day as known at the end of day index `t` (exclusive); a shorter history is divided by the days there are */
function rateAt(a: number[], t: number): number {
  if (t <= 0) return 0;
  return (sum(a, t - 14, t) / Math.min(14, t) + sum(a, t - WINDOW, t) / Math.min(WINDOW, t)) / 2;
}

export interface Band { lo: number; hi: number }
export interface Backtest {
  /** past weeks it was tried on */
  weeks: number;
  /** pieces off ÷ pieces asked: per item, per model, and for the whole stock */
  item: number; model: number; all: number;
  /** actual ÷ forecast, low and high side (1 in 10 falls outside each side), by how much an item sells a week */
  bands: [Band, Band, Band];
}
const WIDE: [Band, Band, Band] = [{ lo: 0, hi: 2 }, { lo: 0.5, hi: 1.6 }, { lo: 0.7, hi: 1.4 }];
const bucket = (perDay: number) => (perDay * 7 < 5 ? 0 : perDay * 7 < 20 ? 1 : 2);
const quant = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/** The forecast tried on past weeks that do not overlap, each from what was known before it. Needs 2 weeks behind each. */
export function backtest(ev: DemandEvent[], end: string, modelOf: (sku: string) => string): Backtest {
  const first = ev.reduce((a, e) => (e.day < a ? e.day : a), end); const n = dayDiff(first, end) + 1;
  const bySku = series(ev, first, end); const byModel = series(ev, first, end, modelOf); const total = series(ev, first, end, () => '*');
  const ratios: [number[], number[], number[]] = [[], [], []]; let weeks = 0;
  const err = (s: Series, t: number, each?: (f: number, a: number) => void) => { let e = 0, act = 0; for (const r of s.values()) { const f = rateAt(r, t) * 7; const a = sum(r, t, t + 7); e += Math.abs(f - a); act += a; each?.(f, a); } return [e, act] as const; };
  const tot = { item: [0, 0], model: [0, 0], all: [0, 0] };
  for (let t = n - 7; t >= 14 && weeks < 8; t -= 7) {
    weeks++;
    const add = (k: keyof typeof tot, [e, a]: readonly [number, number]) => { tot[k][0] += e; tot[k][1] += a; };
    add('item', err(bySku, t, (f, a) => { if (f >= 0.5) ratios[bucket(f / 7)].push(a / f); })); add('model', err(byModel, t)); add('all', err(total, t));
  }
  const pc = (x: number[]) => (x[1] ? x[0] / x[1] : 0);
  const bands = ratios.map((r, i) => (r.length >= 20 ? { lo: quant(r, 0.1), hi: Math.max(1, quant(r, 0.9)) } : WIDE[i])) as Backtest['bands'];
  return { weeks, item: pc(tot.item), model: pc(tot.model), all: pc(tot.all), bands };
}

/**
 * Share of shipped pieces that are back by each age (index = days since they left). At each age only the pieces old enough
 * to have reached it are counted, so recent shipments do not pull the rate down.
 */
export function returnCurve(ships: ShipEvent[], asOf: string, maxAge = 45): number[] {
  const back = Array(maxAge + 1).fill(0); const risk = Array(maxAge + 2).fill(0);
  for (const s of ships) {
    const age = dayDiff(s.day, asOf); if (age < 0) continue;
    const b = s.back && s.back <= asOf ? Math.max(0, dayDiff(s.day, s.back)) : null;
    risk[s.kept && s.kept <= asOf ? maxAge : Math.min(maxAge, b ?? age)]++; if (b !== null && b <= maxAge) back[b]++;
  }
  for (let a = maxAge - 1; a >= 0; a--) risk[a] += risk[a + 1];   // how many were still out on reaching age a
  const g: number[] = []; let left = 1;
  for (let a = 0; a <= maxAge; a++) { if (risk[a] >= 30) left *= 1 - back[a] / risk[a]; g.push(1 - left); }
  return g;
}

export interface Settings {
  /** days from ordering to the pieces being on the shelf */ lead: number;
  /** days an order should last once it is here */ target: number;
  /** demand change in %, for the whole stock and for chosen models (on top) */ growth: number; models?: Record<string, number>;
  /** the most pieces the factory can make now (0 = no limit) */ cap: number;
}
/** late: gone before an order made today arrives · order: order today · ok · over: more than 60 days · idle: nothing asked in 4 weeks
 * · check: the balance is below zero, so it has to be counted before any plan */
export type PlanState = 'late' | 'order' | 'ok' | 'over' | 'idle' | 'check';
export interface PlanRow {
  sku: string; model: string; state: PlanState;
  ready: number; open: number; owed: number;
  /** pieces a day expected, and the range's ratios */ rate: number; band: Band;
  /** pieces expected back from customers before the order has to last to its end */ back: number;
  /** days until it runs out (null: not within 60 days), as expected and on the high side */ out: number | null; outEarly: number | null;
  /** pieces to order today, and pieces that will be missing before it arrives */ qty: number; missing: number;
  /** pieces over what 60 days need */ surplus: number;
}
export interface PlannerInput {
  skus: Sku[]; balances: Balances; events: DemandEvent[]; ships: ShipEvent[];
  open: Record<string, number>; owed: Record<string, number>; /** the part of `owed` already on its way */ sent?: Record<string, number>; today: string;
  /** a sized variant of a free-size model → its free-size item (domain/freeSize.ts) */ fold?: Map<string, string>;
}
/** what does not change with the settings: read once from the history */
export interface Base {
  today: string; end: string; stale: number; historyDays: number; test: Backtest; curve: number[];
  items: { sku: Sku; ready: number; open: number; owed: number; sent: number; rate: number; /** the part of the rate that customers may return */ rateBack: number; /** pieces out and not back, by days since they left */ out: number[] }[];
  events: DemandEvent[];
  /** pieces a day expected from each channel, the same way as an item's rate; they add up to the whole */ channels: { ch: SaleChannel; rate: number; /** its last day with an order */ last: string }[];
}

export function plannerBase(i: PlannerInput): Base | null {
  const f = i.fold ?? new Map<string, string>(); const to = (s: string) => f.get(s) ?? s;
  const known = new Map(i.skus.map((s) => [s.id, s]));
  const every = i.events.filter((e) => e.day <= i.today && known.has(e.sku)).map((e) => ({ ...e, sku: to(e.sku) }));
  // the history starts with the biggest channel's: weeks that only have a small channel's older orders would read as a jump in demand
  const size = new Map<string, { n: number; first: string }>();
  for (const e of every) { const k = e.ch ?? 'vendoor'; const r = size.get(k) ?? { n: 0, first: e.day }; r.n += e.qty; if (e.day < r.first) r.first = e.day; size.set(k, r); }
  const start = [...size.values()].sort((a, b) => b.n - a.n)[0]?.first ?? ''; const events = every.filter((e) => e.day >= start);
  const end = lastDemandDay(events, i.today); if (!end) return null;
  const first = events.reduce((a, e) => (e.day < a ? e.day : a), end); const from = first > addDays(end, -(WINDOW - 1)) ? first : addDays(end, -(WINDOW - 1));
  const s = series(events, from, end); const n = dayDiff(from, end) + 1;
  // the stock is as of the last thing recorded, not the last pickup: a return confirmed since is on the shelf already
  const asOf = i.ships.reduce((a, x) => { const t = x.back ?? x.kept ?? x.day; return t <= i.today && t > a ? t : a; }, end);
  const sBack = series(events.filter((e) => e.comesBack), from, end);
  const curve = returnCurve(i.ships, asOf); const out = new Map<string, number[]>();
  for (const x of i.ships) {
    if (x.day > asOf || (x.back && x.back <= asOf) || (x.kept && x.kept <= asOf)) continue;
    const age = dayDiff(x.day, asOf); if (age >= curve.length) continue;
    const k = to(x.sku); let r = out.get(k); if (!r) out.set(k, (r = Array(curve.length).fill(0))); r[age]++;
  }
  const channels = (['vendoor', 'amazon', 'noon', 'store'] as const).map((ch) => { const e = events.filter((x) => (x.ch ?? 'vendoor') === ch); return { ch, rate: rateAt(series(e, from, end, () => '*').get('*') ?? [], n), last: e.reduce((a, x) => (x.day > a ? x.day : a), '') }; }).filter((x) => x.last);
  const fold = (o: Record<string, number>) => { const r: Record<string, number> = {}; for (const [k, v] of Object.entries(o)) r[to(k)] = (r[to(k)] ?? 0) + v; return r; };
  const open = fold(i.open); const owed = fold(i.owed); const sent = fold(i.sent ?? {});
  return {
    today: i.today, end, stale: dayDiff(end, i.today), historyDays: dayDiff(first, end) + 1, curve, events, channels,
    test: backtest(events, end, (k) => known.get(k)?.model ?? k),
    items: i.skus.filter((k) => !f.has(k.id)).map((k) => ({ sku: k, ready: qty(i.balances, k.id, 'READY'), open: open[k.id] ?? 0, owed: Math.max(owed[k.id] ?? 0, sent[k.id] ?? 0), sent: sent[k.id] ?? 0, rate: rateAt(s.get(k.id) ?? [], s.has(k.id) ? n : 0), rateBack: rateAt(sBack.get(k.id) ?? [], sBack.has(k.id) ? n : 0), out: out.get(k.id) ?? [] })),
  };
}

/** The same history with the open production orders left out: only what the factory already sent is still expected from it. */
export const withoutOrders = (b: Base): Base => ({ ...b, items: b.items.map((x) => (x.owed === x.sent ? x : { ...x, owed: x.sent })) });

type Item = Base['items'][number];
/** pieces of an item expected back within 1…HORIZON days: from what is out now, and from what will leave */
function backPath(it: Item, curve: number[], rate: number): number[] {
  const last = curve.length - 1; const g = (a: number) => curve[Math.min(last, a)]; const r = [0]; let future = 0;
  const share = it.rate > 0 ? rate * it.rateBack / it.rate : 0;
  for (let h = 1; h <= HORIZON; h++) {
    let t = 0;
    for (let a = 0; a < it.out.length; a++) if (it.out[a]) t += it.out[a] * (g(a + h) - g(a)) / Math.max(1e-9, 1 - g(a));
    future += share * g(h - 1);
    r.push(t + future);
  }
  return r;
}
/** on the shelf or on its way now, after open orders; and the rest of what the factory owes, which comes later */
const posOf = (it: Item) => ({ pos: it.ready - it.open + it.sent, later: it.owed - it.sent });
const leadOf = (s: Settings) => Math.min(30, Math.max(0, Math.round(s.lead)));
const rateFor = (it: Item, s: Settings) => Math.max(0, it.rate * (1 + s.growth / 100) * (1 + (s.models?.[it.sku.model] ?? 0) / 100));

/** The two parts of an item's amount for an order that comes after `lead` days and lasts `days` more: what is needed (with the range's
 * high side) and what is expected back by then. need − back − (ready − open) − owed, rounded up, is the `qty` that `plan` gives. */
export function amountTerms(b: Base, sku: string, lead: number, days: number): { need: number; back: number } {
  const it = b.items.find((x) => x.sku.id === sku); if (!it) return { need: 0, back: 0 };
  const n = Math.min(HORIZON, lead + days); return { need: it.rate * b.test.bands[bucket(it.rate)].hi * (lead + days), back: backPath(it, b.curve, it.rate)[n] };
}

/** The day-by-day view of one item without a new order: expected, and the range's two sides. */
export function projection(b: Base, sku: string, s: Settings, days = 45) {
  const it = b.items.find((x) => x.sku.id === sku); if (!it) return [];
  const rate = rateFor(it, s); const band = b.test.bands[bucket(rate)]; const back = backPath(it, b.curve, rate); const { pos, later } = posOf(it); const lead = leadOf(s);
  return Array.from({ length: Math.min(days, HORIZON) + 1 }, (_, h) => { const at = (r: number) => Math.max(0, Math.round(pos + (h > lead ? later : 0) - r * h + back[h])); return { day: addDays(b.today, h), mid: at(rate), low: at(rate * band.hi), high: at(rate * band.lo) }; });
}

export interface Plan { rows: PlanRow[]; /** pieces to order in all */ total: number; /** with a limit: the days the order lasts instead of `target` */ lasts: number; /** pieces wanted without the limit */ wanted: number }

export function plan(b: Base, s: Settings): Plan {
  const lead = leadOf(s); const target = Math.min(HORIZON - lead, Math.max(1, Math.round(s.target)));
  const calc = b.items.map((it) => {
    const rate = rateFor(it, s); const band = b.test.bands[bucket(rate)]; const back = backPath(it, b.curve, rate); const { pos, later } = posOf(it);
    const first = (r: number) => { if (rate <= 0) return null; for (let h = 0; h <= HORIZON; h++) if (pos + (h > lead ? later : 0) - r * h + back[h] < 0) return h; return null; };
    const out = first(rate); const outEarly = first(rate * band.hi);
    const surplus = Math.max(0, Math.floor(Math.min(it.ready, pos + back[HORIZON] - rate * band.hi * HORIZON)));
    const wants = (days: number) => Math.max(0, Math.ceil(rate * band.hi * (lead + days) - back[Math.min(HORIZON, lead + days)] - pos - later - 1e-9));
    const state: PlanState = it.ready < 0 ? 'check' : rate <= 0 ? (pos + later < 0 ? 'order' : it.ready > 0 ? 'idle' : 'ok') : out !== null && out <= lead ? 'late' : outEarly !== null && outEarly <= lead + 1 && wants(target) > 0 ? 'order' : surplus > 0 ? 'over' : 'ok';
    const need = (days: number) => (state === 'late' || state === 'order' ? wants(days) : 0);
    return { it, rate, band, back, pos, out, outEarly, surplus, state, need };
  });
  const totalFor = (t: number) => calc.reduce((a, c) => a + c.need(t), 0);
  const wanted = totalFor(target); let lasts = target;
  if (s.cap > 0) while (lasts > 0 && totalFor(lasts) > s.cap) lasts--;   // a limit shortens what every item gets alike, so none is left empty
  let left = s.cap > 0 ? s.cap : Infinity;
  const rows = calc.map((c): PlanRow => ({
    sku: c.it.sku.id, model: c.it.sku.model, state: c.state, ready: c.it.ready, open: c.it.open, owed: c.it.owed, rate: c.rate, band: c.band,
    back: Math.round(c.back[lead + target]), out: c.out, outEarly: c.outEarly, qty: c.need(lasts), missing: c.state === 'late' ? Math.max(0, Math.round(c.rate * lead - c.back[lead] - c.pos)) : 0, surplus: c.state === 'over' || c.state === 'idle' ? (c.state === 'idle' ? c.it.ready : c.surplus) : 0,
  })).sort((x, y) => y.missing - x.missing || y.qty - x.qty || y.rate - x.rate || x.sku.localeCompare(y.sku));
  if (left !== Infinity) for (const r of rows) { r.qty = Math.min(r.qty, left); left -= r.qty; }
  return { rows, total: rows.reduce((a, r) => a + r.qty, 0), lasts, wanted };
}

/** The levels rule (the same amount for every item) beside the planner's. */
export function compareOf(all: MfgLine[], rows: PlanRow[]) {
  const by = new Map(rows.map((r) => [r.sku, r])); const levels = all.filter((l) => by.get(l.sku)?.state !== 'check');   // items to count first are in neither
  const cur = new Map(levels.map((l) => [l.sku, l.qty])); let slow = 0, slowItems = 0;
  for (const l of levels) { const r = by.get(l.sku); if (r && r.state !== 'check' && (r.rate <= 0 || (r.ready - r.open + r.owed + l.qty) / r.rate > 60)) { slow += l.qty; slowItems++; } }
  const diff = rows.filter((r) => r.state !== 'check').map((r) => ({ r, cur: cur.get(r.sku) ?? 0 })).filter((x) => x.cur !== x.r.qty).sort((a, b) => Math.abs(b.cur - b.r.qty) - Math.abs(a.cur - a.r.qty));
  return { total: levels.reduce((a, l) => a + l.qty, 0), items: levels.length, slow, slowItems, under: diff.reduce((a, x) => a + Math.max(0, x.r.qty - x.cur), 0), cur, diff };
}

export interface Shift { key: string; now: number; before: number; diff: number; /** % against a usual week (null: it sold nothing before) */ pct: number | null; /** outside the usual swing */ real: boolean }
/** The last 7 days against a usual week (the 3 weeks before), by any grouping. `real` when it moved more than the forecast usually misses. */
export function shifts(b: Base, key: (sku: string) => string): Shift[] {
  const cur = addDays(b.end, -6); const from = addDays(b.end, -27); if (b.historyDays < 28) return [];
  const m = new Map<string, { now: number; before: number }>();
  for (const e of b.events) { if (e.day < from || e.day > b.end) continue; const k = key(e.sku); let r = m.get(k); if (!r) m.set(k, (r = { now: 0, before: 0 })); if (e.day >= cur) r.now += e.qty; else r.before += e.qty / 3; }
  const usual = Math.max(0.15, b.test.model);
  return [...m].map(([k, r]) => { const diff = r.now - r.before; return { key: k, now: r.now, before: Math.round(r.before), diff: Math.round(diff) || 0, pct: r.before >= 1 ? Math.round((diff / r.before) * 100) : null, real: Math.abs(diff) >= 20 && Math.abs(diff) > r.before * usual * 1.5 }; }).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
}

/**
 * The history the planner reads: what every channel asked, and what left and came back. A return's day is its document's day:
 * the mark on the order may carry the day it was typed in. Archived pickups count only when «بداية جديدة» archived them (real
 * past sales); the others were archived because they should not count.
 */
export function plannerHistory(s: Pick<Snapshot, 'orders' | 'pickups' | 'archivedPickups' | 'docs' | 'moves'>, market: { sku: string; date: string; qty: number; state: string; ch?: 'AMAZON' | 'NOON' }[] = []): { events: DemandEvent[]; ships: ShipEvent[] } {
  const events: DemandEvent[] = []; const ships: ShipEvent[] = []; const seen = new Set<string>();
  const docDay = new Map(s.docs.filter((x) => x.status !== 'reversed').map((x) => [x.no, x.date]));
  // an order archived by «بداية جديدة» is not marked when it comes back later: the return document names it
  const backOn = new Map<string, string>();
  for (const x of s.docs) if (x.type === 'RTN' && x.status !== 'reversed' && Array.isArray(x.hdr?.refs)) for (const ref of x.hdr.refs as unknown[]) if (!backOn.has(String(ref))) backOn.set(String(ref), x.date);
  const marks = returnMarksOf(s.docs);
  const add = (o: Order, day: string | undefined) => {
    if (seen.has(o.ref)) return; seen.add(o.ref);
    if (o.status !== 'cancelled' && day) for (const sku of o.lines) events.push({ sku, day, qty: 1, comesBack: true, ch: 'vendoor' });
    if (o.status !== 'shipped' || !o.shippedAt) return;
    const left = cairoDay(o.shippedAt); const back = o.returned ? docDay.get(o.returned.doc) ?? cairoDay(o.returned.at) : backOn.get(o.ref) ?? null;
    const kept = back ? keptOf(o.lines, marks.get(o.ref)) : {};
    if (left) for (const sku of o.lines) { if (kept[sku]) { kept[sku]--; ships.push({ sku, day: left, back: null, kept: back! }); } else ships.push({ sku, day: left, back }); }
  };
  const day = new Map(s.pickups.map((p) => [p.id, p.date]));
  for (const o of s.orders) add(o, day.get(o.pickupId));
  for (const a of s.archivedPickups ?? []) if (a.fresh) for (const o of a.orders) add(o, a.pickup.date);
  for (const p of storePieces(s)) events.push({ sku: p.sku, day: p.date, qty: p.qty, ch: 'store' });
  for (const p of market) if (p.state !== 'cancel') events.push({ sku: p.sku, day: p.date, qty: p.qty, ch: p.ch === 'NOON' ? 'noon' : 'amazon' });
  return { events, ships };
}
