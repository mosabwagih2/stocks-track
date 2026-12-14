// A customer return: the warehouse sorts it and sends it; only someone who approves returns («retok») moves its stock.
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../seed.json';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';
import { addDays, cairoToday } from '@/femini/domain/dates';

const T = cairoToday();
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const PACK: FakeUser = { id: 'u2', name: 'Ali', role: 'pack', perms: ['scan', 'returns'] };
const skus = seed.skus.slice(0, 4).map((k) => k.id);
const boot = (): Boot => ({
  rev: 1, csrf: 'x', user: ADMIN, files: [],
  state: { v: 3, moves: skus.map((sku, i) => ({ id: i + 1, t: Date.parse(`${addDays(T, -10)}T08:00:00Z`), date: addDays(T, -10), sku, q: 20, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'النظام' })), mid: skus.length + 1, docs: [], did: 1, seq: {}, pickups: [], orders: [], emps: [], sup: { log: [], items: [], eid: 1 }, st: {}, costs: {}, alias: {}, img: {}, cat: { skus: seed.skus.slice(0, 4), models: [], archived: {}, names: {}, colors: [], sizes: [] }, lock: '', bk: null, shops: [], closes: [], archPk: [], archDocs: [], oldOrd: [], holds: [], settles: [], mkrec: [], mkpost: [], mfg: [] } as never,
});
const as = (b: Boot, u: FakeUser) => { const srv = createFakeServer(b, u); setActor(u.name); return { srv, r: createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)) }; };
afterEach(() => setActor(null));

describe('customer returns need approval', () => {
  it('the warehouse sends it, cannot confirm it; the approver confirms it and the stock moves then', async () => {
    const a = as(boot(), ADMIN); await a.r.snapshot();
    const ord = (ref: string, lines: string[]) => ({ ref, waybill: `9${ref}`, type: 'new' as const, gov: '', total: 0, lines, unmapped: [] });
    await a.r.importPickup({ label: 'ب', date: T, channel: 'VENDOOR', source: 'x', orders: [ord('A1', [skus[0], skus[1]])] });
    await a.r.shipOrders({ refs: ['A1'], employee: ADMIN.name, source: 'scan' });
    const lines = [{ sku: skus[0], q: 0, exp: 1, r: 1, d: 0, x: 0 }, { sku: skus[1], q: 0, exp: 1, r: 0, d: 1, x: 0 }];

    const p = as(a.srv.bootNow(), PACK); await p.r.snapshot();
    await expect(p.r.postOp({ type: 'RTN', date: T, hdr: { refs: ['A1'], counted: true }, lines })).rejects.toThrow();   // no approval: no stock moves
    const id = await p.r.submitReturn({ date: T, hdr: { refs: ['A1'], counted: true }, lines, note: 'قطعة فيها بقعة' });
    let s = await p.r.snapshot();
    expect(s.balances[skus[0]]?.READY).toBe(19);   // still out with the customer
    expect((s.drafts ?? []).find((x) => x.id === id)?.hdr.review).toMatchObject({ state: 'pending', by: PACK.name });

    const m = as(p.srv.bootNow(), ADMIN); await m.r.snapshot();
    await expect(m.r.reviewReturn({ id, ok: false, note: '' })).rejects.toThrow(/سبب/);   // sending back needs a reason
    await m.r.reviewReturn({ id, ok: false, note: 'راجع المقاس' });
    s = await m.r.snapshot(); expect((s.drafts ?? []).find((x) => x.id === id)?.hdr.review).toMatchObject({ state: 'rejected' });
    await m.r.noteReturn(id, 'تمام بعد المراجعة');
    const res = await m.r.reviewReturn({ id, ok: true, note: 'موافق' });
    s = await m.r.snapshot();
    expect(res?.doc).toMatch(/^RTN/);
    expect(s.balances[skus[0]]?.READY).toBe(20); expect(s.balances[skus[1]]?.DIRTY).toBe(1);
    const doc = s.docs.find((x) => x.no === res!.doc)!;
    expect(doc.hdr).toMatchObject({ sortedBy: PACK.name, approvedBy: ADMIN.name, fromDraft: id });
    expect((s.drafts ?? []).some((x) => x.id === id)).toBe(false);
    expect(s.orders.find((o) => o.ref === 'A1')?.returned?.doc).toBe(res!.doc);
  });

  it('the approver answers some orders: approved ones move stock, sent-back ones become their own return, the rest keep waiting', async () => {
    const a = as(boot(), ADMIN); await a.r.snapshot();
    const ord = (ref: string, lines: string[]) => ({ ref, waybill: `9${ref}`, type: 'new' as const, gov: '', total: 0, lines, unmapped: [] });
    await a.r.importPickup({ label: 'ب', date: T, channel: 'VENDOOR', source: 'x', orders: [ord('B1', [skus[0]]), ord('B2', [skus[1]]), ord('B3', [skus[2]])] });
    await a.r.shipOrders({ refs: ['B1', 'B2', 'B3'], employee: ADMIN.name, source: 'scan' });
    const refs = ['B1', 'B2', 'B3'];
    const marks = { B2: { [skus[1]]: { l: 1 } } };   // B2's piece never came back
    const lines = [{ sku: skus[0], q: 0, exp: 1, r: 1, d: 0, x: 0 }, { sku: skus[1], q: 0, exp: 1, r: 0, d: 0, x: 0 }, { sku: skus[2], q: 0, exp: 1, r: 1, d: 0, x: 0 }];

    const p = as(a.srv.bootNow(), PACK); await p.r.snapshot();
    const id = await p.r.submitReturn({ date: T, hdr: { refs, marks, counted: true }, lines });

    const m = as(p.srv.bootNow(), ADMIN); await m.r.snapshot();
    await expect(m.r.reviewReturnPart({ id, refs: ['B2'], ok: false, note: '' })).rejects.toThrow(/سبب/);
    const res = await m.r.reviewReturnPart({ id, refs: ['B1'], ok: true });
    let s = await m.r.snapshot();
    expect(res?.doc).toMatch(/^RTN/);
    expect(s.balances[skus[0]]?.READY).toBe(20);   // B1 came back
    expect(s.balances[skus[2]]?.READY).toBe(19);   // B3 still waiting
    expect(s.orders.find((o) => o.ref === 'B1')?.returned?.doc).toBe(res!.doc);
    expect(s.docs.find((x) => x.no === res!.doc)!.hdr).toMatchObject({ refs: ['B1'], sortedBy: PACK.name, approvedBy: ADMIN.name });
    let left = (s.drafts ?? []).find((x) => x.id === id)!;
    expect(left.hdr).toMatchObject({ refs: ['B2', 'B3'], review: { state: 'pending' } });

    await m.r.reviewReturnPart({ id, refs: ['B2'], ok: false, note: 'القطعة دي رجعت فعلا؟' });
    s = await m.r.snapshot();
    left = (s.drafts ?? []).find((x) => x.id === id)!;
    expect(left.hdr.refs).toEqual(['B3']);
    const back = (s.drafts ?? []).find((x) => x.id !== id && (x.hdr.refs as string[]).includes('B2'))!;
    expect(back.hdr).toMatchObject({ refs: ['B2'], marks, sheetsFrom: id, review: { state: 'rejected' } });

    // the warehouse corrects B2 and sends it again; the last order is approved (the whole of what is left)
    const p2 = as(m.srv.bootNow(), PACK); await p2.r.snapshot();
    await p2.r.submitReturn({ id: back.id, date: T, hdr: { refs: ['B2'], counted: true }, lines: [{ sku: skus[1], q: 0, exp: 1, r: 1, d: 0, x: 0 }] });
    const m2 = as(p2.srv.bootNow(), ADMIN); await m2.r.snapshot();
    await m2.r.reviewReturnPart({ id, refs: ['B3'], ok: true });
    const done = await m2.r.reviewReturnPart({ id: back.id, refs: ['B2'], ok: true });
    s = await m2.r.snapshot();
    expect(s.balances[skus[1]]?.READY).toBe(20); expect(s.balances[skus[2]]?.READY).toBe(20);
    expect(s.docs.find((x) => x.no === done!.doc)!.hdr.fromDraft).toBe(id);   // its sheets are kept under the first draft
    expect(s.drafts ?? []).toHaveLength(0);
  });
});
