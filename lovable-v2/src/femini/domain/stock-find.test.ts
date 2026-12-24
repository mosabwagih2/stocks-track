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
  it('nothing typed, or nothing like it', () => { expect(ids('  ')).toEqual([]); expect(ids('ZZ9')).toEqual([]); });
});
