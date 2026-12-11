import { describe, expect, it } from 'vitest';
import { lateOrders } from './orders';
import type { Order } from './types';

const o = (ref: string, pickupId: string): Order => ({ ref, waybill: '', type: 'new', gov: '', total: 0, lines: ['A'], unmapped: [], pickupId, status: 'open' });

describe('lateOrders', () => {
  it('keeps open orders from a pickup before today, the oldest pickup first', () => {
    const days = new Map([['P1', '2026-12-10'], ['P2', '2026-12-08'], ['P3', '2026-12-12']]);
    const r = lateOrders([o('a2', 'P1'), o('a10', 'P1'), o('b', 'P2'), o('today', 'P3'), o('nopk', 'P9')], days, '2026-12-12');
    expect(r.map((x) => x.ref)).toEqual(['b', 'a2', 'a10']);   // today's pickup and an unknown pickup are not late
  });
});
