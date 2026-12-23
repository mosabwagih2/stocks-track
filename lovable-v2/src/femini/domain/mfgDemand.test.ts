import { describe, expect, it } from 'vitest';
import { cleanSet, demandExplain, demandOrder, nextSet } from './mfgDemand';
import { plan, plannerBase, type DemandEvent, type PlannerInput, type SaleChannel } from './planner';
import { addDays } from './dates';
import type { Sku } from './types';

const T = '2026-12-24';
const sku = (id: string): Sku => ({ id, model: id.split('-')[0], color: 'BLK', size: 'L', minAlert: 0 });
const bal = (n: Record<string, number>) => Object.fromEntries(Object.entries(n).map(([k, v]) => [k, { READY: v }])) as never;
/** `n` pieces of an item every day for 60 days, from one channel */
const daily = (id: string, n: number, ch: SaleChannel = 'vendoor'): DemandEvent[] => Array.from({ length: 60 }, (_, i) => ({ sku: id, day: addDays(T, -i), qty: n, ch, comesBack: ch === 'vendoor' }));
/** three steady items with plenty of stock: enough history for the forecast to know it is never off, so no safety margin blurs the sums */
const STEADY = ['Z-1', 'Z-2', 'Z-3'];
const base = (o: Partial<PlannerInput> & { ready: Record<string, number>; events: DemandEvent[] }, steady = true) => { const more = steady ? STEADY : []; return plannerBase({ ships: [], open: {}, owed: {}, today: T, ...o, skus: [...Object.keys(o.ready), ...more].map(sku), balances: bal({ ...o.ready, ...Object.fromEntries(more.map((k) => [k, 9999])) }), events: [...o.events, ...more.flatMap((k) => daily(k, 5))] })!; };
const set = { lead: 3, target: 7, cap: 0 };

describe('the production order by demand', () => {
  it('asks for what sells, not for what is merely low: 5 left of an item nobody asks for is not made', () => {
    const o = demandOrder(base({ ready: { 'FAST-1': 20, 'SLOW-1': 5, 'FULL-1': 500 }, events: [...daily('FAST-1', 10), ...daily('FULL-1', 10)] }), set);
    expect(o.lines.map((l) => [l.sku, l.urgent])).toEqual([['FAST-1', true]]);   // 20 at 10 a day is gone before day 3
  });
  it('counts Vendoor, Amazon, noon and the shop', () => {
    const events = [...daily('A-1', 4), ...daily('A-1', 3, 'amazon'), ...daily('A-1', 2, 'noon'), ...daily('A-1', 1, 'store')];
    const o = demandOrder(base({ ready: { 'A-1': 0 }, events }), set);
    expect(o.dm.rates).toEqual({ vendoor: 19, amazon: 3, noon: 2, store: 1 }); expect(o.lines[0].rate).toBe(10);
    const without = demandOrder(base({ ready: { 'A-1': 0 }, events: events.filter((e) => e.ch !== 'store') }), set);
    expect(o.lines[0].qty - without.lines[0].qty).toBe(10);   // the shop's 1 a day × 10 days
  });
  it('more days, a bigger order; what the factory still owes and the open orders count', () => {
    const q = (o: Partial<PlannerInput>, s = set) => demandOrder(base({ ready: { 'A-1': 10 }, events: daily('A-1', 10), ...o }), s).lines[0]?.qty ?? 0;
    expect(q({})).toBe(90); expect(q({}, { ...set, target: 14 })).toBe(160); expect(q({}, { ...set, lead: 5 })).toBe(110);
    expect(q({ open: { 'A-1': 6 } })).toBe(96); expect(q({ owed: { 'A-1': 90 } })).toBe(0);   // the same shortage is never asked twice
  });
  it('the limit is never passed, the days shrink for every item alike', () => {
    const b = base({ ready: { 'A-1': 0, 'B-1': 0 }, events: [...daily('A-1', 10), ...daily('B-1', 20)] });
    const o = demandOrder(b, { ...set, cap: 200 }); expect(o.dm).toMatchObject({ wanted: 300, lasts: 3 }); expect(o.lines.map((l) => l.qty)).toEqual([120, 60]);
    const tiny = demandOrder(b, { ...set, cap: 50 }); expect(tiny.lines.reduce((a, l) => a + l.qty, 0)).toBe(50); expect(demandExplain(tiny.lines[0], tiny.dm).join()).toContain('اتقصت لـ 50');
  });
  it('the amounts are the planner’s, and every line adds up from the numbers it kept', () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const ids = Array.from({ length: 80 }, (_, i) => `M${i % 9}-${i}`); const events: DemandEvent[] = []; const ships: PlannerInput['ships'] = [];
    const n = (f: (i: number) => number) => Object.fromEntries(ids.map((id, i) => [id, f(i)]));
    for (const id of ids) { const m = rnd(12); for (let i = 0; i < 60; i++) { const day = addDays(T, -i); const qty = rnd(m + 1); if (qty) events.push({ sku: id, day, qty, comesBack: true }); for (let k = 0; k < qty; k++) ships.push({ sku: id, day, back: rnd(4) === 0 && i > 8 ? addDays(day, 5 + rnd(4)) : null }); } }
    const b = base({ ready: n(() => rnd(60)), open: n(() => rnd(9)), owed: n(() => rnd(3) * 10), events, ships }, false);
    for (const s of [set, { lead: 1, target: 7, cap: 0 }, { lead: 10, target: 20, cap: 0 }, { ...set, cap: 700 }]) {
      const o = demandOrder(b, s); const p = plan(b, { ...s, growth: 0 }); expect(o.lines.length).toBeGreaterThan(5);
      expect(Object.fromEntries(o.lines.map((l) => [l.sku, l.qty]))).toEqual(Object.fromEntries(p.rows.filter((r) => r.qty > 0).map((r) => [r.sku, r.qty])));
      const cut = o.lines.filter((l) => l.need! - l.back! - l.ready + l.open - l.owed !== l.qty); expect(cut.length).toBeLessThanOrEqual(o.dm.lasts ? 0 : 1);
      for (const l of o.lines) expect([l.need, l.back, l.qty].every(Number.isInteger)).toBe(true);
      expect(o.lines.some((l) => l.back! > 0)).toBe(true);
    }
  });
  it('an item below zero is counted first, not made', () => {
    const o = demandOrder(base({ ready: { 'A-1': -3 }, events: daily('A-1', 5) }), set); expect(o.lines).toEqual([]); expect(o.check).toEqual(['A-1']);
  });
  it('explains a line in words', () => {
    const o = demandOrder(base({ ready: { 'A-1': 10 }, open: { 'A-1': 6 }, events: daily('A-1', 10) }), set);
    expect(demandExplain(o.lines[0], o.dm)).toEqual(['بيتسحب 10 في اليوم × 10 يوم (3 تصنيع + 7 بعد الاستلام) = 100', 'ناقص الجاهز 10، بعد ما نشيل منه 6 على أوردرات', 'الكمية = 100 − 10 + 6 = 96', 'مستعجل: هيخلص قبل ما المصنع يسلّم']);
  });
  it('the numbers go on from the last order by demand; the first starts from the settings', () => {
    const old = { day: '2026-12-23' }; const dm = { lead: 1, target: 9, cap: 500, lasts: 9, wanted: 1, rates: {} };
    expect(nextSet([old], { cover: 3, target: 7 })).toEqual(set); expect(nextSet([{ day: '2026-12-24', dm }, old, { day: '2026-12-25', dm: { ...dm, cap: 0 } }], { cover: 3, target: 7 })).toEqual({ lead: 1, target: 9, cap: 0 });
    expect(cleanSet({ lead: 0, target: 99, cap: -1 })).toEqual({ lead: 1, target: 30, cap: 0 });
  });
});
