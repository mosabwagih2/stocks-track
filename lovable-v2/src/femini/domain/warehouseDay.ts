import type { Order, Snapshot } from './types';
import { cairoDay, dayDiff } from './dates';
import type { Settlement } from './settle';
import { costOf } from './shop';
import { keptOf, returnMarksOf } from './ops';

/**
 * «تقفيل يوم المخزن»: every order counted on the day it LEFT the warehouse (the scan day), whatever day its money
 * came on. A day is closed when every order that left on it is collected or came back. Pure.
 *
 * Per order, the settlement rows of the same waybill are added up (a correction row adds to its order):
 *  - collected: it has a collect row (delivered and paid). Money: only التوريد (Fémini's share, «supply»).
 *  - returned: a return / partial row and no collect row, or a customer-return document (RTN) in the warehouse.
 *  - pending: neither yet.
 * A partial delivery (the customer kept some pieces, `p` in the return's marks) is still one order in its state, but its pieces
 * are split: what came back is «returned», what the customer kept is «collected». The money is not split: it stays with the order.
 *
 * A day CLOSES when none of its orders is pending; it closed on the last day anything on it was collected or came back
 * (`closedOn`). A day still open after LATE_WARN days is late, after LATE_CRIT days very late (`lateLevel`).
 */
export const LATE_WARN = 7;
export const LATE_CRIT = 10;
/** 0 fine, 1 late (7+ days open), 2 very late (10+) */
export const lateLevel = (age: number): 0 | 1 | 2 => (age >= LATE_CRIT ? 2 : age >= LATE_WARN ? 1 : 0);
export type WhState = 'collected' | 'returned' | 'pending';
export interface WhOrder { ref: string; /** the day it left the warehouse */ day: string; waybill: string; pieces: number; /** a partial delivery: how many of the pieces came back (the rest stayed with the customer) */ cameBack?: number; /** money: the order's total on the pickup sheet; while pending, its pieces × سعر التوريد */ value: number; state: WhState; /** التوريد */ due: number; stl: string[]; on: string; /** the day it closed (collected / came back), '' while pending */ closedOn: string }
export interface WhDay {
  day: string; orders: number; pieces: number;
  collected: number; returned: number; pending: number;
  /** pieces in each state */
  collectedPieces: number; returnedPieces: number; pendingPieces: number;
  /** money in each state and all together: the orders' totals on the pickup sheet, but pending = pieces × سعر التوريد */
  value: number; collectedValue: number; returnedValue: number; pendingValue: number;
  /** the last day anything on this day was collected or came back, once nothing is pending; '' while open */
  closedOn: string;
  /** التوريد of the collected orders */
  due: number;
  /** which settlement days paid this day's orders, and how many each */
  paidOn: { date: string; n: number }[];
  list: WhOrder[];
}

function orderMoney(settles: Settlement[]) {
  const by = new Map<string, { collect: boolean; ret: boolean; due: number; stl: Set<string>; on: string; retOn: string }>();
  for (const s of [...settles].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    for (const r of s.rows) {
      const e = by.get(r.ref) ?? { collect: false, ret: false, due: 0, stl: new Set<string>(), on: '', retOn: '' };
      if (r.type === 'collect') { e.collect = true; if (!e.on) e.on = r.date || s.date; }
      if (r.type === 'return' || r.type === 'partial') { e.ret = true; if (!e.retOn) e.retOn = r.date || s.date; }
      if (r.type === 'collect' || r.type === 'adjust') e.due += r.supply || 0;
      e.stl.add(s.id); by.set(r.ref, e);
    }
  }
  return by;
}

export function warehouseDays(s: Pick<Snapshot, 'orders' | 'settles'> & Partial<Pick<Snapshot, 'skus' | 'archivedSkus' | 'costs' | 'docs'>>, from: string, to: string): WhDay[] {
  const money = orderMoney(s.settles ?? []);
  // pieces still out are worth their سعر التوريد (not the order's selling total)
  const price = s.skus ? costOf({ skus: s.skus, archivedSkus: s.archivedSkus ?? [], costs: s.costs ?? {} }) : () => 0;
  const marks = returnMarksOf(s.docs ?? []);
  const days = new Map<string, WhDay>();
  for (const o of s.orders as Order[]) {
    if (!o.shippedAt || (o.status !== 'shipped' && !o.returned)) continue;   // left the warehouse (a later cancel keeps it out)
    if (o.status === 'cancelled') continue;
    const day = cairoDay(o.shippedAt); if (day < from || day > to) continue;
    const m = money.get(o.ref);
    const state: WhState = m?.collect ? 'collected' : m?.ret || o.returned ? 'returned' : 'pending';
    const closedOn = state === 'collected' ? m!.on : state === 'returned' ? (m?.retOn || (o.returned?.at ? cairoDay(o.returned.at) : '')) : '';
    const w: WhOrder = { ref: o.ref, day, closedOn, waybill: o.waybill, pieces: o.lines.length, value: state === 'pending' ? o.lines.reduce((a, sku) => a + price(sku), 0) : Number(o.total) || 0, state, due: m?.due ?? 0, stl: m ? [...m.stl] : [], on: m?.on ?? '' };
    const kept = o.returned ? Object.values(keptOf(o.lines, marks.get(o.ref))).reduce((a, n) => a + n, 0) : 0;
    if (kept) w.cameBack = w.pieces - kept;
    const d = days.get(day) ?? { day, orders: 0, pieces: 0, collected: 0, returned: 0, pending: 0, collectedPieces: 0, returnedPieces: 0, pendingPieces: 0, value: 0, collectedValue: 0, returnedValue: 0, pendingValue: 0, closedOn: '', due: 0, paidOn: [], list: [] };
    d.orders++; d.pieces += w.pieces; d.value += w.value; d[state]++;
    d[`${state}Value`] += w.value;
    if (kept) { d.collectedPieces += kept; d.returnedPieces += w.cameBack!; } else d[`${state}Pieces`] += w.pieces;
    d.due += w.due; d.list.push(w);
    days.set(day, d);
  }
  for (const d of days.values()) {
    d.closedOn = d.pending ? '' : d.list.reduce((a, w) => (w.closedOn > a ? w.closedOn : a), '') || d.day;
    const on: Record<string, number> = {}; for (const w of d.list) if (w.state === 'collected' && w.on) on[w.on] = (on[w.on] ?? 0) + 1;
    d.paidOn = Object.entries(on).sort((a, b) => a[0].localeCompare(b[0])).map(([date, n]) => ({ date, n }));
    d.list.sort((a, b) => (a.state === b.state ? a.ref.localeCompare(b.ref) : a.state === 'pending' ? -1 : b.state === 'pending' ? 1 : a.state.localeCompare(b.state)));
  }
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
}

/** How late the open days are, over all days: how many are 7+ days old, and how many 10+ (for the dots on the menu). */
type Late = { level: 0 | 1 | 2; late: number; veryLate: number; oldest: number };
// the menu and the analytics page both ask on every snapshot: walked once per snapshot and day
const lateCache = new WeakMap<object, { today: string; r: Late }>();
export function lateDays(s: Pick<Snapshot, 'orders' | 'settles'>, today: string): Late {
  const hit = lateCache.get(s); if (hit && hit.today === today) return hit.r;
  const r = lateDaysOf(s, today); lateCache.set(s, { today, r }); return r;
}
function lateDaysOf(s: Pick<Snapshot, 'orders' | 'settles'>, today: string): Late {
  let late = 0, veryLate = 0, oldest = 0;
  for (const x of warehouseDays(s, '', today)) {
    if (!x.pending) continue;
    const age = dayDiff(x.day, today); oldest = Math.max(oldest, age);
    if (lateLevel(age) >= 1) late++;
    if (lateLevel(age) === 2) veryLate++;
  }
  return { level: veryLate ? 2 : late ? 1 : 0, late, veryLate, oldest };
}
