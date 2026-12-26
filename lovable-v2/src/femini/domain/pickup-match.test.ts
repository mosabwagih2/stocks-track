import { describe, expect, it } from 'vitest';
import { itemMapper, parsePickupRows, resolveModel } from './pickup';
import { skuPrefix } from './constants';
import type { Sku } from './types';

describe('which catalog model a pickup code stands for', () => {
  it('keeps the old rules: the code, without FC- / Women, upper-cased, or letters and digits only', () => {
    expect(resolveModel(['BR2', 'PAN5'], 'FC-BR2')).toBe('BR2');
    expect(resolveModel(['A6'], 'Women A6')).toBe('A6');
    expect(resolveModel(['PAN6BUNDLE'], 'FC-PAN6-Bundle')).toBe('PAN6BUNDLE');
    expect(resolveModel(['BR2'], 'FC-ZZZ')).toBeNull();
    expect(resolveModel(['BR2'], 'FC-X', { 'FC-X': 'BR2' })).toBe('BR2');
  });
  it('finds a model that differs only by dashes, spaces or case: FC-PAN6-Bundle is «PAN6 Bundle»', () => {
    expect(resolveModel(['BR2', 'PAN6 Bundle'], 'FC-PAN6-Bundle')).toBe('PAN6 Bundle');
    expect(resolveModel(['pan6_bundle'], 'FC-PAN6-Bundle')).toBe('pan6_bundle');
  });
  it('never guesses between two models that both fit, and ignores a code with no letters or digits', () => {
    expect(resolveModel(['PAN 6 Bundle', 'PAN6 Bundle'], 'FC-PAN6-Bundle')).toBeNull();
    expect(resolveModel(['PAN6 Bundle'], 'FC-')).toBeNull();
    for (const code of ['باندل 1', 'موديل-1', '1-2', '1.2', 'FC-1-2', 'PAN1', 'FC-11']) expect(resolveModel(['1', '12'], code)).toBeNull();   // a number alone is never guessed
    expect(resolveModel(['1', '12'], 'FC-1')).toBe('1'); expect(resolveModel(['1', '12'], ' 12 ')).toBe('12');
    expect(resolveModel(['موديل'], 'FC-غيره')).toBeNull();   // two codes with no Latin letters or digits are never "the same"
    expect(resolveModel(['PAN6 Bundle', 'PAN6BUNDLE'], 'FC-PAN6-Bundle')).toBe('PAN6BUNDLE');   // an exact fit wins
  });
  it('a pickup line of the legacy model: free size, so any size the order says goes on its one variant', () => {
    const skus = [{ id: 'PAN6_Bundle-X1-FREE', model: 'PAN6 Bundle', color: 'باندل خمس قطع', size: 'FREE', minAlert: 0 }] as unknown as Sku[];
    const map = itemMapper(skus);
    expect(map('FC-PAN6-Bundle', 'FREE', 'باندل خمس قطع')).toEqual({ model: 'PAN6 Bundle', id: 'PAN6_Bundle-X1-FREE' });
    expect(map('FC-PAN6-Bundle', 'L', 'باندل خمس قطع')).toEqual({ model: 'PAN6 Bundle', id: 'PAN6_Bundle-X1-FREE' });
  });
  it('an item code the server accepts: a space becomes an underscore', () => {
    expect(skuPrefix('PAN6 Bundle')).toBe('PAN6_Bundle');
    expect(skuPrefix('FC-PAN6-Bundle')).toBe('FC-PAN6-Bundle');
    expect(/^[A-Za-z0-9_.-]{1,40}$/.test(`${skuPrefix('PAN6 Bundle')}-X1-L`)).toBe(true);
  });
});

describe('the pickup sheet, read whatever way it is written', () => {
  const skus = [{ id: 'BR2-BLK-L', model: 'BR2', color: 'اسود', size: 'L', minAlert: 0 }, { id: 'BR2-RED-M', model: 'BR2', color: 'احمر', size: 'M', minAlert: 0 }] as never;
  const head = ['كود الاوردر العشوائي', 'بوليصة الشحن', 'حالة الاوردر الجزئية', 'المحافظة', 'المبلغ توتال بالشحن للاوردر', 'المنتجات المطلوبة في الاوردر'];
  it('a title row above the header, header written with hamza and spaces', () => {
    const h2 = ['كود الأوردر العشوائي ', 'بوليصة  الشحن', 'حالة الأوردر الجزئية', 'المحافظة', 'المبلغ توتال بالشحن للأوردر', ' المنتجات المطلوبة في الأوردر'];
    const r = parsePickupRows([['بيك أب 12'], [], h2, ['o1', 55, 'جديد', 'الجيزة', '١٬٢٠٠', 'FC-BR2 ( برا )-L-اسود-2']], skus, new Set());
    expect(r.orders).toEqual([expect.objectContaining({ ref: 'o1', waybill: '55', gov: 'الجيزة', total: 1200, lines: ['BR2-BLK-L', 'BR2-BLK-L'], unmapped: [] })]);
  });
  it('items split by a new line, an Arabic comma or a bare comma, with or without spaces', () => {
    const items = 'FC-BR2 ( برا )-L-اسود-1\nFC-BR2 (برا)-M-احمر-1،FC-BR2 ( برا ) - L - اسود - 1,FC-BR2 ( برا )-M-احمر-2';
    const r = parsePickupRows([head, ['o1', 1, '', '', 0, items]], skus, new Set());
    expect(r.orders[0].lines).toEqual(['BR2-BLK-L', 'BR2-RED-M', 'BR2-BLK-L', 'BR2-RED-M', 'BR2-RED-M']);
    expect(r.orders[0].unmapped).toEqual([]);
  });
});
