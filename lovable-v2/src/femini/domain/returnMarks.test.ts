import { describe, expect, it } from 'vitest';
import { buildOp, keptWhole, orderMarks, returnLines } from './ops';

const orders = [{ ref: 'a1', lines: ['S', 'S', 'M'] }, { ref: 'b2', lines: ['S'] }];

describe('return marks', () => {
  it('nothing marked: every piece came back sound', () => {
    expect(returnLines(orders)).toEqual([{ sku: 'S', q: 0, exp: 3, r: 3, d: 0, x: 0 }, { sku: 'M', q: 0, exp: 1, r: 1, d: 0, x: 0 }]);
  });
  it('marked pieces leave sound with the rest, and the missing ones post as lost: the parts add up to the pieces', () => {
    const lines = returnLines(orders, { a1: { S: { d: 1, l: 1 } }, b2: { S: { x: 1 } } });
    expect(lines.find((l) => l.sku === 'S')).toEqual({ sku: 'S', q: 0, exp: 3, r: 0, d: 1, x: 1 });
    const r = buildOp('RTN', { refs: ['a1', 'b2'], counted: true }, lines, {} as never, '2026-11-12', '2026-11-12', (s) => s);
    const sum = (to: string) => r.moves.filter((m) => m.to === to).reduce((a, m) => a + m.qty, 0);
    expect([sum('READY'), sum('DIRTY'), sum('SCRAP'), sum('LOST')]).toEqual([1, 1, 1, 1]);   // M sound, S: cleaning, scrap, missing
    expect(r.moves.reduce((a, m) => a + m.qty, 0)).toBe(4);   // exactly the 4 pieces shipped
  });
  it('more marked than the order has is cut to its pieces, never a negative sound count', () => {
    const [s] = returnLines([{ ref: 'a1', lines: ['S', 'S'] }], { a1: { S: { d: 2, x: 5, l: 3 } } });
    expect(s).toEqual({ sku: 'S', q: 0, exp: 2, r: 0, d: 2, x: 0 });
  });
});

describe('exchanges and extra pieces', () => {
  it('a line that came back as another variant counts as that variant and is never missing', () => {
    const lines = returnLines([{ ref: 'a1', lines: ['S', 'S', 'M'] }], { a1: { S: { as: 'L', l: 2 }, M: { d: 1 } } });   // l is ignored: it came back, as L
    expect(lines).toEqual([{ sku: 'L', q: 0, exp: 2, r: 2, d: 0, x: 0 }, { sku: 'M', q: 0, exp: 1, r: 0, d: 1, x: 0 }]);
    const r = buildOp('RTN', { refs: ['a1'], counted: true }, lines, {} as never, '2026-11-12', '2026-11-12', (s) => s);
    expect(r.moves.filter((m) => m.to === 'LOST')).toEqual([]);                       // nothing posted as lost
    expect(r.warn.join(' ')).not.toMatch(/أكتر من المتوقع/);                          // and no "more than expected" warning
  });
  it('"as" the same variant is no exchange', () => {
    expect(returnLines([{ ref: 'a1', lines: ['S'] }], { a1: { S: { as: 'S', l: 1 } } })).toEqual([{ sku: 'S', q: 0, exp: 1, r: 0, d: 0, x: 0 }]);
  });
  it('extra pieces the customer sent are added to the variant, sound unless marked, added up with the order lines', () => {
    const lines = returnLines([{ ref: 'a1', lines: ['S'] }, { ref: 'b2', lines: ['S'] }], {}, { a1: [{ sku: 'S', n: 2, d: 1 }, { sku: 'XL', n: 1 }], b2: [{ sku: 'M', n: 0 }] });
    expect(lines.find((l) => l.sku === 'S')).toEqual({ sku: 'S', q: 0, exp: 4, r: 3, d: 1, x: 0 });
    expect(lines.find((l) => l.sku === 'XL')).toEqual({ sku: 'XL', q: 0, exp: 1, r: 1, d: 0, x: 0 });
    expect(lines.some((l) => l.sku === 'M')).toBe(false);                             // an empty extra is dropped
  });
  it('the pieces posted are exactly the pieces that came back, however they are mixed', () => {
    const lines = returnLines([{ ref: 'a1', lines: ['S', 'S'] }], { a1: { S: { as: 'L', x: 1 } } }, { a1: [{ sku: 'M', n: 2, d: 1 }] });
    const r = buildOp('RTN', { refs: ['a1'], counted: true }, lines, {} as never, '2026-11-12', '2026-11-12', (s) => s);
    expect(r.moves.reduce((a, m) => a + m.qty, 0)).toBe(4);   // 2 as L (1 scrap) + 2 extra M (1 for cleaning)
  });
});

describe('a partial delivery: pieces the customer kept', () => {
  const run = (o: typeof orders, m: Parameters<typeof returnLines>[1]) => buildOp('RTN', { refs: o.map((x) => x.ref), counted: true }, returnLines(o, m), {} as never, '2026-11-12', '2026-11-12', (s) => s);
  const sum = (r: ReturnType<typeof buildOp>, to: string) => r.moves.filter((m) => m.to === to).reduce((a, m) => a + m.qty, 0);
  it('they make no stock move at all: not back on the shelf, not lost', () => {
    const r = run(orders, { a1: { S: { p: 1, l: 1 } } });   // a1: one S kept, one S missing, M back; b2: S back
    expect([sum(r, 'READY'), sum(r, 'LOST'), r.moves.reduce((a, m) => a + m.qty, 0)]).toEqual([2, 1, 3]);
    expect(r.warn).toEqual(['الناقص 1 قطعة هيتسجل مفقود']); expect(r.ok).toBe(true);
    expect(run(orders, { a1: { S: { p: 2 } } }).warn).toEqual([]);
  });
  it('a variant kept whole leaves no line, and a mark past the pieces is cut', () => {
    expect(returnLines([orders[0]], { a1: { S: { p: 9 } } })).toEqual([{ sku: 'M', q: 0, exp: 1, r: 1, d: 0, x: 0 }]);
    expect(returnLines([orders[0]], { a1: { S: { d: 1, p: 5 } } })[0]).toEqual({ sku: 'S', q: 0, exp: 1, r: 0, d: 1, x: 0 });
  });
  it('one kept and the other sent back as another size', () => {
    expect(returnLines([orders[0]], { a1: { S: { p: 1, as: 'L' } } })).toEqual([{ sku: 'L', q: 0, exp: 1, r: 1, d: 0, x: 0 }, { sku: 'M', q: 0, exp: 1, r: 1, d: 0, x: 0 }]);
  });
  it('is shown on its order, and an order kept whole is not a return', () => {
    expect(orderMarks(['S', 'S', 'M'], { S: { p: 1 } })).toMatchObject({ mp: 1, ml: 0, plain: false });
    expect(keptWhole(['S', 'S', 'M'], { S: { p: 2 } })).toBe(false);
    expect(keptWhole(['S', 'S', 'M'], { S: { p: 2 }, M: { p: 1 } })).toBe(true);
    expect(keptWhole(['S'], { S: { p: 1 } }, [{ sku: 'L', n: 1 }])).toBe(false);   // kept it and sent back another piece
  });
});
