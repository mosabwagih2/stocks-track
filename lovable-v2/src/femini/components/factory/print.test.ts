import { describe, expect, it } from 'vitest';
import { applyFac, emptyFac, type FacCmd, type FacState } from '@/femini/domain/factory';
import { jobPrintHtml } from './print';

let n = 0;
const run = (f: FacState, cmd: FacCmd) => applyFac(f, cmd, { actor: 'مصعب', today: '2026-12-20', now: '2026-12-20T10:00:00.000Z', uid: (p) => `${p}${++n}` });

describe('factory printouts', () => {
  it('the job card and the cut ticket carry the order, its sizes, operations and fabrics', () => {
    let f = emptyFac(); let r;
    r = run(f, { k: 'client', row: { name: 'كرو <سبورت>' } }); f = r.state; const cl = r.id!;
    r = run(f, { k: 'mat', row: { name: 'قطن ميلتون', kind: 'fabric', unit: 'كيلو', cost: 180 } }); f = r.state; const mt = r.id!;
    r = run(f, { k: 'model', row: { code: 'TR1', name: 'ترينج', cl, sizes: ['M', 'L'], colors: ['كحلي'], price: 320, mk: true, mkNote: 'ماركر 2 متر', bom: [{ mt, q: 0.45, w: 5 }], ops: [{ n: 'تقفيل', sec: 40, rate: 0 }] } }); f = r.state; const md = r.id!;
    r = run(f, { k: 'job', row: { cl, md, kind: 'order', due: '2026-12-27', grid: { 'كحلي|M': 100, 'كحلي|L': 200 }, note: 'عاجل' } }); f = r.state;
    const j = f.jobs[0];
    const card = jobPrintHtml(f, j, 'card');
    for (const x of ['كارت الشغل', 'ش-0001', 'كرو &lt;سبورت&gt;', 'TR1 · ترينج', '300 قطعة', '2026-12-27', 'تقفيل', 'قطن ميلتون', '141.75', 'الباترون', 'عاجل']) expect(card).toContain(x);
    expect(card).not.toContain('<سبورت>');   // escaped
    const cut = jobPrintHtml(f, j, 'cut');
    for (const x of ['تذكرة القص', 'ماركر 2 متر', 'عدد الطبقات', '141.75', 'اتقص']) expect(cut).toContain(x);
  });
});
