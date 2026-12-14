// Amazon / noon returns need the manager's approval (Rules.php: MKR needs «retok», mirrored in fake-server.ts): the warehouse
// counts the return that came back, it waits with the counter's name, and only the approval moves the stock.
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../seed.json';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';
import { addDays, cairoToday } from '@/femini/domain/dates';
import { expectedReturns } from '@/femini/domain/market';

const T = cairoToday();
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const WORKER: FakeUser = { id: 'u5', name: 'عبدالله', role: 'pack', perms: ['scan', 'returns'] };
const sku = seed.skus[0].id;
const boot = (): Boot => ({
  rev: 1, csrf: 'x', user: ADMIN, files: [],
  state: { v: 3, moves: [{ id: 1, t: Date.parse(`${addDays(T, -10)}T08:00:00Z`), date: addDays(T, -10), sku, q: 20, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'النظام' }], mid: 2, docs: [], did: 1, seq: {}, pickups: [], orders: [], emps: [], sup: { log: [], items: [], eid: 1 }, archPk: [], archDocs: [], oldOrd: [], holds: [], settles: [], mkrec: [], mkpost: [] },
} as unknown as Boot);
const as = (b: Boot, u: FakeUser) => { const srv = createFakeServer(b, u); setActor(u.name); return { srv, r: createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)) }; };
afterEach(() => setActor(null));
const ID = 'AMAZON|1';
const back = [{ sku, qty: 2, to: 'READY' }];

/** the admin's page: two pieces left for an Amazon order */
async function shipped() {
  const a = as(boot(), ADMIN); await a.r.snapshot();
  await a.r.postMarketShip({ ch: 'AMAZON', items: [{ id: ID, order: '402-1', item: '1', code: 'FC-X-L', date: T, qty: 1, pieces: [{ sku, qty: 2 }] }] });
  return a;
}

describe('Amazon / noon returns wait for the manager', () => {
  it('the warehouse counts it: nothing moves, it waits with the counter’s name, and stays expected', async () => {
    const a = await shipped();
    const w = as(a.srv.bootNow(), WORKER);
    expect(await w.r.countMarketReturn({ id: ID, pieces: back, note: 'كيس مفتوح' })).toEqual({ pieces: 2 });
    const s = await w.r.snapshot();
    expect(s.balances[sku]?.READY).toBe(18);
    expect(s.mkposts[0].count).toMatchObject({ state: 'pending', by: 'عبدالله', note: 'كيس مفتوح', pieces: back });
    expect(s.mkposts[0].ret ?? null).toBeNull();
    const exp = expectedReturns([{ ch: 'AMAZON', order: '402-1', item: '1', sku: 'FC-X-L', qty: 1, state: 'back', status: 'RTO', date: T } as never], [], new Map(s.mkposts.map((p) => [p.id, p])));
    expect(exp[0].count).toMatchObject({ state: 'pending', by: 'عبدالله' });
    await expect(w.r.countMarketReturn({ id: ID, pieces: back, note: '' })).rejects.toThrow(/مستني موافقة/);
  });

  it('the warehouse cannot move the stock itself (the server refuses MKR without «retok»)', async () => {
    const a = await shipped();
    const w = as(a.srv.bootNow(), WORKER);
    await expect(w.r.receiveMarketReturn({ id: ID, pieces: back, note: '' })).rejects.toThrow();
    const w2 = as(a.srv.bootNow(), WORKER);
    await w2.r.countMarketReturn({ id: ID, pieces: back, note: '' });
    await expect(w2.r.reviewMarketReturn({ id: ID, ok: true })).rejects.toThrow();   // counted, but approving is not theirs
    const s = await as(w2.srv.bootNow(), ADMIN).r.snapshot();
    expect(s.balances[sku]?.READY).toBe(18);
    expect(s.mkposts[0].count?.state).toBe('pending');
  });

  it('approved: the pieces go in today, and the document keeps who counted and who approved', async () => {
    const a = await shipped();
    const w = as(a.srv.bootNow(), WORKER);
    await w.r.countMarketReturn({ id: ID, pieces: back, note: '' });
    const m = as(w.srv.bootNow(), ADMIN);
    expect(await m.r.reviewMarketReturn({ id: ID, ok: true })).toMatchObject({ pieces: 2 });
    const s = await m.r.snapshot();
    expect(s.balances[sku]?.READY).toBe(20);
    expect(s.mkposts[0].ret).toMatchObject({ how: 'received' }); expect(s.mkposts[0].count).toBeUndefined();
    expect(s.docs.find((x) => x.type === 'MKR')?.hdr).toMatchObject({ countedBy: 'عبدالله', approvedBy: 'Mosab', order: '402-1' });
  });

  it('sent back: a reason is required, nothing moves, and the warehouse counts it again', async () => {
    const a = await shipped();
    const w = as(a.srv.bootNow(), WORKER);
    await w.r.countMarketReturn({ id: ID, pieces: back, note: '' });
    const m = as(w.srv.bootNow(), ADMIN);
    await expect(m.r.reviewMarketReturn({ id: ID, ok: false })).rejects.toThrow(/سبب/);
    expect(await m.r.reviewMarketReturn({ id: ID, ok: false, note: 'اعدهم تاني' })).toBeNull();
    const w2 = as(m.srv.bootNow(), WORKER);
    let s = await w2.r.snapshot();
    expect(s.balances[sku]?.READY).toBe(18);
    expect(s.mkposts[0].count).toMatchObject({ state: 'rejected', notes: [{ kind: 'send' }, { kind: 'reject', by: 'Mosab', text: 'اعدهم تاني' }] });
    await w2.r.countMarketReturn({ id: ID, pieces: [{ sku, qty: 1, to: 'DIRTY' }], note: 'واحدة بس' });
    s = await w2.r.snapshot();
    expect(s.mkposts[0].count).toMatchObject({ state: 'pending', pieces: [{ sku, qty: 1, to: 'DIRTY' }] });
  });

  it('the approver may still record a return straight away; closing one drops its count', async () => {
    const a = await shipped();
    expect(await a.r.receiveMarketReturn({ id: ID, pieces: back, note: '' })).toMatchObject({ pieces: 2 });
    expect((await a.r.snapshot()).balances[sku]?.READY).toBe(20);
    const b = await shipped();
    const w = as(b.srv.bootNow(), WORKER);
    await w.r.countMarketReturn({ id: ID, pieces: back, note: '' });
    const m = as(w.srv.bootNow(), ADMIN);
    await m.r.closeMarketReturn({ id: ID, note: 'استرداد فلوس بس' });
    const s = await m.r.snapshot();
    expect(s.mkposts[0].ret).toMatchObject({ how: 'none' }); expect(s.mkposts[0].count).toBeUndefined();
  });
});
