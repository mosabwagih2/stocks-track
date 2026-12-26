/**
 * The factory and Excel: the whole factory as one workbook (materials with stock, lots and when to order; work orders with
 * their readiness; the buy plan; suppliers; workers; clients by how late they pay), and materials or models brought in from
 * a sheet (with a template to fill).
 */
import { saveBook, say } from '@/femini/i18n';
import { useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import { Alert, Button, Sheet, TableWrap, td, th } from '@/femini/components/ui';
import { FileDrop } from '@/femini/components/FileDrop';
import { cn } from '@/femini/cn';
import { seesFactoryMoney } from '@/femini/access';
import { addDays } from '@/femini/domain/dates';
import { aging, buyPlan, dlvQty, FAC_STAGES, jobQty, leadOf, lotBalances, MAT_KIND_AR, matBalance, mrp, onOrder, READY_AR, readiness, statement, supPerf, supStatement, workerStatement, workerStats, WK_SEC_AR, type FacCmd, type FacState } from '@/femini/domain/factory';
import { clientName, modelLabel, modelOf, useFacRun } from './kit';

type Cell = string | number | null;

/** the factory as a workbook, one sheet a subject; prices and money only with the money view */
export function facWorkbookRows(f: FacState, today: string, money: boolean): { name: string; head: string[]; rows: Cell[][] }[] {
  const need = new Map(mrp(f).map((r) => [r.mat.id, r])); const rd = readiness(f, today);
  const sheets: { name: string; head: string[]; rows: Cell[][] }[] = [];
  sheets.push({ name: 'الخامات', head: ['الخامة', 'النوع', 'الوحدة', 'الرصيد', 'مطلوب للأوامر', 'ناقص', 'جاي في أوامر شراء', 'الحد الأدنى', 'مهلة التوريد (يوم)', 'المورد', 'الدفعات', ...(money ? ['السعر'] : [])],
    rows: f.mats.filter((t) => !t.arch).map((t) => { const r = need.get(t.id); return [t.name, MAT_KIND_AR[t.kind], t.unit, matBalance(f, t.id), r?.req || null, r?.short || null, onOrder(f, t.id) || null, t.min || null, leadOf(f, t) || null, t.sup || null,
      lotBalances(f, t.id).filter((x) => x.lot).map((x) => `${x.lot}: ${x.q}`).join('، ') || null, ...(money ? [t.cost] : [])]; }) });
  const stage = (s: string) => FAC_STAGES.find((x) => x.key === s)?.label ?? s;
  sheets.push({ name: 'أوامر الشغل', head: ['الأمر', 'العميل', 'الموديل', 'النوع', 'الكمية', 'اتقص', 'اتخيط', 'اتشطب', 'اتسلم', 'المرحلة', 'الخامات', 'تسليم العميل', ...(money ? ['سعر القطعة', 'القيمة'] : [])],
    rows: [...f.jobs].filter((j) => !j.arch).sort((a, b) => b.no - a.no).map((j) => [`ش-${String(j.no).padStart(4, '0')}`, clientName(f, j.cl), modelLabel(modelOf(f, j.md)), j.kind === 'sample' ? 'عينة' : 'أوردر', jobQty(j), j.cut, j.sewn, j.fin, dlvQty(j),
      j.cx ? 'ملغي' : stage(j.st), rd.get(j.id) ? READY_AR[rd.get(j.id)!.st] : null, j.due || null, ...(money ? [j.price, jobQty(j) * j.price] : [])]) });
  sheets.push({ name: 'لازم يتشرى', head: ['الخامة', 'المورد', 'الكمية', 'الوحدة', 'السبب', 'عشان أمر', 'لازم توصل يوم', 'اطلبها قبل', 'متأخر', ...(money ? ['التكلفة التقريبية'] : [])],
    rows: buyPlan(f, today).flatMap((g) => g.lines.map((l) => [l.mat.name, f.sups.find((x) => x.id === g.sup)?.name ?? null, l.q, l.mat.unit, l.why, l.job ? `ش-${String(l.job.no).padStart(4, '0')}` : null, l.needBy, l.orderBy, l.late ? 'متأخر' : null, ...(money ? [l.q * l.price] : [])])) });
  sheets.push({ name: 'الموردين', head: ['المورد', 'التليفون', 'مهلة التوريد', 'أوامر شراء', 'في الميعاد %', 'متوسط أيام التوريد', ...(money ? ['علينا'] : [])],
    rows: f.sups.filter((x) => !x.arch).map((x) => { const p = supPerf(f, x.id, today); return [x.name, x.phone || null, x.lead || null, p.orders, p.pct, p.lead, ...(money ? [supStatement(f, x.id).bal] : [])]; }) });
  const ws = workerStats(f, addDays(today, -29), today);
  sheets.push({ name: 'العمال (30 يوم)', head: ['العامل', 'القسم', 'أيام', 'قطع', 'دقايق مكتسبة', 'الكفاءة %', 'عيوب عليه', ...(money ? ['اشتغل بـ', 'مستحق له'] : [])],
    rows: ws.map((x) => [x.wk.name, WK_SEC_AR[x.wk.sec], x.days, x.pieces, Math.round(x.min), x.eff, x.rew + x.rej || null, ...(money ? [x.amt, workerStatement(f, x.wk.id).bal] : [])]) });
  if (money) sheets.push({ name: 'فلوس العملاء', head: ['العميل', say('الرصيد', 'Balance'), 'لسه ما استحقش', '1–30 يوم', '31–60 يوم', '61–90 يوم', 'أكتر من 90 يوم'],
    rows: f.clients.filter((c) => !c.arch).map((c) => [c.name, statement(f, c.id).bal, ...aging(f, c.id, today).buckets.map((n) => n || null)]) });
  return sheets;
}

export async function facExcel(f: FacState, today: string) {
  const X = await import('xlsx');
  const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
  for (const s of facWorkbookRows(f, today, seesFactoryMoney())) {
    const ws = X.utils.aoa_to_sheet([s.head, ...s.rows]);
    ws['!cols'] = s.head.map((h) => ({ wch: Math.max(10, h.length + 4) }));
    if (s.rows.length) ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: s.rows.length, c: s.head.length - 1 } }) };
    X.utils.book_append_sheet(wb, ws, s.name);
  }
  saveBook(X, wb, `تقرير-المصنع-${today}.xlsx`);
}

export function ExportButton({ f, today }: { f: FacState; today: string }) {
  const [busy, setBusy] = useState(false);
  return <Button disabled={busy} onClick={async () => { setBusy(true); try { await facExcel(f, today); } finally { setBusy(false); } }}><Download className="size-4" /> تصدير Excel</Button>;
}

const MAT_HEAD = ['الاسم', 'النوع', 'الوحدة', 'السعر', 'الحد الأدنى', 'مهلة التوريد (يوم)', 'الرصيد الافتتاحي'];
const MODEL_HEAD = ['الكود', 'الاسم', 'المقاسات', 'الألوان', 'السعر'];
/** a template downloaded in English reads the same as the Arabic one */
const HEAD_EN: Record<string, string> = { name: 'الاسم', type: 'النوع', unit: 'الوحدة', price: 'السعر', minimum: 'الحد الأدنى', 'supplier lead time (days)': 'مهلة التوريد', 'opening balance': 'الرصيد', code: 'الكود', sizes: 'المقاسات', colours: 'الألوان', colors: 'الألوان' };
const KIND_EN: Record<string, string> = { fabric: 'قماش', accessory: 'إكسسوار', packing: 'تغليف' };
const split = (v: unknown) => String(v ?? '').split(/[,،/\n]+/).map((x) => x.trim()).filter(Boolean);
const numOr = (v: unknown) => (v === '' || v == null ? undefined : Number(v));

/** the sheet's rows as the import command: by the header names (any column order), blank lines skipped */
export function sheetToCmd(what: 'mats' | 'models', aoa: unknown[][]): FacCmd {
  const head = (aoa[0] ?? []).map((h) => { const t = String(h ?? '').trim(); return HEAD_EN[t.toLowerCase()] ?? t; });
  const col = (name: string) => head.findIndex((h) => h === name || h.startsWith(name));
  const body = aoa.slice(1).filter((r) => r.some((c) => String(c ?? '').trim()));
  if (what === 'mats') {
    const [n, k, u, c, m, l, o] = ['الاسم', 'النوع', 'الوحدة', 'السعر', 'الحد الأدنى', 'مهلة التوريد', 'الرصيد'].map(col);
    if (n < 0 || u < 0) throw new Error('الشيت لازم يبقى فيه عمود «الاسم» وعمود «الوحدة» في أول سطر.');
    return { k: 'matImport', rows: body.map((r) => ({ name: String(r[n] ?? '').trim(), kind: k >= 0 ? KIND_EN[String(r[k] ?? '').trim().toLowerCase()] ?? String(r[k] ?? '').trim() : undefined, unit: String(r[u] ?? '').trim(),
      cost: c >= 0 ? numOr(r[c]) : undefined, min: m >= 0 ? numOr(r[m]) : undefined, lead: l >= 0 ? numOr(r[l]) : undefined, open: o >= 0 ? numOr(r[o]) : undefined })) };
  }
  const [cd, n, z, cl, p] = ['الكود', 'الاسم', 'المقاسات', 'الألوان', 'السعر'].map(col);
  if (n < 0 || z < 0 || cl < 0) throw new Error('الشيت لازم يبقى فيه أعمدة «الاسم» و«المقاسات» و«الألوان» في أول سطر.');
  return { k: 'modelImport', rows: body.map((r) => ({ code: cd >= 0 ? String(r[cd] ?? '').trim() : '', name: String(r[n] ?? '').trim(), sizes: split(r[z]), colors: split(r[cl]), price: p >= 0 ? numOr(r[p]) : undefined })) };
}

/** bring materials or models in from a sheet: download the template, drop the filled one, see it, apply it */
export function ImportSheet({ f, what, onClose }: { f: FacState; what: 'mats' | 'models'; onClose: () => void }) {
  const run = useFacRun(); const [name, setName] = useState(''); const [cmd, setCmd] = useState<FacCmd | null>(null); const [err, setErr] = useState('');
  const head = what === 'mats' ? MAT_HEAD : MODEL_HEAD; const title = what === 'mats' ? 'الخامات' : 'الموديلات';
  const template = async () => {
    const X = await import('xlsx'); const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
    const ex = what === 'mats' ? [['قطن ميلتون', 'قماش', 'كيلو', 180, 50, 10, 0], ['كبس', 'إكسسوار', 'قطعة', 0.5, 1000, 7, 0]] : [['TR1', 'ترينج', 'M، L، XL', 'كحلي، أسود', 320]];
    const ws = X.utils.aoa_to_sheet([head, ...ex]); ws['!cols'] = head.map(() => ({ wch: 18 })); X.utils.book_append_sheet(wb, ws, title);
    saveBook(X, wb, `قالب-${title}.xlsx`);
  };
  const onFile = async (file: File) => {
    setErr(''); setCmd(null); setName(file.name);
    try {
      const X = await import('xlsx'); const wb = X.read(await file.arrayBuffer(), { type: 'array' });
      const aoa = X.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
      setCmd(sheetToCmd(what, aoa));
    } catch (e) { setErr(e instanceof Error ? e.message : 'الملف ده مش مقروء.'); }
  };
  const rows = cmd && 'rows' in cmd ? (cmd.rows as Record<string, unknown>[]).filter((r) => String(r.name ?? '').trim()) : [];
  const exists = (r: Record<string, unknown>) => (what === 'mats' ? f.mats.some((t) => !t.arch && t.name === r.name) : f.models.some((m) => !m.arch && (r.code ? m.code.toLowerCase() === String(r.code).toLowerCase() : m.name === r.name)));
  const apply = async () => { if (!cmd) return; const r = await run(cmd, `اتسجلت ${title} من الشيت`); if (r) { const [made, changed] = String(r.id ?? '0/0').split('/'); alert(`اتضاف ${made} واتحدّث ${changed}.`); onClose(); } };
  return (
    <Sheet wide title={`${title} من Excel`} onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" disabled={!rows.length} onClick={() => void apply()}><FileUp className="size-4" /> سجّل {rows.length || ''}</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      <div className="grid gap-3">
        <p className="text-sm text-muted">أول سطر في الشيت فيه أسماء الأعمدة: {head.join('، ')}. {what === 'mats' ? 'الخامة اللي اسمها موجود بتتحدّث (النوع والوحدة والسعر والحد والمهلة)، والجديدة بتتضاف برصيدها الافتتاحي.' : 'الموديل اللي كوده موجود بتتضاف له المقاسات والألوان الجديدة وسعره، والجديد بيتضاف من غير خامات ولا عمليات (تكمّلهم من صفحة الموديلات).'}</p>
        <div><Button size="sm" onClick={() => void template()}><Download className="size-4" /> نزّل القالب</Button></div>
        <FileDrop accept=".xlsx,.xls,.csv" onFile={(x) => void onFile(x)} fileName={name} hint="ملف Excel أو CSV" />
        {err && <Alert tone="crit">{err}</Alert>}
        {rows.length > 0 && (
          <TableWrap maxHeight="45vh">
            <table className="w-full border-collapse text-sm">
              <thead><tr>{(what === 'mats' ? ['الاسم', 'الوحدة', 'السعر', 'المهلة', 'الرصيد'] : ['الكود', 'الاسم', 'المقاسات', 'الألوان', 'السعر']).map((h) => <th key={h} className={th}>{h}</th>)}<th className={th} /></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={i}>{(what === 'mats' ? [r.name, r.unit, r.cost, r.lead, r.open] : [r.code, r.name, (r.sizes as string[]).join('، '), (r.colors as string[]).join('، '), r.price]).map((v, k) => <td key={k} className={cn(td, typeof v === 'number' && 'font-mono tabular-nums')}>{v == null || v === '' ? '—' : String(v)}</td>)}
                  <td className={cn(td, 'text-xs', exists(r) ? 'text-info' : 'text-good')}>{exists(r) ? 'هيتحدّث' : 'جديد'}</td></tr>
              ))}</tbody>
            </table>
          </TableWrap>
        )}
      </div>
    </Sheet>
  );
}
