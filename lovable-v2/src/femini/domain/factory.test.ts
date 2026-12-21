/* eslint prefer-const: ["error", { "destructuring": "all" }] -- each test reassigns the state it takes from setup(), not the ids beside it */
import { describe, expect, it } from 'vitest';
import { clientJobNo, extraQty, leftQty, buyPlan, jobLots, leadOf, lotBalances, readiness, supPerf, whereUsed, opRate, qcOpen, qcStats, workerStatement, workerStats, aging, credit, dueActs, salesFunnel, addWorkDays, applyFac, avgCost, buyList, onOrder, supStatement, emptyFac, facSettings, fromWarehouse, hallPlan, jobCost, jobNeeds, lineEfficiency, matBalance, modelCost, mrp, outputByDay, remainCells, sam, statement, stepCells, stepRoom, type FacCmd, type FacState } from './factory';

let n = 0;
const ctx = (actor = 'مصعب') => ({ actor, today: '2026-12-20', now: `2026-12-20T10:00:${String(n % 60).padStart(2, '0')}.000Z`, uid: (p: string) => `${p}${++n}` });
const run = (f: FacState, cmd: FacCmd) => applyFac(f, cmd, ctx());

/** a client, materials, a model (the notebook's example: 167 seconds a piece) and an order of 300 pieces */
function setup() {
  let f = emptyFac(); let r;
  r = run(f, { k: 'client', row: { name: 'كرو سبورت' } }); f = r.state; const cl = r.id!;
  r = run(f, { k: 'mat', row: { name: 'قطن ميلتون', kind: 'fabric', unit: 'كيلو', cost: 180 }, open: 50 }); f = r.state; const milton = r.id!;
  r = run(f, { k: 'mat', row: { name: 'استك وسط', kind: 'acc', unit: 'متر', cost: 4 } }); f = r.state; const elastic = r.id!;
  r = run(f, { k: 'model', row: { code: 'TR1', name: 'ترينج', cl, sizes: ['M', 'L'], colors: ['كحلي'], price: 320, pat: false,
    bom: [{ mt: milton, q: 0.45, w: 5 }, { mt: elastic, q: 0.9, w: 0 }],
    ops: [{ n: 'تقفيل', sec: 40, rate: 0 }, { n: 'استك', sec: 35, rate: 0 }, { n: 'كبس', sec: 22, rate: 0 }, { n: 'كي', sec: 70, rate: 0 }] } }); f = r.state; const md = r.id!;
  r = run(f, { k: 'job', row: { cl, md, kind: 'order', due: '2026-12-27', grid: { 'كحلي|M': 100, 'كحلي|L': 200 } } }); f = r.state; const jb = r.id!;
  return { f, cl, milton, elastic, md, jb };
}

describe('factory (MRP)', () => {
  it('time and cost of a piece', () => {
    const { f, md } = setup(); const m = f.models.find((x) => x.id === md)!;
    expect(sam(m)).toBe(167);
    const c = modelCost(m, f.mats, facSettings(f));
    expect(c.mat).toBe(88.65);                 // 0.45 × 1.05 × 180 + 0.9 × 4
    expect(c.lab).toBe(4.18);                  // 167 s = 2.78 min × 1.5
    expect(c.tot).toBe(106.75);                // + 15 % overhead
    expect(c.margin).toBe(213.25);
  });

  it('material needs, issue and the buy list', () => {
    let { f, jb, milton, elastic } = setup(); const j = () => f.jobs.find((x) => x.id === jb)!;
    expect(jobNeeds(f, j()).find((x) => x.mt === milton)).toMatchObject({ need: 141.75, got: 0, left: 141.75 });
    expect(mrp(f).find((r) => r.mat.id === milton)).toMatchObject({ req: 141.75, bal: 50, short: 91.75 });
    expect(() => run(f, { k: 'issue', jb, q: { [milton]: 60 } })).toThrow(/مش مكفّي/);
    f = run(f, { k: 'issue', jb, q: { [milton]: 50 } }).state;
    expect(matBalance(f, milton)).toBe(0);
    f = run(f, { k: 'move', mt: elastic, kind: 'rcv', q: 300, cost: 5 }).state;
    expect(f.mats.find((x) => x.id === elastic)!.cost).toBe(5);
    expect(mrp(f).find((r) => r.mat.id === milton)).toMatchObject({ req: 91.75, short: 91.75 });
    f = run(f, { k: 'move', mt: milton, kind: 'ret', q: 10, jb }).state;
    expect(matBalance(f, milton)).toBe(10);
    expect(() => run(f, { k: 'move', mt: milton, kind: 'ret', q: 41, jb })).toThrow(/أكبر/);
    f = run(f, { k: 'move', mt: milton, kind: 'adj', q: 7 }).state;
    expect(matBalance(f, milton)).toBe(7);
  });

  it('stages, production and delivery', () => {
    let { f, jb, md } = setup(); const j = () => f.jobs.find((x) => x.id === jb)!;
    expect(j().st).toBe('new');
    const m = f.models.find((x) => x.id === md)!;
    f = run(f, { k: 'model', row: { ...m, pat: true } }).state;
    expect(j().st).toBe('pattern');            // the pattern got ready
    f = run(f, { k: 'prod', id: jb, f: 'cut', q: 300 }).state; expect(j().st).toBe('cut');
    f = run(f, { k: 'prod', id: jb, f: 'sewn', q: 300 }).state; expect(j().st).toBe('sew');
    f = run(f, { k: 'prod', id: jb, f: 'fin', q: 300 }).state; expect(j().st).toBe('ready');
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 100, 'كحلي|L': 50 } }).state;
    expect(remainCells(j())).toEqual({ 'كحلي|L': 150 });
    expect(j().st).toBe('ready');
    expect(() => run(f, { k: 'cancel', id: jb, reason: '' })).toThrow(/الغي التوريدات/);

    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|L': 150 } }).state;
    expect(j().st).toBe('done');
    expect(() => run(f, { k: 'prod', id: jb, f: 'fin', q: 1 })).toThrow(/مقفول/);
  });

  it('the client account', () => {
    let { f, jb, cl } = setup();
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 100 } }).state;
    f = run(f, { k: 'pay', cl, amt: 20000, kind: 'pay', note: 'كاش' }).state;
    f = run(f, { k: 'pay', cl, amt: 5000, kind: 'open' }).state;
    const s = statement(f, cl);
    expect(s.dr).toBe(37000);                  // 100 × 320 + the opening 5,000
    expect(s.cr).toBe(20000);
    expect(s.bal).toBe(17000);
    expect(s.openValue).toBe(64000);           // 200 left × 320
  });

  it('the hall plan by capacity', () => {
    let { f, jb } = setup();
    // 10 workers × 8 h × 75 % = 3,600 minutes a day; 300 × 167 s = 835 minutes: done the same day
    let p = hallPlan(f, '2026-12-20');
    expect(p.day).toBe(3600); expect(p.rows[0]).toMatchObject({ left: 300, minutes: 835, end: '2026-12-20', late: false });
    f = run(f, { k: 'settings', st: { workers: 1, hours: 8, eff: 50 } }).state;   // 240 minutes a day → 4 days
    p = hallPlan(f, '2026-12-20');
    expect(p.rows[0].end).toBe('2026-12-23');
    f = run(f, { k: 'jobEdit', id: jb, due: '2026-12-21' }).state;
    expect(hallPlan(f, '2026-12-20').rows[0].late).toBe(true);
    expect(() => run(f, { k: 'settings', st: { eff: 120 } })).toThrow();
  });

  it('working days skip Friday (and Saturday with 5 days)', () => {
    expect(addWorkDays('2026-12-24', 1, 6)).toBe('2026-12-26');   // Thursday + 1 → Saturday
    expect(addWorkDays('2026-12-24', 1, 5)).toBe('2026-12-27');   // → Sunday
    expect(addWorkDays('2026-12-25', 0, 6)).toBe('2026-12-26');   // a Friday starts on Saturday
  });

  it('refuses what would break the data', () => {
    const { f, cl, milton, md } = setup();
    expect(() => run(f, { k: 'client', row: { name: 'كرو سبورت' } })).toThrow(/بنفس الاسم/);
    expect(() => run(f, { k: 'clientArch', id: cl })).toThrow(/مفتوحة/);
    expect(() => run(f, { k: 'modelArch', id: md })).toThrow(/مفتوحة/);
    expect(() => run(f, { k: 'matArch', id: milton })).toThrow(/رصيد/);
    expect(() => run(f, { k: 'job', row: { cl, md, kind: 'order', due: '', grid: {} } })).toThrow(/الكميات/);
    expect(() => run(f, { k: 'job', row: { cl, md, kind: 'order', due: '', grid: { 'كحلي|M': 1.5 } } })).toThrow(/صحيحة/);
    // the state passed in is never changed
    const before = JSON.stringify(f); run(f, { k: 'pay', cl, amt: 10, kind: 'pay' }); expect(JSON.stringify(f)).toBe(before);
  });
});

describe('factory: production on the floor, actual cost, the warehouse', () => {
  it('production entries by colour × size: each step out of the one before, corrections, totals and stages', () => {
    let { f, jb } = setup(); const j = () => f.jobs.find((x) => x.id === jb)!;
    expect(() => run(f, { k: 'output', id: jb, s: 'cut', grid: { 'أحمر|M': 5 } })).toThrow(/مش في الأمر/);
    expect(() => run(f, { k: 'output', id: jb, s: 'cut', grid: { 'كحلي|M': 5 }, date: '2026-12-21' })).toThrow(/المستقبل/);
    f = run(f, { k: 'output', id: jb, s: 'cut', grid: { 'كحلي|M': 102, 'كحلي|L': 150 }, date: '2026-12-19' }).state;   // a little over-cut is fine
    expect([j().cut, j().st]).toEqual([252, 'cut']);
    expect(() => run(f, { k: 'output', id: jb, s: 'sew', grid: { 'كحلي|L': 151 } })).toThrow(/أكتر من القص/);
    f = run(f, { k: 'output', id: jb, s: 'sew', grid: { 'كحلي|M': 60, 'كحلي|L': 100 } }).state;
    expect([j().sewn, j().st]).toEqual([160, 'sew']);
    expect(stepRoom(j(), 'sew')).toEqual({ 'كحلي|M': 42, 'كحلي|L': 50 });
    expect(() => run(f, { k: 'output', id: jb, s: 'sew', grid: { 'كحلي|M': -61 } })).toThrow(/بالسالب/);
    f = run(f, { k: 'output', id: jb, s: 'sew', grid: { 'كحلي|M': -10 }, note: 'غلط في العد' }).state;   // a correction
    expect([j().sewn, stepCells(j(), 'sew')['كحلي|M']]).toEqual([150, 50]);
    expect(() => run(f, { k: 'output', id: jb, s: 'fin', grid: { 'كحلي|M': 51 } })).toThrow(/أكتر من الخياطة/);
    // an order from before entries by size: its totals still hold finishing under sewing
    let g = run(f, { k: 'prod', id: jb, f: 'sewn', q: 0 + 1 }).state; g = { ...g, jobs: g.jobs.map((x) => (x.id === jb ? { ...x, prod: [], cut: 300, sewn: 200, fin: 200 } : x)) };
    expect(() => run(g, { k: 'output', id: jb, s: 'fin', grid: { 'كحلي|M': 1 } })).toThrow(/أكتر من الخياطة \(200\)/);
    const days = outputByDay(f, '2026-12-01', '2026-12-20');
    expect(days.map((d) => [d.date, d.cut, d.sew])).toEqual([['2026-12-20', 0, 150], ['2026-12-19', 252, 0]]);
    expect(days[0].earned).toBe(417.5);                                   // 150 pieces × 167 s
    expect(lineEfficiency(days[0].earned, facSettings(f))).toBe(9);       // of 10 workers × 8 h
  });

  it('the actual cost of an order: what it took, at the average price, against the standard', () => {
    let { f, jb, milton, elastic } = setup();
    f = run(f, { k: 'move', mt: milton, kind: 'rcv', q: 50, cost: 200 }).state;   // 50 opened at 180 (no price on it), 50 bought at 200
    expect(avgCost(f, milton)).toBe(200);
    f = run(f, { k: 'move', mt: elastic, kind: 'rcv', q: 300, cost: 4 }).state;
    expect(jobCost(f, f.jobs[0]).est).toBe(true);                            // nothing made yet: the standard, on the order's pieces
    f = run(f, { k: 'output', id: jb, s: 'cut', grid: { 'كحلي|M': 100 } }).state;
    f = run(f, { k: 'issue', jb, q: { [milton]: 50, [elastic]: 90 } }).state;
    f = run(f, { k: 'move', mt: milton, kind: 'ret', q: 2, jb }).state;
    const c = jobCost(f, f.jobs.find((x) => x.id === jb)!);
    expect(c.basis).toBe(100);
    expect(c.mats.find((x) => x.mt === milton)).toMatchObject({ std: 45, used: 48, waste: 7, cost: 9600 });
    expect(c.mat).toBe(9960);                                             // 48 × 200 + 90 × 4
    expect(c.lab).toBe(418);                                              // 4.18 a piece
    expect(c.per).toBe(Math.round(((9960 + 418) * 1.15 / 100) * 100) / 100);
    expect(c.margin).toBe(Math.round((320 - c.per) * 100) / 100);
  });

  it("the warehouse's production order becomes work orders of the linked models", () => {
    let { f } = setup();
    let r = run(f, { k: 'client', row: { name: 'مخزن Fémini', own: true } }); f = r.state; const own = r.id!;
    r = run(f, { k: 'model', row: { code: 'SH2', name: 'شورت', wh: 'SH2', sizes: ['M', 'L'], colors: ['اسود'], price: 0 } }); f = r.state;
    const skus = [{ id: 'SH2-BLK-M', model: 'SH2', color: 'BLK', colorAr: 'اسود', size: 'M' }, { id: 'SH2-BLK-L', model: 'SH2', color: 'BLK', colorAr: 'اسود', size: 'L' },
      { id: 'SH2-RED-L', model: 'SH2', color: 'RED', colorAr: 'احمر', size: 'L' }, { id: 'X9-BLK-L', model: 'X9', color: 'BLK', colorAr: 'اسود', size: 'L' }];
    const w = fromWarehouse(f, [{ sku: 'SH2-BLK-M', qty: 12 }, { sku: 'SH2-BLK-L', qty: 8 }, { sku: 'SH2-RED-L', qty: 3 }, { sku: 'X9-BLK-L', qty: 4 }], skus);
    expect(w.plans.map((p) => [p.md.code, p.grid, p.q])).toEqual([['SH2', { 'اسود|M': 12, 'اسود|L': 8 }, 20]]);
    expect(w.missing.map((x) => x.sku)).toEqual(['SH2-RED-L', 'X9-BLK-L']);
    const cl = f.clients[0].id;
    expect(() => run(f, { k: 'job', row: { cl, md: w.plans[0].md.id, kind: 'order', due: '', grid: w.plans[0].grid, mfg: 'MFG-2026-12-20' } })).toThrow(/عميل المخزن/);
    f = run(f, { k: 'job', row: { cl: own, md: w.plans[0].md.id, kind: 'order', due: '', grid: w.plans[0].grid, mfg: 'MFG-2026-12-20' } }).state;
    expect(f.jobs.at(-1)).toMatchObject({ mfg: 'MFG-2026-12-20', cl: own });
  });
});

describe('factory: purchasing', () => {
  it('the buy list, a purchase order, receiving it into stock at its price, and the supplier account', () => {
    let { f, milton, elastic } = setup();
    let r = run(f, { k: 'supplier', row: { name: 'مصنع الغزل' } }); f = r.state; const sup = r.id!;
    f = run(f, { k: 'mat', row: { ...f.mats.find((x) => x.id === milton)!, supId: sup } }).state;
    expect(f.mats.find((x) => x.id === milton)!.sup).toBe('مصنع الغزل');
    const bl = buyList(f);
    expect(bl.map((g) => [g.sup, g.lines.map((l) => [l.mat.name, l.q])])).toEqual([[sup, [['قطن ميلتون', 92]]], ['', [['استك وسط', 270]]]]);   // 91.75 short → 92
    expect(() => run(f, { k: 'po', row: { sup, lines: [{ mt: milton, q: 50, price: 190 }, { mt: milton, q: 1, price: 1 }] } })).toThrow(/متكررة/);
    r = run(f, { k: 'po', row: { sup, due: '2026-12-25', lines: [{ mt: milton, q: 92, price: 190 }] } }); f = r.state; const po = r.id!;
    expect(onOrder(f, milton)).toBe(0);                                   // a draft is not on order yet
    f = run(f, { k: 'poState', id: po, st: 'sent' }).state;
    expect(onOrder(f, milton)).toBe(92);
    expect(buyList(f).flatMap((g) => g.lines.map((l) => l.mat.name))).toEqual(['استك وسط']);   // on order: off the list
    f = run(f, { k: 'poRecv', id: po, q: { [milton]: 60 }, date: '2026-12-19' }).state;
    expect([f.pos[0].st, f.pos[0].lines[0].got, matBalance(f, milton), f.mats.find((x) => x.id === milton)!.cost]).toEqual(['part', 60, 110, 190]);
    expect(() => run(f, { k: 'poState', id: po, st: 'cx' })).toThrow(/اقفله/);
    expect(() => run(f, { k: 'poRecv', id: po, q: { [elastic]: 1 } })).toThrow(/مش في أمر الشراء/);
    f = run(f, { k: 'poRecv', id: po, q: { [milton]: 32 } }).state;
    expect(f.pos[0].st).toBe('done');
    expect(() => run(f, { k: 'po', row: { id: po, sup, lines: [{ mt: milton, q: 1, price: 1 }] } })).toThrow(/مينفعش يتعدّل/);
    f = run(f, { k: 'spay', sup, amt: 10000, kind: 'pay' }).state;
    const st = supStatement(f, sup);
    expect([st.dr, st.cr, st.bal]).toEqual([17480, 10000, 7480]);          // 92 × 190 received, 10,000 paid: we owe 7,480
    expect(() => run(f, { k: 'supArch', id: sup })).not.toThrow();
  });
});

describe('factory: sales (CRM)', () => {
  it('a quotation: drafted, changed, sent, won into work orders at its prices', () => {
    let { f, cl, md } = setup();
    expect(() => run(f, { k: 'quote', row: { cl, lines: [] } })).toThrow(/موديل واحد/);
    let r = run(f, { k: 'quote', row: { cl, valid: '2026-12-31', lines: [{ md, q: 500, price: 300 }] } }); f = r.state; const q = r.id!;
    f = run(f, { k: 'quote', row: { id: q, cl, valid: '2026-12-31', lines: [{ md, q: 600, price: 290, note: 'خصم كمية' }] } }).state;
    expect([f.qts[0].no, f.qts[0].lines[0].q, f.qts[0].st]).toEqual([1, 600, 'draft']);
    f = run(f, { k: 'quoteState', id: q, st: 'sent' }).state;
    expect(salesFunnel(f).open.length).toBe(1);
    expect(() => run(f, { k: 'quoteWin', id: q, grids: {} })).toThrow(/لون × مقاس/);
    r = run(f, { k: 'quoteWin', id: q, due: '2027-01-15', grids: { 0: { 'كحلي|M': 250, 'كحلي|L': 350 } } }); f = r.state;
    const j = f.jobs.find((x) => x.id === r.id)!;
    expect([j.price, j.qt, j.due, j.grid['كحلي|L'], f.qts[0].st, f.qts[0].jobs]).toEqual([290, q, '2027-01-15', 350, 'won', [j.id]]);
    expect(j.note).toMatch(/ع-0001 · خصم كمية/);
    expect(() => run(f, { k: 'quote', row: { id: q, cl, lines: [{ md, q: 1, price: 1 }] } })).toThrow(/مينفعش يتعدّل/);
    r = run(f, { k: 'quote', row: { cl, lines: [{ md, q: 100, price: 400 }] } }); f = r.state;
    f = run(f, { k: 'quoteState', id: r.id!, st: 'lost', why: 'السعر عالي' }).state;
    expect([salesFunnel(f).rate, f.qts[1].why]).toEqual([50, 'السعر عالي']);
  });

  it('a sample: the client approves it, and the bulk order opens from it', () => {
    let { f, cl, md, jb } = setup();
    let r = run(f, { k: 'job', row: { cl, md, kind: 'sample', due: '', grid: { 'كحلي|M': 1 } } }); f = r.state; const sm = r.id!;
    expect(() => run(f, { k: 'sample', id: jb, ok: true })).toThrow(/مش أمر عينة/);
    f = run(f, { k: 'deliver', id: sm, grid: { 'كحلي|M': 1 } }).state;
    expect(salesFunnel(f).samples.map((x) => x.id)).toEqual([sm]);
    f = run(f, { k: 'sample', id: sm, ok: true, note: 'عايز الاستك أعرض' }).state;
    expect(salesFunnel(f).samples).toEqual([]);
    r = run(f, { k: 'job', row: { cl, md, kind: 'order', due: '', grid: { 'كحلي|M': 300 }, from: sm } }); f = r.state;
    expect(f.jobs.find((x) => x.id === r.id)!.from).toBe(sm);
    expect(f.jobs.find((x) => x.id === sm)!.log.at(-1)!.m).toMatch(/اتفتح منها أمر إنتاج/);
    f = run(f, { k: 'sample', id: sm, ok: false }).state;
    expect(() => run(f, { k: 'job', row: { cl, md, kind: 'order', due: '', grid: { 'كحلي|M': 1 }, from: sm } })).toThrow(/رفض/);
  });

  it('payment terms, aging (the oldest paid first) and the credit limit', () => {
    let { f, cl, jb } = setup();
    expect(() => run(f, { k: 'client', row: { id: cl, name: 'كرو سبورت', terms: 400 } })).toThrow(/أيام السداد/);
    f = run(f, { k: 'client', row: { id: cl, name: 'كرو سبورت', terms: 30, limit: 50000 } }).state;
    for (const date of ['2026-10-01', '2026-11-15', '2026-12-15']) f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 10 }, date }).state;   // 3,200 each
    f = run(f, { k: 'pay', cl, amt: 4000, kind: 'pay' }).state;
    const a = aging(f, cl, '2026-12-20');
    expect([a.buckets, a.overdue, a.oldest, a.rows.map((x) => x.left)]).toEqual([[3200, 2400, 0, 0, 0], 2400, 5, [2400, 3200]]);
    const c = credit(f, cl);
    expect([c.limit, c.used, c.over]).toEqual([50000, 5600 + 270 * 320, true]);
    expect(credit(f, cl).room).toBeLessThan(0);
  });

  it('follow-ups: due ones show, and the next one with the client answers them', () => {
    let { f, cl } = setup();
    expect(() => run(f, { k: 'act', row: { cl, k: 'call', note: '' } })).toThrow(/حصل إيه/);
    f = run(f, { k: 'act', row: { cl, k: 'call', note: 'بعتنا عرض السعر', date: '2026-12-15', next: '2026-12-18' } }).state;
    expect(dueActs(f, '2026-12-17')).toEqual([]);
    expect(dueActs(f, '2026-12-20').map((a) => a.note)).toEqual(['بعتنا عرض السعر']);
    f = run(f, { k: 'act', row: { cl, k: 'visit', note: 'وافق مبدئيًا', next: '2026-12-27' } }).state;
    expect([dueActs(f, '2026-12-20').length, f.acts[0].done, f.acts[1].done]).toEqual([0, true, false]);
    f = run(f, { k: 'actDone', id: f.acts[1].id }).state;
    expect(f.acts[1].done).toBe(true);
  });
});

describe('factory: workers and quality', () => {
  it('piece work at the operation rate, days at the wage, the worker account and efficiency', () => {
    let { f, jb, md } = setup();
    let r = run(f, { k: 'worker', row: { name: 'أم محمد', sec: 'sew', pay: 'piece' } }); f = r.state; const sew = r.id!;
    expect(() => run(f, { k: 'worker', row: { name: 'حسن', sec: 'cut', pay: 'day' } })).toThrow(/اليومية/);
    r = run(f, { k: 'worker', row: { name: 'حسن', sec: 'cut', pay: 'day', day: 250 } }); f = r.state; const cut = r.id!;
    expect(opRate(f, f.models.find((m) => m.id === md), 'تقفيل')).toBe(1);   // 40 seconds × 1.5 a minute
    expect(() => run(f, { k: 'work', wk: sew, jb, op: 'مش موجودة', q: 5 })).toThrow(/عمليات الموديل/);
    f = run(f, { k: 'work', wk: sew, jb, op: 'تقفيل', q: 300, date: '2026-12-19' }).state;
    expect(() => run(f, { k: 'work', wk: sew, jb, op: 'تقفيل', q: 1 })).toThrow(/أكتر من كمية الأمر/);
    f = run(f, { k: 'work', wk: sew, jb, op: 'كي', q: 120, date: '2026-12-20' }).state;   // 70 s → 1.75
    f = run(f, { k: 'work', wk: sew, jb, op: 'كي', q: -20, date: '2026-12-20', note: 'اتعدّت غلط' }).state;
    f = run(f, { k: 'attend', wk: cut, days: 1, date: '2026-12-19' }).state;
    f = run(f, { k: 'attend', wk: cut, days: 0.5 }).state;
    expect(() => run(f, { k: 'attend', wk: cut, days: 1 })).toThrow(/متسجل له حضور/);
    f = run(f, { k: 'wpay', wk: sew, amt: 200, kind: 'adv' }).state;
    f = run(f, { k: 'wpay', wk: sew, amt: 50, kind: 'bonus' }).state;
    const st = workerStatement(f, sew);
    expect([st.dr, st.cr, st.bal]).toEqual([300 + 175 + 50, 200, 325]);
    expect(workerStatement(f, cut).bal).toBe(375);
    const ws = workerStats(f, '2026-12-19', '2026-12-20');
    const a = ws.find((x) => x.wk.id === sew)!;
    expect([a.pieces, a.min, a.days, a.amt]).toEqual([400, 200 + 116.67, 2, 475]);
    expect(a.eff).toBe(Math.round((316.67 / (2 * 8 * 60)) * 100));
    expect(ws.find((x) => x.wk.id === cut)!.days).toBe(1.5);
    expect(jobCost(f, f.jobs[0]).labPaid).toBe(475);
    f = run(f, { k: 'tkArch', id: f.tks[0].id }).state;
    expect(workerStatement(f, sew).dr).toBe(225);
  });

  it('quality checks: rework and rejects by defect and worker; rework fixed', () => {
    let { f, jb } = setup();
    let r = run(f, { k: 'worker', row: { name: 'أم محمد', sec: 'sew', pay: 'piece' } }); f = r.state; const w = r.id!;
    expect(() => run(f, { k: 'qc', id: jb, chk: 10, rew: 8, rej: 5 })).toThrow(/أكتر من اللي اتفحص/);
    expect(() => run(f, { k: 'qc', id: jb, chk: 10, rew: 1, rej: 0, defects: { 'بقعة أو وساخة': 3 } })).toThrow(/العيوب أكتر/);
    r = run(f, { k: 'qc', id: jb, chk: 100, rew: 6, rej: 2, defects: { 'خياطة مفتوحة أو مايلة': 5, 'عيب قماش': 2 }, wk: w }); f = r.state; const q = r.id!;
    f = run(f, { k: 'qc', id: jb, chk: 100, rew: 2, rej: 0, defects: { 'خياطة مفتوحة أو مايلة': 2 } }).state;
    expect(qcOpen(f.jobs[0])).toBe(8);
    f = run(f, { k: 'qcFix', id: jb, qc: q, q: 6 }).state;
    expect(() => run(f, { k: 'qcFix', id: jb, qc: q, q: 1 })).toThrow(/الباقي تصليحه 0/);
    const s = qcStats(f, '2026-12-01', '2026-12-31');
    expect([s.chk, s.rew, s.rej, s.rate, s.defects[0], s.open.length, s.workers[0].bad]).toEqual([200, 8, 2, 5, ['خياطة مفتوحة أو مايلة', 7], 1, 8]);
    expect(workerStats(f, '2026-12-01', '2026-12-31')[0].rew).toBe(6);
  });
});

describe('factory: lead times, readiness, lots, where-used, suppliers, sheets', () => {
  it('readiness gives the stock to the orders by due date; the buy plan says when to order', () => {
    let { f, cl, md, milton } = setup();   // order 1: 300 pieces due 2026-12-27, needs 141.75 kg of milton; 50 in stock
    let r = run(f, { k: 'job', row: { cl, md, kind: 'order', due: '2027-01-20', grid: { 'كحلي|M': 100 } } }); f = r.state; const late = r.id!;
    r = run(f, { k: 'supplier', row: { name: 'مصنع الغزل', lead: 10 } }); f = r.state; const sup = r.id!;
    f = run(f, { k: 'mat', row: { ...f.mats.find((x) => x.id === milton)!, supId: sup } }).state;
    expect(leadOf(f, f.mats.find((x) => x.id === milton)!)).toBe(10);
    f = run(f, { k: 'mat', row: { ...f.mats.find((x) => x.id === milton)!, lead: 4 } }).state;
    expect(leadOf(f, f.mats.find((x) => x.id === milton)!)).toBe(4);
    const rd = readiness(f, '2026-12-20');
    const first = rd.get(f.jobs[0].id)!, second = rd.get(late)!;
    // the earlier order gets the 50 kg (and is blocked on the elastic, none in stock); the later one gets nothing
    expect([first.st, first.lines.find((l) => l.mt === milton)!.alloc, second.st, second.lines.find((l) => l.mt === milton)!.alloc]).toEqual(['blocked', 50, 'blocked', 0]);
    f = run(f, { k: 'move', mt: f.mats.find((x) => x.name === 'استك وسط')!.id, kind: 'rcv', q: 1000 }).state;
    expect(readiness(f, '2026-12-20').get(f.jobs[0].id)!.st).toBe('part');
    const bp = buyPlan(f, '2026-12-20').flatMap((g) => g.lines);
    const m = bp.find((l) => l.mat.id === milton)!;
    expect([m.lead, m.needBy, m.orderBy, m.late, m.job?.id]).toEqual([4, '2026-12-20', '2026-12-16', true, f.jobs[0].id]);
    // a finished order (ready to deliver) takes nothing more: off the readiness and the MRP
    f.jobs[0].st = 'ready';
    expect([readiness(f, '2026-12-20').has(f.jobs[0].id), mrp(f).find((x) => x.mat.id === milton)!.jobs.map((x) => x.job.id)]).toEqual([false, [late]]);
  });

  it('lots: received by lot, issued from a lot, the order warned when a fabric comes from two', () => {
    let { f, jb, milton } = setup();
    f = run(f, { k: 'move', mt: milton, kind: 'rcv', q: 100, lot: 'A12' }).state;
    f = run(f, { k: 'move', mt: milton, kind: 'rcv', q: 60, lot: 'B07' }).state;
    expect(lotBalances(f, milton)).toEqual([{ lot: '', q: 50 }, { lot: 'A12', q: 100 }, { lot: 'B07', q: 60 }]);
    expect(() => run(f, { k: 'issue', jb, q: { [milton]: 70 }, lots: { [milton]: 'B07' } })).toThrow(/فيها 60/);
    f = run(f, { k: 'issue', jb, q: { [milton]: 90 }, lots: { [milton]: 'A12' } }).state;
    expect(jobLots(f, jb).mixed).toEqual([]);
    f = run(f, { k: 'issue', jb, q: { [milton]: 20 }, lots: { [milton]: 'B07' } }).state;
    expect(jobLots(f, jb).mixed.map((x) => x.lots)).toEqual([[{ lot: 'A12', q: 90 }, { lot: 'B07', q: 20 }]]);
    f = run(f, { k: 'move', mt: milton, kind: 'ret', q: 20, jb, lot: 'B07' }).state;
    expect([jobLots(f, jb).mixed.length, lotBalances(f, milton).find((x) => x.lot === 'B07')!.q]).toEqual([0, 60]);
  });

  it('where a material goes, and what was changed in a model', () => {
    let { f, md, milton, elastic } = setup();
    expect(whereUsed(f, milton).models.map((x) => x.q)).toEqual([0.45]);
    expect(whereUsed(f, milton).jobs[0].left).toBe(141.75);
    const m = f.models.find((x) => x.id === md)!;
    f = run(f, { k: 'model', row: { ...m, price: 340, bom: [{ mt: milton, q: 0.5, w: 5 }] } }).state;
    const lg = f.models[0].log!;
    expect(lg[0].m).toMatch(/اتعمل الموديل/);
    expect(lg.at(-1)!.m).toBe('السعر 320 ← 340 · قطن ميلتون 0.45 (+5%) ← 0.5 (+5%) · − استك وسط');
    expect(whereUsed(f, elastic).models).toEqual([]);
  });

  it("a supplier's record: on time, lead days, prices over time", () => {
    let { f, milton } = setup();
    let r = run(f, { k: 'supplier', row: { name: 'مصنع الغزل' } }); f = r.state; const sup = r.id!;
    r = run(f, { k: 'po', row: { sup, due: '2026-12-25', lines: [{ mt: milton, q: 50, price: 190 }] } }); f = r.state; const po = r.id!;
    f = applyFac(f, { k: 'poState', id: po, st: 'sent' }, { ...ctx(), today: '2026-12-10' }).state;
    f = applyFac(f, { k: 'poRecv', id: po, q: { [milton]: 50 }, date: '2026-12-16', lots: { [milton]: 'C1' } }, ctx()).state;
    const p = supPerf(f, sup, '2026-12-20');
    expect([p.orders, p.onTime, p.pct, p.lead, p.prices[0].xs]).toEqual([1, 1, 100, 6, [{ date: '2026-12-16', price: 190, q: 50 }]]);
    expect(lotBalances(f, milton).find((x) => x.lot === 'C1')!.q).toBe(50);
  });

  it('materials and models from a sheet: new ones made, existing ones updated', () => {
    let { f } = setup();
    let r = run(f, { k: 'matImport', rows: [{ name: 'قطن ميلتون', unit: 'كيلو', cost: 200, lead: 7 }, { name: 'كبس', kind: 'إكسسوار', unit: 'قطعة', cost: 0.5, open: 1000 }, { name: '', unit: '' }] }); f = r.state;
    expect(r.id).toBe('1/1');
    expect([f.mats.find((x) => x.name === 'قطن ميلتون')!.cost, f.mats.find((x) => x.name === 'قطن ميلتون')!.lead, f.mats.find((x) => x.name === 'كبس')!.kind, matBalance(f, f.mats.find((x) => x.name === 'كبس')!.id)]).toEqual([200, 7, 'acc', 1000]);
    expect(() => run(f, { k: 'matImport', rows: [{ name: 'زرار', unit: '' }] })).toThrow(/سطر 2/);
    r = run(f, { k: 'modelImport', rows: [{ code: 'TR1', name: 'ترينج', sizes: ['XL'], colors: ['كحلي'], price: 330 }, { code: 'HD2', name: 'هودي', sizes: ['M', 'L'], colors: ['أسود'], price: 400 }] }); f = r.state;
    expect(r.id).toBe('1/1');
    expect([f.models[0].sizes, f.models[0].price, f.models[1].code]).toEqual([['M', 'L', 'XL'], 330, 'HD2']);
  });
});

describe('factory: orders and deliveries on any day', () => {
  it('an old order, numbered per client; deliveries on their own days, on the account by date', () => {
    let { f, cl, md } = setup();
    let r = run(f, { k: 'client', row: { name: 'تاني' } }); f = r.state; const c2 = r.id!;
    f = run(f, { k: 'model', row: { ...f.models[0], cl: '' } }).state;
    const add = (c: string, date: string) => { r = run(f, { k: 'job', row: { cl: c, md, kind: 'order', date, due: '', grid: { 'كحلي|M': 60 } } }); f = r.state; return r.id!; };
    const a = add(c2, '2026-10-01'), b = add(cl, '2026-11-01'), z = add(c2, '2025-05-05');
    const j = (id: string) => f.jobs.find((x) => x.id === id)!;
    expect([a, b, z].map((id) => [clientJobNo(f, j(id)), j(id).date])).toEqual([[1, '2026-10-01'], [2, '2026-11-01'], [2, '2025-05-05']]);
    f = run(f, { k: 'cancel', id: a, reason: '' }).state;
    expect(clientJobNo(f, j(z))).toBe(2);      // a cancelled order keeps its number
    f = run(f, { k: 'deliver', id: z, grid: { 'كحلي|M': 20 }, date: '2025-06-01' }).state;
    f = run(f, { k: 'deliver', id: z, grid: { 'كحلي|M': 40 }, date: '2025-05-20' }).state;
    expect([j(z).st, statement(f, c2).rows.map((x) => x.date)]).toEqual(['done', ['2025-05-20', '2025-06-01']]);
    expect(() => add(cl, '2026-12-21')).toThrow(/المستقبل/);
    expect(() => run(f, { k: 'deliver', id: b, grid: { 'كحلي|M': 1 }, date: '2027-01-01' })).toThrow(/المستقبل/);
  });

  it('a delivered order is corrected; a wrong delivery is cancelled, kept on the order, and then the order can be', () => {
    let { f, jb, cl } = setup(); const j = () => f.jobs.find((x) => x.id === jb)!;
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 100, 'كحلي|L': 200 } }).state; expect(j().st).toBe('done');
    f = run(f, { k: 'jobEdit', id: jb, date: '2026-12-01', price: 300, grid: { 'كحلي|M': 150, 'كحلي|L': 200 } }).state;
    expect([j().st, j().date, statement(f, cl).bal]).toEqual(['ready', '2026-12-01', 90000]);
    f = run(f, { k: 'jobEdit', id: jb, grid: { 'كحلي|M': 100, 'كحلي|L': 200 } }).state; expect(j().st).toBe('done');
    f = run(f, { k: 'dlvCancel', id: jb, dlv: j().dlv[0].id, reason: 'غلط' }).state;
    expect([j().st, j().dlv.length, j().dlvx![0].q, j().dlvx![0].cx.reason, statement(f, cl).bal]).toEqual(['ready', 0, 300, 'غلط', 0]);
    f = run(f, { k: 'cancel', id: jb, reason: 'اتلغى' }).state;
    expect(() => run(f, { k: 'jobEdit', id: jb, note: 'x' })).toThrow(/مقفول/);
  });

  it('pieces over the order are extra: billed, and never make up for another size', () => {
    let { f, jb, cl } = setup(); const j = () => f.jobs.find((x) => x.id === jb)!;   // M 100, L 200 at 320
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 300 } }).state;
    expect([j().st === 'done', extraQty(j()), leftQty(j()), statement(f, cl).bal, statement(f, cl).openValue]).toEqual([false, 200, 200, 300 * 320, 200 * 320]);
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|L': 200 } }).state; expect(j().st).toBe('done');
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|L': 5 } }).state;      // more, after it was finished
    expect([j().st, extraQty(j()), statement(f, cl).bal]).toEqual(['done', 205, 505 * 320]);
    expect(() => run(f, { k: 'deliver', id: jb, grid: { 'أحمر|L': 5 } })).toThrow(/مش في ألوان/);
  });

  it('an old delivery is corrected: day and pieces, on the account and in the log', () => {
    let { f, jb, cl } = setup(); const j = () => f.jobs.find((x) => x.id === jb)!;
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 100, 'كحلي|L': 200 }, date: '2026-12-10' }).state; const dlv = j().dlv[0].id;
    f = run(f, { k: 'dlvEdit', id: jb, dlv, date: '2026-12-03', grid: { 'كحلي|M': 90, 'كحلي|L': 200 } }).state;
    expect([j().st, j().dlv[0].q, statement(f, cl).rows.map((r) => [r.date, r.dr])]).toEqual(['ready', 290, [['2026-12-03', 290 * 320]]]);
    expect(j().log.some((l) => l.m.includes('2026-12-10 ← 2026-12-03') && l.m.includes('300'))).toBe(true);
    expect(() => run(f, { k: 'dlvEdit', id: jb, dlv, date: '2026-12-21', grid: { 'كحلي|M': 1 } })).toThrow(/المستقبل/);
    f = run(f, { k: 'dlvLink', id: jb, dlv, fd: 'X1' }).state;
    expect(() => run(f, { k: 'dlvEdit', id: jb, dlv, date: '2026-12-01', grid: { 'كحلي|M': 1 } })).toThrow(/اتبعت للمخزن/);
  });

  it('a tiny quantity of a material a piece is kept', () => {
    let { f, md, milton } = setup(); const m = f.models.find((x) => x.id === md)!;
    f = run(f, { k: 'model', row: { ...m, bom: [{ mt: milton, q: 0.0001, w: 0 }] } }).state;
    expect(f.models[0].bom[0].q).toBe(0.0001);
  });
});
