/**
 * الخامات: fabric, accessories and packing. A balance is the sum of the material's moves (receive, issue to a work order,
 * return from one, count), which are written once and never changed: a mistake is corrected by another move.
 */
import { useState } from 'react';
import { Archive, ArrowDownToLine, ClipboardCheck, FileUp, Plus, Undo2 } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Alert, Button, Empty, Field, Kpi, Pill, Seg, Sheet, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { issued, isOpen, jobLots, jobNo, leadOf, lotBalances, MAT_KIND_AR, matBalance, MOVE_KIND_AR, mrp, whereUsed, type FacMat, type FacState, type MatKind } from '@/femini/domain/factory';
import { ImportSheet } from '@/femini/components/factory/facExcel';
import type { Derived } from '@/femini/hooks/data';
import { JobNo, modelLabel, money, qtyFmt, useFac, useFacRun } from '@/femini/components/factory/kit';

type Kind = 'all' | MatKind;

export default function FacMaterials() {
  const { d, f, isLoading, error } = useFac();
  const [kind, setKind] = useState<Kind>('all'); const [edit, setEdit] = useState<FacMat | 'new' | null>(null); const [move, setMove] = useState<FacMat | null>(null); const [imp, setImp] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const need = new Map(mrp(f).map((r) => [r.mat.id, r]));
  const mats = f.mats.filter((t) => !t.arch && (kind === 'all' || t.kind === kind));
  const value = f.mats.filter((t) => !t.arch).reduce((a, t) => a + Math.max(0, matBalance(f, t.id)) * t.cost, 0);
  const low = f.mats.filter((t) => !t.arch && (need.get(t.id)?.low || (need.get(t.id)?.short ?? 0) > 0)).length;
  return (
    <div className="grid gap-4">
      <PageHead title="الخامات" sub="القماش والإكسسوار والتغليف. كل رصيد هو مجموع حركاته (استلام، صرف لأمر، مرتجع، جرد)، والحركة مبتتعدلش.">
        {runsFactory() && <div className="flex gap-2"><Button onClick={() => setImp(true)}><FileUp className="size-4" /> من Excel</Button><Button variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" /> خامة جديدة</Button></div>}
      </PageHead>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="الخامات" value={fmt(f.mats.filter((t) => !t.arch).length)} />
        <Kpi label="ناقصة أو تحت الحد" value={fmt(low)} tone={low ? 'crit' : 'good'} />
        {seesFactoryMoney() && <Kpi label="قيمة المخزون" value={money(value)} />}
        <Kpi label="حركات الشهر" value={fmt(f.moves.filter((v) => v.date.slice(0, 7) === d.today.slice(0, 7)).length)} />
      </div>
      <Seg value={kind} onChange={setKind} options={[['all', 'الكل'], ['fabric', 'قماش'], ['acc', 'إكسسوار'], ['pack', 'تغليف']]} label="النوع" />
      {!mats.length ? <Empty>لسه مفيش خامات هنا.</Empty> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>الخامة</th><th className={th}>النوع</th><th className={th}>الرصيد</th><th className={th}>مطلوب للأوامر</th><th className={th}>الحالة</th>{seesFactoryMoney() && <th className={th}>السعر</th>}<th className={th}>المورد</th><th className={th}>المهلة</th><th className={th} /></tr></thead>
            <tbody>
              {mats.map((t) => {
                const r = need.get(t.id); const bal = matBalance(f, t.id);
                return (
                  <tr key={t.id}>
                    <td className={td}><button type="button" className="font-semibold hover:text-accent" onClick={() => setEdit(t)}>{t.name}</button></td>
                    <td className={td}>{MAT_KIND_AR[t.kind]}</td>
                    <td className={cn(td, 'font-mono tabular-nums font-semibold')}>{qtyFmt(bal)} <span className="text-xs font-normal text-muted">{t.unit}</span></td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{r?.req ? qtyFmt(r.req) : '—'}</td>
                    <td className={td}>{r?.short ? <Pill tone="crit">ناقص {qtyFmt(r.short)}</Pill> : r?.low ? <Pill tone="warn">تحت الحد ({qtyFmt(t.min)})</Pill> : <Pill tone="good">مكفي</Pill>}</td>
                    {seesFactoryMoney() && <td className={cn(td, 'font-mono tabular-nums')}>{money(t.cost)}</td>}
                    <td className={cn(td, 'text-muted')}>{t.sup || '—'}</td>
                    <td className={cn(td, 'font-mono tabular-nums text-xs')}>{leadOf(f, t) ? `${leadOf(f, t)} يوم` : '—'}</td>
                    <td className={td}>{<Button size="sm" onClick={() => setMove(t)}>{runsFactory() ? 'حركة' : 'الحركات'}</Button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      {edit && <MatSheet f={f} t={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {move && <MoveSheet f={f} d={d} t={move} onClose={() => setMove(null)} />}
      {imp && <ImportSheet f={f} what="mats" onClose={() => setImp(false)} />}
    </div>
  );
}

function MatSheet({ f, t, onClose }: { f: FacState; t: FacMat | null; onClose: () => void }) {
  const run = useFacRun(); const ro = !runsFactory();
  const [name, setName] = useState(t?.name ?? ''); const [kind, setKind] = useState<MatKind>(t?.kind ?? 'fabric'); const [unit, setUnit] = useState(t?.unit ?? 'كيلو');
  const [cost, setCost] = useState(String(t?.cost ?? '')); const [min, setMin] = useState(String(t?.min ?? '')); const [sup, setSup] = useState(t?.sup ?? ''); const [supId, setSupId] = useState(t?.supId ?? ''); const [note, setNote] = useState(t?.note ?? '');
  const [open, setOpen] = useState(''); const [lead, setLead] = useState(String(t?.lead ?? ''));
  const used = t ? whereUsed(f, t.id) : null;
  const save = async () => { const r = await run({ k: 'mat', row: { id: t?.id, name, kind, unit, cost: Number(cost) || 0, min: Number(min) || 0, sup: supId ? '' : sup, supId: supId || undefined, note, lead: Number(lead) || 0 }, open: Number(open) || 0 }, t ? 'اتحفظت الخامة' : 'اتضافت الخامة'); if (r) onClose(); };
  return (
    <Sheet title={t ? t.name : 'خامة جديدة'} onClose={onClose} footer={ro ? undefined : <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={() => void save()}>احفظ</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button>{t && <Button variant="ghost" className="ms-auto" onClick={() => { if (confirm('تأرشف الخامة؟ لازم رصيدها يبقى صفر.')) void run({ k: 'matArch', id: t.id }, 'اتأرشفت الخامة').then((r) => r && onClose()); }}><Archive className="size-4" /> أرشفة</Button>}</div>}>
      <fieldset disabled={ro} className="grid gap-3 sm:grid-cols-2">
        <Field label="الاسم" className="sm:col-span-2"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="قطن ميلتون، ديربي، استك وسط، كبس…" /></Field>
        <Field label="النوع"><select value={kind} onChange={(e) => setKind(e.target.value as MatKind)}>{Object.entries(MAT_KIND_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="الوحدة"><input list="fac-units" value={unit} onChange={(e) => setUnit(e.target.value)} /><datalist id="fac-units">{['كيلو', 'متر', 'قطعة', 'لفة', 'كرتونة', 'كيس'].map((u) => <option key={u} value={u} />)}</datalist></Field>
        {seesFactoryMoney() && <Field label="سعر الوحدة"><input type="number" min={0} step="any" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>}
        <Field label="حد التنبيه (أقل رصيد)"><input type="number" min={0} step="any" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
        <Field label="المورد">{f.sups.some((x) => !x.arch) ? <select value={supId} onChange={(e) => setSupId(e.target.value)}><option value="">{sup ? `${sup} (مكتوب باليد)` : 'من غير مورد'}</option>{f.sups.filter((x) => !x.arch || x.id === supId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : <input value={sup} onChange={(e) => setSup(e.target.value)} placeholder="ضيف الموردين من صفحة المشتريات" />}</Field>
        <Field label={`مهلة التوريد بالأيام${supId && f.sups.find((x) => x.id === supId)?.lead ? ` (المورد ${f.sups.find((x) => x.id === supId)!.lead} يوم)` : ''}`}><input type="number" min={0} max={365} value={lead} onChange={(e) => setLead(e.target.value)} placeholder="من الطلب لحد ما توصل" /></Field>
        {!t && <Field label="الرصيد الحالي (افتتاحي)"><input type="number" min={0} step="any" value={open} onChange={(e) => setOpen(e.target.value)} /></Field>}
        <Field label="ملاحظة" className="sm:col-span-2"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </fieldset>
      {t && used && (
        <div className="mt-4 grid gap-2 text-sm">
          <b>الخامة دي داخلة في</b>
          {!used.models.length ? <p className="text-muted">مش داخلة في أي موديل.</p> : <ul className="grid gap-1">{used.models.map((x) => <li key={x.model.id} className="flex justify-between"><span>{modelLabel(x.model)}</span><span className="num text-muted">{qtyFmt(x.q)} {t.unit} للقطعة</span></li>)}</ul>}
          {used.jobs.length > 0 && <><b className="mt-2">أوامر مفتوحة لسه محتاجاها</b><ul className="grid gap-1">{used.jobs.map((x) => <li key={x.job.id} className="flex justify-between"><JobNo j={x.job} /><span className="num text-muted">{qtyFmt(x.left)} {t.unit}</span></li>)}</ul></>}
        </div>
      )}
    </Sheet>
  );
}

type MoveKind = 'rcv' | 'ret' | 'adj';
function MoveSheet({ f, d, t, onClose }: { f: FacState; d: Derived; t: FacMat; onClose: () => void }) {
  const run = useFacRun(); const bal = matBalance(f, t.id);
  const [k, setK] = useState<MoveKind>('rcv'); const [q, setQ] = useState(''); const [cost, setCost] = useState(''); const [note, setNote] = useState(''); const [date, setDate] = useState(d.today); const [lot, setLot] = useState(''); const [fr, setFr] = useState('');
  const lots = lotBalances(f, t.id).filter((x) => x.lot);
  const jobs = f.jobs.filter((j) => issued(f, j.id, t.id) > 0); const [jb, setJb] = useState(jobs.find(isOpen)?.id ?? jobs[0]?.id ?? '');
  const moves = f.moves.filter((v) => v.mt === t.id).slice().reverse();
  const jobName = (id: string) => { const j = f.jobs.find((x) => x.id === id); return j ? jobNo(j) : ''; };
  const jobLotList = k === 'ret' ? jobLots(f, jb).rows.find((x) => x.mt === t.id)?.lots ?? [] : [];
  const save = async () => { const r = await run({ k: 'move', mt: t.id, kind: k, q: Number(q), jb, note, date, ...(k === 'rcv' && cost ? { cost: Number(cost) } : {}), ...(k === 'rcv' && Number(fr) > 0 ? { freight: Number(fr) } : {}), ...(k !== 'adj' && lot ? { lot } : {}) }, `اتسجلت حركة ${t.name}`); if (r) { setQ(''); setNote(''); setCost(''); setLot(''); setFr(''); } };
  const icon = { rcv: ArrowDownToLine, ret: Undo2, adj: ClipboardCheck }[k]; const Icon = icon;
  return (
    <Sheet wide title={<span>{t.name} <span className="num text-base font-normal text-muted">· الرصيد {qtyFmt(bal)} {t.unit}</span></span>} onClose={onClose}>
      <div className="grid gap-4">
        {runsFactory() && (
          <div className="grid gap-3 rounded-xl border border-line p-3">
            <Seg value={k} onChange={setK} options={[['rcv', 'استلام من مورد'], ['ret', 'مرتجع من أمر'], ['adj', 'جرد']]} label="الحركة" />
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label={k === 'adj' ? `العدد الفعلي (${t.unit})` : `الكمية (${t.unit})`}><input type="number" min={0} step="any" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
              {k === 'rcv' && seesFactoryMoney() && <Field label="سعر الوحدة (لو اتغير)"><input type="number" min={0} step="any" value={cost} placeholder={String(t.cost)} onChange={(e) => setCost(e.target.value)} /></Field>}
              {k === 'rcv' && seesFactoryMoney() && <Field label="نقل (اختياري، ج)"><input type="number" min={0} step="any" value={fr} onChange={(e) => setFr(e.target.value)} /></Field>}
              {k === 'ret' && <Field label="من أمر"><select value={jb} onChange={(e) => setJb(e.target.value)}>{jobs.map((j) => <option key={j.id} value={j.id}>{jobNo(j)} (اتصرف {qtyFmt(issued(f, j.id, t.id))})</option>)}</select></Field>}
              {k === 'rcv' && <Field label="رقم الدفعة / الصبغة"><input value={lot} onChange={(e) => setLot(e.target.value)} placeholder="اختياري" /></Field>}
              {k === 'ret' && jobLotList.length > 0 && <Field label="الدفعة"><select value={lot} onChange={(e) => setLot(e.target.value)}><option value="">من غير دفعة</option>{jobLotList.map((x) => <option key={x.lot} value={x.lot}>{x.lot} ({qtyFmt(x.q)})</option>)}</select></Field>}
              <Field label="التاريخ"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
              <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder={k === 'rcv' ? 'رقم الفاتورة…' : ''} /></Field>
            </div>
            {k === 'ret' && !jobs.length ? <Alert>مفيش أوامر اتصرف لها من الخامة دي.</Alert> : (
              <div className="flex items-center gap-2">
                <Button variant="primary" disabled={!(Number(q) >= 0 && q !== '')} onClick={() => void save()}><Icon className="size-4" /> سجّل</Button>
                {k === 'adj' && q !== '' && <span className="num text-sm text-muted">الفرق: {qtyFmt(Number(q) - bal)} {t.unit}</span>}
              </div>
            )}
          </div>
        )}
        {lots.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm"><b>الرصيد بالدفعة:</b>{lotBalances(f, t.id).map((x) => <Pill key={x.lot} tone="neutral">{x.lot || 'من غير دفعة'}: <span className="num">{qtyFmt(x.q)}</span></Pill>)}</div>}
        {!moves.length ? <Empty>لسه مفيش حركات.</Empty> : (
          <TableWrap maxHeight="50vh">
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>التاريخ</th><th className={th}>الحركة</th><th className={th}>الكمية</th><th className={th}>الأمر</th><th className={th}>الدفعة</th><th className={th}>ملاحظة</th><th className={th}>سجّلها</th></tr></thead>
              <tbody>
                {moves.map((v) => (
                  <tr key={v.id}>
                    <td className={cn(td, 'font-mono tabular-nums')}>{v.date}</td>
                    <td className={td}>{MOVE_KIND_AR[v.k]}</td>
                    <td className={cn(td, 'font-mono tabular-nums font-semibold', v.q < 0 ? 'text-crit' : 'text-good')} dir="ltr">{v.q > 0 ? '+' : ''}{qtyFmt(v.q)}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{v.jb ? jobName(v.jb) : '—'}</td>
                    <td className={cn(td, 'text-xs')}>{v.lot || ''}</td>
                    <td className={cn(td, 'text-muted')}>{v.note}</td>
                    <td className={cn(td, 'text-xs')}>{v.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
    </Sheet>
  );
}
