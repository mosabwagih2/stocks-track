import { describe, expect, it } from 'vitest';
import { mfgId, mfgNumbers, mfgProgress, planMfg, receiptsByDay, type MfgOrder } from './mfg';
import type { Balances, Sku } from './types';

const sku = (id: string, minAlert = 0): Sku => ({ id, model: id.split('-')[0], color: 'BLK', size: 'M', minAlert });
const bal = (x: Record<string, number>): Balances => Object.fromEntries(Object.entries(x).map(([k, n]) => [k, { READY: n }])) as unknown as Balances;
const order = (day: string, lines: [string, number][], status: MfgOrder['status'] = 'new', statusAt?: string): MfgOrder =>
  ({ id: mfgId(day), day, at: day + 'T10:00:00Z', by: 'x', lines: lines.map(([s, q]) => ({ sku: s, qty: q, ready: 0, open: 0, rate: 0, owed: 0 })), cover: 7, target: 14, pickups: [], status, statusAt });
const rcv = (sku: string, date: string, qty: number, back = false) => ({ type: 'RCV', sku, date, qty, from: back ? 'READY' : 'EXT_FACTORY', to: back ? 'EXT_FACTORY' : 'READY' }) as const;

describe('planMfg', () => {
  const base = { cover: 7, target: 14, rateOK: true, owed: {} as Record<string, number> };
  it('makes enough for the target days plus the open orders when what is left lasts fewer than the cover days', () => {
    // 2 a day: cover 14 pieces, target 28. ready 10, open 4 → left 6 < 14 → make 28 - 6 = 22
    expect(planMfg({ ...base, skus: [sku('A-1')], balances: bal({ 'A-1': 10 }), open: { 'A-1': 4 }, rate: { 'A-1': 2 } })).toEqual([{ sku: 'A-1', qty: 22, ready: 10, open: 4, rate: 2, owed: 0 }]);
  });
  it('leaves out items that last long enough, and items nobody asks for', () => {
    expect(planMfg({ ...base, skus: [sku('A-1'), sku('B-1')], balances: bal({ 'A-1': 100 }), open: {}, rate: { 'A-1': 2 } })).toEqual([]);
  });
  it('nets what the factory still owes, so the same shortage is not ordered twice', () => {
    const day1 = planMfg({ ...base, skus: [sku('A-1')], balances: bal({ 'A-1': 0 }), open: {}, rate: { 'A-1': 2 } });
    expect(day1[0].qty).toBe(28);
    const day2 = planMfg({ ...base, skus: [sku('A-1')], balances: bal({ 'A-1': 0 }), open: {}, rate: { 'A-1': 2 }, owed: { 'A-1': 28 } });
    expect(day2).toEqual([]);   // 28 on the way covers it
  });
  it('an item with open orders and no stock is made even with no draw history', () => {
    expect(planMfg({ ...base, rateOK: false, skus: [sku('A-1', 5)], balances: bal({ 'A-1': 1 }), open: { 'A-1': 3 }, rate: {} })).toEqual([{ sku: 'A-1', qty: 7, ready: 1, open: 3, rate: 0, owed: 0 }]);
  });
});

describe('mfgProgress', () => {
  it('gives receipts to the oldest order first, never to an order made after the receipt, and nets reversals', () => {
    const o1 = order('2026-12-10', [['A-1', 10]]); const o2 = order('2026-12-11', [['A-1', 20]]);
    const r = receiptsByDay([rcv('A-1', '2026-12-09', 50), rcv('A-1', '2026-12-11', 15), rcv('A-1', '2026-12-12', 6), rcv('A-1', '2026-12-12', 6, true), rcv('A-1', '2026-12-12', 4)]);
    const p = mfgProgress([o2, o1], r);
    expect(p.got[o1.id]['A-1']).toBe(10);   // the receipt of the 9th is older than both orders: not counted
    expect(p.got[o2.id]['A-1']).toBe(9);    // 5 left from the 11th + 4 net on the 12th
    expect(p.sum[o2.id]).toEqual({ asked: 20, got: 9, left: 11 });
    expect(p.owed).toEqual({ 'A-1': 11 });
  });
  it('a closed order owes nothing and takes nothing received after it was closed', () => {
    const o1 = order('2026-12-10', [['A-1', 10]], 'closed', '2026-12-11T09:00:00Z'); const o2 = order('2026-12-11', [['A-1', 5]]);
    const p = mfgProgress([o1, o2], receiptsByDay([rcv('A-1', '2026-12-11', 3), rcv('A-1', '2026-12-12', 5)]));
    expect(p.got[o1.id]['A-1']).toBe(3);
    expect(p.got[o2.id]['A-1']).toBe(5);
    expect(p.owed).toEqual({});
  });
  it.each([
    ['winter (+2), 00:30', '2026-12-23T22:30:00Z', '2026-12-24'], ['winter, 23:30', '2026-12-23T21:30:00Z', '2026-12-23'],
    ['summer (+3), 00:30', '2026-07-14T21:30:00Z', '2026-07-15'], ['summer, 23:30', '2026-07-14T20:30:00Z', '2026-07-14'],
    ['the night summer time starts', '2026-04-23T22:30:00Z', '2026-04-24'], ['the night it ends, the hour that comes twice', '2026-10-29T21:30:00Z', '2026-10-29'], ['and after it', '2026-10-29T22:30:00Z', '2026-10-30'],
  ])('the closing day is the day in Cairo: %s', (_, at, day) => {
    const o = order('2026-04-01', [['A-1', 10]], 'closed', at); const next = new Date(Date.parse(day + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
    expect(mfgProgress([o], receiptsByDay([rcv('A-1', day, 4), rcv('A-1', next, 3)])).got[o.id]['A-1']).toBe(4);
  });
  it('can leave one order out (today, while it is made again)', () => {
    const o1 = order('2026-12-12', [['A-1', 10]]);
    expect(mfgProgress([o1], {}, o1.id).owed).toEqual({});
  });
});

it('numbers the orders by day', () => {
  expect([...mfgNumbers([order('2026-12-12', []), order('2026-12-10', [])])]).toEqual([[mfgId('2026-12-10'), 1], [mfgId('2026-12-12'), 2]]);
});
