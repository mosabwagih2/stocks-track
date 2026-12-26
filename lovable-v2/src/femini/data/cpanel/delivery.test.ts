// Factory deliveries: only the factory writes what it sent; the warehouse only answers (all / part / none); notes both ways.
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../seed.json';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';
import { addDays, cairoToday } from '@/femini/domain/dates';
import type { FactoryDelivery } from '@/femini/domain/delivery';
import { dayReport } from '@/femini/domain/reports';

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

/**
 * The objection: the warehouse confirmed a delivery, then found a wrong model in it. It writes what really came; the factory
 * agrees, and only the difference moves. An item can go down to zero, never below.
 */
describe('an objection to a received delivery', () => {
  const FACTORY2: FakeUser = { id: 'u5', name: 'مصنع 2', role: 'factory', perms: ['mfg', 'fdsend'] };
  const SUP2: FakeUser = { id: 'u6', name: 'Omar', role: 'sup', perms: ['receive', 'scan', 'ship', 'fdsend'] };
  const [A, B, C] = skus; const ready = async (r: ReturnType<typeof createMemoryRepo>, k: string) => (await r.snapshot()).balances[k]?.READY ?? 0;
  /** A had 0 in stock; the delivery brought 6 of A and 4 of B, and the warehouse confirmed all of it */
  const received = async () => {
    const b = boot(); (b.state.moves as { sku: string; q: number }[]).forEach((m) => { if (m.sku === A) m.q = 1; });
    const f = as(b, FACTORY); await f.r.snapshot(); const id = await f.r.sendDelivery({ lines: [{ sku: A, q: 6 }, { sku: B, q: 4 }] });
    const w = as(f.srv.bootNow(), SUP); await w.r.snapshot(); const { doc } = await w.r.receiveDelivery({ id, kind: 'full' });
    return { id, doc: doc!, w };
  };
  const row = async (r: ReturnType<typeof createMemoryRepo>, id: string) => (await r.snapshot()).deliveries.find((x) => x.id === id)!;

  it('moves nothing until the factory agrees, then only the difference, on the receipt\'s own day', async () => {
    const { id, doc, w } = await received(); expect(await ready(w.r, A)).toBe(7);
    await expect(w.r.askDeliveryFix({ id, got: { [C]: 6, [B]: 4 }, note: ' ' })).rejects.toThrow(/سبب/);
    await expect(w.r.askDeliveryFix({ id, got: { [A]: 6, [B]: 4 }, note: 'x' })).rejects.toThrow(/زي اللي متسجل/);
    await w.r.askDeliveryFix({ id, got: { [C]: 6, [B]: 4 }, note: 'الموديل غلط' });
    expect(await ready(w.r, A)).toBe(7); expect((await row(w.r, id)).fix).toMatchObject({ state: 'pending', by: SUP.name });
    await expect(w.r.answerDeliveryFix({ id, ok: true })).rejects.toThrow();   // the warehouse does not answer itself

    const f = as(w.srv.bootNow(), FACTORY); await f.r.snapshot();
    expect(await f.r.answerDeliveryFix({ id, ok: true })).toMatchObject({ doc: `${doc} (تعديل)`, pieces: 12 });
    expect([await ready(f.r, A), await ready(f.r, B), await ready(f.r, C)]).toEqual([1, 24, 26]);
    const x = await row(f.r, id); expect(x.fix).toBeUndefined(); expect(x.status).toBe('partial');
    expect(x.lines).toEqual([{ sku: A, q: 6 }, { sku: B, q: 4 }]); expect(x.recv).toMatchObject({ by: SUP.name, doc, lines: [{ sku: C, q: 6 }, { sku: B, q: 4 }] });
    expect(x.fixes).toMatchObject([{ by: SUP.name, note: 'الموديل غلط', ok: { by: FACTORY.name } }]);
    const s = await f.r.snapshot(); const day = s.docs.find((d) => d.no === doc)!.date; const mv = s.moves.filter((m) => m.doc.endsWith('(تعديل)'));
    expect(mv).toHaveLength(2); expect(mv.every((m) => m.date === day)).toBe(true);
    expect(dayReport(s, day).summary.received).toBe(10);   // the swap adds nothing to the day's receipts
    // the server holds the same after a fresh load, and the receipt can no longer be reversed
    const w2 = as(f.srv.bootNow(), SUP); expect([await ready(w2.r, A), await ready(w2.r, C)]).toEqual([1, 26]);
    await expect(w2.r.reverseReceive(doc)).rejects.toThrow(/اتعدّل/);
    // still wrong: another objection starts from what stands now
    await w2.r.askDeliveryFix({ id, got: { [C]: 5, [B]: 4 }, note: 'طلعوا 5' }); const f2 = as(w2.srv.bootNow(), FACTORY); await f2.r.snapshot(); await f2.r.answerDeliveryFix({ id, ok: true });
    expect(await ready(f2.r, C)).toBe(25); expect((await row(f2.r, id)).fixes).toHaveLength(2);
  });

  it('can take an item down to exactly zero', async () => {
    const { id, w } = await received(); await w.r.postOp({ type: 'SHP', date: T, hdr: { shop: 'S' }, lines: [{ sku: A, q: 1 }] }).catch(() => undefined);
    const b = w.srv.bootNow(); (b.state.moves as { id: number; t: number; date: string; sku: string; q: number; from: string; to: string; type: string; doc: string; by: string }[]).push({ id: 900, t: Date.now(), date: T, sku: A, q: 1, from: 'READY', to: 'EXT_SHOP', type: 'SHP', doc: 'SHP-0900', by: 'x' });
    const w2 = as(b, SUP); expect(await ready(w2.r, A)).toBe(6); await w2.r.askDeliveryFix({ id, got: { [C]: 6, [B]: 4 }, note: 'غلط' });
    const f = as(w2.srv.bootNow(), FACTORY); await f.r.snapshot(); await f.r.answerDeliveryFix({ id, ok: true }); expect(await ready(f.r, A)).toBe(0);
  });

  it('never takes an item below zero: not when it is asked, nor when the pieces left before the answer', async () => {
    const { id, doc, w } = await received();
    const sold = (b: Boot, q: number) => { (b.state.moves as object[]).push({ id: 900, t: Date.now(), date: T, sku: A, q, from: 'READY', to: 'EXT_SHOP', type: 'SHP', doc: 'SHP-0900', by: 'x' }); return b; };
    const w1 = as(sold(w.srv.bootNow(), 2), SUP); await w1.r.snapshot();   // 5 ready, 6 to take out: -1
    await expect(w1.r.askDeliveryFix({ id, got: { [C]: 6, [B]: 4 }, note: 'غلط' })).rejects.toThrow(/بالسالب/);
    await w1.r.askDeliveryFix({ id, got: { [A]: 1, [C]: 5, [B]: 4 }, note: 'غلط' });   // the most it can take
    // asked while they were there, sold before the answer
    await w.r.askDeliveryFix({ id, got: { [C]: 6, [B]: 4 }, note: 'غلط' });
    const f = as(sold(w.srv.bootNow(), 2), FACTORY); await f.r.snapshot();
    await expect(f.r.answerDeliveryFix({ id, ok: true })).rejects.toThrow(/بالسالب/);
    expect([await ready(f.r, A), await ready(f.r, C)]).toEqual([5, 20]); expect((await row(f.r, id)).fix?.state).toBe('pending');
    // and the server refuses it even from a page that did not check
    const boot2 = f.srv.bootNow(); const x = structuredClone((boot2.state.fdel as FactoryDelivery[]).find((d) => d.id === id)!); const fx = x.fix!; delete x.fix;
    const bad = { ...x, status: 'partial', recv: { ...x.recv!, lines: fx.lines }, fixes: [{ at: fx.at, by: fx.by, note: fx.note, was: x.recv!.lines, lines: fx.lines, ok: { at: 'now', by: FACTORY.name } }] };
    const mv = (mid: number, sku: string, from: string, to: string) => ({ id: mid, t: 1, date: T, sku, q: 6, from, to, type: 'RCV', doc: `${doc} (تعديل)`, by: FACTORY.name, note: '' });
    const send = (moves: object[], up: object) => createFakeServer(f.srv.bootNow(), FACTORY).transport.push({ since: 99, moves, coll: { fdel: { up: [up], gone: [] } } } as never);
    expect(await send([mv(901, A, 'READY', 'EXT_FACTORY'), mv(902, C, 'EXT_FACTORY', 'READY')], bad)).toMatchObject({ ok: false, error: 'negative_stock' });
    expect(await send([mv(902, C, 'EXT_FACTORY', 'READY')], bad)).toMatchObject({ ok: false, error: 'bad_receipt' });   // half of it
    expect(await send([mv(902, C, 'EXT_FACTORY', 'READY')], { ...x, fix: fx })).toMatchObject({ ok: false });   // the factory adds stock without an agreed objection
  });

  it('is refused with a reason, asked again or taken back; whoever asks never answers', async () => {
    const { id, w } = await received(); await w.r.askDeliveryFix({ id, got: { [C]: 6, [B]: 4 }, note: 'غلط' });
    const f = as(w.srv.bootNow(), FACTORY2); await f.r.snapshot();
    await expect(f.r.answerDeliveryFix({ id, ok: false })).rejects.toThrow(/سبب الرفض/);
    await f.r.answerDeliveryFix({ id, ok: false, note: 'راجعنا، بعتنا الصح' }); expect(await ready(f.r, A)).toBe(7);
    expect((await row(f.r, id)).fix).toMatchObject({ state: 'rejected', reply: { by: FACTORY2.name, text: 'راجعنا، بعتنا الصح' } });
    await expect(f.r.answerDeliveryFix({ id, ok: true })).rejects.toThrow();   // answered once
    const o = as(f.srv.bootNow(), SUP2); await o.r.snapshot(); await o.r.askDeliveryFix({ id, got: { [C]: 6, [B]: 4 }, note: 'اتأكدنا تاني' });
    await expect(o.r.answerDeliveryFix({ id, ok: true })).rejects.toThrow(/اللي قدّم الاعتراض/);   // even with both permissions
    await o.r.dropDeliveryFix(id); expect((await row(o.r, id)).fix).toBeUndefined();
    // a delivery that still waits is not objected to
    const f2 = as(o.srv.bootNow(), FACTORY); await f2.r.snapshot(); const n = await f2.r.sendDelivery({ lines: [{ sku: B, q: 1 }] });
    const w3 = as(f2.srv.bootNow(), SUP); await w3.r.snapshot(); await expect(w3.r.askDeliveryFix({ id: n, got: { [C]: 1 }, note: 'x' })).rejects.toThrow(/استلمه/);
  });
});
