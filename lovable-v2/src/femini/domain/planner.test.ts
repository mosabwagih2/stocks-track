import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { backtest, plan, plannerBase, plannerHistory, projection, returnCurve, shifts, withoutOrders, type DemandEvent, type PlannerInput, type Settings, type ShipEvent } from './planner';
import type { Order, Snapshot } from './types';
import { recordedPieces, type MkLine, type MkPost } from './market';

const END = '2026-12-10'; const START = addDays(END, -41);
const sku = (id: string) => ({ id, model: id.split('-')[0], color: id.split('-')[1], size: id.split('-')[2], minAlert: 0 });
const daily = (id: string, n: number, days = 42): DemandEvent[] => Array.from({ length: days }, (_, i) => ({ sku: id, day: addDays(END, -i), qty: n }));
const S: Settings = { lead: 7, target: 7, growth: 0, cap: 0 };
const input = (o: Partial<PlannerInput> & Pick<PlannerInput, 'balances' | 'events'>): PlannerInput => ({ skus: ['A-R-M', 'B-R-M', 'C-R-M', 'D-R-M'].map(sku), ships: [], open: {}, owed: {}, today: END, ...o });
const row = (i: PlannerInput, id: string, s = S) => plan(plannerBase(i)!, s).rows.find((r) => r.sku === id)!;

describe('planner', () => {
  it('orders by how fast an item sells, not the same amount for all', () => {
    const i = input({ balances: { 'A-R-M': { READY: 30 }, 'B-R-M': { READY: 30 } }, events: [...daily('A-R-M', 10), ...daily('B-R-M', 1).filter((_, k) => k % 7 === 0)] });
    const a = row(i, 'A-R-M'); const b = row(i, 'B-R-M');
    expect(a.rate).toBeCloseTo(10); expect(a.state).toBe('late'); expect(a.out).toBe(4); expect(a.missing).toBe(40);   // 7 days × 10 − 30
    expect(a.qty).toBeGreaterThanOrEqual(110);   // 14 days × 10 − 30, on the high side of the range
    expect(b.qty).toBe(0);
  });

  it('takes off open orders and adds what the factory owes', () => {
    const i = input({ balances: { 'A-R-M': { READY: 200 } }, events: daily('A-R-M', 10) });
    const base = row(i, 'A-R-M'); expect(base.state).toBe('ok');
    expect(row({ ...i, open: { 'A-R-M': 150 } }, 'A-R-M').state).toBe('late');
    expect(row({ ...i, open: { 'A-R-M': 150 }, sent: { 'A-R-M': 150 } }, 'A-R-M').out).toBe(base.out);   // on its way: counts now
  });

  it('what the factory owes lowers the order but never hides an item that runs out before it comes', () => {
    const i = input({ balances: { 'A-R-M': { READY: 30 } }, events: daily('A-R-M', 10) }); const none = row(i, 'A-R-M');
    const some = row({ ...i, owed: { 'A-R-M': 50 } }, 'A-R-M'); expect(some).toMatchObject({ state: 'late', out: none.out, missing: none.missing, qty: none.qty - 50 });
    expect(row({ ...i, owed: { 'A-R-M': 5000 } }, 'A-R-M')).toMatchObject({ state: 'late', missing: 40, qty: 0 });
    // the open orders left out: as if never asked for; what is already on its way still counts
    const free = plan(withoutOrders(plannerBase({ ...i, owed: { 'A-R-M': 5000 } })!), S).rows.find((r) => r.sku === 'A-R-M')!; expect(free).toEqual(none);
    const way = { ...i, sent: { 'A-R-M': 50 } }; expect(plan(withoutOrders(plannerBase({ ...way, owed: { 'A-R-M': 5000 } })!), S)).toEqual(plan(plannerBase(way)!, S));
    const p = projection(plannerBase({ ...i, owed: { 'A-R-M': 100 } })!, 'A-R-M', S, 14); expect([p[5].mid, p[7].mid, p[8].mid]).toEqual([0, 0, 50]);
    expect(row({ ...i, owed: { 'A-R-M': 50 }, sent: { 'A-R-M': 50 } }, 'A-R-M').missing).toBe(0);   // never both
    expect(row({ ...i, balances: { 'A-R-M': { READY: 500 } }, events: daily('A-R-M', 1), owed: { 'A-R-M': 900 } }, 'A-R-M').surplus).toBeLessThanOrEqual(440);
  });

  it('a balance below zero is counted first, never planned on', () => {
    const r = row(input({ balances: { 'A-R-M': { READY: -5 } }, events: daily('A-R-M', 3) }), 'A-R-M');
    expect(r.state).toBe('check'); expect(r.qty).toBe(0);
  });

  it('says what is over 60 days and what nobody asks for', () => {
    const i = input({ balances: { 'A-R-M': { READY: 500 }, 'C-R-M': { READY: 40 } }, events: daily('A-R-M', 1) });
    const a = row(i, 'A-R-M'); expect(a.state).toBe('over'); expect(a.surplus).toBeGreaterThan(300); expect(a.surplus).toBeLessThanOrEqual(440);
    const c = row(i, 'C-R-M'); expect(c.state).toBe('idle'); expect(c.surplus).toBe(40);
  });

  it('counts returns by age: a recent shipment does not pull the rate down', () => {
    // every day 100 pieces leave, 20 of them come back 10 days later
    const ships: ShipEvent[] = []; for (let d = 0; d < 40; d++) for (let k = 0; k < 100; k++) { const day = addDays(END, -d); ships.push({ sku: 'A-R-M', day, back: k < 20 && d >= 10 ? addDays(day, 10) : null }); }
    const g = returnCurve(ships, END); expect(g[9]).toBe(0); expect(g[10]).toBeCloseTo(0.2, 2); expect(g[30]).toBeCloseTo(0.2, 2);
    const i = input({ balances: { 'A-R-M': { READY: 300 } }, events: daily('A-R-M', 100).map((e) => ({ ...e, comesBack: true })) });
    const without = row(i, 'A-R-M'); const withBack = row({ ...i, ships }, 'A-R-M');
    expect(withBack.back).toBeGreaterThan(250); expect(withBack.qty).toBeCloseTo(without.qty - withBack.back, -1);   // 20 a day × 14 days
    // demand of a channel whose returns are not measured brings none back from what will leave
    expect(row({ ...i, ships, events: daily('A-R-M', 100) }, 'A-R-M').back).toBeLessThan(withBack.back);
  });

  it('a limit shortens every item alike and is never passed', () => {
    const i = input({ balances: { 'A-R-M': { READY: 0 }, 'B-R-M': { READY: 0 } }, events: [...daily('A-R-M', 10), ...daily('B-R-M', 10)] });
    const p = plan(plannerBase(i)!, { ...S, cap: 200 }); const q = (id: string) => p.rows.find((r) => r.sku === id)!.qty;
    expect(p.total).toBeLessThanOrEqual(200); expect(p.wanted).toBeGreaterThan(200); expect(p.lasts).toBeLessThan(7); expect(q('A-R-M')).toBe(q('B-R-M'));
    expect(plan(plannerBase(i)!, { ...S, cap: 15 }).total).toBe(15);
  });

  it('a scenario moves the demand, for the whole stock or one model', () => {
    const i = input({ balances: {}, events: [...daily('A-R-M', 10), ...daily('B-R-M', 10)] }); const b = plannerBase(i)!; const q = (s: Settings, id: string) => plan(b, s).rows.find((r) => r.sku === id)!.rate;
    expect(q({ ...S, growth: 50 }, 'A-R-M')).toBeCloseTo(15); expect(q({ ...S, models: { A: 100 } }, 'A-R-M')).toBeCloseTo(20); expect(q({ ...S, models: { A: 100 } }, 'B-R-M')).toBeCloseTo(10);
  });

  it('tests itself on past weeks: a steady item is right, and the range never narrows under 1', () => {
    const t = backtest(daily('A-R-M', 10), END, (s) => s[0]); expect(t.weeks).toBe(4); expect(t.item).toBeCloseTo(0); for (const b of t.bands) expect(b.hi).toBeGreaterThanOrEqual(1);
  });

  it('the window ends on the last day with demand, and says how old it is', () => {
    const b = plannerBase(input({ balances: { 'A-R-M': { READY: 100 } }, events: daily('A-R-M', 10), today: addDays(END, 13) }))!;
    expect(b.end).toBe(END); expect(b.stale).toBe(13); expect(b.items[0].rate).toBeCloseTo(10);
    const p = projection(b, 'A-R-M', S, 20); expect(p[0].mid).toBe(100); expect(p[5].mid).toBe(50); expect(p[15].mid).toBe(0);
    expect(plannerBase(input({ balances: {}, events: [] }))).toBeNull();
  });

  it('counts Amazon and noon once, and says what each channel asks', () => {
    const post = (item: string, x = {}) => ({ id: `AMAZON|${item}`, ch: 'AMAZON', order: 'o', item, code: 'c', date: END, qty: 1, pieces: [{ sku: 'A-R-M', qty: 2 }], doc: '', at: '', ...x }) as MkPost;
    const got = recordedPieces([post('1'), post('2'), post('1', { ch: 'NOON' })], [{ ch: 'AMAZON', item: '1' } as MkLine]); expect(got.map((p) => [p.ch, p.qty])).toEqual([['AMAZON', 2], ['NOON', 2]]);
    const b = plannerBase(input({ balances: {}, events: [...daily('A-R-M', 10), ...daily('A-R-M', 4).map((e) => ({ ...e, ch: 'amazon' as const }))] }))!;
    expect(b.channels.map((x) => [x.ch, Math.round(x.rate)])).toEqual([['vendoor', 10], ['amazon', 4]]); expect(b.items[0].rate).toBeCloseTo(14);
    // a small channel's older orders do not stretch the history
    const old = plannerBase(input({ balances: {}, events: [...daily('A-R-M', 10), { sku: 'A-R-M', day: addDays(START, -30), qty: 1, ch: 'amazon' }] }))!; expect(old.historyDays).toBe(42); expect(old.test.item).toBeCloseTo(0);
  });

  it('says what changed only when it is more than the usual swing', () => {
    const ev = [...daily('A-R-M', 10), ...daily('B-R-M', 10).map((e, i) => (i < 7 ? { ...e, qty: 20 } : e))];
    const r = shifts(plannerBase(input({ balances: {}, events: ev }))!, (s) => s[0]);
    expect(r[0]).toMatchObject({ key: 'B', now: 140, before: 70, pct: 100, real: true }); expect(r[1]).toMatchObject({ key: 'A', diff: 0, real: false });
  });

  it('a return is dated by its document, a cancelled order is not demand, an archive counts only after «بداية جديدة»', () => {
    const o = (ref: string, x: Partial<Order>): Order => ({ ref, waybill: '', type: 'new', gov: '', total: 0, lines: ['A-R-M'], unmapped: [], pickupId: 'p', status: 'open', ...x });
    const s = { orders: [o('1', { status: 'shipped', shippedAt: `${START}T10:00:00Z`, returned: { doc: 'RTN-1', at: `${END}T10:00:00Z` } }), o('2', { status: 'cancelled' })], pickups: [{ id: 'p', date: START }], moves: [],
      docs: [{ no: 'RTN-1', type: 'RTN', date: addDays(START, 12), status: 'done' }], archivedPickups: [{ pickup: { id: 'q', date: START }, orders: [o('3', {})], fresh: 'x' }, { pickup: { id: 'r', date: START }, orders: [o('4', {})] }] } as unknown as Snapshot;
    const h = plannerHistory(s, [{ sku: 'A-R-M', date: END, qty: 2, state: 'shipped' }, { sku: 'A-R-M', date: END, qty: 9, state: 'cancel' }]);
    expect(h.ships).toEqual([{ sku: 'A-R-M', day: START, back: addDays(START, 12) }]);
    // archived, then came back: only the return document knows
    const old = { ...s, orders: [], docs: [{ no: 'RTN-9', type: 'RTN', date: addDays(START, 20), status: 'done', hdr: { refs: ['3'] } }], archivedPickups: [{ pickup: { id: 'q', date: START }, orders: [o('3', { status: 'shipped', shippedAt: `${START}T10:00:00Z` })], fresh: 'x' }] } as unknown as Snapshot;
    expect(plannerHistory(old).ships[0].back).toBe(addDays(START, 20)); expect(h.events.map((e) => e.qty)).toEqual([1, 1, 2]);
  });
  it('a partial delivery: only what came back counts as returned; what the customer kept is sold and is not waited for', () => {
    const o: Order = { ref: '1', waybill: '', type: 'new', gov: '', total: 0, lines: ['A-R-M', 'A-R-M', 'A-R-L'], unmapped: [], pickupId: 'p', status: 'shipped', shippedAt: `${START}T10:00:00Z`, returned: { doc: 'RTN-1', at: `${START}T10:00:00Z` } }; const day = addDays(START, 12);
    const s = { orders: [o], pickups: [{ id: 'p', date: START }], moves: [], archivedPickups: [], docs: [{ no: 'RTN-1', type: 'RTN', date: day, status: 'done', hdr: { refs: ['1'], marks: { 1: { 'A-R-M': { p: 1 } } } } }] } as unknown as Snapshot;
    expect(plannerHistory(s).ships).toEqual([{ sku: 'A-R-M', day: START, back: null, kept: day }, { sku: 'A-R-M', day: START, back: day }, { sku: 'A-R-L', day: START, back: day }]);
    // 80 pieces, half back on day 10 and half kept on day 10: half ever comes back, even though only 15 days have passed
    const ships: ShipEvent[] = Array.from({ length: 80 }, (_, i) => ({ sku: 'A-R-M', day: START, back: i % 2 ? addDays(START, 10) : null, ...(i % 2 ? {} : { kept: addDays(START, 10) }) }));
    const g = returnCurve(ships, addDays(START, 15)); expect(g[9]).toBe(0); expect(g[10]).toBeCloseTo(0.5, 5); expect(g[45]).toBeCloseTo(0.5, 5);
  });
});
