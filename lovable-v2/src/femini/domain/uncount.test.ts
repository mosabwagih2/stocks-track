import { describe, expect, it } from 'vitest';
import { buildOp, uncount, type OpHdr } from './ops';

describe('removing one item from a count', () => {
  const b = { A: { READY: 176 }, B: { READY: 5 } } as never;
  const h: OpHdr = { state: 'READY', cnt: { A: 8, B: 7 }, snap: { A: 170, B: 5 }, reveal: true };
  const moves = (x: OpHdr) => buildOp('CNT', x, [], b, '2026-12-26', '2026-12-26', (s) => s).moves.map((m) => [m.sku, m.qty, m.from, m.to]);
  it('its difference is not recorded, the others stay as they were', () => {
    expect(moves(h)).toEqual([['A', 168, 'READY', 'EXT_ADJ'], ['B', 2, 'EXT_ADJ', 'READY']]);
    const x = uncount(h, 'A'); expect(x).toEqual({ state: 'READY', cnt: { B: 7 }, snap: { B: 5 }, reveal: true }); expect(moves(x)).toEqual([['B', 2, 'EXT_ADJ', 'READY']]);
    expect(h.cnt).toEqual({ A: 8, B: 7 });
  });
  it('the last one leaves an empty count, hidden again', () => { expect(uncount(uncount(h, 'A'), 'B')).toEqual({ state: 'READY', cnt: {}, snap: {}, reveal: false }); });
});
