import { describe, expect, it } from 'vitest';
import { applyFac, emptyFac, type FacCmd, type FacState } from '@/femini/domain/factory';
import { jobPrintHtml, quotePrintHtml, statementPrintHtml } from './print';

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

  it('the quotation carries the client, each model with its quantity and price, and the total', () => {
    let f = emptyFac(); let r;
    r = run(f, { k: 'client', row: { name: 'كرو سبورت', phone: '01000000000' } }); f = r.state; const cl = r.id!;
    r = run(f, { k: 'model', row: { code: 'TR1', name: 'ترينج', sizes: ['M', 'L'], colors: ['كحلي'], price: 320 } }); f = r.state; const md = r.id!;
    f = run(f, { k: 'quote', row: { cl, valid: '2026-12-31', note: 'الدفع 50% مقدم', lines: [{ md, q: 500, price: 300, note: 'استك <عريض>' }] } }).state;
    const h = quotePrintHtml(f, f.qts[0]);
    for (const x of ['عرض سعر', 'ع-0001', 'كرو سبورت', '01000000000', '2026-12-31', 'TR1 · ترينج', '500', '150,000', 'الدفع 50% مقدم', 'استك &lt;عريض&gt;']) expect(h).toContain(x);
  });

  it('a statement for a period: the balance brought forward, the movements, the totals and the balance at the end', () => {
    const h = statementPrintHtml({ title: 'كشف حساب عميل', party: 'كرو <سبورت>', phone: '0100', from: '2026-12-01', to: '2026-12-31', open: 16000, close: 6000, dr: 0, cr: 10000,
      rows: [{ date: '2026-12-15', desc: 'دفعة', dr: 0, cr: 10000, bal: 6000 }], labels: { dr: 'عليه', cr: 'له', bal: 'الباقي عليه' } });
    expect(h).toContain('كرو &lt;سبورت&gt;');
    expect(h).toContain('2026-12-01 ← 2026-12-31');
    expect(h).toContain('رصيد أول الفترة</td><td></td><td></td><td class="n">16,000');
    expect(h).toContain('10,000');
    expect(h).toContain('6,000 جنيه');
  });
});
