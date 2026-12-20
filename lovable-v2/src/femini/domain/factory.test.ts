import { describe, expect, it } from 'vitest';
import { addWorkDays, applyFac, emptyFac, facSettings, hallPlan, jobNeeds, matBalance, modelCost, mrp, remainCells, sam, statement, type FacCmd, type FacState } from './factory';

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
    expect(() => run(f, { k: 'jobEdit', id: jb, grid: { 'كحلي|M': 1 } })).toThrow(/قبل القص/);
    expect(() => run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 101 } })).toThrow(/أكبر من الباقي/);
    f = run(f, { k: 'deliver', id: jb, grid: { 'كحلي|M': 100, 'كحلي|L': 50 } }).state;
    expect(remainCells(j())).toEqual({ 'كحلي|L': 150 });
    expect(j().st).toBe('ready');
    expect(() => run(f, { k: 'cancel', id: jb, reason: '' })).toThrow(/مينفعش/);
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
