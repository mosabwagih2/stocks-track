/**
 * The factory's printouts, A4, in the warehouse notes' style:
 *  - كارت الشغل (job card): goes with the order through the hall: the client, the model, colour × size, the operations with
 *    their seconds, the materials it needs and what was issued, and a row per stage to date and sign.
 *  - تذكرة القص (cut ticket): for the cutting table: colour × size to cut, the fabrics it needs, the marker's note, and empty
 *    boxes to write the layers, the marker's length, the fabric taken and what was cut.
 */
import { FEMINI_LOGO } from '../logo';
import { FAC_STAGES, issued, jobAxes, jobNo, jobQty, qtNo, qtValue, sam, type FacJob, type FacQuote, type FacState } from '@/femini/domain/factory';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const n2 = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);

function gridHtml(j: FacJob, colors: string[], sizes: string[], blankRow?: string) {
  const k = (c: string, z: string) => j.grid[`${c}|${z}`] ?? 0;
  const head = `<tr><th>اللون</th>${sizes.map((z) => `<th class="n" dir="ltr">${esc(z)}</th>`).join('')}<th class="n">الإجمالي</th></tr>`;
  const body = colors.map((c) => {
    const row = `<tr><td><b>${esc(c)}</b></td>${sizes.map((z) => `<td class="n">${k(c, z) || '·'}</td>`).join('')}<td class="n"><b>${sizes.reduce((a, z) => a + k(c, z), 0)}</b></td></tr>`;
    return blankRow ? row + `<tr class="bl"><td>${blankRow}</td>${sizes.map(() => '<td></td>').join('')}<td></td></tr>` : row;
  }).join('');
  const foot = `<tr class="ft"><td>الإجمالي</td>${sizes.map((z) => `<td class="n">${colors.reduce((a, c) => a + k(c, z), 0)}</td>`).join('')}<td class="n"><b>${jobQty(j)}</b></td></tr>`;
  return `<table>${head}${body}${foot}</table>`;
}

function page(title: string, j: FacJob, f: FacState, body: string) {
  const m = f.models.find((x) => x.id === j.md); const cl = f.clients.find((x) => x.id === j.cl);
  const meta: [string, string][] = [['العميل', cl?.name ?? '—'], ['الموديل', m ? `${m.code ? `${m.code} · ` : ''}${m.name}` : '—'], ['الكمية', `${jobQty(j)} قطعة${j.kind === 'sample' ? ' (عينة)' : ''}`], ['التسليم', j.due || '—']];
  return doc(title, jobNo(j), j.date, meta, body);
}

function doc(title: string, no: string, date: string, meta: [string, string][], body: string) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title} ${esc(no)}</title>
<link href="${location.origin}/assets/fonts/fonts.css" rel="stylesheet">
<style>*{box-sizing:border-box}html,body{margin:0}body{color:#1f1738;font:12.5px/1.45 "IBM Plex Sans Arabic","Segoe UI",Tahoma,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:210mm;min-height:297mm;padding:9mm 10mm;background:#fff}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:2px solid #43316f;padding-bottom:4mm}header img{height:16mm}header h1{margin:0;font-size:20px;text-align:center}.no{text-align:left}.no b{font:600 16px monospace;display:block;direction:ltr}.no small{color:#655e80}
.meta{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:4mm 0}.meta div{border:1px solid #d3cbe6;border-radius:8px;padding:2px 8px}.meta small{display:block;color:#655e80;font-size:10.5px}
h2{font-size:14px;margin:5mm 0 2mm}table{width:100%;border-collapse:collapse}th,td{border:1px solid #d3cbe6;padding:3px 7px;text-align:right}th{background:#f3f0f9;font-size:11.5px}.n{text-align:center;font-family:monospace}.ft td{background:#f3f0f9;font-weight:600}.bl td{height:7mm;color:#a59cc0;font-size:10.5px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.box td{height:9mm}.nt{border:1px solid #d3cbe6;border-radius:8px;padding:6px 10px;margin-top:4mm;min-height:14mm}.mu{color:#655e80}
@page{size:A4;margin:0}@media screen{body{background:#e9e6f0;padding:12px 0}.sheet{margin:0 auto;box-shadow:0 2px 10px rgba(31,23,56,.18)}}</style></head>
<body><section class="sheet"><header><img src="${FEMINI_LOGO}" alt="Fémini"><h1>${title}</h1><div class="no"><b>${esc(no)}</b><small>${esc(date)}</small></div></header>
<div class="meta">${meta.map(([k, v]) => `<div><small>${k}</small><b>${esc(v)}</b></div>`).join('')}</div>${body}</section></body></html>`;
}

function cardHtml(f: FacState, j: FacJob) {
  const m = f.models.find((x) => x.id === j.md); const { colors, sizes } = jobAxes(j, m); const q = jobQty(j);
  const ops = (m?.ops ?? []).map((o, i) => `<tr><td class="n">${i + 1}</td><td>${esc(o.n)}</td><td class="n">${n2(o.sec)}</td><td class="n">${n2((o.sec * q) / 3600)}</td><td></td></tr>`).join('');
  const mats = (m?.bom ?? []).map((b) => { const t = f.mats.find((x) => x.id === b.mt); const need = b.q * (1 + b.w / 100) * q;
    return `<tr><td>${esc(t?.name ?? '—')}</td><td class="n">${n2(b.q)} ${esc(t?.unit ?? '')}</td><td class="n">${n2(need)}</td><td class="n">${n2(issued(f, j.id, b.mt))}</td></tr>`; }).join('');
  const stages = FAC_STAGES.filter((s) => s.key !== 'new' && s.key !== 'done').map((s) => `<tr><td>${s.label}</td><td></td><td></td><td></td></tr>`).join('');
  return page('كارت الشغل', j, f, `<h2>الكميات (لون × مقاس)</h2>${gridHtml(j, colors, sizes)}
<div class="two"><div><h2>عمليات الخياطة · ${n2(sam(m))} ث للقطعة</h2><table><tr><th class="n">م</th><th>العملية</th><th class="n">ثانية</th><th class="n">ساعات الأمر</th><th>العامل</th></tr>${ops || '<tr><td colspan="5" class="mu">مفيش عمليات متسجلة للموديل</td></tr>'}</table></div>
<div><h2>الخامات</h2><table><tr><th>الخامة</th><th class="n">للقطعة</th><th class="n">المطلوب + الهالك</th><th class="n">اتصرف</th></tr>${mats || '<tr><td colspan="4" class="mu">مفيش خامات متسجلة</td></tr>'}</table></div></div>
<h2>المراحل</h2><table class="box"><tr><th>المرحلة</th><th>استلمها يوم</th><th>خلّصها يوم</th><th>التوقيع</th></tr>${stages}</table>
<div class="nt"><small class="mu">ملاحظات</small><div>${esc(j.note)}</div></div>`);
}

function cutHtml(f: FacState, j: FacJob) {
  const m = f.models.find((x) => x.id === j.md); const { colors, sizes } = jobAxes(j, m); const q = jobQty(j);
  const fab = (m?.bom ?? []).filter((b) => f.mats.find((x) => x.id === b.mt)?.kind === 'fabric').map((b) => { const t = f.mats.find((x) => x.id === b.mt)!;
    return `<tr><td>${esc(t.name)}</td><td class="n">${n2(b.q)} ${esc(t.unit)}</td><td class="n">${n2(b.w)}%</td><td class="n">${n2(b.q * (1 + b.w / 100) * q)}</td><td></td><td></td></tr>`; }).join('');
  return page('تذكرة القص', j, f, `<h2>المطلوب قصّه (والصف التحتاني لعدد اللي اتقص فعلًا)</h2>${gridHtml(j, colors, sizes, 'اتقص')}
<h2>القماش</h2><table class="box"><tr><th>القماش</th><th class="n">للقطعة</th><th class="n">هالك</th><th class="n">المطلوب</th><th>اتصرف فعلًا</th><th>المتبقي</th></tr>${fab || '<tr><td colspan="6" class="mu">مفيش أقمشة متسجلة للموديل</td></tr>'}</table>
<h2>الماركر</h2><table class="box"><tr><th>الماركر</th><th>عدد الطبقات</th><th>طول الماركر</th><th>عرض القماش</th><th>القصّاص</th><th>التاريخ</th></tr><tr><td>${esc(m?.mk ? m.mkNote || 'جاهز' : 'مش جاهز')}</td><td></td><td></td><td></td><td></td><td></td></tr></table>
<div class="nt"><small class="mu">ملاحظات القص</small><div>${esc(j.note)}</div></div>`);
}

/** the printout's page */
export const jobPrintHtml = (f: FacState, j: FacJob, what: 'card' | 'cut') => (what === 'card' ? cardHtml(f, j) : cutHtml(f, j));

/** عرض السعر: for the client: the models, quantities, piece prices, the total, how long it holds */
export function quotePrintHtml(f: FacState, q: FacQuote) {
  const cl = f.clients.find((x) => x.id === q.cl);
  const rows = q.lines.map((l, i) => { const m = f.models.find((x) => x.id === l.md);
    return `<tr><td class="n">${i + 1}</td><td><b>${esc(m ? `${m.code ? `${m.code} · ` : ''}${m.name}` : '—')}</b>${l.note ? `<div class="mu">${esc(l.note)}</div>` : ''}${m ? `<div class="mu">المقاسات: ${esc(m.sizes.join('، '))} · الألوان: ${esc(m.colors.join('، '))}</div>` : ''}</td><td class="n">${n2(l.q)}</td><td class="n">${n2(l.price)}</td><td class="n"><b>${n2(l.q * l.price)}</b></td></tr>`; }).join('');
  const meta: [string, string][] = [['العميل', cl?.name ?? '—'], ['التليفون', cl?.phone || '—'], ['صالح لحد', q.valid || '—'], ['الإجمالي', `${n2(qtValue(q))} ج`]];
  return doc('عرض سعر', qtNo(q), q.date, meta, `<h2>الموديلات</h2><table><tr><th class="n">م</th><th>الموديل</th><th class="n">الكمية</th><th class="n">سعر القطعة</th><th class="n">القيمة</th></tr>${rows}
<tr class="ft"><td colspan="4">الإجمالي (جنيه)</td><td class="n">${n2(qtValue(q))}</td></tr></table>
<div class="nt"><small class="mu">ملاحظات وشروط</small><div>${esc(q.note) || 'الأسعار للقطعة شاملة الخامات والتشغيل. ميعاد التسليم بيتحدد مع تأكيد الأمر والعينة.'}</div></div>`);
}
export function printQuote(f: FacState, q: FacQuote) { return openPrint(quotePrintHtml(f, q)); }

function openPrint(html: string) {
  const w = window.open('', '_blank'); if (!w) return false;
  w.document.write(html); w.document.close();
  w.onload = () => setTimeout(() => w.print(), 300);
  return true;
}

/** opens the printout in a new window and prints it */
export function printJob(f: FacState, j: FacJob, what: 'card' | 'cut') { return openPrint(jobPrintHtml(f, j, what)); }

export interface StatementPrint {
  title: string; party: string; phone?: string; from: string; to: string; open: number; close: number; dr: number; cr: number;
  rows: { date: string; desc: string; dr: number; cr: number; bal: number }[]; labels: { dr: string; cr: string; bal: string };
}
/** كشف حساب: a client's, supplier's or worker's account for a period: the balance brought forward, each movement, the balance at the end */
export function statementPrintHtml(s: StatementPrint) {
  const period = s.from || s.to ? `${s.from || 'من الأول'} ← ${s.to || 'لحد النهارده'}` : 'كل الفترة';
  const meta: [string, string][] = [['الاسم', s.party], ['التليفون', s.phone || '—'], ['الفترة', period], [s.labels.bal, `${n2(s.close)} ج`]];
  const rows = s.rows.map((r) => `<tr><td class="n">${esc(r.date)}</td><td>${esc(r.desc)}</td><td class="n">${r.dr ? n2(r.dr) : ''}</td><td class="n">${r.cr ? n2(r.cr) : ''}</td><td class="n"><b>${n2(r.bal)}</b></td></tr>`).join('');
  return doc(s.title, s.party, new Date().toISOString().slice(0, 10), meta, `<table><tr><th class="n">التاريخ</th><th>البيان</th><th class="n">${s.labels.dr}</th><th class="n">${s.labels.cr}</th><th class="n">الرصيد</th></tr>
<tr class="ft"><td></td><td>رصيد أول الفترة</td><td></td><td></td><td class="n">${n2(s.open)}</td></tr>${rows || '<tr><td colspan="5" class="mu">مفيش حركات في الفترة دي</td></tr>'}
<tr class="ft"><td></td><td>إجمالي الفترة · ${s.rows.length} حركة</td><td class="n">${n2(s.dr)}</td><td class="n">${n2(s.cr)}</td><td class="n">${n2(s.close)}</td></tr></table>
<div class="nt"><small class="mu">${s.labels.bal} في آخر الفترة</small><div><b>${n2(s.close)} جنيه</b></div></div>`);
}
export function printStatement(s: StatementPrint) { return openPrint(statementPrintHtml(s)); }
