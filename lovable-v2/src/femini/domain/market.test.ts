import { describe, expect, it } from 'vitest';
import { colorLetters, expand, marketDemand, normSize, parseAmazon, parseNoon, propose, recipeId, splitSku, titleIssues, unconfirmed, versionFor, type Recipe } from './market';

const AMZ_HEAD = ['amazon-order-id', 'purchase-date', 'order-status', 'product-name', 'sku', 'item-status', 'quantity', 'order-item-id'];
const NOON_HEAD = ['item_nr', 'partner_sku', 'sku', 'status', 'order_timestamp', 'shipment_timestamp'];

describe('codes', () => {
  it('reads sizes in both spellings', () => {
    expect(normSize('Large')).toBe('L'); expect(normSize('2XLarge')).toBe('2XL'); expect(normSize('4XL')).toBe('4XL'); expect(normSize('Small')).toBe('S'); expect(normSize('BGR')).toBeNull();
    expect(splitSku('FC-BND5-PAN3-BWBRG-2XLarge')).toEqual({ family: 'FC-BND5-PAN3-BWBRG', size: '2XL' });
    expect(splitSku('FC-BUND-BESTSELLER1-4XL')).toEqual({ family: 'FC-BUND-BESTSELLER1', size: '4XL' });
    expect(splitSku('FC-BUND30-BR4')).toEqual({ family: 'FC-BUND30-BR4', size: '' });
  });
  it('colour letters: B is black, a second B is beige', () => {
    expect(colorLetters('BWBRG')).toEqual(['BLK', 'WHT', 'BEG', 'RED', 'GRY']);
    expect(colorLetters('BBG')).toEqual(['BLK', 'BEG', 'GRY']);
    expect(colorLetters('GBR')).toEqual(['GRY', 'BLK', 'RED']);   // confirmed by the owner, whatever the Amazon title says
    expect(colorLetters('BGO')).toEqual(['BLK', 'GRY', 'ORG']);
    expect(colorLetters('BXR')).toBeNull();
  });
  it('proposes what a code is made of', () => {
    expect(propose('FC-PAN2-BEI')!.lines).toEqual([{ model: 'PAN2', color: 'BEG', qty: 1 }]);
    expect(propose('FC-SET-BR2-PAN3-BLK')!.lines).toEqual([{ model: 'BR2', color: 'BLK', qty: 1 }, { model: 'PAN3', color: 'BLK', qty: 1 }]);
    const two = propose('FC-SET-BR2-PAN3-RED+BEI')!; expect(two.lines).toEqual([{ model: 'BR2', color: 'RED', qty: 1 }, { model: 'PAN3', color: 'BEG', qty: 1 }]); expect(two.notes).toHaveLength(1);
    expect(propose('FC-BND5-PAN3-BWBRG')!.lines.map((l) => l.color)).toEqual(['BLK', 'WHT', 'BEG', 'RED', 'GRY']);
    expect(propose('FC-BUN3-BR1-BGR')!.lines).toHaveLength(3);
    const sets = propose('FC-BUND3-BR2-PAN3-GBR')!; expect(sets.lines).toHaveLength(6); expect(sets.notes).toEqual([]);
    expect(propose('FC-BUND5-BR2-PAN3-BWBRG')!.notes).toHaveLength(1);   // 5 sets or 5 pieces: a person says
    expect(propose('FC-BND3-PAN1-BG')).toBeNull();                        // two letters for three pieces
    expect(propose('FC-BUND-BESTSELLER1')).toBeNull();
    expect(propose('FC-BUND5-PAN4-PAN5')).toBeNull();
  });
  it('compares a recipe with the product name', () => {
    const gbr = propose('FC-BUND3-BR2-PAN3-GBR')!.lines;
    expect(titleIssues('Cotton Bra & Panty Set Pack of 3, Gray Beige Red, Size 2XL', gbr)).toHaveLength(1);
    expect(titleIssues('Cotton Bra & Panty Set Pack of 3, Black Gray Red, Size L', propose('FC-BUND3-BR2-PAN3-BGR')!.lines)).toEqual([]);
    expect(titleIssues("Women's Bra and Panty Set - 17-Piece Bundle - Large", [{ model: 'BR1', color: 'BLK', qty: 5 }])).toEqual(['اسم المنتج بيقول 17 قطعة، والتركيبة 5']);
    expect(titleIssues("Women's Padded Sports Bra, Pack of 5", propose('FC-BND5-BR1-BWBRG')!.lines)).toEqual([]);
  });
});

describe('sheets', () => {
  it('Amazon: states, quantity, Cairo day, a repeated line once', () => {
    const g = [AMZ_HEAD,
      ['A1', '2026-10-06T23:01:45+00:00', 'Shipped - Delivered to Buyer', 'x', 'FC-PAN1-BLK-L', 'Shipped', '2', 'i1'],
      ['A1', '2026-10-06T23:01:45+00:00', 'Shipped - Delivered to Buyer', 'x', 'FC-PAN1-BLK-L', 'Shipped', '2', 'i1'],
      ['A2', '2026-10-07T04:42:29+00:00', 'Cancelled', 'x', 'FC-PAN2-RED-M', '', '0', 'i2'],
      ['A3', '2026-10-07T04:42:29+00:00', 'Pending - Waiting for Pick Up', 'x', 'FC-BND5-BR1-BWBRG-Medium', 'Unshipped', '1', 'i3'],
      ['A4', '2026-10-07T04:42:29+00:00', 'Shipped - Returning to Seller', 'x', 'FC-SH1-GRY-L', 'Shipped', '1', 'i4'],
      ['A5', '2026-10-07T04:42:29+00:00', 'Shipped - Out for Delivery', 'x', 'FC-SH1-GRY-L', 'Shipped', '1', 'i5']];
    const ls = parseAmazon(g);
    expect(ls).toHaveLength(5);
    expect(ls[0]).toMatchObject({ qty: 2, state: 'done', date: '2026-10-07', family: 'FC-PAN1-BLK', size: 'L' });   // 23:01 UTC is the next day in Cairo
    expect(ls.map((l) => l.state)).toEqual(['done', 'cancel', 'pending', 'back', 'out']);
  });
  it('noon: partner_sku, states, pending until shipped', () => {
    const g = [NOON_HEAD,
      ['N1-1', 'FC-BUN3-BR1-BGR-L', 'Zxx', 'Processing', '11/30/2026 12:54', ''],
      ['N1-2', 'FC-BUN3-BR1-BGR-L', 'Zxx', 'Processing', '11/30/2026 12:54', '12/1/2026 14:24'],
      ['N2-1', 'FC-BND3-SH1-BGR-XL', 'Zyy', 'CIR', '11/3/2026 9:00', '11/4/2026 9:00'],
      ['N3-1', 'FC-BND3-SH1-BGR-XL', 'Zyy', 'Could Not Be Delivered', '11/3/2026 9:00', '11/4/2026 9:00'],
      ['N4-1', 'FC-BND3-SH1-BGR-XL', 'Zyy', 'Delivered', '11/3/2026 9:00', '11/4/2026 9:00'],
      ['N5-1', 'FC-BND3-SH1-BGR-XL', 'Zyy', 'Cancelled', '11/3/2026 9:00', '']];
    const ls = parseNoon(g);
    expect(ls.map((l) => l.state)).toEqual(['pending', 'out', 'back', 'back', 'done', 'cancel']);
    expect(ls[0]).toMatchObject({ order: 'N1', date: '2026-11-30', sku: 'FC-BUN3-BR1-BGR-L' });
  });
  it('a sheet without its columns is refused', () => {
    expect(() => parseNoon([['a', 'b']])).toThrow(/الأعمدة/);
  });
});

describe('recipes and demand', () => {
  const r = (ch: 'AMAZON' | 'NOON', family: string, versions: Recipe['versions']): Recipe => ({ id: recipeId(ch, family), ch, family, versions });
  const v = (from: string, lines: Recipe['versions'][0]['lines']) => ({ from, lines, by: 'Mosab', at: '' });
  const skus = new Set(['PAN3-BLK-L', 'PAN3-WHT-L', 'PAN3-BEG-L', 'PAN3-RED-L', 'PAN3-GRY-L', 'SH1-GRY-L']);
  const line = (o: Partial<import('./market').MkLine>) => ({ ch: 'AMAZON' as const, order: 'o', item: 'i', sku: '', family: 'FC-BND5-PAN3-BWBRG', size: 'L', qty: 1, state: 'done' as const, status: '', date: '2026-12-08', title: '', ...o });

  it('picks the version by the order day', () => {
    const rec = r('AMAZON', 'X', [v('', [{ model: 'A', color: 'BLK', qty: 1 }]), v('2026-12-01', [{ model: 'B', color: 'BLK', qty: 1 }])]);
    expect(versionFor(rec, '2026-11-30')!.lines[0].model).toBe('A');
    expect(versionFor(rec, '2026-12-01')!.lines[0].model).toBe('B');
  });
  it('codes without a recipe wait for a person, the busiest first', () => {
    const recs = new Map([[recipeId('AMAZON', 'FC-SH1-GRY'), r('AMAZON', 'FC-SH1-GRY', [v('', [{ model: 'SH1', color: 'GRY', qty: 1 }])])]]);
    const u = unconfirmed([line({}), line({ size: 'M' }), line({ family: 'FC-SH1-GRY' }), line({ ch: 'NOON', family: 'FC-SH1-GRY' }), line({ family: 'FC-PAN1-BLK', state: 'cancel' })], recs);
    expect(u.map((x) => `${x.ch} ${x.family} ${x.lines}`)).toEqual(['AMAZON FC-BND5-PAN3-BWBRG 2', 'NOON FC-SH1-GRY 1', 'AMAZON FC-PAN1-BLK 0']);
    expect(u[0].sizes).toEqual(['L', 'M']);
  });
  it('turns lines into pieces; a piece the catalog does not have is reported', () => {
    const bnd = r('AMAZON', 'FC-BND5-PAN3-BWBRG', [v('', propose('FC-BND5-PAN3-BWBRG')!.lines)]);
    const recs = new Map([[bnd.id, bnd]]);
    const { pieces, waiting, missing } = expand([line({ qty: 2 }), line({ size: 'M' }), line({ family: 'FC-OTHER' })], recs, (id) => skus.has(id));
    expect(pieces.filter((p) => p.sku === 'PAN3-BEG-L')[0].qty).toBe(2);
    expect(pieces).toHaveLength(5);
    expect(waiting).toHaveLength(1);
    expect([...missing.keys()]).toHaveLength(5);   // size M is not in this small catalog
  });
  it('demand: cancelled out, pending counted apart, per day over the span', () => {
    const p = (o: Partial<import('./market').MkPiece>) => ({ sku: 'SH1-GRY-L', ch: 'AMAZON' as const, date: '2026-12-08', qty: 1, state: 'done' as const, order: 'o', ...o });
    const dm = marketDemand([p({}), p({ ch: 'NOON', date: '2026-12-10' }), p({ state: 'cancel' }), p({ state: 'pending', date: '2026-12-10' }), p({ date: '2026-11-01' })], '2026-12-10', 7);
    expect(dm.byCh.AMAZON['SH1-GRY-L']).toBe(2); expect(dm.byCh.NOON['SH1-GRY-L']).toBe(1);
    expect(dm.pending['SH1-GRY-L']).toBe(1);
    expect(dm.span).toBe(3); expect(dm.velocity['SH1-GRY-L']).toBe(1);
  });
});

describe('each channel on its own', () => {
  it('counts orders (not lines) per channel in the period', async () => {
    const { channelCounts } = await import('./market');
    const l = (o: Partial<import('./market').MkLine>) => ({ ch: 'AMAZON' as const, order: 'A1', item: 'i', sku: '', family: 'F', size: 'L', qty: 1, state: 'done' as const, status: '', date: '2026-12-05', title: '', ...o });
    const c = channelCounts([
      l({}), l({ qty: 2 }),                                  // one Amazon order, two lines, 3 units
      l({ order: 'A2', state: 'cancel' }),                   // cancelled: not an order
      l({ order: 'A3', state: 'pending', date: '2026-11-01' }), // outside the period
      l({ ch: 'NOON', order: 'N1', state: 'back' }), l({ ch: 'NOON', order: 'N2' }),
    ], '2026-12-01', '2026-12-10');
    expect(c.AMAZON).toMatchObject({ orders: 1, units: 3 });
    expect(c.AMAZON.byState).toMatchObject({ done: 1, cancel: 1, pending: 0 });
    expect(c.NOON).toMatchObject({ orders: 2, units: 2 });
    expect(c.NOON.byState).toMatchObject({ back: 1, done: 1 });
  });
});
