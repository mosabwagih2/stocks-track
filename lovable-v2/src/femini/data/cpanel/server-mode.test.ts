// The server edition on a small server state (no live data needed): every action is pushed through the copy of the PHP
// rules (fake-server.ts), must be accepted, and a fresh load from the server must show exactly what the app shows.
import { suppliedLines, supplyState } from '@/femini/domain/shop';
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../seed.json';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import { isEmpty, mirrorFromBoot, toLovable, toPush, type Boot } from './v3';
import { addDays, cairoToday } from '@/femini/domain/dates';
import { violations } from '@/femini/test-utils/invariants';

const T = cairoToday();
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
/** whoever sends a delivery never confirms it: the warehouse supervisor receives it */
const SUP: FakeUser = { id: 'u9', name: 'Ali', role: 'sup', perms: ['receive', 'scan'] };
const asSup = (srv: ReturnType<typeof createFakeServer>) => { const s2 = createFakeServer(srv.bootNow(), SUP); setActor(SUP.name); return { srv: s2, r: createMemoryRepo(createServerBackend(s2.bootNow(), s2.transport)) }; };
const skus = seed.skus.slice(0, 12).map((k) => k.id);
const boot = (): Boot => ({
  rev: 1, csrf: 'x', user: ADMIN, files: [],
  state: { v: 3, moves: skus.map((sku, i) => ({ id: i + 1, t: Date.parse(`${addDays(T, -10)}T08:00:00Z`), date: addDays(T, -10), sku, q: 20, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'النظام', note: '' })), mid: skus.length + 1, docs: [], did: 1, seq: { OPN: 1 }, pickups: [], orders: [], emps: [], sup: { items: [], log: [], eid: 1 }, st: {}, costs: {}, alias: {}, img: {}, lock: addDays(T, -2), shops: [], closes: [], archPk: [], archDocs: [], oldOrd: [] },
});
const photo = () => new File(['x'], 'p.jpg', { type: 'image/jpeg' });
afterEach(() => setActor(null));

async function check(srv: ReturnType<typeof createFakeServer>, r: ReturnType<typeof createMemoryRepo>) {
  const s = await r.snapshot(); const fresh = toLovable(mirrorFromBoot(srv.bootNow()));
  expect(fresh.moves.length).toBe(s.moves.length);
  expect(fresh.orders.map((o) => [o.ref, o.status, o.shipDoc ?? null])).toEqual(s.orders.map((o) => [o.ref, o.status, o.shipDoc ?? null]));
  expect(fresh.docs.map((d) => [d.no, d.status])).toEqual(s.docs.map((d) => [d.no, d.status]));
  expect(violations(s)).toEqual([]);
  const m = mirrorFromBoot(srv.bootNow()); expect(isEmpty(toPush(toLovable(m), m, ADMIN.name))).toBe(true);
}

describe('server edition', () => {
  it('a model kept by the exact pickup code (FC-PAN6-Bundle) goes through the server rules and reloads identically', async () => {
    const srv = createFakeServer(boot(), ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    await r.snapshot(); await check(srv, r);
    await r.catalogNewModel({ code: 'FC-PAN6-Bundle', exact: true, name: 'بانتي', colors: ['احمر'], sizes: ['L'], minAlert: 0 }); await check(srv, r);
    const sku = (await r.snapshot()).skus.find((k) => k.model === 'FC-PAN6-Bundle')!.id;
    expect(sku).toMatch(/^FC-PAN6-Bundle-.+-L$/);
    await expect(r.postOp({ type: 'RCV', date: T, hdr: { ref: 'E1', declared: 5 }, lines: [{ sku, q: 5 }], photo: photo() })).rejects.toThrow();   // no receipt without a factory delivery
    const fd = await r.sendDelivery({ lines: [{ sku, q: 5 }] }); await check(srv, r);
    await expect(r.receiveDelivery({ id: fd, kind: 'full', photo: photo() })).rejects.toThrow(/حد تاني/);   // who sent it does not confirm it
    const w = asSup(srv); await w.r.snapshot();
    await w.r.receiveDelivery({ id: fd, kind: 'full', photo: photo() });
    const fresh = toLovable(mirrorFromBoot(w.srv.bootNow()));
    expect(fresh.cat.skus.some((k) => k.id === sku && k.model === 'FC-PAN6-Bundle')).toBe(true);   // the catalog came back from the server with the exact code
    expect((await w.r.snapshot()).balances[sku]?.READY).toBe(5);
  });

  it('a receipt recorded by mistake is reversed through the server rules and reloads identically', async () => {
    const srv = createFakeServer(boot(), ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    await r.snapshot(); await check(srv, r);
    const fd = await r.sendDelivery({ lines: [{ sku: skus[0], q: 4 }, { sku: skus[1], q: 3 }] });
    const w = asSup(srv); await w.r.snapshot();
    const doc = (await w.r.receiveDelivery({ id: fd, kind: 'full', photo: photo() })).doc!;
    expect((await w.r.snapshot()).balances[skus[0]]?.READY).toBe(24);
    await w.r.reverseReceive(doc);
    const fresh = toLovable(mirrorFromBoot(w.srv.bootNow()));
    expect(fresh.docs.find((d) => d.no === doc)?.status).toBe('reversed');
    expect(fresh.fdel?.find((x) => x.id === fd)?.status).toBe('sent');   // the delivery waits for the warehouse again
    expect((await w.r.snapshot()).balances[skus[0]]?.READY).toBe(20); expect((await w.r.snapshot()).balances[skus[1]]?.READY).toBe(20);
  });

  it('a page that boots with the wrong epoch after a restore reloads once, then stops and shows the error (no endless reload)', async () => {
    const srv = createFakeServer(boot(), ADMIN); setActor(ADMIN.name);
    srv.restore(srv.bootNow().state as unknown as Record<string, unknown>);
    // what the live server did: the page was handed an empty epoch while the server held the new one
    const reloads: number[] = []; const loc = globalThis.location; sessionStorage.clear();
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { ...loc, reload: () => reloads.push(1) } });
    try {
      for (let i = 0; i < 3; i++) {
        const r = createMemoryRepo(createServerBackend({ ...srv.bootNow(), epoch: '' }, srv.transport));
        await expect(r.moveState({ lines: [{ sku: skus[6], qty: 1 }], from: 'READY', to: 'DIRTY', reason: 'x' })).rejects.toThrow(/نسخة احتياطية/);
      }
      expect(reloads).toHaveLength(1);
    } finally { Object.defineProperty(globalThis, 'location', { configurable: true, value: loc }); sessionStorage.clear(); }
  });

  it('a working day goes through the server rules and reloads identically', async () => {
    const srv = createFakeServer(boot(), ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    await r.snapshot(); await check(srv, r);   // the automatic close of yesterday
    const ord = (ref: string, lines: string[]) => ({ ref, waybill: `9${ref}`, type: 'new' as const, gov: '', total: 0, lines, unmapped: [] });
    await r.importPickup({ label: 'ب', date: T, channel: 'VENDOOR', source: 'x', orders: [ord('A1', [skus[0], skus[1]]), ord('A2', [skus[2]]), ord('A3', [skus[3]])] }); await check(srv, r);
    const a = await r.shipOrders({ refs: ['A1', 'A2'], employee: ADMIN.name, source: 'scan' }); await check(srv, r);
    await r.cancelOrder({ code: 'A2', reason: 'x', returnStock: true, photo: photo() }); await check(srv, r);
    await r.restoreOrder('A2'); await check(srv, r);
    await r.reverseShipment(a.doc); await check(srv, r);
    await r.shipOrders({ refs: ['A1', 'A3'], employee: ADMIN.name, source: 'scan' }); await check(srv, r);
    await r.postOp({ type: 'RTN', date: T, hdr: { refs: ['A1'], counted: true }, lines: [{ sku: skus[0], q: 0, exp: 1, r: 1, d: 0, x: 0 }, { sku: skus[1], q: 0, exp: 1, r: 0, d: 1, x: 0 }] }); await check(srv, r);
    const h = await r.holdOut({ who: 'م', note: '', reason: 'shoot', reasonText: '', lines: [{ sku: skus[5], q: 2 }], photo: photo() }); await check(srv, r);
    await r.holdSettle({ no: h, ret: [{ sku: skus[5], q: 1, to: 'READY' }], off: [{ sku: skus[5], q: 1 }], note: '', photo: photo() }); await check(srv, r);
    await r.moveState({ lines: [{ sku: skus[6], qty: 1 }], from: 'READY', to: 'DIRTY', reason: 'x' }); await check(srv, r);
    await r.postOp({ type: 'SHP', date: T, hdr: { shop: 'المحل' }, lines: [{ sku: skus[7], q: 2 }] }); await check(srv, r);
    await r.closeDay(T); await check(srv, r);
    await r.postOp({ type: 'CLN', date: T, hdr: { from: 'READY', to: 'DIRTY' }, lines: [{ sku: skus[8], q: 1 }] }); await check(srv, r);   // a closed day still takes it
  });

  it('a shop supply is confirmed by somebody else, without a photo (Rules::checkShopDelivery)', async () => {
    const srv = createFakeServer(boot(), ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)); await r.snapshot();
    const shp = await r.postOp({ type: 'SHP', date: T, hdr: { shop: 'المحل' }, lines: [{ sku: skus[7], q: 2 }] }); await check(srv, r);
    await expect(r.receiveShopSupply({ doc: shp.doc, kind: 'full' })).rejects.toThrow(/حد تاني/);   // whoever recorded it never confirms it
    const as = (u: FakeUser) => { const s2 = createFakeServer(srv.bootNow(), u); setActor(u.name); return { srv: s2, r: createMemoryRepo(createServerBackend(s2.bootNow(), s2.transport)) }; };
    const none = as({ id: 'u5', name: 'Omar', role: 'pack', perms: ['scan'] });   // without «توريد للمحل» the server refuses it
    await expect(none.r.receiveShopSupply({ doc: shp.doc, kind: 'full' })).rejects.toThrow();
    const other = as({ id: 'u7', name: 'Sara', role: 'sup', perms: ['ship'] });
    await other.r.receiveShopSupply({ doc: shp.doc, kind: 'full' }); await check(other.srv, other.r);
    const reread = createMemoryRepo(createServerBackend(other.srv.bootNow(), other.srv.transport));   // as the server keeps it
    const d = (await reread.snapshot()).docs.find((x) => x.no === shp.doc);
    expect(d?.hdr.delivered).toMatchObject({ by: 'Sara' });
    await expect(other.r.receiveShopSupply({ doc: shp.doc, kind: 'full' })).rejects.toThrow(/متأكد قبل كده/);   // once
  });

  it('a shop supply that arrived different: the stock follows what arrived, the number stays (Rules::checkShopReceipt)', async () => {
    const srv = createFakeServer(boot(), ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)); await r.snapshot();
    const send = () => r.postOp({ type: 'SHP', date: T, hdr: { shop: 'المحل' }, lines: [{ sku: skus[6], q: 3 }, { sku: skus[7], q: 2 }] });
    const a = await send(); const b = await send(); const c = await send(); await check(srv, r);
    const s2 = createFakeServer(srv.bootNow(), { id: 'u7', name: 'Sara', role: 'sup', perms: ['ship'] }); setActor('Sara');
    const w = createMemoryRepo(createServerBackend(s2.bootNow(), s2.transport)); const ready = async () => { const x = (await w.snapshot()).balances; return [6, 7, 8].map((i) => x[skus[i]]?.READY); };
    const [p6, p7, p8] = await ready();
    // one less of the first, none of the second, and two of an item that was not sent
    await expect(w.receiveShopSupply({ doc: a.doc, kind: 'partial', got: {} })).rejects.toThrow(/ما وصلش/);
    expect(await w.receiveShopSupply({ doc: a.doc, kind: 'partial', got: { [skus[6]]: 2, [skus[7]]: 0, [skus[8]]: 2 } })).toEqual({ status: 'partial', pieces: 4 }); await check(s2, w);
    expect(await ready()).toEqual([p6! + 1, p7! + 2, p8! - 2]);
    // the same as sent is «all of it», and moves nothing
    expect(await w.receiveShopSupply({ doc: b.doc, kind: 'partial', got: { [skus[6]]: 3, [skus[7]]: 2 } })).toEqual({ status: 'full', pieces: 5 }); await check(s2, w);
    expect(await ready()).toEqual([p6! + 1, p7! + 2, p8! - 2]);
    // none arrived: a reason, and everything goes back
    await expect(w.receiveShopSupply({ doc: c.doc, kind: 'none' })).rejects.toThrow(/اكتب ليه/);
    expect(await w.receiveShopSupply({ doc: c.doc, kind: 'none', note: 'العربية رجعت' })).toEqual({ status: 'none', pieces: 0 }); await check(s2, w);
    expect(await ready()).toEqual([p6! + 4, p7! + 4, p8! - 2]);
    for (const x of [a, b, c]) await expect(w.receiveShopSupply({ doc: x.doc, kind: 'full' })).rejects.toThrow(/متأكد قبل كده/);
    await w.noteShopSupply(a.doc, 'فين الباقي؟'); await check(s2, w); await w.noteShopSupply(c.doc, 'هبعته بكرة'); await check(s2, w);
    const docs = (await createMemoryRepo(createServerBackend(s2.bootNow(), s2.transport)).snapshot()).docs; const at = (no: string) => docs.find((x) => x.no === no)!;
    expect([a, b, c].map((x) => supplyState(at(x.doc)))).toEqual(['partial', 'full', 'none']);
    expect(at(a.doc).lines.map((l) => l.qty)).toEqual([3, 2]);   // what was sent is kept
    expect(suppliedLines(at(a.doc))).toEqual([{ sku: skus[6], qty: 2 }, { sku: skus[8], qty: 2 }]);
    expect(at(a.doc).hdr.notes).toMatchObject([{ by: 'Sara', text: 'فين الباقي؟' }]);
  });

  it('an admin moves a scan sheet to its real day and a pickup to its real day (one save each, server rules pass)', async () => {
    const srv = createFakeServer(boot(), ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    await r.snapshot();
    const y = addDays(T, -1);
    const ord = (ref: string, lines: string[]) => ({ ref, waybill: `9${ref}`, type: 'new' as const, gov: '', total: 0, lines, unmapped: [] });
    const { pickup } = await r.importPickup({ label: 'ب', date: T, channel: 'VENDOOR', source: 'x', orders: [ord('B1', [skus[0]]), ord('B2', [skus[1], skus[1]])] });
    const a = await r.shipOrders({ refs: ['B1', 'B2'], employee: ADMIN.name, source: 'scan.csv' }); await check(srv, r);
    // the pickup has to move first: a sheet cannot go before its orders were requested
    await expect(r.redateShipment(a.doc, y)).rejects.toThrow(/البيك أب/);
    await r.pickupUpdate({ id: pickup, label: 'ب', date: y, channel: 'VENDOOR', force: true }); await check(srv, r);
    const before = (await r.snapshot()).balances;
    const moved = await r.redateShipment(a.doc, y); await check(srv, r);
    const s = await r.snapshot();
    expect(s.docs.find((x) => x.no === a.doc)!.status).toBe('reversed');
    expect(s.docs.find((x) => x.no === moved.doc)!.date).toBe(y);
    expect(s.moves.filter((m) => m.doc === moved.doc).every((m) => m.date === y)).toBe(true);
    expect(s.orders.filter((o) => ['B1', 'B2'].includes(o.ref)).every((o) => o.shipDoc === moved.doc && o.status === 'shipped')).toBe(true);
    expect(s.balances).toEqual(before);                       // the stock today is exactly the same
    expect(moved.orders).toBe(2);
  });

  it('a role without the permission is refused and nothing is kept', async () => {
    const pack: FakeUser = { id: 'u2', name: 'Abdallah', role: 'pack', perms: ['scan', 'returns'] };
    const srv = createFakeServer(boot(), pack); setActor(pack.name);
    const r = createMemoryRepo(createServerBackend({ ...srv.bootNow(), user: pack }, srv.transport));
    const before = (await r.snapshot()).moves.length;
    await expect(r.postOp({ type: 'SHP', date: T, hdr: { shop: 'م' }, lines: [{ sku: skus[0], q: 1 }] })).rejects.toThrow(/دورك/);
    expect((await r.snapshot()).moves.length).toBe(before);
  });
});
