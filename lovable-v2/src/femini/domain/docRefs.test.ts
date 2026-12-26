import { describe, expect, it } from 'vitest';
import { docRefs, refsOf, refsText } from './docRefs';
import type { MkPost } from './market';
import type { Doc, Order } from './types';

const order = (ref: string, more: Partial<Order> = {}): Order => ({ ref, waybill: `9${ref}`, type: 'new', gov: '', total: 0, lines: ['S', 'S'], unmapped: [], pickupId: 'p', status: 'shipped', ...more });
const doc = (no: string, hdr: Record<string, unknown> = {}): Doc => ({ no, type: no.slice(0, 3), date: '2026-12-20', by: 'Ali', status: 'done', hdr, lines: [] });
const post = (o: string, code: string, d: string, more: Partial<MkPost> = {}): MkPost => ({ id: `AMAZON|${o}${code}`, ch: 'AMAZON', order: o, item: code, code, date: '2026-12-20', qty: 1, pieces: [], doc: d, at: '', ...more });
const snap = {
  orders: [order('a1', { shipDoc: 'SCN-0001' }), order('a2', { shipDoc: 'SCN-0001', status: 'cancelled', cancel: { at: '', by: '', reason: '', was: 'shipped', returned: true, doc: 'CXL-0001' } })],
  archivedPickups: [{ pickup: { id: 'x', label: '', date: '', channel: '', source: '' }, orders: [order('old1', { shipDoc: 'SCN-0000' })] }],
  docs: [doc('RTN-0001', { refs: ['a1', 'old1', 'man:777'], marks: { a1: { S: { p: 1 } } } }), doc('RTN-0002', { parcels: [{ ref: 'zz', wb: '555' }, { ref: 'a2', wb: 'a2' }] }), doc('MKR-0001', { ch: 'NOON', order: 'NEG1', code: 'BR2' }), doc('SHP-0001', { shop: 'x' })],
  mkposts: [post('402-1', 'BR2-L', 'MKS-0001'), post('402-1', 'BR2-M', 'MKS-0001'), post('402-2', 'BR2-L', 'MKS-0001', { ret: { how: 'received', doc: 'MKR-0002', at: '', by: '', pieces: [], note: '' } }), post('402-3', 'BR2-L', '')],
} as unknown as Parameters<typeof docRefs>[0];

describe('the orders of an operation', () => {
  it('a customer return: each order with its waybill (archived and hand-typed ones too) and what the customer kept', () => {
    const r = refsOf(snap, 'RTN-0001');
    expect(r.map((x) => [x.code, x.waybill, !!x.live])).toEqual([['a1', '9a1', true], ['old1', '9old1', false], ['777', '', false]]);
    expect(r[0].marks).toMatchObject({ mp: 1, ml: 0 });
    expect(refsOf(snap, 'RTN-0002').map((x) => [x.code, x.waybill])).toEqual([['zz', '555'], ['a2', '9a2']]);
  });
  it('a scan and a cancel, from the orders themselves; a reversal is about the same orders', () => {
    expect(refsOf(snap, 'SCN-0001').map((x) => x.code)).toEqual(['a1', 'a2']); expect(refsOf(snap, 'SCN-0000').map((x) => x.code)).toEqual(['old1']);
    expect(refsOf(snap, 'CXL-0001').map((x) => x.waybill)).toEqual(['9a2']);
    expect(refsOf(snap, 'RTN-0001 (عكس)')).toBe(refsOf(snap, 'RTN-0001'));
  });
  it('Amazon and noon: each order once with its codes, out and back; a line still waiting is in no operation', () => {
    expect(refsOf(snap, 'MKS-0001')).toEqual([{ code: '402-1', waybill: '', ch: 'AMAZON', items: ['BR2-L', 'BR2-M'] }, { code: '402-2', waybill: '', ch: 'AMAZON', items: ['BR2-L'] }]);
    expect(refsOf(snap, 'MKR-0001')).toEqual([{ code: 'NEG1', waybill: '', ch: 'NOON', items: ['BR2'] }]); expect(refsOf(snap, 'MKR-0002').map((x) => x.code)).toEqual(['402-2']);
    expect([...docRefs(snap).values()].flat().some((x) => x.code === '402-3')).toBe(false);
  });
  it('is searched by code, waybill or item code; an operation about no order has none', () => {
    expect(refsText(refsOf(snap, 'MKS-0001'))).toContain('br2-m'); expect(refsText(refsOf(snap, 'RTN-0001'))).toContain('9a1');
    expect(refsOf(snap, 'SHP-0001')).toEqual([]);
  });
});
