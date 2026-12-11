import { describe, expect, it } from 'vitest';
import { freeFold, isFreeSize, sizeCode } from './freeSize';
import { itemMapper } from './pickup';
import { planMfg } from './mfg';
import type { Balances, Sku } from './types';

const k = (id: string, size: string, model = 'FC-PAN6-Bundle', color = 'باندل خمس قطع'): Sku => ({ id, model, color, size, minAlert: 0 });
const skus = [k('B-XL', 'XL'), k('B-L', 'L'), k('B-FREESIZE', 'FREE SIZE'), k('P-L', 'L', 'PAN6', 'اسود')];

describe('free-size models', () => {
  it('knows a free size and makes a code the server accepts', () => {
    expect(['FREE SIZE', 'freesize', 'Free-Size', 'FREE', 'فري سايز'].every(isFreeSize)).toBe(true);
    expect(isFreeSize('XL')).toBe(false);
    expect(sizeCode('FREE SIZE')).toBe('FREESIZE');
  });
  it('a pickup line of any size goes on the free-size variant; other models keep their size', () => {
    const map = itemMapper(skus);
    expect(map('FC-PAN6-Bundle', '2XL', 'باندل خمس قطع').id).toBe('B-FREESIZE');
    expect(map('FC-PAN6-Bundle', 'L', 'باندل خمس قطع').id).toBe('B-FREESIZE');
    expect(map('PAN6', 'L', 'اسود').id).toBe('P-L');
  });
  it('a free-size variant with a code the server refuses is not a target', () => {
    expect(freeFold([k('B-XL', 'XL'), k('B-FREE SIZE', 'FREE SIZE')]).size).toBe(0);
  });
  it('the plan makes the bundle as one line: the sizes pull and wait there, their old negative balances do not count', () => {
    const balances = { 'B-XL': { READY: -30 }, 'B-L': { READY: -25 } } as unknown as Balances;
    const lines = planMfg({ skus, balances, open: { 'B-XL': 2 }, rate: { 'B-XL': 1, 'B-L': 1 }, rateOK: true, cover: 7, target: 14, owed: {}, fold: freeFold(skus) });
    expect(lines.map((l) => [l.sku, l.qty])).toEqual([['B-FREESIZE', 30]]);   // 2 a day × 14 + 2 open
  });
});
