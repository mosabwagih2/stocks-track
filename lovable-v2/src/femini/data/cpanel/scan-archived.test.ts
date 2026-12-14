// A scan sheet finds the orders of hidden pickups (archived by «بداية جديدة»), as a return does: an open one ships and is
// taken out of the stock, on or after the day of the count; one shipped before is «already»; whoever ships by scan only
// marks it, never edits the archived pickup (Rules::checkArchivedShipping, mirrored in fake-server.ts).
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../seed.json';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';
import { matchScans } from '@/femini/domain/scan';
import { addDays, cairoToday } from '@/femini/domain/dates';

const T = cairoToday();
const COUNT = addDays(T, -2);
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const PACK: FakeUser = { id: 'u2', name: 'Ali', role: 'pack', perms: ['scan', 'returns'] };
const skus = seed.skus.slice(0, 4).map((k) => k.id);
const boot = (): Boot => ({
  rev: 1, csrf: 'x', user: ADMIN, files: [],
  state: { v: 3, moves: skus.map((sku, i) => ({ id: i + 1, t: Date.parse(`${COUNT}T08:00:00Z`), date: COUNT, sku, q: 5, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'النظام' })), mid: skus.length + 1, docs: [], did: 1, seq: {}, pickups: [], orders: [], emps: [], sup: { log: [], items: [], eid: 1 }, st: {}, costs: {}, alias: {}, img: {}, cat: { skus: seed.skus.slice(0, 4), models: [], archived: {}, names: {}, colors: [], sizes: [] }, lock: '', bk: null, shops: [], closes: [],
    archPk: [{ p: { id: 'P1', label: 'ب', date: addDays(T, -6), channel: 'VENDOOR', src: 'old.xlsx' }, by: 'النظام', at: '2026-01-01T00:00:00Z', fresh: `fresh-${COUNT}`, orders: [
      { ref: 'B1', wb: '9B1', st: 'open', lines: [skus[0], skus[0]], pk: 'P1', sc: null, bad: [] },
      { ref: 'B2', wb: '9B2', st: 'open', lines: [skus[1]], pk: 'P1', sc: null, bad: [] },
      { ref: 'B3', wb: '9B3', st: 'done', lines: [skus[2]], pk: 'P1', sc: { by: 'x', at: 1, doc: 'SCN-0001', date: addDays(T, -5) }, bad: [] }] }],
    archDocs: [], oldOrd: [], holds: [], settles: [], mkrec: [] } as unknown as Boot['state'],
});
const as = (srv: ReturnType<typeof createFakeServer>, u: FakeUser) => { setActor(u.name); return createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)); };
afterEach(() => setActor(null));

describe('a scan sheet with orders of a hidden pickup', () => {
  it('finds them: open ones ship, a shipped one is already recorded', async () => {
    const srv = createFakeServer(boot(), PACK); const r = as(srv, PACK);
    let s = await r.snapshot();
    const all = [...s.orders, ...s.archivedPickups.flatMap((a) => a.orders)];
    const m = matchScans([{ code: '9B1' }, { code: 'b2' }, { code: 'B3' }, { code: 'ZZ9' }] as never, all);
    expect(m).toMatchObject({ matched: ['B1', 'B2'], unknown: ['ZZ9'] });
    expect(m.already.map((x) => x.ref)).toEqual(['B3']);

    await expect(r.shipOrders({ refs: m.matched, employee: 'Ali', source: 'old.csv', file: null, date: addDays(T, -3) })).rejects.toThrow(/بداية جديدة/);
    const res = await r.shipOrders({ refs: m.matched, employee: 'Ali', source: 'scan.csv', file: null, date: T });
    expect(res).toMatchObject({ shipped: 2, pieces: 3 });
    s = await r.snapshot();
    expect(s.balances[skus[0]]?.READY).toBe(3);
    expect(s.balances[skus[1]]?.READY).toBe(4);
    const arch = s.archivedPickups[0];
    expect(arch.fresh).toBe(`fresh-${COUNT}`);
    expect(arch.orders.find((o) => o.ref === 'B1')).toMatchObject({ status: 'shipped', shippedBy: 'Ali', shipDoc: res.doc });
    expect(s.orders).toHaveLength(0);   // the old pickup stays hidden: nothing comes back to the live lists
    await expect(r.shipOrders({ refs: ['B1'], employee: 'Ali', source: 'again.csv', file: null, date: T })).rejects.toThrow();   // never twice
  });

  it('whoever ships by scan cannot otherwise edit the archived pickup', () => {
    const srv = createFakeServer(boot(), PACK);
    const row = (o0: Record<string, unknown>) => ({ p: { id: 'P1', label: 'ب', date: addDays(T, -6), channel: 'VENDOOR', src: 'old.xlsx' }, by: 'النظام', at: '2026-01-01T00:00:00Z', fresh: `fresh-${COUNT}`, orders: [
      { ref: 'B1', wb: '9B1', st: 'open', lines: [skus[0], skus[0]], pk: 'P1', sc: null, bad: [], ...o0 },
      { ref: 'B2', wb: '9B2', st: 'open', lines: [skus[1]], pk: 'P1', sc: null, bad: [] },
      { ref: 'B3', wb: '9B3', st: 'done', lines: [skus[2]], pk: 'P1', sc: { by: 'x', at: 1, doc: 'SCN-0001', date: addDays(T, -5) }, bad: [] }] });
    const send = (r: unknown) => srv.push({ since: 1, epoch: '', coll: { archPk: { up: [r] } } }) as { ok: boolean };
    expect(send(row({ lines: [skus[3]] })).ok).toBe(false);   // an edit
    expect(send(row({ st: 'cx' })).ok).toBe(false);           // a cancellation
  });
});
