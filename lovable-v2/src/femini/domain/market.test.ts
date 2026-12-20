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
  const line = (o: Partial<import('./market').MkLine>) => ({ ch: 'AMAZON' as const, order: 'o', item: 'i', sku: '', family: 'FC-BND5-PAN3-BWBRG', size: 'L', qty: 1, state: 'done' as const, status: '', date: '2026-12-08', shipped: '', title: '', ...o });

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
    const { channelCounts, recipeId } = await import('./market');
    const l = (o: Partial<import('./market').MkLine>) => ({ ch: 'AMAZON' as const, order: 'A1', item: 'i', sku: '', family: 'F', size: 'L', qty: 1, state: 'done' as const, status: '', date: '2026-12-05', shipped: '', title: '', ...o });
    const c = channelCounts([
      l({}), l({ qty: 2 }),                                  // one Amazon order, two lines of a 5-piece code: 15 pieces
      l({ order: 'A2', state: 'cancel' }),                   // cancelled: not an order
      l({ order: 'A3', state: 'pending', date: '2026-11-01' }), // outside the period
      l({ ch: 'NOON', order: 'N1', state: 'back' }), l({ ch: 'NOON', order: 'N2' }),
    ], '2026-12-01', '2026-12-10', new Map([[recipeId('AMAZON', 'F'), { id: recipeId('AMAZON', 'F'), ch: 'AMAZON' as const, family: 'F', versions: [{ from: '', lines: [{ model: 'BR1', color: 'BLK', qty: 3 }, { model: 'BR1', color: 'WHT', qty: 2 }], by: 'x', at: '' }] }]]));
    expect(c.AMAZON).toMatchObject({ orders: 1, pieces: 15, unknown: 0 });
    expect(c.AMAZON.byState).toMatchObject({ done: 1, cancel: 1, pending: 0 });
    expect(c.NOON).toMatchObject({ orders: 2, pieces: 0, unknown: 2 });   // noon's code is not confirmed yet
    expect(c.NOON.byState).toMatchObject({ back: 1, done: 1 });
  });
});

describe('stock moves from the sheet', () => {
  it('posts lines that left, once, with their recipe; waits for unconfirmed codes', async () => {
    const { toShip, recipeId, sumPieces } = await import('./market');
    const rec = { id: recipeId('AMAZON', 'FC-BND3-SH1-BGR'), ch: 'AMAZON' as const, family: 'FC-BND3-SH1-BGR', versions: [{ from: '', lines: [{ model: 'SH1', color: 'BLK', qty: 1 }, { model: 'SH1', color: 'GRY', qty: 1 }, { model: 'SH1', color: 'RED', qty: 1 }], by: 'x', at: '' }] };
    const recs = new Map([[rec.id, rec]]);
    const l = (o: Partial<import('./market').MkLine>) => ({ ch: 'AMAZON' as const, order: 'A1', item: 'i1', sku: 'FC-BND3-SH1-BGR-L', family: 'FC-BND3-SH1-BGR', size: 'L', qty: 1, state: 'done' as const, status: '', date: '2026-12-01', shipped: '', title: '', ...o });
    const has = (id: string) => /^SH1-(BLK|GRY|RED)-L$/.test(id);
    const r = toShip([l({}), l({ item: 'i2', qty: 2, state: 'back' }), l({ item: 'i3', state: 'pending' }), l({ item: 'i4', state: 'cancel' }), l({ item: 'i5', family: 'FC-X' }), l({ item: 'i6', size: 'M' })], recs, new Set(['AMAZON|i1']), has);
    expect(r.ready.map((x) => x.id)).toEqual(['AMAZON|i2']);   // i1 posted before, i3 not out, i4 cancelled
    expect(r.ready[0].pieces).toEqual([{ sku: 'SH1-BLK-L', qty: 2 }, { sku: 'SH1-GRY-L', qty: 2 }, { sku: 'SH1-RED-L', qty: 2 }]);
    expect(r.waiting.map((x) => x.item)).toEqual(['i5', 'i6']);   // no recipe; a piece not in the catalog
    expect(r.missing).toEqual(['SH1-BLK-M', 'SH1-GRY-M', 'SH1-RED-M']);
    expect(sumPieces([[{ sku: 'A', qty: 1 }], [{ sku: 'A', qty: 2 }, { sku: 'B', qty: 1 }]])).toEqual([{ sku: 'A', qty: 3 }, { sku: 'B', qty: 1 }]);
  });
  it('expected returns: never delivered, after delivery, partial, refund-only and repeated requests', async () => {
    const { expectedReturns, parseRefund } = await import('./market');
    const l = (o: Partial<import('./market').MkLine>) => ({ ch: 'AMAZON' as const, order: 'A1', item: 'i1', sku: 'FC-BND5-BR1-BWBRG-Large', family: 'FC-BND5-BR1-BWBRG', size: 'L', qty: 1, state: 'done' as const, status: 'Shipped - Delivered to Buyer', date: '2026-12-01', shipped: '', title: '', ...o });
    const post = (id: string, qty: number, ret: import('./market').MkPost['ret'] = null): [string, import('./market').MkPost] => [id, { id, ch: id.startsWith('NOON') ? 'NOON' : 'AMAZON', order: '', item: id.split('|')[1], code: '', date: '', qty, pieces: [{ sku: 'BR1-BLK-L', qty: 5 * qty }, { sku: 'BR1-WHT-L', qty: 5 * qty }].map((p) => ({ ...p, qty: p.qty / 5 })), doc: 'MKS-0001', at: '', ret }];
    const lines = [
      l({}),                                                                   // delivered, then a refund with a label, asked 3 times
      l({ order: 'A2', item: 'i2', qty: 2 }),                                  // 2 sold, 1 returned: partial
      l({ order: 'A3', item: 'i3' }),                                          // refund only (Amazon CS, no label): nothing comes back
      l({ order: 'A4', item: 'i4', state: 'back', status: 'Shipped - Returned to Seller' }),
      l({ order: 'A5', item: 'i5', state: 'back', status: 'Shipped - Returned to Seller' }),   // already received
      l({ ch: 'NOON', order: 'N1', item: 'N1-1', sku: 'FC-BUN3-BR1-BGR-L', state: 'back', status: 'CIR' }),
      l({ ch: 'NOON', order: 'N2', item: 'N2-1', sku: 'FC-BUN3-BR1-BGR-L', state: 'back', status: 'Could Not Be Delivered' }),
      l({ order: 'A6', item: 'i6', state: 'back', status: 'Shipped - Returned to Seller' }),   // never posted (code not confirmed): nothing to wait for
    ];
    const refunds = parseRefund([
      ['Order ID', 'Return request date', 'Tracking ID', 'Merchant SKU', 'Return quantity', 'Return type', 'Return reason'],
      ['A1', '9-Nov-26', 'AEG1', 'FC-BND5-BR1-BWBRG-Large', '1', 'C-Returns', 'size'],
      ['A1', '11-Nov-26', '', 'FC-BND5-BR1-BWBRG-Large', '1', 'Amazon CS', 'size'],
      ['A1', '16-Nov-26', 'AEG2', 'FC-BND5-BR1-BWBRG-Large', '1', 'Amazon CS', 'size'],
      ['A2', '7-Dec-26', 'AEG3', 'FC-BND5-BR1-BWBRG-Large', '1', 'C-Returns', 'smaller'],
      ['A3', '7-Dec-26', '', 'FC-BND5-BR1-BWBRG-Large', '1', 'Amazon CS', 'refund'],
    ]);
    const posts = new Map([post('AMAZON|i1', 1), post('AMAZON|i2', 2), post('AMAZON|i3', 1), post('AMAZON|i4', 1), post('AMAZON|i5', 1, { how: 'received', doc: 'MKR-0001', at: '', by: 'x', pieces: [], note: '' }), post('NOON|N1-1', 1), post('NOON|N2-1', 1)]);
    const ex = expectedReturns(lines, refunds, posts);
    const byId = Object.fromEntries(ex.map((x) => [x.id, x]));
    expect(Object.keys(byId).sort()).toEqual(['AMAZON|i1', 'AMAZON|i2', 'AMAZON|i4', 'NOON|N1-1', 'NOON|N2-1']);
    expect(byId['AMAZON|i1']).toMatchObject({ kind: 'customer', qty: 1, of: 1 });
    expect(byId['AMAZON|i2']).toMatchObject({ kind: 'customer', qty: 1, of: 2, pieces: [{ sku: 'BR1-BLK-L', qty: 1 }, { sku: 'BR1-WHT-L', qty: 1 }] });
    expect(byId['AMAZON|i4'].kind).toBe('rto');
    expect(byId['NOON|N1-1'].kind).toBe('customer');
    expect(byId['NOON|N2-1'].kind).toBe('rto');
    // one form of day (the Refund tab's «7-Dec-26» too), the newest first
    expect(ex.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date))).toBe(true);
    expect(ex.map((x) => x.date)).toEqual([...ex.map((x) => x.date)].sort().reverse());
    expect(byId['AMAZON|i2'].date).toBe('2026-12-07');
  });
});

describe('per day, for the home page', () => {
  it('orders and pieces per channel per day; the day flow with earlier orders still waiting', async () => {
    const { marketDaily, marketDayFlow, recipeId } = await import('./market');
    const rec = { id: recipeId('NOON', 'F'), ch: 'NOON' as const, family: 'F', versions: [{ from: '', lines: [{ model: 'SH1', color: 'BLK', qty: 3 }], by: '', at: '' }] };
    const recs = new Map([[rec.id, rec]]);
    const l = (o: Partial<import('./market').MkLine>) => ({ ch: 'NOON' as const, order: 'N1', item: 'N1-1', sku: 'F-L', family: 'F', size: 'L', qty: 1, state: 'out' as const, status: '', date: '2026-12-09', shipped: '2026-12-10', title: '', ...o });
    const lines = [
      l({}),                                                                                   // ordered the 9th, left the 10th
      l({ order: 'N2', item: 'N2-1', date: '2026-12-10', shipped: '', state: 'pending' }),
      l({ order: 'N3', item: 'N3-1', date: '2026-12-10', state: 'cancel' }),
      l({ ch: 'AMAZON', order: 'A1', item: 'a1', family: 'G', date: '2026-12-10', shipped: '', state: 'done' }),   // Amazon: no shipping day, its order day stands in
      l({ order: 'N4', item: 'N4-1', date: '2026-12-08', shipped: '', state: 'pending' }),    // earlier, still waiting
      l({ order: 'N5', item: 'N5-1', date: '2026-12-01', shipped: '', state: 'pending' }),    // stale: the sheet was not refreshed
    ];
    const rows = marketDaily(lines, recs, '2026-12-09', 2);
    expect(rows[0]).toMatchObject({ day: '2026-12-09', req: { NOON: 1, AMAZON: 0 }, pcs: { NOON: 3 }, ship: { NOON: 0 } });
    expect(rows[1]).toMatchObject({ day: '2026-12-10', req: { NOON: 1, AMAZON: 1 }, ship: { NOON: 1, AMAZON: 1 }, shipPcs: { NOON: 3, AMAZON: 0 } });
    const f = marketDayFlow(lines, recs, '2026-12-10');
    expect(f.NOON).toMatchObject({ orders: 1, left: 0, waiting: 1, cancelled: 1, waitPieces: 3, older: 1, stale: 1 });
    expect(f.AMAZON).toMatchObject({ orders: 1, left: 1, waiting: 0 });
  });
});

describe('who Amazon / noon orders are credited to', () => {
  it("the day's only shipper, else the supervisor (two people, or nobody)", async () => {
    const { shipperOn, marketShippers, scannersOf, recipeId } = await import('./market');
    const { scanners, supervisor } = scannersOf([
      { status: 'shipped', shippedBy: 'Abdallah', shippedAt: '2026-12-01T10:00:00Z' },
      { status: 'shipped', shippedBy: 'Mosab', shippedAt: '2026-12-02T10:00:00Z' },
      { status: 'shipped', shippedBy: 'Mosab', shippedAt: '2026-12-03T10:00:00Z' }, { status: 'shipped', shippedBy: 'Abdallah', shippedAt: '2026-12-03T12:00:00Z' },
      { status: 'open', shippedBy: null, shippedAt: null },
    ]);
    expect(supervisor).toBe('Abdallah');
    expect(shipperOn('2026-12-01', scanners, supervisor)).toBe('Abdallah');
    expect(shipperOn('2026-12-02', scanners, supervisor)).toBe('Mosab');
    expect(shipperOn('2026-12-03', scanners, supervisor)).toBe('Abdallah');   // both worked
    expect(shipperOn('2026-12-04', scanners, supervisor)).toBe('Abdallah');   // nobody scanned
    const rec = { id: recipeId('NOON', 'F'), ch: 'NOON' as const, family: 'F', versions: [{ from: '', lines: [{ model: 'SH1', color: 'BLK', qty: 3 }], by: '', at: '' }] };
    const l = (o: Partial<import('./market').MkLine>) => ({ ch: 'NOON' as const, order: 'N1', item: 'N1-1', sku: 'F-L', family: 'F', size: 'L', qty: 1, state: 'out' as const, status: '', date: '2026-12-01', shipped: '2026-12-02', title: '', ...o });
    const got = marketShippers([l({}), l({ ch: 'AMAZON', order: 'A1', item: 'a', date: '2026-12-03', shipped: '' }), l({ order: 'N2', item: 'N2-1', state: 'pending', shipped: '' })], new Map([[rec.id, rec]]), '2026-12-01', '2026-12-31', scanners, supervisor);
    expect(got.map((x) => [x.order, x.day, x.by, x.pieces])).toEqual([['N1', '2026-12-02', 'Mosab', 3], ['A1', '2026-12-03', 'Abdallah', 0]]);
  });
});

describe('the month with Amazon / noon', () => {
  it('orders asked, left and cancelled by order day', async () => {
    const { marketWindow } = await import('./market');
    const l = (o: Partial<import('./market').MkLine>) => ({ ch: 'AMAZON' as const, order: 'A1', item: 'i', sku: '', family: 'F', size: 'L', qty: 1, state: 'done' as const, status: '', date: '2026-12-02', shipped: '', title: '', ...o });
    expect(marketWindow([l({}), l({ item: 'j' }), l({ order: 'A2', state: 'pending' }), l({ order: 'A3', state: 'cancel' }), l({ order: 'A4', date: '2026-11-30' })], '2026-12-01', '2026-12-31')).toEqual({ orders: 2, shipped: 1, cancelled: 1 });
  });
});

describe('expected returns: one form of day, the newest first', () => {
  it('reads the days a sheet writes', async () => {
    const { sheetDay } = await import('./market');
    expect(['16-Nov-26', '2-Dec-2026', '2026-11-20', '2026-11-20T10:00:00Z', '11/16/2026', 'x'].map(sheetDay)).toEqual(['2026-11-16', '2026-12-02', '2026-11-20', '2026-11-20', '2026-11-16', '']);
  });
});
