/**
 * One work order (أمر شغل): its stage (click a step), production counts (cut, sewn, finished), the materials it needs and
 * what was issued to it, deliveries to the client (and, for the warehouse's own orders, a factory delivery draft to the
 * warehouse), its log. And the form of a new order.
 */
import { useMemo, useRef, useState } from 'react';
import { Ban, Check, PackageCheck, Pencil, Printer, Send } from 'lucide-react';
import { Alert, Button, Field, Pill, Seg, Sheet, Tabs, TableWrap, td, th } from '@/femini/components/ui';
import { cn } from '@/femini/cn';
import { repo } from '@/femini/data';
import { useAct } from '@/femini/hooks/data';
import { seesFactoryMoney, runsFactory } from '@/femini/access';
import { can } from '@/femini/data/cpanel/ops';
import { serverEdition } from '@/femini/data';
import { jobLots, lotBalances, readiness, READY_AR, DEFECTS, opDone, qcOpen, aging, credit, qtNo, dlvCells, dlvQty, extraQty, FAC_STAGES, jobAxes, jobCost, jobNeeds, jobNo, jobQty, matBalance, PROD_STEPS, remainCells, splitCell, stageIdx, stepCells, stepRoom, type FacJob, type FacStage, type FacState, type ProdStep } from '@/femini/domain/factory';
import { DecInput } from './fields';
import { printJob } from './print';
import type { Derived } from '@/femini/hooks/data';
import { Bar, clientName, DlvPill, ExtraNote, GridTable, JobNo, KIND_AR, MFG_PAUSED, ordLabel, matOf, modelLabel, modelOf, money, qtyFmt, StagePill, useFacRun } from './kit';

type Tab = 'work' | 'prod' | 'qc' | 'mats' | 'cost' | 'dlv' | 'log';

export function JobSheet({ f, d, id, tab: tab0, dlv, onClose }: { f: FacState; d: Derived; id: string; /** the tab to open on */ tab?: Tab; /** the delivery to open for editing */ dlv?: string; onClose: () => void }) {
  const j = f.jobs.find((x) => x.id === id);
  const [tab, setTab] = useState<Tab>(tab0 ?? (MFG_PAUSED ? 'dlv' : 'prod'));
  if (!j) return null;
  const m = modelOf(f, j.md); const total = jobQty(j); const open = !j.cx && !j.arch && j.st !== 'done'; const edit = open && runsFactory(); const fix = !j.cx && !j.arch && runsFactory();
  return (
    <Sheet wide onClose={onClose} title={<span className="flex flex-wrap items-center gap-2">{ordLabel(f, j)} · {clientName(f, j.cl)} {MFG_PAUSED ? <DlvPill j={j} /> : <StagePill j={j} />}</span>}>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Info label="الموديل" value={modelLabel(m)} />
          <Info label="النوع" value={<>{KIND_AR[j.kind]} <JobNo j={j} /></>} />
          <Info label="الكمية" value={<span className="num">{total} قطعة</span>} />
          <Info label="تاريخ الأوردر" value={<span className="num">{j.date}</span>} />
        </div>
        <div className="flex flex-wrap gap-2">
          {!MFG_PAUSED && <><Button size="sm" onClick={() => printJob(f, j, 'card')}><Printer className="size-4" /> كارت الشغل</Button>
          <Button size="sm" onClick={() => printJob(f, j, 'cut')}><Printer className="size-4" /> تذكرة القص</Button></>}
          {j.mfg && <Pill tone="info">من أوردر المخزن {j.mfg.slice(4)}</Pill>}
          {j.qt && (() => { const q = f.qts.find((x) => x.id === j.qt); return q ? <Pill tone="info">من عرض السعر {qtNo(q)}</Pill> : null; })()}
          {j.from && (() => { const sm = f.jobs.find((x) => x.id === j.from); return sm ? <Pill tone="info">من العينة {jobNo(sm)}</Pill> : null; })()}
        </div>
        {j.kind === 'sample' && !j.cx && <SampleBox f={f} d={d} j={j} />}
        {j.cx && <Alert tone="crit">اتلغى يوم {j.cx.date} ({j.cx.by}){j.cx.reason ? `: ${j.cx.reason}` : ''}</Alert>}
        {!MFG_PAUSED && <Stepper j={j} edit={edit} />}
        <Tabs value={tab} onChange={setTab} tabs={MFG_PAUSED ? [['dlv', `التوريدات (${dlvQty(j)}/${total})`], ['work', 'تفاصيل الأوردر'], ['mats', 'الخامات'], ['log', 'السجل']] : [['prod', 'الإنتاج'], ['qc', `الجودة والعمليات${qcOpen(j) ? ` (${qcOpen(j)})` : ''}`], ['work', 'الأمر'], ['mats', 'الخامات'], ...(seesFactoryMoney() ? [['cost', 'التكلفة الفعلية'] as [Tab, string]] : []), ['dlv', `التسليم (${dlvQty(j)}/${total})`], ['log', 'السجل']]} />
        {tab === 'prod' && <ProdTab f={f} d={d} j={j} edit={edit} />}
        {tab === 'qc' && <QcTab f={f} d={d} j={j} />}
        {tab === 'work' && <WorkTab f={f} d={d} j={j} edit={fix} />}
        {tab === 'mats' && <MatsTab f={f} d={d} j={j} edit={edit} />}
        {tab === 'cost' && seesFactoryMoney() && <CostTab f={f} j={j} />}
        {tab === 'dlv' && <DlvTab f={f} d={d} j={j} edit={dlv} />}
        {tab === 'log' && (
          <ul className="grid gap-2 text-sm">
            {[...j.log].reverse().map((l, i) => <li key={i} className="flex gap-3 border-b border-grid pb-2"><span className="num shrink-0 text-xs text-muted" dir="ltr">{l.t.slice(0, 16).replace('T', ' ')}</span><span className="flex-1">{l.m}</span><span className="text-xs text-muted">{l.by}</span></li>)}
          </ul>
        )}
      </div>
    </Sheet>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="rounded-xl border border-line bg-surface px-3 py-2"><div className="text-xs text-muted">{label}</div><div className="mt-0.5 font-semibold">{value}</div></div>;
}

function Stepper({ j, edit }: { j: FacJob; edit: boolean }) {
  const run = useFacRun(); const at = stageIdx(j.st);
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label="مراحل الأمر">
      {FAC_STAGES.filter((s) => s.key !== 'done' || j.st === 'done').map((s, i) => {
        const done = i < at || j.st === 'done'; const cur = i === at && j.st !== 'done';
        return (
          <li key={s.key}>
            <button type="button" disabled={!edit || cur || s.key === 'done'} title={s.hint}
              onClick={() => { if (confirm(`تنقل ${jobNo(j)} لمرحلة «${s.label}»؟`)) void run({ k: 'stage', id: j.id, st: s.key as FacStage }, `${jobNo(j)}: ${s.label}`); }}
              className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-default',
                cur ? 'border-accent bg-accent text-on-accent' : done ? 'border-good-line bg-good-bg text-good' : 'border-line bg-surface text-muted enabled:hover:bg-lav')}>
              {done ? <Check className="size-3.5" /> : <span className="num">{i + 1}</span>}{s.label}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** cancels an order after asking why; one with deliveries says to cancel them first */
export function cancelJob(f: FacState, j: FacJob, run: ReturnType<typeof useFacRun>) {
  const name = `${ordLabel(f, j)} (${clientName(f, j.cl)})`;
  if (j.dlv.length) { alert(`${name} اتورد منه ${dlvQty(j)} قطعة. افتح الأوردر والغي التوريدات اللي عليه الأول.`); return; }
  const r = prompt(`سبب إلغاء ${name}؟`); if (r !== null) void run({ k: 'cancel', id: j.id, reason: r }, `اتلغى ${name}`);
}

function WorkTab({ f, d, j, edit }: { f: FacState; d: Derived; j: FacJob; edit: boolean }) {
  const run = useFacRun(); const m = modelOf(f, j.md);
  const { colors, sizes } = jobAxes(j, m);
  const [date, setDate] = useState(j.date); const [price, setPrice] = useState(String(j.price)); const [note, setNote] = useState(j.note);
  const [grid, setGrid] = useState<Record<string, number> | null>(null);
  const changed = date !== j.date || note !== j.note || (seesFactoryMoney() && Number(price) !== j.price);
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <div className="flex items-center gap-2"><b className="text-sm">الكميات (لون × مقاس)</b>{edit && (grid ? <><Button size="sm" variant="primary" className="ms-auto" onClick={async () => { if (await run({ k: 'jobEdit', id: j.id, grid }, 'اتعدلت الكميات')) setGrid(null); }}>احفظ الكميات</Button><Button size="sm" variant="ghost" onClick={() => setGrid(null)}>إلغاء</Button></> : <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setGrid({ ...j.grid })}>عدّل الكميات</Button>)}</div>
        <GridTable colors={colors} sizes={sizes} value={grid ?? j.grid} onChange={grid ? setGrid : undefined} />
        {grid && j.dlv.length > 0 && <p className="text-xs text-muted">لو الكمية بقت أقل من اللي اتورد، الفرق بيتحسب قطع زيادة.</p>}
      </div>
      {edit && (
        <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-3">
          <Field label="تاريخ الأوردر"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
          {seesFactoryMoney() && <Field label="سعر القطعة للعميل"><DecInput value={price} onChange={setPrice} /></Field>}
          <Field label="ملاحظة" className={seesFactoryMoney() ? '' : 'sm:col-span-2'}><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظات للصالة…" /></Field>
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            <Button variant="primary" disabled={!changed} onClick={() => void run({ k: 'jobEdit', id: j.id, date, note, ...(seesFactoryMoney() ? { price: Number(price) } : {}) }, 'اتحفظ الأمر')}>احفظ</Button>
            <Button variant="danger" className="ms-auto" onClick={() => cancelJob(f, j, run)}><Ban className="size-4" /> إلغاء الأوردر</Button>
          </div>
        </div>
      )}
      {!edit && j.note && <Alert>{j.note}</Alert>}
    </div>
  );
}

/**
 * الإنتاج: where every colour × size stands (ordered, cut, sewn, finished, delivered), the day's entry of a step (a correction
 * subtracts), and every entry so far.
 */
function ProdTab({ f, d, j, edit }: { f: FacState; d: Derived; j: FacJob; edit: boolean }) {
  const run = useFacRun(); const m = modelOf(f, j.md); const ax = jobAxes(j, m);
  // only the order's colours and sizes: an entry never goes to a cell the order does not have
  const keys = Object.keys(j.grid).map(splitCell);
  const colors = ax.colors.filter((c) => keys.some(([x]) => x === c)); const sizes = ax.sizes.filter((z) => keys.some(([, y]) => y === z));
  const [s, setS] = useState<ProdStep>(j.cut === 0 ? 'cut' : j.sewn < j.cut ? 'sew' : 'fin');
  const [grid, setGrid] = useState<Record<string, number>>({}); const [date, setDate] = useState(d.today); const [note, setNote] = useState(''); const [fix, setFix] = useState(false);
  const cut = stepCells(j, 'cut'), sew = stepCells(j, 'sew'), fin = stepCells(j, 'fin'), dlv = dlvCells(j);
  const room = stepRoom(j, s);
  const cutLeft = Object.fromEntries(Object.entries(j.grid).map(([k, q]) => [k, Math.max(0, q - (cut[k] ?? 0))]));
  // cutting may go a little over the order (no limit); sewing and finishing come out of the step before; a correction out of the step itself
  const max = fix ? (s === 'cut' ? cut : s === 'sew' ? sew : fin) : room ?? undefined;
  const fill = fix ? null : room ?? (s === 'cut' ? cutLeft : null);
  const step = PROD_STEPS.find((x) => x.key === s)!; const q = Object.values(grid).reduce((a, n) => a + n, 0);
  const save = async () => {
    const g = fix ? Object.fromEntries(Object.entries(grid).map(([k, n]) => [k, -n])) : grid;
    if (await run({ k: 'output', id: j.id, s, grid: g, date, note }, `${jobNo(j)}: ${step.label} ${fix ? '−' : '+'}${q}`)) { setGrid({}); setNote(''); setFix(false); }
  };
  const rows = Object.keys(j.grid).sort((a, b) => colors.indexOf(splitCell(a)[0]) - colors.indexOf(splitCell(b)[0]) || sizes.indexOf(splitCell(a)[1]) - sizes.indexOf(splitCell(b)[1]));
  const cell = (n: number, of: number) => <td className={cn(td, 'text-center font-mono tabular-nums', !n ? 'text-muted' : n >= of ? 'text-good' : '')}>{n || '·'}</td>;
  const total = jobQty(j);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[['القص', j.cut], ['الخياطة', j.sewn], ['التشطيب', j.fin], ['التسليم', dlvQty(j)]].map(([l, v]) => (
          <div key={l as string} className="rounded-xl border border-line bg-surface p-2.5"><div className="text-xs text-muted">{l}</div><div className="flex items-baseline gap-1"><b className="num font-display text-xl">{v}</b><span className="num text-xs text-muted">/ {total}</span></div><Bar value={v as number} total={total} tone={(v as number) >= total ? 'good' : 'accent'} className="mt-1.5" /></div>
        ))}
      </div>
      <TableWrap maxHeight="18rem">
        <table className="w-full border-collapse text-sm">
          <thead><tr><th className={th}>اللون · المقاس</th><th className={cn(th, 'text-center')}>المطلوب</th><th className={cn(th, 'text-center')}>اتقص</th><th className={cn(th, 'text-center')}>اتخيط</th><th className={cn(th, 'text-center')}>اتشطب</th><th className={cn(th, 'text-center')}>اتسلّم</th></tr></thead>
          <tbody>{rows.map((k) => { const o = j.grid[k]; return <tr key={k}><td className={cn(td, 'whitespace-nowrap')}>{k.replace('|', ' · ')}</td><td className={cn(td, 'text-center font-mono tabular-nums font-semibold')}>{o}</td>{cell(cut[k] ?? 0, o)}{cell(sew[k] ?? 0, o)}{cell(fin[k] ?? 0, o)}{cell(dlv[k] ?? 0, o)}</tr>; })}</tbody>
        </table>
      </TableWrap>
      {(j.cut || j.sewn || j.fin) > 0 && !(j.prod ?? []).length && <Alert>الأرقام دي اتسجلت قبل التسجيل بالمقاس، فتفاصيل المقاسات بتبدأ من أول تسجيل جديد.</Alert>}
      {edit && (
        <div className="grid gap-3 rounded-xl border border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-sm">سجّل إنتاج</b>
            <Seg value={s} onChange={(v) => { setS(v); setGrid({}); }} options={PROD_STEPS.map((x) => [x.key, x.label])} label="المرحلة" />
            <label className="ms-auto flex items-center gap-1.5 text-xs"><input type="checkbox" checked={fix} onChange={(e) => { setFix(e.target.checked); setGrid({}); }} />تصحيح (اطرح من اللي اتسجل)</label>
          </div>
          {room && !fix && <p className="text-xs text-muted">الحد لكل خانة: اللي خرج من {PROD_STEPS.find((x) => x.key === (s === 'sew' ? 'cut' : 'sew'))!.label} ولسه ما دخلش {step.label}.</p>}
          <GridTable colors={colors} sizes={sizes} value={grid} onChange={setGrid} max={max} />
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto]">
            <Field label="اليوم"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder={fix ? 'سبب التصحيح…' : 'الخط، الوردية، الماركر…'} /></Field>
            <div className="flex items-end gap-2">
              {fill && <Button variant="ghost" onClick={() => setGrid(Object.fromEntries(Object.entries(fill).filter(([, n]) => n > 0)))}>{s === 'cut' ? 'كل الباقي' : 'كل المتاح'}</Button>}
              <Button variant={fix ? 'danger' : 'primary'} disabled={!q} onClick={() => void save()}>{fix ? `اطرح ${q}` : `سجّل ${q || ''}`} {step.label}</Button>
            </div>
          </div>
        </div>
      )}
      {(j.prod ?? []).length > 0 && (
        <TableWrap maxHeight="16rem">
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>اليوم</th><th className={th}>المرحلة</th><th className={th}>القطع</th><th className={th}>التفاصيل</th><th className={th}>سجّله</th></tr></thead>
            <tbody>{[...(j.prod ?? [])].reverse().map((p) => (
              <tr key={p.id}>
                <td className={cn(td, 'font-mono tabular-nums')}>{p.date}</td>
                <td className={td}>{PROD_STEPS.find((x) => x.key === p.s)?.label}</td>
                <td className={cn(td, 'font-mono tabular-nums font-semibold', p.q < 0 && 'text-crit')}>{p.q > 0 ? `+${p.q}` : p.q}</td>
                <td className={cn(td, 'text-xs text-muted')}>{Object.entries(p.grid).map(([k, n]) => `${k.replace('|', ' ')}: ${n}`).join('، ')}{p.note ? ` · ${p.note}` : ''}</td>
                <td className={cn(td, 'text-xs')}>{p.by}</td>
              </tr>
            ))}</tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}

/** التكلفة الفعلية: what the order took of each material (against what the pieces should take), labour, overhead, per piece */
function CostTab({ f, j }: { f: FacState; j: FacJob }) {
  const c = jobCost(f, j);
  return (
    <div className="grid gap-4">
      {c.est && <Alert>لسه ما اتقصّش حاجة: الأرقام دي تقديرية من خامات الموديل على كمية الأمر كلها. بعد القص والصرف بتبقى فعلية.</Alert>}
      {c.matStd && <Alert>لسه ما اتصرفش خامات للأمر: الخامات محسوبة من الموديل. اصرفها من تبويب الخامات علشان تبقى فعلية.</Alert>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <CostBox label="تكلفة القطعة" value={money(c.per)} sub={`المعيارية ${money(c.std)}`} tone={c.std && c.per > c.std * 1.05 ? 'crit' : undefined} />
        <CostBox label="سعر القطعة" value={money(c.price)} />
        <CostBox label="الربح في القطعة" value={money(c.margin)} sub={`${c.pct}%`} tone={c.margin < 0 ? 'crit' : 'good'} />
        <CostBox label="اتحاسب عليه لحد دلوقتي" value={money(c.billed)} sub={`${dlvQty(j)} قطعة اتسلّمت`} />
      </div>
      <TableWrap>
        <table className="w-full border-collapse text-sm">
          <thead><tr><th className={th}>الخامة</th><th className={th}>المفروض ({c.basis} قطعة)</th><th className={th}>اتصرف فعلًا</th><th className={th}>الهالك</th><th className={th}>التكلفة</th></tr></thead>
          <tbody>
            {c.mats.map((x) => { const t = matOf(f, x.mt); return (
              <tr key={x.mt}>
                <td className={td}><b>{t?.name ?? '—'}</b> <span className="text-xs text-muted">({t?.unit})</span></td>
                <td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(x.std)}</td>
                <td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(x.used)}</td>
                <td className={cn(td, 'font-mono tabular-nums', x.waste !== null && x.waste > 10 && 'font-semibold text-crit')}>{x.waste === null ? '—' : `${x.waste}%`}</td>
                <td className={cn(td, 'font-mono tabular-nums')}>{money(x.cost)}</td>
              </tr>
            ); })}
            <tr className="bg-lav/60"><td className={cn(td, 'font-semibold')} colSpan={4}>الخامات</td><td className={cn(td, 'font-mono tabular-nums font-semibold')}>{money(c.mat)}</td></tr>
            <tr><td className={td} colSpan={4}>شغل الخياطة ({c.basis} قطعة){c.labPaid > 0 && <span className="block text-xs text-muted">اتسجل للعمال بالقطعة عليه لحد دلوقتي: {money(c.labPaid)}</span>}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(c.lab)}</td></tr>
            <tr><td className={td} colSpan={4}>مصاريف عامة</td><td className={cn(td, 'font-mono tabular-nums')}>{money(c.ovh)}</td></tr>
            <tr className="bg-lav/60"><td className={cn(td, 'font-bold')} colSpan={4}>الإجمالي</td><td className={cn(td, 'font-mono tabular-nums font-bold text-accent')}>{money(c.tot)}</td></tr>
          </tbody>
        </table>
      </TableWrap>
      <p className="text-xs text-muted">الخامات بمتوسط سعر الشراء، على المصروف للأمر ناقص المرتجع منه. الهالك = المصروف ÷ المفروض للقطع اللي اتعملت − 1.</p>
    </div>
  );
}
function CostBox({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'crit' | 'good' }) {
  return <div className="rounded-xl border border-line bg-surface p-2.5"><div className="text-xs text-muted">{label}</div><b className={cn('num font-display text-lg', tone === 'crit' && 'text-crit', tone === 'good' && 'text-good')}>{value}</b>{sub && <div className="num text-xs text-muted">{sub}</div>}</div>;
}

function MatsTab({ f, d, j, edit }: { f: FacState; d: Derived; j: FacJob; edit: boolean }) {
  const run = useFacRun(); const needs = jobNeeds(f, j);
  const [q, setQ] = useState<Record<string, string>>({}); const [lots, setLots] = useState<Record<string, string>>({});
  const rd = readiness(f, d.today).get(j.id); const jl = jobLots(f, j.id);
  const fill = () => setQ(Object.fromEntries(needs.filter((n) => n.left > 0).map((n) => [n.mt, String(Math.min(n.left, Math.max(0, matBalance(f, n.mt))))])));
  const issue = async () => { const r = await run({ k: 'issue', jb: j.id, q: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Number(v)])), lots }, `اتصرفت خامات ${jobNo(j)}`); if (r) { setQ({}); setLots({}); } };
  if (!needs.length) return <Alert>الموديل مالوش خامات متسجلة. اكتب خامات القطعة الواحدة في صفحة الموديلات وهي تتحسب هنا لوحدها.</Alert>;
  return (
    <div className="grid gap-3">
      {!MFG_PAUSED && rd && rd.st !== 'none' && (
        <Alert tone={rd.st === 'ready' ? 'good' : rd.st === 'part' ? 'warn' : 'crit'}>
          <b>{READY_AR[rd.st]}</b> · الصالة هتوصله يوم <span className="num">{rd.need}</span>.
          {rd.lines.filter((l) => l.short > 0).map((l) => { const t = matOf(f, l.mt); return <span key={l.mt} className="block text-xs">{t?.name}: ناقص {qtyFmt(l.short)} {t?.unit}{l.coming > 0 ? ` (جاي منها ${qtyFmt(l.coming)} في أوامر شراء)` : ''}</span>; })}
          <span className="block text-xs text-muted">الرصيد بيتوزع على الأوامر المفتوحة بترتيب ميعاد التسليم، فالأمر اللي قبله بياخد الأول.</span>
        </Alert>
      )}
      {jl.mixed.length > 0 && <Alert tone="warn">انتبه: {jl.mixed.map((x) => `${matOf(f, x.mt)?.name} اتصرف من ${x.lots.length} دفعات (${x.lots.map((l) => `${l.lot}: ${qtyFmt(l.q)}`).join('، ')})`).join(' · ')}. ممكن يبقى فيه فرق لون بين القطع.</Alert>}
      <TableWrap>
        <table className="w-full border-collapse text-sm">
          <thead><tr><th className={th}>الخامة</th><th className={th}>المطلوب</th><th className={th}>اتصرف</th><th className={th}>الباقي</th><th className={th}>الرصيد في المخزن</th>{edit && <th className={th}>اصرف دلوقتي</th>}</tr></thead>
          <tbody>
            {needs.map((n) => {
              const t = matOf(f, n.mt)!; const bal = matBalance(f, n.mt);
              return (
                <tr key={n.mt}>
                  <td className={td}><b>{t.name}</b> <span className="text-xs text-muted">({t.unit})</span></td>
                  <td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(n.need)}</td>
                  <td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(n.got)}<Bar value={n.got} total={n.need} tone={n.left ? 'accent' : 'good'} className="mt-1 w-20" /></td>
                  <td className={cn(td, 'font-mono tabular-nums font-semibold', n.left > 0 && 'text-warn')}>{qtyFmt(n.left)}</td>
                  <td className={cn(td, 'font-mono tabular-nums', bal < n.left && 'text-crit')}>{qtyFmt(bal)}{bal < n.left && <span className="ms-1 text-xs">(ناقص {qtyFmt(n.left - bal)})</span>}</td>
                  {edit && <td className={td}><DecInput value={q[n.mt] ?? ''} onChange={(v) => setQ({ ...q, [n.mt]: v })} className="w-24" aria-label={`صرف ${t.name}`} />
                    {lotBalances(f, n.mt).some((x) => x.lot && x.q > 0) && <select value={lots[n.mt] ?? ''} onChange={(e) => setLots({ ...lots, [n.mt]: e.target.value })} className="mt-1 block w-32 text-xs" aria-label={`دفعة ${t.name}`}><option value="">من غير دفعة</option>{lotBalances(f, n.mt).filter((x) => x.lot && x.q > 0).map((x) => <option key={x.lot} value={x.lot}>{x.lot} ({qtyFmt(x.q)})</option>)}</select>}
                    {jl.rows.find((x) => x.mt === n.mt) && <span className="block text-xs text-muted">اتصرف من: {jl.rows.find((x) => x.mt === n.mt)!.lots.map((x) => x.lot).join('، ')}</span>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableWrap>
      {edit && (
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={fill}>املا الباقي</Button>
          <Button variant="primary" disabled={!Object.values(q).some((v) => Number(v) > 0)} onClick={() => void issue()}><PackageCheck className="size-4" /> صرف للأمر</Button>
          <span className="self-center text-xs text-muted">الصرف بيطلع من رصيد الخامة ويتسجل على الأمر. المرتجع من صفحة الخامات.</span>
        </div>
      )}
    </div>
  );
}

/** the warehouse items a delivery maps to: the factory model's warehouse code + colour (Arabic name) + size */
function warehouseLines(d: Derived, wh: string, grid: Record<string, number>) {
  const ar = (code: string) => d.snap.colors.find((c) => c.code === code)?.ar ?? code;
  const lines: { sku: string; q: number }[] = []; const missing: string[] = [];
  for (const [k, q] of Object.entries(grid)) {
    const [c, z] = splitCell(k);
    const s = d.snap.skus.find((x) => x.model === wh && (ar(x.color) === c || x.color === c) && x.size === z);
    if (s) lines.push({ sku: s.id, q }); else missing.push(`${c} ${z}`);
  }
  return { lines, missing };
}

function DlvTab({ f, d, j, edit }: { f: FacState; d: Derived; j: FacJob; /** the delivery to start editing */ edit?: string }) {
  const run = useFacRun(); const act = useAct();
  const m = modelOf(f, j.md); const { colors, sizes } = jobAxes(j, m);
  // the form below adds a delivery, or changes the one picked (what is left is then counted without it)
  const e0 = j.dlv.find((x) => x.id === edit && !x.fd); const [edId, setEdId] = useState(e0?.id ?? ''); const ed = j.dlv.find((x) => x.id === edId);
  const rem = remainCells(ed ? { ...j, dlv: j.dlv.filter((x) => x !== ed) } : j); const form = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState<Record<string, number>>(e0?.grid ?? {}); const [note, setNote] = useState(e0?.note ?? ''); const [date, setDate] = useState(e0?.date ?? d.today);
  const open = (x: FacJob['dlv'][number] | null) => { setEdId(x?.id ?? ''); setGrid(x ? { ...x.grid } : {}); setNote(x?.note ?? ''); setDate(x?.date ?? d.today); if (x) form.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const save = async () => { if (await run(ed ? { k: 'dlvEdit', id: j.id, dlv: ed.id, grid, date, note } : { k: 'deliver', id: j.id, grid, date, note }, ed ? 'اتعدّل التوريد' : 'اتسجل التوريد')) open(null); };
  const own = !!f.clients.find((c) => c.id === j.cl)?.own; const wh = m?.wh ?? '';
  const canSendWh = own && !!wh && (!serverEdition || can('fdsend'));
  const left = Object.values(rem).reduce((a, q) => a + q, 0);
  const sendWh = async (dl: FacJob['dlv'][number]) => {
    const { lines, missing } = warehouseLines(d, wh, dl.grid);
    if (missing.length) { alert(`الأصناف دي مش موجودة في المخزن تحت الموديل ${wh}: ${missing.join('، ')}. ضيفها في المخزن الأول أو صحّح ألوان الموديل.`); return; }
    const id = await act(() => repo.saveDeliveryDraft({ lines, note: modelLabel(m) }), 'اتعملت مسودة توريد للمخزن');
    if (id) await run({ k: 'dlvLink', id: j.id, dlv: dl.id, fd: id }, 'التسليم اتربط بتوريد المخزن');
  };
  return (
    <div className="grid gap-4">
      {j.dlv.length > 0 && (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>التاريخ</th><th className={th}>القطع</th>{seesFactoryMoney() && <th className={th}>القيمة</th>}<th className={th} /><th className={th}>التفاصيل</th><th className={th}>سجّله</th>{own && <th className={th}>المخزن</th>}</tr></thead>
            <tbody>
              {j.dlv.map((x) => (
                <tr key={x.id} className={cn(x.id === edId && 'bg-accent-soft')}>
                  <td className={cn(td, 'font-mono tabular-nums')}>{x.date}</td>
                  <td className={cn(td, 'font-mono tabular-nums font-semibold')}>{x.q}</td>
                  {seesFactoryMoney() && <td className={cn(td, 'font-mono tabular-nums')}>{money(x.q * j.price)}</td>}
                  <td className={td}>{!x.fd && !j.arch && runsFactory() && <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => open(x)}><Pencil className="size-3.5" /> تعديل</Button><Button size="sm" variant="ghost" onClick={() => { const r = prompt(`سبب إلغاء توريد ${x.q} قطعة بتاريخ ${x.date}؟ هيتشال من حساب العميل.`); if (r !== null) void run({ k: 'dlvCancel', id: j.id, dlv: x.id, reason: r }, 'اتلغى التوريد').then((ok) => { if (ok && x.id === edId) open(null); }); }}><Ban className="size-3.5" /> إلغاء</Button></span>}</td>
                  <td className={cn(td, 'min-w-56 max-w-72 text-xs text-muted')}>{Object.entries(x.grid).map(([k, q]) => `${k.replace('|', ' ')}: ${q}`).join('، ')}{x.note ? ` · ${x.note}` : ''}</td>
                  <td className={cn(td, 'text-xs')}>{x.by}</td>
                  {own && <td className={td}>{x.fd ? <Pill tone="good">اتبعت للمخزن</Pill> : canSendWh ? <Button size="sm" onClick={() => void sendWh(x)}><Send className="size-3.5" /> ابعته للمخزن</Button> : <Pill tone="warn">{wh ? 'مش متبعت' : 'الموديل مش مربوط بصنف'}</Pill>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {own && !wh && <Alert tone="warn">ده أوردر للمخزن، بس الموديل مش مربوط بموديل في المخزن. اربطه من صفحة الموديلات علشان التسليم يتبعت للمخزن كتوريد.</Alert>}
      {!left && !ed && !j.cx && <Alert tone="good">الأوردر اتورد كله{extraQty(j) ? <>، ومعاه <span className="num">{extraQty(j)}</span> قطعة زيادة</> : ''}. لو سلّمت قطع زيادة سجّلها تحت.</Alert>}
      {!j.cx && !j.arch && runsFactory() && (
        <div ref={form} className={cn('grid gap-3 rounded-xl border p-3', ed ? 'border-accent' : 'border-line')}>
          <b className="text-sm">{ed ? <>تعديل توريد {ed.date} <span className="num font-normal text-muted">({ed.q} قطعة)</span></> : <>توريد جديد للعميل <span className="num font-normal text-muted">(باقي {left} قطعة)</span></>}</b>
          <GridTable colors={colors} sizes={sizes} value={grid} onChange={setGrid} soft max={Object.fromEntries(Object.keys(j.grid).map((k) => [k, rem[k] ?? 0]))} key={edId} />
          <ExtraNote grid={grid} left={rem} price={seesFactoryMoney() ? j.price : undefined} />
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto]">
            <Field label="التاريخ"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="رقم الإذن، اسم المستلم…" /></Field>
            <div className="flex items-end gap-2">
              {ed ? <Button variant="ghost" onClick={() => open(null)}>رجوع</Button> : <Button variant="ghost" onClick={() => setGrid({ ...rem })}>كل الباقي</Button>}
              <Button variant="primary" disabled={!Object.keys(grid).length || !date} onClick={() => void save()}><Check className="size-4" /> {ed ? 'احفظ التعديل' : 'سجّل التوريد'}</Button>
            </div>
          </div>
          {own && <p className="text-xs text-muted">أوردر المخزن: بعد التسليم اضغط «ابعته للمخزن» يتعمل توريد مصنع (مسودة) والمخزن يستلمه من صفحة توريدات المصنع.</p>}
        </div>
      )}
    </div>
  );
}

/** a new work order: client, model, order or sample, due date, the piece price, quantities by colour and size */
export function NewJobSheet({ f, d, init, cl: cl0, onClose, onMade }: { f: FacState; d: Derived; /** the client to start with */ cl?: string; /** a bulk order from an approved sample */ init?: { cl: string; md: string; from: string }; onClose: () => void; onMade: (id: string) => void }) {
  const run = useFacRun();
  const clients = f.clients.filter((c) => !c.arch); const models = f.models.filter((m) => !m.arch);
  const [cl, setCl] = useState(init?.cl ?? cl0 ?? clients[0]?.id ?? ''); const [md, setMd] = useState(init?.md ?? '');
  const sample = init ? f.jobs.find((x) => x.id === init.from) : undefined;
  const [kind, setKind] = useState<'order' | 'sample'>('order'); const [date, setDate] = useState(d.today); const [price, setPrice] = useState('');
  const [grid, setGrid] = useState<Record<string, number>>({}); const [note, setNote] = useState('');
  const shown = useMemo(() => models.filter((m) => !m.cl || m.cl === cl), [models, cl]);
  const m = models.find((x) => x.id === md);
  const save = async () => {
    const r = await run({ k: 'job', row: { cl, md, kind, date, due: '', grid, note, ...(price !== '' ? { price: Number(price) } : {}), ...(init ? { from: init.from } : {}) } }, 'اتسجل الأوردر');
    if (r?.id) onMade(r.id);
  };
  return (
    <Sheet wide title={sample ? `أمر إنتاج من العينة ${jobNo(sample)}` : 'أوردر جديد'} onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" disabled={!cl || !md || !date || !Object.keys(grid).length} onClick={() => void save()}>سجّل الأوردر</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      {!clients.length || !models.length ? <Alert tone="warn">{!clients.length ? 'ضيف عميل الأول من صفحة العملاء.' : 'ضيف موديل الأول من صفحة الموديلات.'}</Alert> : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="العميل"><select value={cl} disabled={!!init} onChange={(e) => { setCl(e.target.value); setMd(''); setGrid({}); }}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}{c.own ? ' (المخزن)' : ''}</option>)}</select></Field>
            <Field label="الموديل"><select value={md} disabled={!!init} onChange={(e) => { setMd(e.target.value); setGrid({}); setPrice(''); }}><option value="">اختار…</option>{shown.map((x) => <option key={x.id} value={x.id}>{modelLabel(x)}</option>)}</select></Field>
            <Field label="النوع"><select value={kind} onChange={(e) => setKind(e.target.value as 'order' | 'sample')}><option value="order">أوردر</option><option value="sample">عينة</option></select></Field>
            <Field label="تاريخ الأوردر"><input type="date" max={d.today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            {seesFactoryMoney() && <Field label={`سعر القطعة${m ? ` (سعر الموديل ${m.price})` : ''}`}><DecInput value={price} placeholder={m ? String(m.price) : ''} onChange={setPrice} /></Field>}
            <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          {sample?.appr?.note && <Alert>ملاحظات العميل على العينة: {sample.appr.note}</Alert>}
          {seesFactoryMoney() && cl && <CreditWarn f={f} d={d} cl={cl} more={jobQty({ grid }) * (price !== '' ? Number(price) : m?.price ?? 0)} />}
          {m && (
            <>
              {!MFG_PAUSED && <div className="flex flex-wrap gap-2 text-xs">
                <Pill tone={m.pat ? 'good' : 'warn'}>الباترون {m.pat ? 'جاهز' : 'مش جاهز'}</Pill>
                <Pill tone={m.mk ? 'good' : 'warn'}>الماركر {m.mk ? 'جاهز' : 'مش جاهز'}</Pill>
              </div>}
              <GridTable key={m.id} colors={m.colors} sizes={m.sizes} value={grid} onChange={setGrid} />
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

/** before a new order: the client is late paying, or this order takes it over its credit limit */
function CreditWarn({ f, d, cl, more }: { f: FacState; d: Derived; cl: string; more: number }) {
  const a = aging(f, cl, d.today); const c = credit(f, cl, more);
  if (!a.overdue && !c.over) return null;
  return (
    <Alert tone="warn">
      {a.overdue > 0 && <>العميل عليه {money(a.overdue)} متأخرين عن ميعاد السداد (أقدمها من {a.oldest} يوم). </>}
      {c.over && <>بالأمر ده هيبقى عليه {money(c.used)}، أكتر من حد الائتمان ({money(c.limit)}).</>}
    </Alert>
  );
}

/** a sample: what the client said of it, and the bulk order from it */
function SampleBox({ f, d, j }: { f: FacState; d: Derived; j: FacJob }) {
  const run = useFacRun(); const [bulk, setBulk] = useState(false); const can = runsFactory() && !j.arch;
  const made = f.jobs.filter((x) => x.from === j.id);
  const say = (ok: boolean) => { const note = prompt(ok ? 'ملاحظات العميل على العينة (اختياري)' : 'العميل رفض ليه؟'); if (note !== null) void run({ k: 'sample', id: j.id, ok, note }, ok ? 'العميل وافق على العينة' : 'العميل رفض العينة'); };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-lav/30 p-3 text-sm">
      <b>رأي العميل في العينة:</b>
      {j.appr ? <Pill tone={j.appr.ok ? 'good' : 'crit'}>{j.appr.ok ? 'وافق' : 'رفض'} {j.appr.date}</Pill> : <span className="text-muted">{j.dlv.length ? 'لسه ما ردّش' : 'لسه ما اتسلمتش'}</span>}
      {j.appr?.note && <span className="text-xs text-muted">{j.appr.note}</span>}
      {made.length > 0 && <span className="text-xs">اتفتح منها: {made.map((x) => jobNo(x)).join('، ')}</span>}
      {can && <span className="ms-auto flex gap-2">
        {j.appr?.ok && <Button size="sm" variant="primary" onClick={() => setBulk(true)}>افتح أمر إنتاج منها</Button>}
        {(!j.appr || !j.appr.ok) && <Button size="sm" onClick={() => say(true)}><Check className="size-4" /> وافق</Button>}
        {(!j.appr || j.appr.ok) && !made.length && <Button size="sm" variant="ghost" onClick={() => say(false)}><Ban className="size-4" /> رفض</Button>}
      </span>}
      {bulk && <NewJobSheet f={f} d={d} init={{ cl: j.cl, md: j.md, from: j.id }} onClose={() => setBulk(false)} onMade={() => setBulk(false)} />}
    </div>
  );
}

/** the order's operations (pieces done by the workers' tickets) and its quality checks: a new one, rework fixed */
function QcTab({ f, d, j }: { f: FacState; d: Derived; j: FacJob }) {
  const run = useFacRun(); const m = modelOf(f, j.md); const total = jobQty(j); const can = runsFactory() && !j.cx && !j.arch;
  const [chk, setChk] = useState(''); const [rew, setRew] = useState(''); const [rej, setRej] = useState(''); const [wk, setWk] = useState(''); const [note, setNote] = useState('');
  const [defs, setDefs] = useState<Record<string, string>>({});
  const save = async () => {
    const r = await run({ k: 'qc', id: j.id, chk: Number(chk), rew: Number(rew) || 0, rej: Number(rej) || 0, wk, note, defects: Object.fromEntries(Object.entries(defs).map(([k, v]) => [k, Number(v) || 0])) }, 'اتسجل فحص الجودة');
    if (r) { setChk(''); setRew(''); setRej(''); setNote(''); setDefs({}); }
  };
  const tks = f.tks.filter((t) => t.jb === j.id && !t.arch && t.k === 'piece');
  return (
    <div className="grid gap-4">
      <b className="text-sm">العمليات (من تسجيل شغل العمال)</b>
      {!m?.ops.length ? <Alert>الموديل مالوش عمليات متسجلة.</Alert> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>العملية</th><th className={th}>اتعمل</th><th className={th}>مين</th></tr></thead>
            <tbody>{m.ops.map((o) => { const done = opDone(f, j.id, o.n); const who = [...new Set(tks.filter((t) => t.op === o.n).map((t) => f.wks.find((w) => w.id === t.wk)?.name ?? ''))].filter(Boolean); return (
              <tr key={o.n}><td className={cn(td, 'font-semibold')}>{o.n}</td><td className={cn(td, 'min-w-32')}><span className="num text-xs text-muted">{done}/{total}</span><Bar value={done} total={total} className="mt-1" /></td><td className={cn(td, 'text-xs')}>{who.join('، ') || '—'}</td></tr>
            ); })}</tbody>
          </table>
        </TableWrap>
      )}
      <b className="text-sm">فحص الجودة</b>
      {(j.qc ?? []).length > 0 && (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>التاريخ</th><th className={th}>اتفحص</th><th className={th}>تصليح</th><th className={th}>تالف</th><th className={th}>العيوب</th><th className={th}>على مين</th><th className={th}>اتصلّح</th></tr></thead>
            <tbody>{[...(j.qc ?? [])].reverse().map((q) => (
              <tr key={q.id}>
                <td className={cn(td, 'font-mono tabular-nums')}>{q.date}</td><td className={cn(td, 'font-mono tabular-nums')}>{q.chk}</td>
                <td className={cn(td, 'font-mono tabular-nums', q.rew > 0 && 'text-warn')}>{q.rew}</td><td className={cn(td, 'font-mono tabular-nums', q.rej > 0 && 'text-crit')}>{q.rej}</td>
                <td className={cn(td, 'text-xs')}>{Object.entries(q.defects).map(([k, n]) => `${k} ${n}`).join('، ')}{q.note ? ` · ${q.note}` : ''}</td>
                <td className={cn(td, 'text-xs')}>{f.wks.find((w) => w.id === q.wk)?.name ?? '—'}</td>
                <td className={td}>{q.rew ? <span className="flex items-center gap-2"><span className="num text-xs">{q.fixed}/{q.rew}</span>{can && q.fixed < q.rew && <Button size="sm" variant="ghost" onClick={() => { const n = prompt(`اتصلّح كام؟ (الباقي ${q.rew - q.fixed})`, String(q.rew - q.fixed)); if (n) void run({ k: 'qcFix', id: j.id, qc: q.id, q: Number(n) }, 'اتسجل التصليح'); }}>اتصلّح</Button>}</span> : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </TableWrap>
      )}
      {can && (
        <div className="grid gap-3 rounded-xl border border-line p-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="اتفحص كام قطعة"><input type="number" min={0} value={chk} onChange={(e) => setChk(e.target.value)} /></Field>
            <Field label="رجع تصليح"><input type="number" min={0} value={rew} onChange={(e) => setRew(e.target.value)} /></Field>
            <Field label="تالف"><input type="number" min={0} value={rej} onChange={(e) => setRej(e.target.value)} /></Field>
            <Field label="العيوب على مين"><select value={wk} onChange={(e) => setWk(e.target.value)}><option value="">مش محدد</option>{f.wks.filter((w) => !w.arch).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          </div>
          {(Number(rew) || 0) + (Number(rej) || 0) > 0 && (
            <div className="grid gap-2 sm:grid-cols-3">{DEFECTS.map((x) => (
              <label key={x} className="flex items-center gap-2 text-sm"><input type="number" min={0} value={defs[x] ?? ''} onChange={(e) => setDefs({ ...defs, [x]: e.target.value })} className="w-16 text-center" aria-label={x} />{x}</label>
            ))}</div>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="ملاحظة" className="flex-1"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <Button variant="primary" disabled={!(Number(chk) > 0)} onClick={() => void save()}>سجّل الفحص</Button>
          </div>
          <p className="text-xs text-muted">التشطيب اللي بيتسجل في تاب الإنتاج هو القطع السليمة؛ الفحص هنا بيسجل اللي رجع تصليح أو اتعدم وسببه.</p>
        </div>
      )}
    </div>
  );
}
