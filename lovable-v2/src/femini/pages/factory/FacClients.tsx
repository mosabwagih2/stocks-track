/**
 * العملاء والحسابات: the factory's clients and each one's account statement: deliveries at the order's piece price (owed),
 * payments and discounts (paid), the balance after each line, and the open orders not delivered yet.
 */
import { useState } from 'react';
import { Archive, Plus, Printer, Wallet } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Alert, Button, Empty, Field, Kpi, Pill, Sheet, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney, takesPayments } from '@/femini/access';
import { isOpen, jobQty, dlvQty, PAY_KIND_AR, statement, type FacClient, type FacState, type PayKind } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { JobSheet } from '@/femini/components/factory/JobSheet';
import { JobNo, modelLabel, modelOf, money, StagePill, useFac, useFacRun } from '@/femini/components/factory/kit';

export default function FacClients() {
  const { d, f, isLoading, error } = useFac();
  const [open, setOpen] = useState<FacClient | null>(null); const [add, setAdd] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const money$ = seesFactoryMoney();
  const rows = f.clients.filter((c) => !c.arch).map((c) => ({ c, s: statement(f, c.id) })).sort((a, b) => b.s.bal - a.s.bal);
  const owed = rows.reduce((a, r) => a + Math.max(0, r.s.bal), 0);
  return (
    <div className="grid gap-4">
      <PageHead title="العملاء والحسابات" sub="كل عميل وكشف حسابه: التسليمات بسعر القطعة عليه، والدفعات له، والرصيد بعد كل حركة.">
        {runsFactory() && <Button variant="primary" onClick={() => setAdd(true)}><Plus className="size-4" /> عميل جديد</Button>}
      </PageHead>
      {money$ && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Kpi label="العملاء" value={fmt(rows.length)} />
          <Kpi label="فلوس عند العملاء" value={money(owed)} tone={owed ? 'warn' : undefined} />
          <Kpi label="قيمة الأوامر المفتوحة" value={money(rows.reduce((a, r) => a + r.s.openValue, 0))} sub="اللي لسه ما اتسلمش" />
        </div>
      )}
      {!rows.length ? <Empty>لسه مفيش عملاء.</Empty> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>العميل</th><th className={th}>التليفون</th><th className={th}>أوامر مفتوحة</th>{money$ && <><th className={th}>اتسلم بقيمة</th><th className={th}>اتدفع</th><th className={th}>الرصيد</th></>}</tr></thead>
            <tbody>
              {rows.map(({ c, s }) => (
                <tr key={c.id} className="cursor-pointer transition hover:bg-lav/50" onClick={() => setOpen(c)}>
                  <td className={td}><b>{c.name}</b>{c.own && <span className="ms-2"><Pill tone="info">المخزن</Pill></span>}</td>
                  <td className={cn(td, 'font-mono tabular-nums')} dir="ltr">{c.phone || '—'}</td>
                  <td className={cn(td, 'font-mono tabular-nums')}>{s.open.length}</td>
                  {money$ && <><td className={cn(td, 'font-mono tabular-nums')}>{money(s.dr)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.cr)}</td><td className={cn(td, 'font-mono tabular-nums font-semibold', s.bal > 0 ? 'text-warn' : s.bal < 0 ? 'text-info' : '')}>{money(s.bal)}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {open && <ClientSheet f={f} d={d} c={f.clients.find((x) => x.id === open.id) ?? open} onClose={() => setOpen(null)} />}
      {add && <ClientForm f={f} c={null} onClose={() => setAdd(false)} />}
    </div>
  );
}

function ClientForm({ f, c, onClose }: { f: FacState; c: FacClient | null; onClose: () => void }) {
  const run = useFacRun();
  const [name, setName] = useState(c?.name ?? ''); const [phone, setPhone] = useState(c?.phone ?? ''); const [note, setNote] = useState(c?.note ?? ''); const [own, setOwn] = useState(c?.own ?? false);
  const ownTaken = f.clients.some((x) => x.own && !x.arch && x.id !== c?.id);
  const save = async () => { const r = await run({ k: 'client', row: { id: c?.id, name, phone, note, own } }, c ? 'اتحفظ العميل' : 'اتضاف العميل'); if (r) onClose(); };
  return (
    <Sheet title={c ? `تعديل ${c.name}` : 'عميل جديد'} onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" onClick={() => void save()}>احفظ</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      <div className="grid gap-3">
        <Field label="الاسم"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="التليفون"><input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" inputMode="tel" /></Field>
        <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={own} disabled={ownTaken && !own} onChange={(e) => setOwn(e.target.checked)} className="mt-1" /><span>ده المخزن بتاعنا (Fémini)<span className="block text-xs text-muted">تسليمات أوامره بتتبعت للمخزن كتوريد مصنع، والمخزن يستلمها.{ownTaken && !own ? ' (فيه عميل تاني متعلم كالمخزن)' : ''}</span></span></label>
      </div>
    </Sheet>
  );
}

function ClientSheet({ f, d, c, onClose }: { f: FacState; d: Derived; c: FacClient; onClose: () => void }) {
  const run = useFacRun(); const s = statement(f, c.id); const money$ = seesFactoryMoney();
  const [edit, setEdit] = useState(false); const [job, setJob] = useState<string | null>(null);
  const [amt, setAmt] = useState(''); const [kind, setKind] = useState<PayKind>('pay'); const [note, setNote] = useState(''); const [date, setDate] = useState(d.today);
  const pay = async () => { const r = await run({ k: 'pay', cl: c.id, amt: Number(amt), kind, note, date }, `اتسجلت ${PAY_KIND_AR[kind]} لـ ${c.name}`); if (r) { setAmt(''); setNote(''); } };
  const jobs = f.jobs.filter((j) => j.cl === c.id && !j.arch).sort((a, b) => b.no - a.no);
  return (
    <Sheet wide title={<span className="flex items-center gap-2">{c.name}{c.own && <Pill tone="info">المخزن</Pill>}</span>} onClose={onClose}
      footer={<div className="flex flex-wrap gap-2">{runsFactory() && <Button onClick={() => setEdit(true)}>تعديل البيانات</Button>}<Button variant="ghost" onClick={() => window.print()}><Printer className="size-4" /> اطبع الكشف</Button>{runsFactory() && <Button variant="ghost" className="ms-auto" disabled={s.open.length > 0} onClick={() => { if (confirm(`تأرشف ${c.name}؟`)) void run({ k: 'clientArch', id: c.id }, 'اتأرشف العميل').then((r) => r && onClose()); }}><Archive className="size-4" /> أرشفة</Button>}</div>}>
      <div className="grid gap-4">
        {money$ ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Kpi label="عليه (تسليمات)" value={money(s.dr)} /><Kpi label="دفع" value={money(s.cr)} />
              <Kpi label="الرصيد" value={money(s.bal)} tone={s.bal > 0 ? 'warn' : 'good'} /><Kpi label="أوامر لسه ما اتسلمتش" value={money(s.openValue)} />
            </div>
            {takesPayments() && (
              <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-[1fr_1fr_1fr_2fr_auto]">
                <Field label="النوع"><select value={kind} onChange={(e) => setKind(e.target.value as PayKind)}>{Object.entries(PAY_KIND_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                <Field label="المبلغ"><input type="number" min={0} step="any" value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
                <Field label="التاريخ"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
                <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="كاش، تحويل، شيك…" /></Field>
                <div className="flex items-end"><Button variant="primary" disabled={!(Number(amt) > 0)} onClick={() => void pay()}><Wallet className="size-4" /> سجّل</Button></div>
              </div>
            )}
            <b className="text-sm">كشف الحساب</b>
            {!s.rows.length ? <Empty>مفيش حركات لسه.</Empty> : (
              <TableWrap maxHeight="45vh">
                <table className="w-full border-collapse text-sm">
                  <thead><tr><th className={th}>التاريخ</th><th className={th}>البيان</th><th className={th}>عليه</th><th className={th}>له</th><th className={th}>الرصيد</th></tr></thead>
                  <tbody>
                    {s.rows.map((r, i) => (
                      <tr key={i}>
                        <td className={cn(td, 'font-mono tabular-nums')}>{r.date}</td>
                        <td className={td}>{r.desc}</td>
                        <td className={cn(td, 'font-mono tabular-nums')}>{r.dr ? money(r.dr) : ''}</td>
                        <td className={cn(td, 'font-mono tabular-nums text-good')}>{r.cr ? money(r.cr) : ''}</td>
                        <td className={cn(td, 'font-mono tabular-nums font-semibold')}>{money(r.bal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </>
        ) : <Alert>الحسابات والأسعار بتظهر لصلاحية «المصنع: دفعات وحسابات العملاء» أو «يشوف الفلوس».</Alert>}
        <b className="text-sm">أوامر العميل</b>
        {!jobs.length ? <Empty>مفيش أوامر.</Empty> : (
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>الأمر</th><th className={th}>الموديل</th><th className={th}>المرحلة</th><th className={th}>اتسلم</th><th className={th}>تسليم العميل</th></tr></thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setJob(j.id)}>
                    <td className={td}><JobNo j={j} /></td><td className={td}>{modelLabel(modelOf(f, j.md))}</td><td className={td}><StagePill j={j} /></td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{dlvQty(j)}/{jobQty(j)}</td><td className={cn(td, 'font-mono tabular-nums', isOpen(j) && j.due && j.due < d.today && 'text-crit')}>{j.due || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
      {edit && <ClientForm f={f} c={c} onClose={() => setEdit(false)} />}
      {job && <JobSheet f={f} d={d} id={job} onClose={() => setJob(null)} />}
    </Sheet>
  );
}
