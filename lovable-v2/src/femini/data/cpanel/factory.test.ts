// The factory (المصنع / MRP) on the server rules (fake-server.ts mirrors Rules::checkRows 'f_*' and SyncService): it needs
// «mrp» (صفحة التصنيع), which the admin has and no role has by default. Every list goes up as its own collection and comes back
// the same; to anyone without it (even the manager, even the factory's role) it does not exist: nothing is sent, and any write
// is refused without naming it. Once the admin gives it to someone, they work in it. The materials' ledger and the payments
// are written once; nothing of the factory is ever removed.
import { describe, expect, it } from 'vitest';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';
import { ledger, jobCost, avgCost, jobLots, lotBalances, supPerf, workerStatement, aging, dueActs, matBalance, statement, supStatement } from '@/femini/domain/factory';

const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const MANAGER: FakeUser = { id: 'u2', name: 'المدير', role: 'manager', perms: ['money', 'scan', 'returns', 'receive', 'internal', 'ship', 'count', 'pickup', 'cancel', 'catalog', 'supplies', 'close', 'settings', 'users', 'team', 'mfg', 'retok', 'fdsend'] };
const FACTORY: FakeUser = { id: 'u9', name: 'المصنع', role: 'factory', perms: ['mfg', 'fdsend'] };
const as = (boot: Boot, u: FakeUser) => { const srv = createFakeServer(boot, u); setActor(u.name); return { srv, repo: createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)) }; };

describe('the factory on the server: «صفحة التصنيع»', () => {
  it('goes up and comes back for the admin; written once; never removed', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    const cl = (await a.repo.factory({ k: 'client', row: { name: 'كرو سبورت' } }))!;
    const mt = (await a.repo.factory({ k: 'mat', row: { name: 'قطن ميلتون', kind: 'fabric', unit: 'كيلو', cost: 180 }, open: 100 }))!;
    const md = (await a.repo.factory({ k: 'model', row: { code: 'TR1', name: 'ترينج', sizes: ['M'], colors: ['كحلي'], price: 300, pat: true, bom: [{ mt, q: 0.5, w: 0 }], ops: [{ n: 'تقفيل', sec: 167, rate: 0 }] } }))!;
    const jb = (await a.repo.factory({ k: 'job', row: { cl, md, kind: 'order', due: '2026-12-30', grid: { 'كحلي|M': 100 } } }))!;
    await a.repo.factory({ k: 'issue', jb, q: { [mt]: 50 } });
    await a.repo.factory({ k: 'settings', st: { workers: 12 } });
    await a.repo.factory({ k: 'prod', id: jb, f: 'cut', q: 100 });
    await a.repo.factory({ k: 'deliver', id: jb, grid: { 'كحلي|M': 40 } });
    await a.repo.factory({ k: 'pay', cl, amt: 5000, kind: 'pay' });

    // the admin on another device reads it all back from the server
    const a2 = as(a.srv.bootNow(), ADMIN);
    const f = (await a2.repo.snapshot()).fac;
    expect([f.clients.length, f.models.length, f.jobs.length, f.moves.length, f.st.workers, f.jobs[0].cut]).toEqual([1, 1, 1, 2, 12, 100]);
    expect(matBalance(f, mt)).toBe(50);
    expect(statement(f, cl).bal).toBe(40 * 300 - 5000);

    // the ledger is written once, and nothing is removed (straight to the server, as a page with an old copy would)
    const boot = a2.srv.bootNow(); const v = (boot.state.fmv as Record<string, unknown>[])[0];
    const push = (coll: Record<string, unknown>) => a2.srv.transport.push({ since: boot.rev, epoch: boot.epoch, moves: [], coll, meta: {} } as never);
    expect(JSON.stringify(await push({ f_mmoves: { up: [{ ...v, q: 999 }] } }))).toMatch(/"status":409.*اتسجلت/);
    expect(JSON.stringify(await push({ f_clients: { gone: [cl] } }))).toMatch(/"status":409.*بتتأرشف/);
  });

  it('purchasing goes up and comes back: suppliers, purchase orders, receiving, supplier payments (written once)', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    const sup = (await a.repo.factory({ k: 'supplier', row: { name: 'مصنع الغزل' } }))!;
    const mt = (await a.repo.factory({ k: 'mat', row: { name: 'قطن ميلتون', kind: 'fabric', unit: 'كيلو', cost: 180, supId: sup }, open: 10 }))!;
    const po = (await a.repo.factory({ k: 'po', row: { sup, lines: [{ mt, q: 100, price: 190 }] } }))!;
    await a.repo.factory({ k: 'poState', id: po, st: 'sent' });
    await a.repo.factory({ k: 'poRecv', id: po, q: { [mt]: 60 } });
    await a.repo.factory({ k: 'spay', sup, amt: 5000, kind: 'pay' });

    const a2 = as(a.srv.bootNow(), ADMIN);
    const f = (await a2.repo.snapshot()).fac;
    expect([f.sups.length, f.pos[0].st, f.pos[0].lines[0].got, f.spays.length, f.mats[0].sup, matBalance(f, mt)]).toEqual([1, 'part', 60, 1, 'مصنع الغزل', 70]);
    expect(supStatement(f, sup).bal).toBe(60 * 190 - 5000);
    expect(f.moves.find((m) => m.k === 'rcv' && m.po === po)?.q).toBe(60);

    const boot = a2.srv.bootNow(); const p = (boot.state.fsp as Record<string, unknown>[])[0];
    const push = (coll: Record<string, unknown>) => a2.srv.transport.push({ since: boot.rev, epoch: boot.epoch, moves: [], coll, meta: {} } as never);
    expect(JSON.stringify(await push({ f_spay: { up: [{ ...p, amt: 1 }] } }))).toMatch(/"status":409/);
    expect(JSON.stringify(await push({ f_sup: { gone: [sup] } }))).toMatch(/"status":409/);

    for (const u of [MANAGER, FACTORY]) {
      const o = as(a2.srv.bootNow(), u);
      expect(JSON.stringify(o.srv.bootNow().state)).not.toMatch(/"fsu"|"fpo"|"fsp"|مصنع الغزل/);
      const fac = (await o.repo.snapshot()).fac;
      expect([fac.sups.length, fac.pos.length, fac.spays.length]).toEqual([0, 0, 0]);
    }
  });

  it('sales go up and come back: quotations won into orders, samples, follow-ups, payment terms', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    const cl = (await a.repo.factory({ k: 'client', row: { name: 'كرو سبورت', terms: 30, limit: 100000 } }))!;
    const md = (await a.repo.factory({ k: 'model', row: { code: 'TR1', name: 'ترينج', sizes: ['M'], colors: ['كحلي'], price: 300 } }))!;
    const q = (await a.repo.factory({ k: 'quote', row: { cl, valid: '2026-12-31', lines: [{ md, q: 200, price: 280 }] } }))!;
    await a.repo.factory({ k: 'quoteState', id: q, st: 'sent' });
    const jb = (await a.repo.factory({ k: 'quoteWin', id: q, grids: { 0: { 'كحلي|M': 200 } } }))!;
    await a.repo.factory({ k: 'act', row: { cl, k: 'call', note: 'أكد الأوردر', date: '2026-11-25', next: '2026-12-01' } });

    const a2 = as(a.srv.bootNow(), ADMIN);
    const f = (await a2.repo.snapshot()).fac;
    expect([f.qts[0].st, f.qts[0].jobs, f.jobs[0].qt, f.jobs[0].price, f.clients[0].terms, f.clients[0].limit, f.acts.length]).toEqual(['won', [jb], q, 280, 30, 100000, 1]);
    expect(dueActs(f, '2026-12-20').length).toBe(1);
    expect(aging(f, cl, '2026-12-20').terms).toBe(30);

    for (const u of [MANAGER, FACTORY]) {
      const o = as(a2.srv.bootNow(), u);
      expect(JSON.stringify(o.srv.bootNow().state)).not.toMatch(/"fqt"|"fat"|أكد الأوردر/);
      const fac = (await o.repo.snapshot()).fac;
      expect([fac.qts.length, fac.acts.length]).toEqual([0, 0]);
      const boot = o.srv.bootNow();
      const raw = (coll: Record<string, unknown>) => o.srv.transport.push({ since: boot.rev, epoch: boot.epoch, moves: [], coll, meta: {} } as never);
      expect(JSON.stringify(await raw({ f_qt: { up: [{ id: 'x', no: 9, cl, lines: [], st: 'draft' }] } }))).toMatch(/"status":403/);
      expect(JSON.stringify(await raw({ f_act: { up: [{ id: 'y', cl, k: 'call', note: 'x' }] } }))).toMatch(/"status":403/);
    }
  });

  it('workers go up and come back: piece tickets and pay written once, quality checks on the order', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    const cl = (await a.repo.factory({ k: 'client', row: { name: 'كرو سبورت' } }))!;
    const md = (await a.repo.factory({ k: 'model', row: { code: 'TR1', name: 'ترينج', sizes: ['M'], colors: ['كحلي'], price: 300, ops: [{ n: 'تقفيل', sec: 60, rate: 2 }] } }))!;
    const jb = (await a.repo.factory({ k: 'job', row: { cl, md, kind: 'order', due: '', grid: { 'كحلي|M': 100 } } }))!;
    const wk = (await a.repo.factory({ k: 'worker', row: { name: 'أم محمد', sec: 'sew', pay: 'piece' } }))!;
    await a.repo.factory({ k: 'work', wk, jb, op: 'تقفيل', q: 80 });
    await a.repo.factory({ k: 'wpay', wk, amt: 100, kind: 'adv' });
    await a.repo.factory({ k: 'qc', id: jb, chk: 50, rew: 3, rej: 1, defects: { 'بقعة أو وساخة': 4 }, wk });

    const a2 = as(a.srv.bootNow(), ADMIN);
    const f = (await a2.repo.snapshot()).fac;
    expect([f.wks.length, f.tks[0].amt, f.wpays.length, f.jobs[0].qc?.[0].rej, workerStatement(f, wk).bal]).toEqual([1, 160, 1, 1, 60]);

    const boot = a2.srv.bootNow(); const t = (boot.state.fwt as Record<string, unknown>[])[0]; const p = (boot.state.fwp as Record<string, unknown>[])[0];
    const push = (coll: Record<string, unknown>) => a2.srv.transport.push({ since: boot.rev, epoch: boot.epoch, moves: [], coll, meta: {} } as never);
    expect(JSON.stringify(await push({ f_wt: { up: [{ ...t, q: 999 }] } }))).toMatch(/"status":409/);
    expect(JSON.stringify(await push({ f_wpay: { up: [{ ...p, amt: 1 }] } }))).toMatch(/"status":409/);
    expect(JSON.stringify(await push({ f_wt: { up: [{ ...t, arch: true }] } }))).toMatch(/"ok":true|"rev"/);

    for (const u of [MANAGER, FACTORY]) {
      const o = as(a2.srv.bootNow(), u);
      expect(JSON.stringify(o.srv.bootNow().state)).not.toMatch(/"fwk"|"fwt"|"fwp"|أم محمد/);
      const fac = (await o.repo.snapshot()).fac;
      expect([fac.wks.length, fac.tks.length, fac.wpays.length]).toEqual([0, 0, 0]);
    }
  });

  it('lead times, lots, a model\'s change log and sheets go up and come back inside the rows they belong to', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    const cl = (await a.repo.factory({ k: 'client', row: { name: 'كرو سبورت' } }))!;
    const sup = (await a.repo.factory({ k: 'supplier', row: { name: 'مصنع الغزل', lead: 10 } }))!;
    const mt = (await a.repo.factory({ k: 'mat', row: { name: 'قطن ميلتون', kind: 'fabric', unit: 'كيلو', cost: 180, supId: sup, lead: 6 } }))!;
    const md = (await a.repo.factory({ k: 'model', row: { code: 'TR1', name: 'ترينج', sizes: ['M'], colors: ['كحلي'], price: 300, bom: [{ mt, q: 0.5, w: 0 }], ops: [] } }))!;
    await a.repo.factory({ k: 'model', row: { id: md, code: 'TR1', name: 'ترينج', sizes: ['M'], colors: ['كحلي'], price: 320, bom: [{ mt, q: 0.5, w: 0 }], ops: [] } });
    const po = (await a.repo.factory({ k: 'po', row: { sup, due: '2026-12-25', lines: [{ mt, q: 100, price: 185 }] } }))!;
    await a.repo.factory({ k: 'poState', id: po, st: 'sent' });
    await a.repo.factory({ k: 'poRecv', id: po, q: { [mt]: 100 }, lots: { [mt]: 'A12' } });
    const jb = (await a.repo.factory({ k: 'job', row: { cl, md, kind: 'order', due: '2026-12-30', grid: { 'كحلي|M': 100 } } }))!;
    await a.repo.factory({ k: 'issue', jb, q: { [mt]: 30 }, lots: { [mt]: 'A12' } });
    await a.repo.factory({ k: 'matImport', rows: [{ name: 'كبس', kind: 'إكسسوار', unit: 'قطعة', open: 500 }] });

    const f = (await as(a.srv.bootNow(), ADMIN).repo.snapshot()).fac;
    expect([f.sups[0].lead, f.mats[0].lead, f.pos[0].sent, f.models[0].log!.length, f.models[0].log![1].m]).toEqual([10, 6, '2026-12-20', 2, 'السعر 300 ← 320']);
    expect(lotBalances(f, mt)).toEqual([{ lot: 'A12', q: 70 }]);
    expect(jobLots(f, jb).rows).toEqual([{ mt, lots: [{ lot: 'A12', q: 30 }] }]);
    expect([supPerf(f, sup, '2026-12-20').pct, f.mats.find((x) => x.name === 'كبس')!.kind]).toEqual([100, 'acc']);
  });

  it('freight and an order\'s expenses go up and come back; the ledger reads them', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    const cl = (await a.repo.factory({ k: 'client', row: { name: 'كرو سبورت' } }))!;
    const sup = (await a.repo.factory({ k: 'supplier', row: { name: 'مصنع الغزل' } }))!;
    const mt = (await a.repo.factory({ k: 'mat', row: { name: 'قطن ميلتون', kind: 'fabric', unit: 'كيلو', cost: 180 } }))!;
    const md = (await a.repo.factory({ k: 'model', row: { code: 'TR1', name: 'ترينج', sizes: ['M'], colors: ['كحلي'], price: 300, bom: [{ mt, q: 0.5, w: 0 }], ops: [] } }))!;
    const po = (await a.repo.factory({ k: 'po', row: { sup, lines: [{ mt, q: 100, price: 190 }] } }))!;
    await a.repo.factory({ k: 'poRecv', id: po, q: { [mt]: 100 }, freight: 300 });
    const jb = (await a.repo.factory({ k: 'job', row: { cl, md, kind: 'order', due: '', grid: { 'كحلي|M': 100 } } }))!;
    await a.repo.factory({ k: 'deliver', id: jb, grid: { 'كحلي|M': 40 }, freight: 120 });
    await a.repo.factory({ k: 'jobExp', id: jb, amt: 80, kind: 'other', note: 'تغليف' });

    const f = (await as(a.srv.bootNow(), ADMIN).repo.snapshot()).fac;
    expect([avgCost(f, mt), jobCost(f, f.jobs[0]).exp, f.jobs[0].exp!.length]).toEqual([193, 200, 2]);
    const l = ledger(f);
    expect([l.byKind.buy, l.byKind.matShip, l.byKind.sale, l.byKind.jobExp, l.cashOut]).toEqual([19000, 300, 12000, 200, 500]);
  });

  it("to the manager and the factory's role it does not exist", async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    const cl = (await a.repo.factory({ k: 'client', row: { name: 'كرو سبورت' } }))!;
    await a.repo.factory({ k: 'settings', st: { workers: 12 } });
    for (const u of [MANAGER, FACTORY]) {
      const o = as(a.srv.bootNow(), u);
      // nothing in the page's boot, nothing in a pull, nothing in the app's state
      const boot = o.srv.bootNow();
      expect(JSON.stringify(boot.state)).not.toMatch(/"fcl"|"fst"|كرو سبورت/);
      const pulled = await o.srv.transport.pull(0);
      expect(Object.keys(pulled.coll).filter((c) => c.startsWith('f_'))).toEqual([]);
      expect(Object.keys(pulled.meta).filter((c) => c.startsWith('f_'))).toEqual([]);
      const fac = (await o.repo.snapshot()).fac;
      expect([fac.clients.length, fac.st]).toEqual([0, {}]);
      // every write is refused, with an answer that names nothing
      await expect(o.repo.factory({ k: 'client', row: { name: 'تاني' } })).rejects.toThrow(/دورك مش بيسمح بالإجراء ده/);
      const raw = (coll: Record<string, unknown>, meta: Record<string, unknown> = {}) => o.srv.transport.push({ since: boot.rev, epoch: boot.epoch, moves: [], coll, meta } as never);
      expect(JSON.stringify(await raw({ f_clients: { gone: [cl] } }))).toMatch(/"status":403/);
      expect(JSON.stringify(await raw({}, { f_st: { workers: 1 } }))).toMatch(/"status":403/);
    }
    const f = (await as(a.srv.bootNow(), ADMIN).repo.snapshot()).fac;
    expect([f.clients.map((c) => c.name), f.st.workers]).toEqual([['كرو سبورت'], 12]);
  });

  it('someone given «صفحة التصنيع» works in it like the admin', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    await a.repo.factory({ k: 'client', row: { name: 'كرو سبورت' } });
    const given = as(a.srv.bootNow(), { ...FACTORY, perms: [...FACTORY.perms, 'mrp'] });
    expect((await given.repo.snapshot()).fac.clients.map((c) => c.name)).toEqual(['كرو سبورت']);
    await given.repo.factory({ k: 'client', row: { name: 'تاني' } });
    await given.repo.factory({ k: 'settings', st: { workers: 9 } });
    const f = (await as(given.srv.bootNow(), ADMIN).repo.snapshot()).fac;
    expect([f.clients.map((c) => c.name).sort(), f.st.workers]).toEqual([['تاني', 'كرو سبورت'], 9]);
  });
});
