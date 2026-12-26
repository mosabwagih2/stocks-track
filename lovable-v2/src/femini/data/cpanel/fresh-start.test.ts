// «بداية جديدة»: old pickups are archived for returns only — found by a return, never listed or restored, never returned twice.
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
const FACTORY: FakeUser = { id: 'u3', name: 'المصنع', role: 'factory', perms: ['mfg'] };
const SUP: FakeUser = { id: 'u4', name: 'Ali', role: 'sup', perms: ['receive', 'scan'] };
const skus = seed.skus.slice(0, 4).map((k) => k.id);
const boot = (): Boot => ({
  rev: 1, csrf: 'x', user: ADMIN, files: [],
  state: { v: 3, moves: skus.map((sku, i) => ({ id: i + 1, t: Date.parse(`${addDays(T, -10)}T08:00:00Z`), date: addDays(T, -10), sku, q: 20, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'النظام' })), mid: skus.length + 1, docs: [], did: 1, seq: {}, pickups: [], orders: [], emps: [], sup: { log: [], items: [], eid: 1 }, st: {}, costs: {}, alias: {}, img: {}, cat: { skus: seed.skus.slice(0, 4), models: [], archived: {}, names: {}, colors: [], sizes: [] }, lock: '', bk: null, shops: [], closes: [], archPk: [{ p: { id: 'P1', label: 'ب', date: addDays(T, -5), channel: 'VENDOOR', src: 'old.xlsx' }, by: 'النظام', at: '2026-01-01T00:00:00Z', fresh: `fresh-${T}`, orders: [
    { ref: 'A1', wb: '9A1', st: 'done', lines: [skus[0]], pk: 'P1', sc: { by: 'x', doc: 'SCN-0001', date: addDays(T, -5) }, bad: [] },   // written without its time: must still open
    { ref: 'A2', wb: '9A2', st: 'done', lines: [skus[1]], pk: 'P1', sc: { by: 'x', at: 1, doc: 'SCN-0001', date: addDays(T, -5) }, rt: { doc: 'RTN-0009', date: addDays(T, -2), exp: 1 }, bad: [] }] }], archDocs: [], oldOrd: [], holds: [], settles: [], mkrec: [], mkpost: [], mfg: [] } as never,
});
const as = (b: Boot, u: FakeUser) => { const srv = createFakeServer(b, u); setActor(u.name); return { srv, r: createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)) }; };
afterEach(() => setActor(null));


describe('after a fresh start', () => {
  it('a return finds the old order, once; the old pickup is never listed or restored', async () => {
    const a = as(boot(), ADMIN); let s = await a.r.snapshot();
    expect(s.archivedPickups[0]).toMatchObject({ fresh: `fresh-${T}`, pickup: { id: 'P1' } });
    await expect(a.r.restoreArchive('pickup', 'P1')).rejects.toThrow(/بداية جديدة/);
    await expect(a.r.postOp({ type: 'RTN', date: T, hdr: { refs: ['A2'], counted: true }, lines: [{ sku: skus[1], q: 0, exp: 1, r: 1, d: 0, x: 0 }] })).rejects.toThrow(/قبل كده/);
    await a.r.postOp({ type: 'RTN', date: T, hdr: { refs: ['A1'], counted: true }, lines: [{ sku: skus[0], q: 0, exp: 1, r: 1, d: 0, x: 0 }] });
    s = await a.r.snapshot();
    expect(s.balances[skus[0]]?.READY).toBe(21);
    await expect(a.r.postOp({ type: 'RTN', date: T, hdr: { refs: ['A1'], counted: true }, lines: [{ sku: skus[0], q: 0, exp: 1, r: 1, d: 0, x: 0 }] })).rejects.toThrow(/قبل كده/);
  });
});

describe('Amazon / noon after a fresh start', () => {
  it('an order of a day before it is recorded as left without touching the stock; from its day on, it is taken out', async () => {
    const a = as(boot(), ADMIN); await a.r.snapshot();
    const it = (id: string, date: string) => ({ id: `AMAZON|${id}`, order: `O${id}`, item: id, code: 'FC-X-L', date, qty: 1, pieces: [{ sku: skus[2], qty: 2 }] });
    const r1 = await a.r.postMarketShip({ ch: 'AMAZON', items: [it('1', addDays(T, -1))] });
    expect(r1).toMatchObject({ doc: '', pieces: 0 });
    let s = await a.r.snapshot();
    expect(s.balances[skus[2]]?.READY).toBe(20);
    expect(s.mkposts.find((p) => p.item === '1')).toMatchObject({ pre: true, doc: '' });
    await a.r.postMarketShip({ ch: 'AMAZON', items: [it('1', addDays(T, -1)), it('2', T)] });   // the old one is not taken twice
    s = await a.r.snapshot();
    expect(s.balances[skus[2]]?.READY).toBe(18);
    { const p = (await a.r.snapshot()).mkposts.find((x) => x.id === 'AMAZON|1')!; await a.r.postOp({ type: 'RTN', date: T, hdr: { refs: [p.id], counted: true, mk: { [p.id]: { ch: 'AMAZON', order: p.order, code: p.code, lines: [skus[2], skus[2]] } } }, lines: [] }); }   // its return still comes in
    s = await a.r.snapshot();
    expect(s.balances[skus[2]]?.READY).toBe(20);
  });
});
