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
import { didItComeBack, earlyReturn, exitOf, expand, linesByCode, toShip, expectedReturns, marketDrafts, marketDayFlow, marketDemand, marketShippers, marketWindow, notInSheetYet, postsByCode, recordedPieces } from '@/femini/domain/market';
import { plannerHistory } from '@/femini/domain/planner';
import type { Snapshot } from '@/femini/domain/types';
import { returnKind, splitReturn, type OpHdr, type OpLine } from '@/femini/domain/ops';
import type { Repo } from '../repo';
import { waitingItems } from '@/femini/domain/waiting';
import { lostOrders } from '@/femini/domain/lost';
import { refsOf } from '@/femini/domain/docRefs';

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
const X = seed.skus[1].id;
/** the admin's page: two pieces left for an Amazon order */
async function shipped() {
  const a = as(boot(), ADMIN); await a.r.snapshot();
  await a.r.postMarketShip({ ch: 'AMAZON', items: [{ id: ID, order: '402-1', item: '1', code: 'FC-X-L', date: T, qty: 1, pieces: [{ sku, qty: 2 }] }] });
  return a;
}

type Marks = import('@/femini/domain/ops').ReturnMarks;
/** the return the form makes: the lines of the order, and what was marked on them */
const ret = (marks: Marks = {}, ids = [ID], more: Partial<OpHdr> = {}) => {
  const mk = Object.fromEntries(ids.map((id) => [id, { ch: 'AMAZON' as const, order: `402-${id.split('|')[1]}`, code: 'FC-X-L', lines: [sku, sku] }]));
  return { date: T, hdr: { refs: ids, counted: true, mk, marks, ...more } as OpHdr, lines: [] as OpLine[] };   // the lines are always made from the marks
};
const at = async (r: Repo) => { const s = await r.snapshot(); const b = s.balances[sku] ?? {}; return { s, q: [b.READY ?? 0, b.DIRTY ?? 0, b.SCRAP ?? 0, b.LOST ?? 0] }; };

describe('an Amazon / noon return is a customer return', () => {
  it('nothing marked is sound (never to clean), and it waits for the manager: nothing moves before', async () => {
    const a = await shipped(); const w = as(a.srv.bootNow(), WORKER);
    const id = await w.r.submitReturn({ ...ret(), note: 'كيس مفتوح' });
    let { s, q } = await at(w.r); expect(q).toEqual([18, 0, 0, 0]);
    expect((s.drafts ?? []).find((x) => x.id === id)).toMatchObject({ type: 'RTN', hdr: { review: { state: 'pending', by: 'عبدالله', notes: [{ kind: 'send', text: 'كيس مفتوح' }] } }, lines: [{ sku, exp: 2, r: 2, d: 0, x: 0 }] });
    expect(s.mkposts[0].count).toMatchObject({ state: 'pending', by: 'عبدالله', draft: id }); expect(s.mkposts[0].ret ?? null).toBeNull();
    expect(waitingItems(s.drafts ?? [], s.mkposts, { approvesReturns: true, swaps: false, side: 'mgr', name: 'Mosab' }).todo.map((x) => [x.kind, x.title, x.size])).toEqual([['RTN', 'مرتجع أمازون ونون', '1 أوردر']]);   // once, not twice
    await expect(as(w.srv.bootNow(), WORKER).r.submitReturn({ ...ret(), note: '' })).rejects.toThrow(/402-1 جرده عبدالله ومستني/);
    await expect(as(w.srv.bootNow(), WORKER).r.postOp({ type: 'RTN', ...ret() })).rejects.toThrow();   // the server refuses MKR without «retok»
    await expect(as(w.srv.bootNow(), ADMIN).r.closeMarketReturn({ id: ID, note: 'x' })).rejects.toThrow(/لسه ما اتأكدش/);

    const m = as(w.srv.bootNow(), ADMIN); const res = await m.r.reviewReturn({ id, ok: true, note: 'تمام' });
    ({ s, q } = await at(m.r)); expect(q).toEqual([20, 0, 0, 0]);
    expect(res).toMatchObject({ doc: 'MKR-0001', pieces: 2 });
    expect(s.docs.find((x) => x.no === 'MKR-0001')).toMatchObject({ type: 'MKR', status: 'done', hdr: { ch: 'AMAZON', sortedBy: 'عبدالله', approvedBy: 'Mosab', refs: [ID] } });
    expect(s.mkposts[0]).toMatchObject({ ret: { how: 'received', doc: 'MKR-0001', note: 'تمام', pieces: [{ sku, qty: 2, to: 'READY' }] } }); expect(s.mkposts[0].count).toBeUndefined();
    expect(s.drafts ?? []).toEqual([]); expect(expectedReturns([{ ch: 'AMAZON', order: '402-1', item: '1', sku: 'FC-X-L', qty: 1, state: 'back', status: 'RTO', date: T } as never], [], new Map(s.mkposts.map((p) => [p.id, p])))).toEqual([]);
    expect(refsOf(s, 'MKR-0001')).toMatchObject([{ code: '402-1', ch: 'AMAZON', items: ['FC-X-L'], marks: { plain: true } }]);
    await expect(m.r.postOp({ type: 'RTN', ...ret() })).rejects.toThrow(/قبل كده/);
  });

  it('every box of the customer return: to clean, scrap, missing (lost, with its order), kept by the customer, another item, an extra piece', async () => {
    const run = async (marks: Marks, more: Partial<OpHdr> = {}) => { const a = await shipped(); await a.r.postOp({ type: 'RTN', ...ret(marks, [ID], more) }); return at(a.r); };
    expect((await run({ [ID]: { [sku]: { d: 1, x: 1 } } })).q).toEqual([18, 1, 1, 0]);
    const lost = await run({ [ID]: { [sku]: { l: 1 } } }); expect(lost.q).toEqual([19, 0, 0, 1]);
    expect(lostOrders(lost.s.docs, lost.s.orders, lost.s.moves)).toMatchObject([{ ref: '402-1', doc: 'MKR-0001', items: [{ sku, missing: true }, { sku, missing: false }] }]);
    expect((await run({ [ID]: { [sku]: { p: 1 } } })).q).toEqual([19, 0, 0, 0]);
    expect((await run({ [ID]: { [sku]: { as: X } } })).s.balances[X]?.READY).toBe(2);
    expect((await run({}, { extras: { [ID]: [{ sku: X, n: 1, d: 1 }] } })).s.balances[X]?.DIRTY).toBe(1);
    await expect(run({ [ID]: { [sku]: { p: 2 } } })).rejects.toThrow(/402-1.*متسلّم/);
  });

  it('several orders in one return: some approved, the rest sent back and sent again', async () => {
    const a = await shipped(); await a.r.postMarketShip({ ch: 'AMAZON', items: [{ id: 'AMAZON|2', order: '402-2', item: '2', code: 'FC-X-L', date: T, qty: 1, pieces: [{ sku, qty: 2 }] }] });
    const w = as(a.srv.bootNow(), WORKER); const two = ret({ 'AMAZON|2': { [sku]: { d: 1 } } }, [ID, 'AMAZON|2']);
    const id = await w.r.submitReturn({ ...two, note: '' });
    const m = as(w.srv.bootNow(), ADMIN); await m.r.reviewReturnPart({ id, refs: [ID], ok: true });
    let { s, q } = await at(m.r); expect(q).toEqual([18, 0, 0, 0]);
    const left = (s.drafts ?? [])[0]; expect(Object.keys(left.hdr.mk as object)).toEqual(['AMAZON|2']); expect(JSON.stringify(left.hdr.review)).toContain('402-1');   // people see the order's number, not the line's id
    expect(s.mkposts.map((p) => [p.id, p.ret?.doc ?? null, p.count?.state ?? null])).toEqual([[ID, 'MKR-0001', null], ['AMAZON|2', null, 'pending']]);
    await m.r.reviewReturn({ id, ok: false, note: 'اعدهم تاني' });
    const w2 = as(m.srv.bootNow(), WORKER); expect((await w2.r.snapshot()).mkposts[1].count).toMatchObject({ state: 'rejected' });
    await w2.r.submitReturn({ id, ...ret({}, ['AMAZON|2']), note: 'سليمين' });
    const m2 = as(w2.srv.bootNow(), ADMIN); await m2.r.reviewReturn({ id, ok: true }); ({ s, q } = await at(m2.r)); expect(q).toEqual([20, 0, 0, 0]);
  });

  it('a confirmed one is opened again to correct it, and so is one recorded the old way (all of it to clean)', async () => {
    const a = await shipped(); await a.r.postOp({ type: 'RTN', ...ret({ [ID]: { [sku]: { d: 2 } } }) });
    const open = async (r: Repo) => { const { draft } = await r.reopenReturn('MKR-0001'); const { s, q } = await at(r); expect(q).toEqual([18, 0, 0, 0]); expect(s.mkposts[0].ret).toBeNull(); expect(s.docs.find((x) => x.no === 'MKR-0001')?.status).toBe('reversed'); return (s.drafts ?? []).find((x) => x.id === draft)!; };
    const d1 = await open(a.r); expect(d1.hdr).toMatchObject({ editOf: 'MKR-0001', refs: [ID], marks: { [ID]: { [sku]: { d: 2 } } } });
    await a.r.postOp({ type: 'RTN', date: T, hdr: { ...(d1.hdr as object), counted: true, marks: {} }, lines: [] }); expect((await at(a.r)).q).toEqual([20, 0, 0, 0]);

    const b = await shipped(); await b.r.postOp({ type: 'RTN', ...ret({ [ID]: { [sku]: { d: 2 } } }) });
    const old = structuredClone(b.srv.bootNow()) as unknown as { state: { docs: { no: string; hdr: Record<string, unknown> }[] } } & Boot;   // as it was stored before
    const doc = old.state.docs.find((x) => x.no === 'MKR-0001')!; doc.hdr = { ch: 'AMAZON', order: '402-1', code: 'FC-X-L', line: ID, note: '', pieces: 2 };
    const o = as(old, ADMIN); const d2 = await open(o.r);
    expect(d2).toMatchObject({ type: 'RTN', hdr: { refs: [ID], mk: { [ID]: { order: '402-1', code: 'FC-X-L', lines: [sku, sku] } }, marks: { [ID]: { [sku]: { d: 2 } } } } });
    await o.r.postOp({ type: 'RTN', date: T, hdr: { ...(d2.hdr as object), counted: true, marks: {} }, lines: [] }); expect((await at(o.r)).q).toEqual([20, 0, 0, 0]);
  });

  it('one counted the old way and still waiting is answered as it was sent', async () => {
    const a = await shipped(); const b = structuredClone(a.srv.bootNow()) as unknown as { state: { mkpost: Record<string, unknown>[] } } & Boot;
    b.state.mkpost[0].count = { state: 'pending', by: 'عبدالله', at: new Date().toISOString(), pieces: [{ sku, qty: 2, to: 'DIRTY' }], note: '', notes: [{ at: '', by: 'عبدالله', kind: 'send', text: '' }] };
    const w = as(b, WORKER); await expect(w.r.submitReturn({ ...ret(), note: '' })).rejects.toThrow(/مستني/);
    const m = as(b, ADMIN); expect(waitingItems([], (await m.r.snapshot()).mkposts, { approvesReturns: true, swaps: false, side: 'mgr', name: 'Mosab' }).todo.map((x) => x.kind)).toEqual(['MKR']);
    await expect(m.r.reviewMarketReturn({ id: ID, ok: false })).rejects.toThrow(/سبب/);
    await m.r.reviewMarketReturn({ id: ID, ok: false, note: 'دول سليمين' });
    const w2 = as(m.srv.bootNow(), WORKER); await w2.r.submitReturn({ ...ret(), note: '' });   // now in the one form
    expect((await w2.r.snapshot()).mkposts[0].count).toMatchObject({ state: 'pending', draft: expect.any(String) });
  });

  // recorded by its number before the sheet says it came back
  const line = (state: string) => ({ ch: 'AMAZON', order: '402-1', item: '1', sku: 'FC-X-L', qty: 1, state, status: state === 'back' ? 'Shipped - Returned to Seller' : 'Shipped', date: T }) as never;
  const refund = [{ order: '402-1', sku: 'FC-X-L', qty: 1, type: 'C-Returns', tracking: 'T1', requested: '', reason: '' }];
  const expected = (s: Snapshot) => expectedReturns([line('back')], refund, new Map(s.mkposts.map((p) => [p.id, p])));
  const early = (photo?: number, marks: Marks = {}) => { const r = ret(marks); r.hdr.mk = { [ID]: { ...r.hdr.mk![ID], early: true, ...(photo ? { photo } : {}) } }; return r; };

  it('by hand before the sheet: the warehouse needs the picture, the admin does not', async () => {
    const a = await shipped(); const w = as(a.srv.bootNow(), WORKER);
    await expect(w.r.submitReturn({ ...early(), note: '' })).rejects.toThrow(/لازم ترفع صورته/);
    const id = await as(a.srv.bootNow(), WORKER).r.submitReturn({ ...early(7), note: '' }); expect(id).toBeTruthy();
    const m = as(a.srv.bootNow(), ADMIN); await m.r.postOp({ type: 'RTN', ...early() }); expect((await at(m.r)).q).toEqual([20, 0, 0, 0]);
  });

  it('a manager who approves returns answers the admin’s own one without a picture, but cannot record one so', async () => {
    const MANAGER: FakeUser = { id: 'u7', name: 'مدير', role: 'manager', perms: ['returns', 'retok'] };
    const a = await shipped(); await expect(as(a.srv.bootNow(), MANAGER).r.postOp({ type: 'RTN', ...early() })).rejects.toThrow(/صورته/);
    const id = await a.r.submitReturn({ ...early(), note: '' }); const m = as(a.srv.bootNow(), MANAGER);
    await m.r.reviewReturn({ id, ok: true }); expect((await at(m.r)).q).toEqual([20, 0, 0, 0]);
  });

  it('then the sheet says it came back, as a return and as a refund: nothing is asked for again and nothing moves twice', async () => {
    const a = await shipped(); const w = as(a.srv.bootNow(), WORKER); const id = await w.r.submitReturn({ ...early(7), note: '' });
    let s = await w.r.snapshot(); const [wait] = expected(s); expect(wait.count).toMatchObject({ state: 'pending', draft: id });   // the sheet caught up while it waits: the same line, already in a return
    await expect(as(w.srv.bootNow(), WORKER).r.submitReturn({ ...ret(), note: '' })).rejects.toThrow(/مستني/);
    const m = as(w.srv.bootNow(), ADMIN); await m.r.reviewReturn({ id, ok: true }); s = await m.r.snapshot();
    expect(s.mkposts[0].ret).toMatchObject({ how: 'received', doc: 'MKR-0001', early: true }); expect(expected(s)).toEqual([]);
    // the sales sheet is read again: the line that left is not posted a second time either
    expect(await m.r.postMarketShip({ ch: 'AMAZON', items: [{ id: ID, order: '402-1', item: '1', code: 'FC-X-L', date: T, qty: 1, pieces: [{ sku, qty: 2 }] }] })).toBeNull();
    await expect(m.r.postOp({ type: 'RTN', ...ret() })).rejects.toThrow(/قبل كده/);
    expect((await at(m.r)).q).toEqual([20, 0, 0, 0]); expect(s.docs.filter((x) => x.type === 'MKR')).toHaveLength(1);
    expect(refsOf(s, 'MKR-0001')).toMatchObject([{ code: '402-1', photos: [7], early: true }]);
    // until the sheet agrees it is listed, to be looked at
    expect(notInSheetYet(s.mkposts, [line('out')], []).map((x) => [x.post.order, x.status])).toEqual([['402-1', 'Shipped']]);
    expect(notInSheetYet(s.mkposts, [line('back')], [])).toEqual([]); expect(notInSheetYet(s.mkposts, [line('done')], refund)).toEqual([]);
  });

  it('two pages open on the same order: the second one is refused by the server, whatever it still shows', async () => {
    const a = await shipped(); const boot0 = a.srv.bootNow();
    const one = createMemoryRepo(createServerBackend(boot0, a.srv.transport)); const two = createMemoryRepo(createServerBackend(boot0, a.srv.transport)); await one.snapshot(); await two.snapshot();
    await one.submitReturn({ ...early(7), note: '' });
    await expect(two.submitReturn({ ...early(8), note: '' })).rejects.toThrow(/مستني موافقة|نفس البيانات/);
    await expect(two.submitReturn({ ...early(8), note: '' })).rejects.toThrow(/مستني/);   // and once it has the news, by itself
    const b = await shipped(); const boot1 = b.srv.bootNow(); const x = createMemoryRepo(createServerBackend(boot1, b.srv.transport)); const y = createMemoryRepo(createServerBackend(boot1, b.srv.transport)); await x.snapshot(); await y.snapshot();
    await x.postOp({ type: 'RTN', ...early(7) }); await expect(y.postOp({ type: 'RTN', ...early(8) })).rejects.toThrow(); expect((await at(x)).q).toEqual([20, 0, 0, 0]);
  });

  it('a number is found with or without its dashes, by the order or by one line of it', async () => {
    const a = await shipped(); const { mkposts } = await a.r.snapshot();
    expect(['402-1', '4021', ' 402 1 '].map((c) => postsByCode(mkposts, c).length)).toEqual([1, 1, 1]); expect(postsByCode(mkposts, '999')).toEqual([]); expect(postsByCode(mkposts, '')).toEqual([]);
    expect(earlyReturn(mkposts[0]).pieces).toEqual([{ sku, qty: 2 }]);
  });

  it('every number is the same whether the sheet still says it left, or caught up: a return by hand counts once', async () => {
    const a = await shipped(); await a.r.postOp({ type: 'RTN', ...early(7) }); const s = await a.r.snapshot();
    const recipes = new Map([['AMAZON|FC-X', { id: 'AMAZON|FC-X', ch: 'AMAZON', family: 'FC-X', versions: [{ from: '', lines: [{ model: sku.split('-')[0], color: sku.split('-')[1], qty: 2 }] }] }]]) as never;
    const numbers = (state: string) => {
      const ls = [{ ...(line(state) as object), family: 'FC-X', size: sku.split('-')[2] }] as never[]; const { pieces } = expand(ls, recipes, () => true);
      return { pieces: pieces.map((p) => [p.sku, p.qty]), more: recordedPieces(s.mkposts, ls), demand: marketDemand(pieces, T, 14), flow: marketDayFlow(ls, recipes, T), who: marketShippers(ls, recipes, T, T, new Map(), 'x'), window: marketWindow(ls, T, T),
        events: plannerHistory(s, pieces), back: expectedReturns(ls, [], new Map(s.mkposts.map((p) => [p.id, p]))) };
    };
    const out = numbers('out'); expect(out.pieces).toEqual([[sku, 2]]); expect(out.more).toEqual([]); expect(out.back).toEqual([]);
    expect(numbers('back')).toEqual(out); expect(numbers('done')).toEqual(out);
    // no sheet at all: the line is counted once, from what the stock recorded
    expect(recordedPieces(s.mkposts, []).map((p) => [p.sku, p.qty])).toEqual([[sku, 2]]);
  });

  it('asking whether an order came back is answered at every step, and records nothing', async () => {
    const a = await shipped(); let s = await a.r.snapshot(); const at0 = await at(a.r);
    const say = (st: string, code = '402-1') => didItComeBack(code, s.mkposts, [line(st)], expectedReturns([line(st)], [], new Map(s.mkposts.map((p) => [p.id, p]))), marketDrafts(s.drafts ?? []));
    expect(say('out')).toMatchObject({ state: 'out', order: '402-1', sheet: ['Shipped'], open: [ID] }); expect(say('back')).toMatchObject({ state: 'expected', open: [ID] }); expect(say('out', '4021')?.state).toBe('out');
    expect(say('out', '999')).toBeNull(); expect(say('out', '')).toBeNull();
    expect(didItComeBack('402-1', [], [line('pending')], [], new Map())).toMatchObject({ state: 'unsent', open: [ID] }); expect(didItComeBack('402-1', [], [line('cancel')], [], new Map())?.state).toBe('cancelled'); expect(didItComeBack('402-1', [], [line('out')], [], new Map())?.state).toBe('left');
    expect((await at(a.r)).q).toEqual(at0.q);
    const w = as(a.srv.bootNow(), WORKER); const id = await w.r.submitReturn({ ...early(7), note: '' }); s = await w.r.snapshot(); expect(say('out')).toMatchObject({ state: 'pending', open: [] });
    const m = as(w.srv.bootNow(), ADMIN); await m.r.reviewReturn({ id, ok: true }); s = await m.r.snapshot(); expect(say('out')).toMatchObject({ state: 'back', open: [] }); expect(say('back')?.state).toBe('back');
    // two lines, one of them back
    const other = { ...s.mkposts[0], id: 'AMAZON|2', item: '2', ret: null }; s = { ...s, mkposts: [...s.mkposts, other] }; expect(say('out')).toMatchObject({ state: 'part', open: ['AMAZON|2'] });
  });

  // one form for the three channels: a shop order and an Amazon order written together
  const both = async () => {
    const a = await shipped();
    await a.r.importPickup({ label: 'ب', date: T, channel: 'VENDOOR', source: 'x', orders: [{ ref: 'A1', waybill: 'w1', type: 'new', gov: '', total: 0, lines: [sku], unmapped: [] }] } as never); await a.r.shipOrders({ refs: ['A1'], employee: ADMIN.name, source: 'scan' });
    const h = early(7, { [ID]: { [sku]: { d: 1 } }, A1: { [sku]: { x: 1 } } }); h.hdr = { ...h.hdr, refs: ['A1', ID], tickets: { A1: 'T-1', [ID]: 'T-2' } }; return { a, h };
  };
  it('a shop order and an Amazon one in one return: a document each, with its own orders, marks and tickets, and the stock once', async () => {
    const { a, h } = await both(); expect((await at(a.r)).q).toEqual([17, 0, 0, 0]); const res = await a.r.postOp({ type: 'RTN', ...h });
    expect(res).toMatchObject({ doc: 'RTN-0001 + MKR-0001', pieces: 3 }); const { s, q } = await at(a.r); expect(q).toEqual([18, 1, 1, 0]);
    const doc = (no: string) => s.docs.find((x) => x.no === no)!.hdr as OpHdr;
    expect(doc('RTN-0001')).toMatchObject({ refs: ['A1'], marks: { A1: { [sku]: { x: 1 } } }, tickets: { A1: 'T-1' } }); expect(doc('RTN-0001').mk).toBeUndefined(); expect(Object.keys(doc('RTN-0001').marks!)).toEqual(['A1']);
    expect(Object.keys(doc('MKR-0001').mk!)).toEqual([ID]); expect(doc('MKR-0001')).toMatchObject({ refs: [ID], tickets: { [ID]: 'T-2' } }); expect(Object.keys(doc('MKR-0001').marks!)).toEqual([ID]);
    expect(s.orders.find((o) => o.ref === 'A1')?.returned?.doc).toBe('RTN-0001'); expect(s.mkposts[0].ret?.doc).toBe('MKR-0001');
    await expect(a.r.postOp({ type: 'RTN', ...h })).rejects.toThrow(/قبل كده/);
  });

  it('sent by the warehouse it is two requests, answered apart; when one of them is refused neither is recorded', async () => {
    const { a, h } = await both(); const w = as(a.srv.bootNow(), WORKER);
    const bare = structuredClone(h); delete bare.hdr.mk![ID].photo; await expect(w.r.submitReturn({ ...bare, note: '' })).rejects.toThrow(/صورته/); expect((await w.r.snapshot()).drafts ?? []).toEqual([]);
    const id = await w.r.submitReturn({ ...h, note: '' }); let s = await w.r.snapshot();
    expect(waitingItems(s.drafts ?? [], s.mkposts, { approvesReturns: true, swaps: false, side: 'mgr', name: 'Mosab' }).todo.map((x) => [x.title, x.size])).toEqual([['مرتجع عملاء', '1 أوردر'], ['مرتجع أمازون ونون', '1 أوردر']]);
    const m = as(w.srv.bootNow(), ADMIN); expect(await m.r.reviewReturn({ id, ok: true })).toMatchObject({ doc: 'RTN-0001', pieces: 1 }); s = await m.r.snapshot(); expect(s.mkposts[0].ret ?? null).toBeNull();
    expect(await m.r.reviewReturn({ id: `${id}m`, ok: true })).toMatchObject({ doc: 'MKR-0001', pieces: 2 }); expect((await at(m.r)).q).toEqual([18, 1, 1, 0]); expect((await m.r.snapshot()).drafts ?? []).toEqual([]);
    // confirmed at once: an Amazon line already back stops the shop's order too
    const c = await both(); await c.a.r.postOp({ type: 'RTN', ...early(7) }); await expect(c.a.r.postOp({ type: 'RTN', ...c.h })).rejects.toThrow(/قبل كده/);
    s = await c.a.r.snapshot(); expect(s.docs.filter((x) => x.type === 'RTN')).toEqual([]); expect(s.orders.find((o) => o.ref === 'A1')?.returned ?? null).toBeNull();
  });

  it('kept as a draft with both, it is one draft; only its Amazon line shows as being in a return', async () => {
    const { a, h } = await both(); await a.r.saveDraft({ type: 'RTN', date: T, hdr: h.hdr as never, lines: [] }); const s = await a.r.snapshot();
    expect(s.drafts).toHaveLength(1); expect([...marketDrafts(s.drafts ?? []).keys()]).toEqual([ID]);
    expect(splitReturn({ refs: ['A1'], mk: {} })).toEqual([{ refs: ['A1'] }]); expect(returnKind(h.hdr)).toBe('both');
  });

  // the sheet is so late that it still says the order has not left
  const N = 'AMAZON|9'; const unsent = (date = T, qty = 2): Parameters<Repo['postOp']>[0] => ({ type: 'RTN', date: T, lines: [], hdr: { refs: [N], counted: true, marks: { [N]: { [sku]: { d: 1 } } }, mk: { [N]: { ch: 'AMAZON', order: '402-9', code: 'FC-X-L', lines: Array.from({ length: qty }, () => sku), early: true, photo: 7, out: { item: '9', date, qty: 1, pieces: [{ sku, qty }] } } } } });
  const nine = (state: string) => ({ ch: 'AMAZON', order: '402-9', item: '9', sku: 'FC-X-L', family: 'FC-X', size: 'L', qty: 1, state, status: state === 'pending' ? 'Pending - Waiting for Pick Up' : 'Shipped', date: T }) as never;
  it('an order the sheet still calls waiting comes back: it goes out and in together, once, whatever the sheet says later', async () => {
    const a = await shipped(); expect((await at(a.r)).q).toEqual([18, 0, 0, 0]); await a.r.postOp(unsent()); let { s, q } = await at(a.r);
    expect(q).toEqual([17, 1, 0, 0]);   // nothing added: two went out, one came back sound and one to clean
    expect(s.docs.filter((x) => ['MKS', 'MKR'].includes(x.type)).map((x) => [x.type, x.hdr.auto])).toEqual([['MKS', true], ['MKS', false], ['MKR', undefined]]);
    const p = s.mkposts.find((x) => x.id === N)!; expect(p).toMatchObject({ order: '402-9', ret: { doc: 'MKR-0001', early: true } });
    expect(notInSheetYet(s.mkposts, [nine('pending')], []).map((x) => [x.post.order, x.status])).toEqual([['402-9', 'Pending - Waiting for Pick Up']]);
    for (const st of ['out', 'back']) expect(toShip([nine(st)], new Map(), new Set(s.mkposts.map((x) => x.id)), () => true)).toEqual({ ready: [], waiting: [], missing: [] });
    expect(expectedReturns([nine('back')], [], new Map(s.mkposts.map((x) => [x.id, x])))).toEqual([]); expect(notInSheetYet(s.mkposts, [nine('back')], [])).toEqual([]);
    await expect(a.r.postOp(unsent())).rejects.toThrow(/قبل كده/); ({ s, q } = await at(a.r)); expect(q).toEqual([17, 1, 0, 0]);
  });

  it('sent by the warehouse it waits; the sheet may call it shipped meanwhile, and it still goes out once', async () => {
    const a = await shipped(); const w = as(a.srv.bootNow(), WORKER); const id = await w.r.submitReturn({ ...unsent(), note: '' }); let s = await w.r.snapshot();
    expect((await at(w.r)).q).toEqual([18, 0, 0, 0]); expect(didItComeBack('402-9', s.mkposts, [nine('pending')], [], marketDrafts(s.drafts ?? []))).toMatchObject({ state: 'pending', open: [] });
    await expect(as(w.srv.bootNow(), WORKER).r.submitReturn({ ...unsent(), note: '' })).rejects.toThrow(/مستني/);
    const m = as(w.srv.bootNow(), ADMIN); await m.r.postMarketShip({ ch: 'AMAZON', items: [{ id: N, order: '402-9', item: '9', code: 'FC-X-L', date: T, qty: 1, pieces: [{ sku, qty: 2 }] }] }); expect((await at(m.r)).q).toEqual([16, 0, 0, 0]);
    await m.r.reviewReturn({ id, ok: true }); expect((await at(m.r)).q).toEqual([17, 1, 0, 0]); s = await m.r.snapshot(); expect(s.docs.filter((x) => x.type === 'MKS')).toHaveLength(2);
  });

  it('when the stock cannot take its exit nothing is recorded, and the reason is said', async () => {
    const a = await shipped(); await expect(a.r.postOp(unsent(T, 40))).rejects.toThrow(/الرصيد لا يسمح/); const { s, q } = await at(a.r); expect(q).toEqual([18, 0, 0, 0]); expect(s.mkposts).toHaveLength(1);
    expect(didItComeBack('402-9', [], [nine('pending')], [], new Map())).toMatchObject({ state: 'unsent', open: [N] }); expect(linesByCode([nine('pending')], N)).toHaveLength(1); expect(exitOf(nine('cancel'), new Map(), () => true)).toBeNull();
  });

  it('the sheet of a return sent for approval is kept, under its draft', async () => {
    const a = await shipped(); const w = as(a.srv.bootNow(), WORKER); const id = await w.r.submitReturn({ ...early(7), note: '', sheets: [new File(['a,b'], 'مرتجعات 20-12.csv')] });
    expect(w.srv.files.map((f) => [f.kind, f.ownerId])).toEqual([['doc_file', id]]);
  });
});
