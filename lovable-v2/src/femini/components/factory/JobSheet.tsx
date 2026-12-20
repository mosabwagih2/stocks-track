/**
 * One work order (أمر شغل): its stage (click a step), production counts (cut, sewn, finished), the materials it needs and
 * what was issued to it, deliveries to the client (and, for the warehouse's own orders, a factory delivery draft to the
 * warehouse), its log. And the form of a new order.
 */
import { useMemo, useState } from 'react';
import { Ban, Check, PackageCheck, Plus, Scissors, Send, Shirt, Sparkles } from 'lucide-react';
import { Alert, Button, Field, Pill, Sheet, Tabs, TableWrap, td, th } from '@/femini/components/ui';
import { cn } from '@/femini/cn';
import { repo } from '@/femini/data';
import { useAct } from '@/femini/hooks/data';
import { seesFactoryMoney, runsFactory } from '@/femini/access';
import { can } from '@/femini/data/cpanel/ops';
import { serverEdition } from '@/femini/data';
import { dlvQty, FAC_STAGES, jobAxes, jobNeeds, jobNo, jobQty, matBalance, remainCells, splitCell, stageIdx, type FacJob, type FacStage, type FacState } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { Bar, clientName, GridTable, JobNo, KIND_AR, matOf, modelLabel, modelOf, money, qtyFmt, StagePill, useFacRun } from './kit';

type Tab = 'work' | 'mats' | 'dlv' | 'log';

export function JobSheet({ f, d, id, onClose }: { f: FacState; d: Derived; id: string; onClose: () => void }) {
  const j = f.jobs.find((x) => x.id === id);
  const [tab, setTab] = useState<Tab>('work');
  if (!j) return null;
  const m = modelOf(f, j.md); const total = jobQty(j); const open = !j.cx && !j.arch && j.st !== 'done'; const edit = open && runsFactory();
  return (
    <Sheet wide onClose={onClose} title={<span className="flex flex-wrap items-center gap-2"><JobNo j={j} /> {modelLabel(m)} <StagePill j={j} /></span>}>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Info label="العميل" value={clientName(f, j.cl)} />
          <Info label="النوع" value={KIND_AR[j.kind]} />
          <Info label="الكمية" value={<span className="num">{total} قطعة</span>} />
          <Info label="تسليم العميل" value={<span className={cn('num', j.due && j.due < d.today && open && 'text-crit')}>{j.due || '—'}</span>} />
        </div>
        {j.cx && <Alert tone="crit">اتلغى يوم {j.cx.date} ({j.cx.by}){j.cx.reason ? `: ${j.cx.reason}` : ''}</Alert>}
        <Stepper j={j} edit={edit} />
        <Tabs value={tab} onChange={setTab} tabs={[['work', 'الإنتاج'], ['mats', 'الخامات'], ['dlv', `التسليم (${dlvQty(j)}/${total})`], ['log', 'السجل']]} />
        {tab === 'work' && <WorkTab f={f} j={j} edit={edit} />}
        {tab === 'mats' && <MatsTab f={f} j={j} edit={edit} />}
        {tab === 'dlv' && <DlvTab f={f} d={d} j={j} />}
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

function WorkTab({ f, j, edit }: { f: FacState; j: FacJob; edit: boolean }) {
  const run = useFacRun(); const total = jobQty(j); const m = modelOf(f, j.md);
  const { colors, sizes } = jobAxes(j, m);
  const [due, setDue] = useState(j.due); const [price, setPrice] = useState(String(j.price)); const [note, setNote] = useState(j.note);
  const [grid, setGrid] = useState<Record<string, number> | null>(null);
  const counters: { f: 'cut' | 'sewn' | 'fin'; label: string; icon: typeof Scissors; v: number }[] = [
    { f: 'cut', label: 'اتقص', icon: Scissors, v: j.cut }, { f: 'sewn', label: 'اتخيط', icon: Shirt, v: j.sewn }, { f: 'fin', label: 'اتشطب واتغلف', icon: Sparkles, v: j.fin },
  ];
  const changed = due !== j.due || note !== j.note || (seesFactoryMoney() && Number(price) !== j.price);
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {counters.map((c) => <Counter key={c.f} {...c} total={total} edit={edit} onAdd={(q) => run({ k: 'prod', id: j.id, f: c.f, q }, `${jobNo(j)}: ${c.label} ${q > 0 ? '+' : ''}${q}`)} />)}
      </div>
      <div className="grid gap-2">
        <div className="flex items-center gap-2"><b className="text-sm">الكميات (لون × مقاس)</b>{edit && stageIdx(j.st) < stageIdx('cut') && !j.dlv.length && (grid ? <><Button size="sm" variant="primary" className="ms-auto" onClick={async () => { if (await run({ k: 'jobEdit', id: j.id, grid }, 'اتعدلت الكميات')) setGrid(null); }}>احفظ الكميات</Button><Button size="sm" variant="ghost" onClick={() => setGrid(null)}>إلغاء</Button></> : <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setGrid({ ...j.grid })}>عدّل الكميات</Button>)}</div>
        <GridTable colors={colors} sizes={sizes} value={grid ?? j.grid} onChange={grid ? setGrid : undefined} />
      </div>
      {edit && (
        <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-3">
          <Field label="تاريخ تسليم العميل"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          {seesFactoryMoney() && <Field label="سعر القطعة للعميل"><input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} /></Field>}
          <Field label="ملاحظة" className={seesFactoryMoney() ? '' : 'sm:col-span-2'}><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظات للصالة…" /></Field>
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            <Button variant="primary" disabled={!changed} onClick={() => void run({ k: 'jobEdit', id: j.id, due, note, ...(seesFactoryMoney() ? { price: Number(price) } : {}) }, 'اتحفظ الأمر')}>احفظ</Button>
            {!j.dlv.length && <Button variant="danger" className="ms-auto" onClick={() => { const r = prompt(`سبب إلغاء ${jobNo(j)}؟`); if (r !== null) void run({ k: 'cancel', id: j.id, reason: r }, `اتلغى ${jobNo(j)}`); }}><Ban className="size-4" /> إلغاء الأمر</Button>}
          </div>
        </div>
      )}
      {!edit && j.note && <Alert>{j.note}</Alert>}
    </div>
  );
}

function Counter({ label, icon: Icon, v, total, edit, onAdd }: { label: string; icon: typeof Scissors; v: number; total: number; edit: boolean; onAdd: (q: number) => Promise<unknown> }) {
  const [q, setQ] = useState('');
  const add = async (sign: 1 | -1) => { const n = Math.floor(Number(q)); if (!n) return; if (await onAdd(sign * n)) setQ(''); };
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-center gap-2 text-sm text-muted"><Icon className="size-4" />{label}</div>
      <div className="mt-1 flex items-baseline gap-1"><b className="num font-display text-2xl">{v}</b><span className="num text-sm text-muted">/ {total}</span></div>
      <Bar value={v} total={total} tone={v >= total ? 'good' : 'accent'} className="mt-2" />
      {edit && (
        <div className="mt-3 flex gap-1.5">
          <input type="number" min={1} inputMode="numeric" value={q} onChange={(e) => setQ(e.target.value)} placeholder="العدد" aria-label={`عدد ${label}`} className="w-20 min-w-0 flex-1 text-center" onKeyDown={(e) => { if (e.key === 'Enter') void add(1); }} />
          <Button size="sm" variant="primary" onClick={() => void add(1)} title="زوّد"><Plus className="size-4" /></Button>
          <Button size="sm" variant="ghost" onClick={() => void add(-1)} title="صحّح (اطرح)">−</Button>
        </div>
      )}
    </div>
  );
}

function MatsTab({ f, j, edit }: { f: FacState; j: FacJob; edit: boolean }) {
  const run = useFacRun(); const needs = jobNeeds(f, j);
  const [q, setQ] = useState<Record<string, string>>({});
  const fill = () => setQ(Object.fromEntries(needs.filter((n) => n.left > 0).map((n) => [n.mt, String(Math.min(n.left, Math.max(0, matBalance(f, n.mt))))])));
  const issue = async () => { const r = await run({ k: 'issue', jb: j.id, q: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Number(v)])) }, `اتصرفت خامات ${jobNo(j)}`); if (r) setQ({}); };
  if (!needs.length) return <Alert>الموديل مالوش خامات متسجلة. اكتب خامات القطعة الواحدة في صفحة الموديلات وهي تتحسب هنا لوحدها.</Alert>;
  return (
    <div className="grid gap-3">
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
                  {edit && <td className={td}><input type="number" min={0} step="any" value={q[n.mt] ?? ''} onChange={(e) => setQ({ ...q, [n.mt]: e.target.value })} className="w-24 text-center" aria-label={`صرف ${t.name}`} /></td>}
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

function DlvTab({ f, d, j }: { f: FacState; d: Derived; j: FacJob }) {
  const run = useFacRun(); const act = useAct();
  const m = modelOf(f, j.md); const { colors, sizes } = jobAxes(j, m); const rem = remainCells(j);
  const [grid, setGrid] = useState<Record<string, number>>({}); const [note, setNote] = useState(''); const [date, setDate] = useState(d.today);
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
            <thead><tr><th className={th}>التاريخ</th><th className={th}>القطع</th><th className={th}>التفاصيل</th>{seesFactoryMoney() && <th className={th}>القيمة</th>}<th className={th}>سجّله</th>{own && <th className={th}>المخزن</th>}</tr></thead>
            <tbody>
              {j.dlv.map((x) => (
                <tr key={x.id}>
                  <td className={cn(td, 'font-mono tabular-nums')}>{x.date}</td>
                  <td className={cn(td, 'font-mono tabular-nums font-semibold')}>{x.q}</td>
                  <td className={cn(td, 'text-xs text-muted')}>{Object.entries(x.grid).map(([k, q]) => `${k.replace('|', ' ')}: ${q}`).join('، ')}{x.note ? ` · ${x.note}` : ''}</td>
                  {seesFactoryMoney() && <td className={cn(td, 'font-mono tabular-nums')}>{money(x.q * j.price)}</td>}
                  <td className={cn(td, 'text-xs')}>{x.by}</td>
                  {own && <td className={td}>{x.fd ? <Pill tone="good">اتبعت للمخزن</Pill> : canSendWh ? <Button size="sm" onClick={() => void sendWh(x)}><Send className="size-3.5" /> ابعته للمخزن</Button> : <Pill tone="warn">{wh ? 'مش متبعت' : 'الموديل مش مربوط بصنف'}</Pill>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {own && !wh && <Alert tone="warn">ده أوردر للمخزن، بس الموديل مش مربوط بموديل في المخزن. اربطه من صفحة الموديلات علشان التسليم يتبعت للمخزن كتوريد.</Alert>}
      {left > 0 && !j.cx && runsFactory() ? (
        <div className="grid gap-3 rounded-xl border border-line p-3">
          <b className="text-sm">تسليم جديد للعميل <span className="num font-normal text-muted">(باقي {left} قطعة)</span></b>
          <GridTable colors={colors} sizes={sizes} value={grid} onChange={setGrid} max={Object.fromEntries(Object.keys(j.grid).map((k) => [k, rem[k] ?? 0]))} />
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto]">
            <Field label="التاريخ"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="رقم الإذن، اسم المستلم…" /></Field>
            <div className="flex items-end gap-2">
              <Button variant="ghost" onClick={() => setGrid({ ...rem })}>كل الباقي</Button>
              <Button variant="primary" disabled={!Object.keys(grid).length} onClick={async () => { const r = await run({ k: 'deliver', id: j.id, grid, date, note }, `اتسجل تسليم ${jobNo(j)}`); if (r) { setGrid({}); setNote(''); } }}><Check className="size-4" /> سجّل التسليم</Button>
            </div>
          </div>
          {own && <p className="text-xs text-muted">أوردر المخزن: بعد التسليم اضغط «ابعته للمخزن» يتعمل توريد مصنع (مسودة) والمخزن يستلمه من صفحة توريدات المصنع.</p>}
        </div>
      ) : left === 0 ? <Alert tone="good">الأمر اتسلّم بالكامل.</Alert> : null}
    </div>
  );
}

/** a new work order: client, model, order or sample, due date, the piece price, quantities by colour and size */
export function NewJobSheet({ f, d, onClose, onMade }: { f: FacState; d: Derived; onClose: () => void; onMade: (id: string) => void }) {
  const run = useFacRun();
  const clients = f.clients.filter((c) => !c.arch); const models = f.models.filter((m) => !m.arch);
  const [cl, setCl] = useState(clients[0]?.id ?? ''); const [md, setMd] = useState('');
  const [kind, setKind] = useState<'order' | 'sample'>('order'); const [due, setDue] = useState(''); const [price, setPrice] = useState('');
  const [grid, setGrid] = useState<Record<string, number>>({}); const [note, setNote] = useState('');
  const shown = useMemo(() => models.filter((m) => !m.cl || m.cl === cl), [models, cl]);
  const m = models.find((x) => x.id === md);
  const save = async () => {
    const r = await run({ k: 'job', row: { cl, md, kind, due, grid, note, ...(price !== '' ? { price: Number(price) } : {}) } }, 'اتفتح أمر شغل جديد');
    if (r?.id) onMade(r.id);
  };
  return (
    <Sheet wide title="أمر شغل جديد" onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" disabled={!cl || !md || !Object.keys(grid).length} onClick={() => void save()}>افتح الأمر</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      {!clients.length || !models.length ? <Alert tone="warn">{!clients.length ? 'ضيف عميل الأول من صفحة العملاء.' : 'ضيف موديل الأول من صفحة الموديلات.'}</Alert> : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="العميل"><select value={cl} onChange={(e) => { setCl(e.target.value); setMd(''); setGrid({}); }}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}{c.own ? ' (المخزن)' : ''}</option>)}</select></Field>
            <Field label="الموديل"><select value={md} onChange={(e) => { setMd(e.target.value); setGrid({}); setPrice(''); }}><option value="">اختار…</option>{shown.map((x) => <option key={x.id} value={x.id}>{modelLabel(x)}</option>)}</select></Field>
            <Field label="النوع"><select value={kind} onChange={(e) => setKind(e.target.value as 'order' | 'sample')}><option value="order">أوردر</option><option value="sample">عينة</option></select></Field>
            <Field label="تاريخ تسليم العميل"><input type="date" min={d.today} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
            {seesFactoryMoney() && <Field label={`سعر القطعة${m ? ` (سعر الموديل ${m.price})` : ''}`}><input type="number" min={0} value={price} placeholder={m ? String(m.price) : ''} onChange={(e) => setPrice(e.target.value)} /></Field>}
            <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          {m && (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                <Pill tone={m.pat ? 'good' : 'warn'}>الباترون {m.pat ? 'جاهز' : 'مش جاهز'}</Pill>
                <Pill tone={m.mk ? 'good' : 'warn'}>الماركر {m.mk ? 'جاهز' : 'مش جاهز'}</Pill>
              </div>
              <GridTable colors={m.colors} sizes={m.sizes} value={grid} onChange={setGrid} />
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
