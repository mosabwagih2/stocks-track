import { describe, expect, it } from 'vitest';
import { levelsError, mfgExplain, planMfg } from './mfg';
import type { Sku } from './types';

const sku = (id: string): Sku => ({ id, model: id.split('-')[0], color: 'BLK', size: id.split('-')[2] ?? 'L', minAlert: 0 });
const skus = ['A-BLK-S', 'A-BLK-M', 'A-BLK-L', 'A-BLK-XL'].map(sku);
const bal = (n: Record<string, number>) => Object.fromEntries(Object.entries(n).map(([k, v]) => [k, { READY: v }])) as never;

describe('production by stock levels (pieces)', () => {
  const lv = { min: 10, max: 25, goal: 40 };
  it('at the minimum or under is urgent, up to the maximum is made, over it nothing; each brought up to the goal', () => {
    const lines = planMfg({ skus, balances: bal({ 'A-BLK-S': 0, 'A-BLK-M': 10, 'A-BLK-L': 25, 'A-BLK-XL': 26 }), open: {}, rate: {}, rateOK: false, cover: 7, target: 7, owed: {}, lv });
    expect(lines.map((l) => [l.sku, l.qty, !!l.urgent])).toEqual([['A-BLK-S', 40, true], ['A-BLK-M', 30, true], ['A-BLK-L', 15, false]]);
  });
  it('counts what is left: ready − open orders + what the factory still owes', () => {
    const [l] = planMfg({ skus: [skus[0]], balances: bal({ 'A-BLK-S': 30 }), open: { 'A-BLK-S': 22 }, rate: {}, rateOK: false, cover: 7, target: 7, owed: { 'A-BLK-S': 4 }, lv });
    expect(l).toMatchObject({ qty: 28, urgent: false });   // 30 − 22 + 4 = 12: over the minimum, under the maximum
  });
  it('explains the sum and refuses levels that make no sense', () => {
    expect(mfgExplain({ sku: 'x', qty: 28, ready: 30, open: 22, rate: 0, owed: 4 }, 7, 7, lv)).toEqual(['فاضل: جاهز 30 − على أوردرات 22 + لسه عند المصنع 4 = 12', '12 بين 10 و 25 ← تصنيع', 'الكمية = الهدف 40 − 12 = 28']);
    expect(levelsError({ min: 10, max: 25, goal: 40 })).toBe('');
    expect(levelsError({ min: 25, max: 10, goal: 40 })).toMatch(/أكبر/);
    expect(levelsError({ min: 10, max: 25, goal: 25 })).toMatch(/الهدف/);
  });
});
