import { describe, expect, it } from 'vitest';
import { findStock } from './stock';
import type { Sku } from './types';

const sku = (model: string, c: string, color: string, size: string) => ({ id: `${model}-${c}-${size}`, model, color, size }) as unknown as Sku;
const skus = [sku('SH2', 'GRY', 'رمادي', 'XL'), sku('SH2', 'GRY', 'رمادي', '2XL'), sku('SH2', 'BLK', 'أسود', 'XL'), sku('BR2', 'GRY', 'رمادي', 'XL')];
const ids = (q: string) => findStock(skus, q).map((k) => k.id);

describe('the quick balance search', () => {
  it('a full code, with dashes or spaces, any case: that item alone (XL is not 2XL)', () => {
    expect(ids('sh2-gry-xl')).toEqual(['SH2-GRY-XL']); expect(ids(' SH2 GRY XL ')).toEqual(['SH2-GRY-XL']);
  });
  it('a part of it, or the Arabic color', () => {
    expect(ids('SH2')).toHaveLength(3); expect(ids('رمادي 2xl')).toEqual(['SH2-GRY-2XL']); expect(ids('br')).toEqual(['BR2-GRY-XL']);
  });
  it('any mix of model, colour, size and model name, in any order, however the Arabic is spelt', () => {
    const more = [sku('1328', 'X1', 'موف', 'FREE SIZE'), sku('1328', 'BLK', 'اسود', 'FREE SIZE'), sku('956', 'X2', 'مينت جرين', 'FREE SIZE'), sku('956', 'X3', 'جرين', 'FREE SIZE'), sku('WPJ1', 'OLV', 'زيتى', 'L')];
    const find = (q: string) => findStock(more, q, (m) => (m === 'WPJ1' ? 'بيجامة قلوب' : m)).map((k) => k.id);
    expect(find('1328')).toHaveLength(2); expect(find('موف 1328')).toEqual(['1328-X1-FREE SIZE']); expect(find('1328 أسود free size')).toEqual(['1328-BLK-FREE SIZE']);
    expect(find('مينت جرين')).toEqual(['956-X2-FREE SIZE']); expect(find('جرين')).toHaveLength(2);   // a colour of two words is found by either
    expect(find('زيتي')).toEqual(['WPJ1-OLV-L']); expect(find('بيجامه l')).toEqual(['WPJ1-OLV-L']); expect(find('1328 زيتي')).toEqual([]);
  });
  it('nothing typed, or nothing like it', () => { expect(ids('  ')).toEqual([]); expect(ids('ZZ9')).toEqual([]); });
});
