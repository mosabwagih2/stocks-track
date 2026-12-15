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
    await expect(a.r.receiveMarketReturn({ id: 'AMAZON|1', pieces: [{ sku: skus[2], qty: 1, to: 'READY' }], note: '' })).rejects.toThrow(/مستني/);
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

describe('the size swap is the manager\'s alone', () => {
  const swap = async (u: FakeUser) => { const a = as(boot(), u); await a.r.snapshot(); return a.r.postOp({ type: 'SWP', date: T, hdr: {}, lines: [{ sku: skus[0], q: 2, to: skus[1] }] }); };
  it('the admin and a manager may swap', async () => {
    await expect(swap(ADMIN)).resolves.toBeTruthy();
    await expect(swap({ id: 'm', name: 'Abdallah', role: 'manager', perms: ['scan'] })).resolves.toBeTruthy();
  });
  it('anyone else is refused, even with «swap» or «count»', async () => {
    await expect(swap({ id: 'p', name: 'Ali', role: 'pack', perms: ['scan', 'returns', 'swap'] })).rejects.toThrow();
    await expect(swap({ id: 's', name: 'Sara', role: 'sup', perms: ['count', 'swap'] })).rejects.toThrow();
  });
  it('a swap cannot take more than the size holds', async () => {
    const a = as(boot(), ADMIN); await a.r.snapshot();
    await expect(a.r.postOp({ type: 'SWP', date: T, hdr: {}, lines: [{ sku: skus[0], q: 21, to: skus[1] }] })).rejects.toThrow();
  });
});
