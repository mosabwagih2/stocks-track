// «الرصيد لا يسمح»: no stock place goes below zero, in the app and on the server; Amazon / noon lines the shelf does not hold
// wait open for the employee; the size swap has its own permission.
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../seed.json';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';
import { addDays, cairoToday } from '@/femini/domain/dates';
import { shortfalls, balancesFromMoves } from '@/femini/domain/ledger';
import { expectedReturns } from '@/femini/domain/market';

const T = cairoToday();
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const skus = seed.skus.slice(0, 4).map((k) => k.id);
const boot = (): Boot => ({
  rev: 1, csrf: 'x', user: ADMIN, files: [],
  state: { v: 3, moves: skus.map((sku, i) => ({ id: i + 1, t: Date.parse(`${addDays(T, -10)}T08:00:00Z`), date: addDays(T, -10), sku, q: 20, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'النظام' })), mid: skus.length + 1, docs: [], did: 1, seq: {}, pickups: [], orders: [], emps: [], sup: { log: [], items: [], eid: 1 }, archPk: [], archDocs: [], oldOrd: [], holds: [], settles: [], mkrec: [], mkpost: [] },
} as unknown as Boot);
const as = (b: Boot, u: FakeUser) => { const srv = createFakeServer(b, u); setActor(u.name); return { srv, r: createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)) }; };
afterEach(() => setActor(null));
const ready = async (r: ReturnType<typeof createMemoryRepo>, sku: string) => (await r.snapshot()).balances[sku]?.READY ?? 0;

describe('shortfalls (the one rule, shared by the app and the local server)', () => {
  const b = balancesFromMoves([{ sku: 'A', qty: 5, from: 'EXT_OPEN', to: 'READY' }, { sku: 'B', qty: 2, from: 'READY', to: 'EXT_CH' }]);
  it('reports a place a batch takes below zero, adding up the same variant across lines', () => {
    expect(shortfalls(b, [{ sku: 'A', qty: 3, from: 'READY', to: 'EXT_CH' }, { sku: 'A', qty: 3, from: 'READY', to: 'EXT_SHOP' }])).toEqual([{ sku: 'A', loc: 'READY', have: 5, after: -1 }]);
    expect(shortfalls(b, [{ sku: 'A', qty: 5, from: 'READY', to: 'DIRTY' }])).toEqual([]);
  });
  it('never blocks what only adds to a place, even one already negative from before the rule', () => {
    expect(shortfalls(b, [{ sku: 'B', qty: 1, from: 'EXT_ADJ', to: 'READY' }])).toEqual([]);
    expect(shortfalls(b, [{ sku: 'B', qty: 1, from: 'READY', to: 'EXT_CH' }])).toEqual([{ sku: 'B', loc: 'READY', have: -2, after: -3 }]);
  });
  it('a batch that puts pieces back before taking them out (re-dating a sheet) nets out', () => {
    const c = balancesFromMoves([{ sku: 'A', qty: 1, from: 'EXT_OPEN', to: 'READY' }]);
    expect(shortfalls(c, [{ sku: 'A', qty: 4, from: 'EXT_CH', to: 'READY' }, { sku: 'A', qty: 4, from: 'READY', to: 'EXT_CH' }])).toEqual([]);
  });
});

describe('the server refuses a push that leaves a place below zero', () => {
  it('even when the page that sent it believed the stock was there', () => {
    const srv = createFakeServer(boot(), ADMIN);
    const mv = (q: number) => ({ id: 900, t: 0, date: T, sku: skus[0], q, from: 'READY', to: 'EXT_SHOP', type: 'SHP', doc: 'SHP-0900', by: ADMIN.name });
    const over = srv.push({ since: 1, epoch: '', moves: [mv(21)] }) as { ok: boolean; error?: string };
    expect(over).toMatchObject({ ok: false, error: 'negative_stock' });
    const fits = srv.push({ since: 1, epoch: '', moves: [mv(20)] }) as { ok: boolean; error?: string };
    expect(fits.error).not.toBe('negative_stock');   // refused for its missing document, not for the stock
  });
});

describe('the shop supply cannot go below zero', () => {
  it('more than READY is refused and nothing moves', async () => {
    const a = as(boot(), ADMIN);
    await expect(a.r.postOp({ type: 'SHP', date: T, hdr: { shop: 'المعادي' }, lines: [{ sku: skus[0], q: 21 }] })).rejects.toThrow();
    expect(await ready(a.r, skus[0])).toBe(20);
    await a.r.postOp({ type: 'SHP', date: T, hdr: { shop: 'المعادي' }, lines: [{ sku: skus[0], q: 20 }] });
    expect(await ready(a.r, skus[0])).toBe(0);
  });
});

describe('Amazon / noon: a line the shelf does not hold waits open for the employee', () => {
  const line = (id: string, sku: string, qty: number) => ({ id: `AMAZON|${id}`, order: `O${id}`, item: id, code: 'FC-X-L', date: T, qty: 1, pieces: [{ sku, qty }] });
  it('is not taken out, never posts by itself (not even after the pieces arrive), and is confirmed by hand once the stock allows', async () => {
    const a = as(boot(), ADMIN); await a.r.snapshot();
    const r1 = await a.r.postMarketShip({ ch: 'AMAZON', items: [line('1', skus[2], 25), line('2', skus[3], 5)] });
    expect(r1).toMatchObject({ lines: 1, pieces: 5, waiting: 1 });
    let s = await a.r.snapshot();
    expect(s.balances[skus[2]]?.READY).toBe(20);   // untouched
    expect(s.balances[skus[3]]?.READY).toBe(15);   // the line that fits left as before
    expect(s.mkposts.find((p) => p.item === '1')).toMatchObject({ doc: '', wait: { at: expect.any(String) } });
    // the order is not expected back: it never left the stock; and no return can be taken on it
    expect(expectedReturns([{ ch: 'AMAZON', order: 'O1', item: '1', sku: 'FC-X-L', qty: 1, state: 'back', status: 'RTO', date: T } as never], [], new Map(s.mkposts.map((p) => [p.id, p])))).toEqual([]);
    await expect(a.r.postOp({ type: 'RTN', date: T, hdr: { refs: ['AMAZON|1'], counted: true, mk: { 'AMAZON|1': { ch: 'AMAZON', order: 'O1', code: 'FC-X-L', lines: [skus[2]] } } }, lines: [] })).rejects.toThrow(/مستني/);
    await expect(a.r.confirmMarketWaiting({ id: 'AMAZON|1' })).rejects.toThrow('الرصيد لا يسمح');
    // the pieces arrive (a count here): the line still waits, the sheet does not post it again
    await a.r.postOp({ type: 'CNT', date: T, hdr: { state: 'READY', cnt: { [skus[2]]: 30 }, snap: { [skus[2]]: 20 }, reveal: true }, lines: [] });
    expect(await a.r.postMarketShip({ ch: 'AMAZON', items: [line('1', skus[2], 25)] })).toBeNull();
    s = await a.r.snapshot();
    expect(s.balances[skus[2]]?.READY).toBe(30); expect(s.mkposts.find((p) => p.item === '1')?.wait).toBeTruthy();
    // the employee confirms it
    const c = await a.r.confirmMarketWaiting({ id: 'AMAZON|1' });
    s = await a.r.snapshot();
    expect(s.balances[skus[2]]?.READY).toBe(5);
    const p = s.mkposts.find((x) => x.item === '1')!;
    expect(p.wait).toBeUndefined(); expect(p.doc).toBe(c.doc); expect(p.waited).toBeTruthy();
    await expect(a.r.confirmMarketWaiting({ id: 'AMAZON|1' })).rejects.toThrow(/مش مستني/);
  });
});

describe('the size swap: one side asks, the other approves', () => {
  const MGR: FakeUser = { id: 'm', name: 'Abdallah', role: 'manager', perms: ['scan'] };
  const WH: FakeUser = { id: 'p', name: 'Ali', role: 'pack', perms: ['scan', 'returns', 'swap'] };
  const SUP: FakeUser = { id: 's', name: 'Sara', role: 'sup', perms: ['count'] };
  const lines = [{ sku: skus[0], q: 2, to: skus[1] }];
  /** the same server data, signed in as someone else (as another person opening the site) */
  const next = (prev: ReturnType<typeof as>, u: FakeUser) => as(prev.srv.bootNow(), u);
  it('a swap is never recorded straight away, not even by the admin', async () => {
    const a = as(boot(), ADMIN); await a.r.snapshot();
    await expect(a.r.postOp({ type: 'SWP', date: T, hdr: {}, lines })).rejects.toThrow(/الطرف التاني/);
    expect(await ready(a.r, skus[0])).toBe(20);
  });
  it('the manager asks, the warehouse approves: the stock moves once, as asked', async () => {
    const m = as(boot(), MGR); await m.r.snapshot();
    const id = await m.r.submitSwap({ date: T, hdr: {}, lines, side: 'mgr' });
    expect(await ready(m.r, skus[0])).toBe(20);
    await expect(m.r.reviewSwap({ id, ok: true, side: 'mgr' })).rejects.toThrow(/المخزن/);
    const a = next(m, ADMIN); await a.r.snapshot();
    await expect(a.r.reviewSwap({ id, ok: true, side: 'mgr' })).rejects.toThrow();   // the admin is the manager's side too
    const w = next(m, WH); await w.r.snapshot();
    const res = await w.r.reviewSwap({ id, ok: true, side: 'wh' });
    expect(res?.pieces).toBe(2);   // two pieces changed size, not four
    const s = await w.r.snapshot();
    expect(s.docs.find((x) => x.no === res!.doc)!.hdr.pieces).toBe(2);
    expect(s.balances[skus[0]].READY).toBe(18); expect(s.balances[skus[1]].READY).toBe(22);
    const doc = s.docs.find((x) => x.no === res!.doc)!;
    expect(doc.hdr).toMatchObject({ requestedBy: 'Abdallah', approvedBy: 'Ali', fromDraft: id });
    expect((s.drafts ?? []).some((x) => x.id === id)).toBe(false);
  });
  it('the warehouse asks, the manager approves; the warehouse cannot approve its own, nor can a lookalike request', async () => {
    const w = as(boot(), WH); await w.r.snapshot();
    const id = await w.r.submitSwap({ date: T, hdr: {}, lines, side: 'wh' });
    await expect(w.r.reviewSwap({ id, ok: true, side: 'wh' })).rejects.toThrow(/المدير/);
    // claiming the manager's side does not work: the server knows who sent it
    await expect(w.r.submitSwap({ id, date: T, hdr: {}, lines, side: 'mgr' })).rejects.toThrow(/جهة/);
    const c = next(w, SUP); await c.r.snapshot();   // «count» is the warehouse side too
    await expect(c.r.reviewSwap({ id, ok: true, side: 'wh' })).rejects.toThrow();
    const m = next(w, MGR); await m.r.snapshot();
    expect((await m.r.reviewSwap({ id, ok: true, side: 'mgr' }))?.pieces).toBe(2);
    expect(await ready(m.r, skus[1])).toBe(22);
  });
  it('sent back with a reason, then sent again and approved; it can be approved once only', async () => {
    const m = as(boot(), MGR); await m.r.snapshot();
    const id = await m.r.submitSwap({ date: T, hdr: {}, lines, side: 'mgr', note: 'المقاس غلط' });
    const w = next(m, WH); await w.r.snapshot();
    await expect(w.r.reviewSwap({ id, ok: false, side: 'wh' })).rejects.toThrow(/سبب/);
    await w.r.reviewSwap({ id, ok: false, side: 'wh', note: 'خليها 1' });
    const m2 = next(w, MGR); const s = await m2.r.snapshot();
    expect((s.drafts ?? []).find((x) => x.id === id)?.hdr.review).toMatchObject({ state: 'rejected', side: 'mgr' });
    await m2.r.submitSwap({ id, date: T, hdr: {}, lines: [{ ...lines[0], q: 1 }], side: 'mgr' });
    const w2 = next(m2, WH); await w2.r.snapshot();
    expect((await w2.r.reviewSwap({ id, ok: true, side: 'wh' }))?.pieces).toBe(1);
    await expect(w2.r.reviewSwap({ id, ok: true, side: 'wh' })).rejects.toThrow();
    expect(await ready(w2.r, skus[0])).toBe(19);
  });
  it('a role without «swap» or «count» cannot ask', async () => {
    const f = as(boot(), { id: 'f', name: 'Fac', role: 'factory', perms: ['mfg'] }); await f.r.snapshot();
    await expect(f.r.submitSwap({ date: T, hdr: {}, lines, side: 'wh' })).rejects.toThrow();
  });
  it('the stock is checked again when approving: two requests on the same pieces, the second is refused', async () => {
    const m = as(boot(), MGR); await m.r.snapshot();
    const a = await m.r.submitSwap({ date: T, hdr: {}, lines: [{ sku: skus[0], q: 15, to: skus[1] }], side: 'mgr' });
    const b = await m.r.submitSwap({ date: T, hdr: {}, lines: [{ sku: skus[0], q: 15, to: skus[2] }], side: 'mgr' });
    const w = next(m, WH); await w.r.snapshot();
    expect((await w.r.reviewSwap({ id: a, ok: true, side: 'wh' }))?.pieces).toBe(15);
    await expect(w.r.reviewSwap({ id: b, ok: true, side: 'wh' })).rejects.toThrow();
    expect(await ready(w.r, skus[0])).toBe(5);
  });
});
