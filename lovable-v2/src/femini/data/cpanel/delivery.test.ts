// Factory deliveries: only the factory writes what it sent; the warehouse only answers (all / part / none); notes both ways.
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
const FACTORY: FakeUser = { id: 'u3', name: 'المصنع', role: 'factory', perms: ['mfg', 'fdsend'] };
const SUP: FakeUser = { id: 'u4', name: 'Ali', role: 'sup', perms: ['receive', 'scan'] };
const skus = seed.skus.slice(0, 4).map((k) => k.id);
const boot = (): Boot => ({
  rev: 1, csrf: 'x', user: ADMIN, files: [],
  state: { v: 3, moves: skus.map((sku, i) => ({ id: i + 1, t: Date.parse(`${addDays(T, -10)}T08:00:00Z`), date: addDays(T, -10), sku, q: 20, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'النظام' })), mid: skus.length + 1, docs: [], did: 1, seq: {}, pickups: [], orders: [], emps: [], sup: { log: [], items: [], eid: 1 }, st: {}, costs: {}, alias: {}, img: {}, cat: { skus: seed.skus.slice(0, 4), models: [], archived: {}, names: {}, colors: [], sizes: [] }, lock: '', bk: null, shops: [], closes: [], archPk: [], archDocs: [], oldOrd: [], holds: [], settles: [], mkrec: [], mkpost: [], mfg: [] } as never,
});
const as = (b: Boot, u: FakeUser) => { const srv = createFakeServer(b, u); setActor(u.name); return { srv, r: createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)) }; };
afterEach(() => setActor(null));


describe('factory deliveries', () => {
  it('the factory sends, the warehouse receives part of it, and only that part enters the stock', async () => {
    const f = as(boot(), FACTORY); await f.r.snapshot();
    const id = await f.r.sendDelivery({ lines: [{ sku: skus[0], q: 10 }, { sku: skus[1], q: 5 }], note: 'تشغيلة الأسود' });
    await expect(f.r.receiveDelivery({ id, kind: 'full' })).rejects.toThrow();   // the factory cannot receive its own delivery

    const w = as(f.srv.bootNow(), SUP); await w.r.snapshot();
    await expect(w.r.sendDelivery({ lines: [{ sku: skus[2], q: 3 }] })).rejects.toThrow();   // the warehouse cannot add a delivery
    await expect(w.r.receiveDelivery({ id, kind: 'partial', got: { 'NOPE-X-L': 1 } })).rejects.toThrow(/الكتالوج/);   // only catalog items
    // what came: 8 of the first (2 missing), the second as sent, and 2 of another item that was not sent (a wrong colour)
    const res = await w.r.receiveDelivery({ id, kind: 'partial', got: { [skus[0]]: 8, [skus[1]]: 5, [skus[2]]: 2 }, note: 'ناقص 2 أسود، وجه 2 لون غلط' });
    expect(res).toMatchObject({ status: 'partial', pieces: 15 });
    let s = await w.r.snapshot();
    expect(s.balances[skus[0]]?.READY).toBe(28); expect(s.balances[skus[1]]?.READY).toBe(25); expect(s.balances[skus[2]]?.READY).toBe(22);
    expect(s.deliveries.find((x) => x.id === id)).toMatchObject({ status: 'partial', recv: { by: SUP.name } });
    await expect(w.r.receiveDelivery({ id, kind: 'full' })).rejects.toThrow();   // answered once

    const f2 = as(w.srv.bootNow(), FACTORY); await f2.r.snapshot();
    await f2.r.noteDelivery(id, 'الـ 2 هيوصلوا بكرة');
    await expect(f2.r.deleteDelivery(id)).rejects.toThrow();   // received: it stays
    s = await f2.r.snapshot();
    expect(s.deliveries.find((x) => x.id === id)?.notes.map((n) => n.by)).toEqual([SUP.name, FACTORY.name]);
  });

  it('nothing received moves nothing, and a delivery written by mistake can be taken back while it waits', async () => {
    const f = as(boot(), FACTORY); await f.r.snapshot();
    const a = await f.r.sendDelivery({ lines: [{ sku: skus[0], q: 4 }] });
    const b = await f.r.sendDelivery({ lines: [{ sku: skus[1], q: 4 }] });
    await f.r.deleteDelivery(b);
    const w = as(f.srv.bootNow(), SUP); await w.r.snapshot();
    expect((await w.r.snapshot()).deliveries.map((x) => x.id)).toEqual([a]);
    await w.r.receiveDelivery({ id: a, kind: 'none', note: 'العربية ما وصلتش' });
    const s = await w.r.snapshot();
    expect(s.balances[skus[0]]?.READY).toBe(20);
    expect(s.deliveries[0]).toMatchObject({ status: 'none', recv: { doc: null } });
  });
});

describe('delivery numbers and who confirms', () => {
  it('each delivery has its own number (#001, #002 …); whoever sent it never confirms it', async () => {
    const m: FakeUser = { id: 'u5', name: 'مدير', role: 'manager', perms: ['fdsend', 'receive'] };
    const a = as(boot(), m); await a.r.snapshot();
    const one = await a.r.sendDelivery({ lines: [{ sku: skus[0], q: 2 }] });
    const two = await a.r.sendDelivery({ lines: [{ sku: skus[1], q: 2 }] });
    const s = await a.r.snapshot();
    expect(s.deliveries.map((x) => [x.id === one ? 'one' : x.id === two ? 'two' : '?', x.no])).toEqual([['one', 1], ['two', 2]]);
    await expect(a.r.receiveDelivery({ id: one, kind: 'full' })).rejects.toThrow(/حد تاني/);   // the manager sent it: someone else confirms
    const w = as(a.srv.bootNow(), SUP); await w.r.snapshot();
    await expect(w.r.receiveDelivery({ id: one, kind: 'none' })).rejects.toThrow(/ليه/);   // «ما استلمتش» says why
    await w.r.receiveDelivery({ id: one, kind: 'full' });
    expect((await w.r.snapshot()).deliveries.find((x) => x.id === one)?.status).toBe('full');
  });
});

describe('delivery drafts', () => {
  it('a draft is shared, has no number, counts nowhere, and becomes the delivery when sent', async () => {
    const f = as(boot(), FACTORY); await f.r.snapshot();
    const a = await f.r.sendDelivery({ lines: [{ sku: skus[0], q: 2 }] });
    const id = await f.r.saveDeliveryDraft({ lines: [{ sku: skus[1], q: 3 }], note: 'نص الشحنة' });
    let s = await f.r.snapshot();
    expect(s.deliveries.map((x) => x.id)).toEqual([a]);   // not a delivery yet
    expect(s.deliveryDrafts).toMatchObject([{ id, status: 'draft', lines: [{ sku: skus[1], q: 3 }] }]);
    expect(s.deliveryDrafts[0].no).toBeUndefined();

    // another factory user sees it on the server and carries on from where it stopped
    const g = as(f.srv.bootNow(), { ...FACTORY, id: 'u5', name: 'محمد' });
    s = await g.r.snapshot(); expect(s.deliveryDrafts.map((x) => x.id)).toEqual([id]);
    await g.r.saveDeliveryDraft({ id, lines: [{ sku: skus[2], q: 1 }, { sku: skus[1], q: 3 }], note: 'نص الشحنة' });
    const w = as(g.srv.bootNow(), SUP); await w.r.snapshot();
    await expect(w.r.receiveDelivery({ id, kind: 'full' })).rejects.toThrow();   // a draft cannot be received
    await expect(w.r.saveDeliveryDraft({ lines: [{ sku: skus[0], q: 1 }] })).rejects.toThrow();   // nor written by the warehouse

    const g2 = as(w.srv.bootNow(), { ...FACTORY, id: 'u5', name: 'محمد' }); await g2.r.snapshot();
    expect(await g2.r.sendDelivery({ lines: [{ sku: skus[2], q: 1 }, { sku: skus[1], q: 3 }], draft: id })).toBe(id);
    s = await g2.r.snapshot();
    expect(s.deliveryDrafts).toEqual([]);
    expect(s.deliveries.find((x) => x.id === id)).toMatchObject({ status: 'sent', no: 2, by: 'محمد' });
    await expect(g2.r.saveDeliveryDraft({ id, lines: [{ sku: skus[0], q: 1 }] })).rejects.toThrow(/اتبعتت/);   // sent: no longer a draft

    const w2 = as(g2.srv.bootNow(), SUP); await w2.r.snapshot();
    await w2.r.receiveDelivery({ id, kind: 'full' });
    expect((await w2.r.snapshot()).balances[skus[1]]?.READY).toBe(23);
  });

  it('a draft can be deleted', async () => {
    const f = as(boot(), FACTORY); await f.r.snapshot();
    const id = await f.r.saveDeliveryDraft({ lines: [{ sku: skus[0], q: 1 }] });
    await f.r.deleteDelivery(id);
    expect((await f.r.snapshot()).deliveryDrafts).toEqual([]);
  });

  it('a form saving again and again (or saving, then closing) keeps one draft under the name it chose', async () => {
    const f = as(boot(), FACTORY); await f.r.snapshot();
    const name = `FD-${T}-dtest1`;
    await Promise.all([f.r.saveDeliveryDraft({ id: name, lines: [{ sku: skus[0], q: 1 }] }), f.r.saveDeliveryDraft({ id: name, lines: [{ sku: skus[0], q: 2 }] })]);
    await f.r.saveDeliveryDraft({ id: name, lines: [{ sku: skus[0], q: 3 }] });
    let s = await f.r.snapshot();
    expect(s.deliveryDrafts).toMatchObject([{ id: name, lines: [{ sku: skus[0], q: 3 }] }]);
    const g = as(f.srv.bootNow(), FACTORY); s = await g.r.snapshot();
    expect(s.deliveryDrafts.map((x) => x.id)).toEqual([name]);   // one draft on the server too
    await g.r.sendDelivery({ lines: [{ sku: skus[0], q: 3 }], draft: name });
    s = await g.r.snapshot(); expect(s.deliveryDrafts).toEqual([]); expect(s.deliveries.map((x) => x.id)).toEqual([name]);
  });
});
