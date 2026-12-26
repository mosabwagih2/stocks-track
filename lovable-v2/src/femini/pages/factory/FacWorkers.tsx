/**
 * العمال والجودة: the day's work by worker (pieces of an operation on an order at its piece rate, or a day present at the
 * wage), the workers and their accounts (what they earned, advances, pay), each one's output and efficiency over a period, and
 * the quality checks (defect rate, the defects that come most, by order and by worker, rework still to fix).
 */
import { say } from '@/femini/i18n';
import { useMemo, useState } from 'react';
import { Archive, Plus, Wallet } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Alert, Button, Card, Empty, Field, Kpi, Pill, Seg, Sheet, Tabs, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { addDays } from '@/femini/domain/dates';
import { isOpen, jobNo, jobQty, opDone, opRate, qcOpen, qcStats, workerStatement, workerStats, WK_PAY_AR, WK_PAYBY_AR, WK_SEC_AR, type FacState, type FacWorker, type WkPayBy, type WkPayKind, type WkSec } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { JobSheet } from '@/femini/components/factory/JobSheet';
import { Bar, clientName, JobNo, modelLabel, modelOf, money, useFac, useFacRun } from '@/femini/components/factory/kit';

type Tab = 'day' | 'wk' | 'eff' | 'qc';
type Period = '7' | '30' | 'month';

export default function FacWorkers() {
  const { d, f, isLoading, error } = useFac();
  const [tab, setTab] = useState<Tab>('day'); const [per, setPer] = useState<Period>('7');
  const [wk, setWk] = useState<string | null>(null); const [add, setAdd] = useState(false); const [job, setJob] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const from = per === '7' ? addDays(d.today, -6) : per === '30' ? addDays(d.today, -29) : `${d.today.slice(0, 8)}01`;
  const ws = workerStats(f, from, d.today); const q = qcStats(f, from, d.today); const money$ = seesFactoryMoney();
  const owed = f.wks.filter((w) => !w.arch).reduce((a, w) => a + Math.max(0, workerStatement(f, w.id).bal), 0);
  const effs = ws.filter((x) => x.eff != null); const avgEff = effs.length ? Math.round(effs.reduce((a, x) => a + x.eff!, 0) / effs.length) : null;
  const periodSeg = <Seg value={per} onChange={setPer} label="الفترة" options={[['7', 'آخر 7 أيام'], ['30', 'آخر 30 يوم'], ['month', 'الشهر ده']]} />;
  return (
    <div className="grid gap-4">
      <PageHead title="العمال والجودة" sub="شغل كل عامل بالقطعة أو باليومية، حساباتهم، كفاءتهم، وفحص الجودة والعيوب.">
        {runsFactory() && <Button variant="primary" onClick={() => setAdd(true)}><Plus className="size-4" /> عامل جديد</Button>}
      </PageHead>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="العمال" value={fmt(f.wks.filter((w) => !w.arch).length)} onClick={() => setTab('wk')} />
        <Kpi label="متوسط الكفاءة" value={avgEff == null ? '—' : `${avgEff}%`} sub="دقايق مكتسبة ÷ دقايق الحضور" tone={avgEff == null ? undefined : avgEff < 60 ? 'warn' : 'good'} onClick={() => setTab('eff')} />
        <Kpi label="نسبة العيوب" value={`${q.rate}%`} sub={`${fmt(q.chk)} قطعة اتفحصت`} tone={q.rate > 5 ? 'crit' : q.chk ? 'good' : undefined} onClick={() => setTab('qc')} />
        {money$ ? <Kpi label="مستحق للعمال" value={money(owed)} onClick={() => setTab('wk')} /> : <Kpi label="تصليح لسه" value={fmt(q.open.reduce((a, j) => a + qcOpen(j), 0))} />}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['day', 'تسجيل الشغل'], ['wk', 'العمال وحساباتهم'], ['eff', 'الإنتاج والكفاءة'], ['qc', `الجودة${q.open.length ? ` (${q.open.length})` : ''}`]]} />
      {tab === 'day' && <DayEntry f={f} d={d} onJob={setJob} />}
      {tab === 'wk' && (!f.wks.some((w) => !w.arch) ? <Empty>ضيف العمال الأول: الاسم، القسم، وبيقبض بالقطعة ولا باليومية.</Empty> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>العامل</th><th className={th}>القسم</th><th className={th}>القبض</th><th className={th}>قطع آخر 7 أيام</th>{money$ && <th className={th}>مستحق له</th>}</tr></thead>
            <tbody>{f.wks.filter((w) => !w.arch).map((w) => { const s7 = workerStats(f, addDays(d.today, -6), d.today).find((x) => x.wk.id === w.id); const bal = workerStatement(f, w.id).bal; return (
              <tr key={w.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setWk(w.id)}>
                <td className={cn(td, 'font-semibold')}>{w.name}</td><td className={td}>{WK_SEC_AR[w.sec]}</td>
                <td className={td}>{WK_PAYBY_AR[w.pay]}{w.pay === 'day' && money$ ? <span className="text-xs text-muted"> ({money(w.day)})</span> : null}</td>
                <td className={cn(td, 'font-mono tabular-nums')}>{fmt(s7?.pieces ?? 0)}</td>
                {money$ && <td className={cn(td, 'font-mono tabular-nums font-semibold', bal > 0 && 'text-warn', bal < 0 && 'text-info')}>{money(bal)}</td>}
              </tr>
            ); })}</tbody>
          </table>
        </TableWrap>
      ))}
      {tab === 'eff' && (
        <div className="grid gap-3">
          {periodSeg}
          {!ws.some((x) => x.days > 0) ? <Empty>مفيش شغل متسجل في الفترة دي.</Empty> : (
            <TableWrap>
              <table className="w-full border-collapse text-sm">
                <thead><tr><th className={th}>العامل</th><th className={th}>القسم</th><th className={th}>أيام</th><th className={th}>قطع</th><th className={th}>دقايق مكتسبة</th><th className={th}>الكفاءة</th><th className={th}>عيوب عليه</th>{money$ && <th className={th}>اشتغل بـ</th>}</tr></thead>
                <tbody>{[...ws].filter((x) => x.days > 0).sort((a, b) => (b.eff ?? -1) - (a.eff ?? -1)).map((x) => (
                  <tr key={x.wk.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setWk(x.wk.id)}>
                    <td className={cn(td, 'font-semibold')}>{x.wk.name}</td><td className={td}>{WK_SEC_AR[x.wk.sec]}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{x.days}</td><td className={cn(td, 'font-mono tabular-nums')}>{fmt(x.pieces)}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{fmt(Math.round(x.min))}</td>
                    <td className={cn(td, 'min-w-32')}>{x.eff == null ? <span className="text-xs text-muted">يومية</span> : <><span className={cn('num text-xs font-semibold', x.eff < 60 ? 'text-warn' : 'text-good')}>{x.eff}%</span><Bar value={Math.min(x.eff, 100)} total={100} className="mt-1" /></>}</td>
                    <td className={cn(td, 'font-mono tabular-nums', x.rew + x.rej > 0 && 'text-crit')}>{x.rew + x.rej || ''}</td>
                    {money$ && <td className={cn(td, 'font-mono tabular-nums')}>{money(x.amt)}</td>}
                  </tr>
                ))}</tbody>
              </table>
            </TableWrap>
          )}
          <p className="text-xs text-muted">الكفاءة = القطع × وقت العملية في الموديل ÷ دقايق أيام الحضور (ساعات اليوم من إعدادات الصالة). عمال اليومية من غير قطع متسجلة مالهمش كفاءة.</p>
        </div>
      )}
      {tab === 'qc' && (
        <div className="grid gap-4">
          {periodSeg}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="اتفحص" value={fmt(q.chk)} /><Kpi label="رجع تصليح" value={fmt(q.rew)} tone={q.rew ? 'warn' : undefined} />
            <Kpi label="تالف" value={fmt(q.rej)} tone={q.rej ? 'crit' : undefined} /><Kpi label="نسبة العيوب" value={`${q.rate}%`} tone={q.rate > 5 ? 'crit' : 'good'} />
          </div>
          {!q.chk ? <Empty>مفيش فحص جودة متسجل في الفترة دي. الفحص بيتسجل من أمر الشغل، تاب «الجودة».</Empty> : (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="العيوب الأكتر">
                <ul className="grid gap-2 text-sm">{q.defects.map(([name, n]) => <li key={name}><div className="flex justify-between"><span>{name}</span><span className="num">{n}</span></div><Bar value={n} total={q.defects[0][1]} className="mt-1" /></li>)}</ul>
              </Card>
              <Card title="العيوب على مين">
                {!q.workers.length ? <Empty>الفحوصات مش متحدد فيها العامل.</Empty> : <ul className="grid gap-2 text-sm">{q.workers.map((x, i) => <li key={i} className="flex justify-between"><span>{x.wk?.name ?? '—'}</span><span className="num text-crit">{x.bad}</span></li>)}</ul>}
              </Card>
              <Card title="الأوامر حسب نسبة العيوب" className="lg:col-span-2">
                <TableWrap>
                  <table className="w-full border-collapse text-sm">
                    <thead><tr><th className={th}>الأمر</th><th className={th}>العميل</th><th className={th}>الموديل</th><th className={th}>اتفحص</th><th className={th}>فيه مشكلة</th><th className={th}>النسبة</th><th className={th}>تصليح لسه</th></tr></thead>
                    <tbody>{q.jobs.map((x) => (
                      <tr key={x.job.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setJob(x.job.id)}>
                        <td className={td}><JobNo j={x.job} /></td><td className={td}>{clientName(f, x.job.cl)}</td><td className={td}>{modelLabel(modelOf(f, x.job.md))}</td>
                        <td className={cn(td, 'font-mono tabular-nums')}>{x.chk}</td><td className={cn(td, 'font-mono tabular-nums')}>{x.bad}</td>
                        <td className={cn(td, 'font-mono tabular-nums font-semibold', x.rate > 5 ? 'text-crit' : 'text-good')}>{x.rate}%</td>
                        <td className={cn(td, 'font-mono tabular-nums', qcOpen(x.job) > 0 && 'text-warn')}>{qcOpen(x.job) || ''}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </TableWrap>
              </Card>
            </div>
          )}
        </div>
      )}
      {(wk || add) && <WorkerSheet f={f} d={d} id={wk} onClose={() => { setWk(null); setAdd(false); }} />}
      {job && <JobSheet f={f} d={d} id={job} onClose={() => setJob(null)} />}
    </div>
  );
}

/** the day's work: a piece ticket (worker, order, operation, pieces), the attendance of the day workers, the day's tickets */
function DayEntry({ f, d, onJob }: { f: FacState; d: Derived; onJob: (id: string) => void }) {
  const run = useFacRun(); const can = runsFactory(); const money$ = seesFactoryMoney();
  const [date, setDate] = useState(d.today); const [wk, setWk] = useState(''); const [jb, setJb] = useState(''); const [op, setOp] = useState(''); const [q, setQ] = useState('');
  const workers = f.wks.filter((w) => !w.arch); const jobs = f.jobs.filter(isOpen).sort((a, b) => b.no - a.no);
  const j = f.jobs.find((x) => x.id === jb); const m = j ? modelOf(f, j.md) : undefined;
  const tks = useMemo(() => f.tks.filter((t) => t.date === date && !t.arch).sort((a, b) => b.t.localeCompare(a.t)), [f.tks, date]);
  const dayWk = workers.filter((w) => w.day > 0);
  const save = async () => { if (await run({ k: 'work', wk, jb, op, q: Number(q), date }, 'اتسجل الشغل')) setQ(''); };
  if (!workers.length) return <Empty>ضيف العمال الأول من زرار «عامل جديد».</Empty>;
  return (
    <div className="grid gap-4">
      <Field label={say('اليوم', 'Day')} className="max-w-48"><input type="date" max={d.today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      {can && (
        <Card title="شغل بالقطعة" hint="العامل خلّص كام قطعة من عملية في أمر. السالب بيصحّح.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(10rem,1fr)_minmax(10rem,1fr)_minmax(10rem,1fr)_7rem_auto]">
            <Field label="العامل"><select value={wk} onChange={(e) => setWk(e.target.value)}><option value="">اختار…</option>{workers.map((w) => <option key={w.id} value={w.id}>{w.name} ({WK_SEC_AR[w.sec]})</option>)}</select></Field>
            <Field label="أمر الشغل"><select value={jb} onChange={(e) => { setJb(e.target.value); setOp(''); }}><option value="">اختار…</option>{jobs.map((x) => <option key={x.id} value={x.id}>{jobNo(x)} · {modelLabel(modelOf(f, x.md))}</option>)}</select></Field>
            <Field label="العملية"><select value={op} onChange={(e) => setOp(e.target.value)} disabled={!m}><option value="">اختار…</option>{(m?.ops ?? []).map((o) => <option key={o.n} value={o.n}>{o.n} ({opDone(f, jb, o.n)}/{j ? jobQty(j) : 0}){money$ ? ` · ${opRate(f, m, o.n)} ج` : ''}</option>)}</select></Field>
            <Field label="القطع"><input type="number" value={q} onChange={(e) => setQ(e.target.value)} className="text-center" /></Field>
            <div className="flex items-end"><Button variant="primary" disabled={!wk || !jb || !op || !Number(q)} onClick={() => void save()}>سجّل</Button></div>
          </div>
          {m && !m.ops.length && <Alert tone="warn">الموديل ده مالوش عمليات. ضيف عمليات الخياطة بثوانيها من صفحة الموديلات.</Alert>}
        </Card>
      )}
      {can && dayWk.length > 0 && (
        <Card title="حضور عمال اليومية">
          <ul className="grid gap-2 text-sm sm:grid-cols-2">{dayWk.map((w) => { const had = f.tks.filter((t) => t.wk === w.id && t.k === 'day' && t.date === date && !t.arch).reduce((a, t) => a + t.q, 0); return (
            <li key={w.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
              <b className="flex-1">{w.name}</b>
              {had >= 1 ? <Pill tone="good">حاضر</Pill> : <>
                {had === 0.5 && <Pill tone="warn">نص يوم</Pill>}
                <Button size="sm" onClick={() => void run({ k: 'attend', wk: w.id, days: had ? 0.5 : 1, date }, `${w.name}: حاضر`)}>{had ? 'كمّل اليوم' : 'حاضر'}</Button>
                {!had && <Button size="sm" variant="ghost" onClick={() => void run({ k: 'attend', wk: w.id, days: 0.5, date }, `${w.name}: نص يوم`)}>نص يوم</Button>}
              </>}
            </li>
          ); })}</ul>
        </Card>
      )}
      <b className="text-sm">شغل يوم {date}</b>
      {!tks.length ? <Empty>لسه مفيش.</Empty> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>العامل</th><th className={th}>الأمر</th><th className={th}>العملية</th><th className={th}>العدد</th>{money$ && <th className={th}>المبلغ</th>}<th className={th}>سجّله</th>{can && <th className={th} />}</tr></thead>
            <tbody>{tks.map((t) => { const jj = f.jobs.find((x) => x.id === t.jb); return (
              <tr key={t.id}>
                <td className={cn(td, 'font-semibold')}>{f.wks.find((w) => w.id === t.wk)?.name}</td>
                <td className={td}>{jj ? <button type="button" onClick={() => onJob(jj.id)}><JobNo j={jj} /></button> : '—'}</td>
                <td className={td}>{t.k === 'day' ? 'يومية' : t.op}{t.note && <span className="text-xs text-muted"> · {t.note}</span>}</td>
                <td className={cn(td, 'font-mono tabular-nums', t.q < 0 && 'text-crit')}>{t.k === 'day' ? (t.q === 1 ? 'يوم' : 'نص يوم') : t.q}</td>
                {money$ && <td className={cn(td, 'font-mono tabular-nums')}>{money(t.amt)}</td>}
                <td className={cn(td, 'text-xs text-muted')}>{t.by}</td>
                {can && <td className={td}><Button size="sm" variant="ghost" onClick={() => { if (confirm('تلغي التذكرة دي؟')) void run({ k: 'tkArch', id: t.id }, 'اتلغت التذكرة'); }}>إلغاء</Button></td>}
              </tr>
            ); })}</tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}

/** a worker: details, the account (what they earned and got), paying them */
function WorkerSheet({ f, d, id, onClose }: { f: FacState; d: Derived; id: string | null; onClose: () => void }) {
  const run = useFacRun(); const w: FacWorker | undefined = id ? f.wks.find((x) => x.id === id) : undefined; const can = runsFactory(); const money$ = seesFactoryMoney();
  const [name, setName] = useState(w?.name ?? ''); const [phone, setPhone] = useState(w?.phone ?? ''); const [sec, setSec] = useState<WkSec>(w?.sec ?? 'sew');
  const [pay, setPay] = useState<WkPayBy>(w?.pay ?? 'piece'); const [day, setDay] = useState(String(w?.day ?? '')); const [note, setNote] = useState(w?.note ?? '');
  const [amt, setAmt] = useState(''); const [kind, setKind] = useState<WkPayKind>('pay'); const [pdate, setPdate] = useState(d.today); const [pnote, setPnote] = useState('');
  const st = w ? workerStatement(f, w.id) : null;
  const save = async () => { const r = await run({ k: 'worker', row: { id: w?.id, name, phone, sec, pay, day: Number(day) || 0, note } }, w ? 'اتحفظ العامل' : 'اتضاف العامل'); if (r && !w) onClose(); };
  return (
    <Sheet wide title={w ? w.name : 'عامل جديد'} onClose={onClose}>
      <div className="grid gap-4">
        <fieldset disabled={!can} className="grid gap-3 sm:grid-cols-3">
          <Field label="الاسم"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="التليفون"><input value={phone} dir="ltr" inputMode="tel" onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="القسم"><select value={sec} onChange={(e) => setSec(e.target.value as WkSec)}>{(Object.keys(WK_SEC_AR) as WkSec[]).map((k) => <option key={k} value={k}>{WK_SEC_AR[k]}</option>)}</select></Field>
          <Field label="بيقبض"><select value={pay} onChange={(e) => setPay(e.target.value as WkPayBy)}>{(Object.keys(WK_PAYBY_AR) as WkPayBy[]).map((k) => <option key={k} value={k}>{WK_PAYBY_AR[k]}</option>)}</select></Field>
          {money$ && <Field label={pay === 'day' ? 'اليومية (ج)' : 'يومية لو اشتغل يوم (اختياري)'}><input type="number" min={0} value={day} onChange={(e) => setDay(e.target.value)} /></Field>}
          <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {can && <div className="flex gap-2 sm:col-span-3"><Button variant="primary" disabled={!name.trim()} onClick={() => void save()}>احفظ</Button>
            {w && <Button variant="ghost" className="ms-auto" onClick={async () => { if (confirm(`تأرشف ${w.name}؟`) && await run({ k: 'wkArch', id: w.id }, 'اتأرشف العامل')) onClose(); }}><Archive className="size-4" /> أرشفة</Button>}</div>}
        </fieldset>
        {w && st && money$ && (
          <>
            <div className="grid grid-cols-3 gap-2"><Kpi label="اشتغل بـ (ومكافآت)" value={money(st.dr)} /><Kpi label="قبض وسلف وخصومات" value={money(st.cr)} /><Kpi label="مستحق له" value={money(st.bal)} tone={st.bal > 0 ? 'warn' : 'good'} /></div>
            {can && (
              <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-[1fr_1fr_1fr_2fr_auto]">
                <Field label="النوع"><select value={kind} onChange={(e) => setKind(e.target.value as WkPayKind)}>{(Object.keys(WK_PAY_AR) as WkPayKind[]).map((k) => <option key={k} value={k}>{WK_PAY_AR[k]}</option>)}</select></Field>
                <Field label="المبلغ"><input type="number" min={0} value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
                <Field label="التاريخ"><input type="date" max={d.today} value={pdate} onChange={(e) => setPdate(e.target.value)} /></Field>
                <Field label="ملاحظة"><input value={pnote} onChange={(e) => setPnote(e.target.value)} placeholder="قبض الأسبوع، سلفة…" /></Field>
                <div className="flex items-end"><Button variant="primary" disabled={!(Number(amt) > 0)} onClick={async () => { if (await run({ k: 'wpay', wk: w.id, amt: Number(amt), kind, date: pdate, note: pnote }, `اتسجل: ${WK_PAY_AR[kind]}`)) { setAmt(''); setPnote(''); } }}><Wallet className="size-4" /> سجّل</Button></div>
              </div>
            )}
            {!st.rows.length ? <Empty>لسه مفيش حركات.</Empty> : (
              <TableWrap maxHeight="40vh">
                <table className="w-full border-collapse text-sm">
                  <thead><tr><th className={th}>التاريخ</th><th className={th}>البيان</th><th className={th}>له</th><th className={th}>أخد</th><th className={th}>الرصيد</th></tr></thead>
                  <tbody>{st.rows.map((r, i) => <tr key={i}><td className={cn(td, 'font-mono tabular-nums')}>{r.date}</td><td className={td}>{r.desc}</td><td className={cn(td, 'font-mono tabular-nums')}>{r.dr ? money(r.dr) : ''}</td><td className={cn(td, 'font-mono tabular-nums')}>{r.cr ? money(r.cr) : ''}</td><td className={cn(td, 'font-mono tabular-nums font-semibold')}>{money(r.bal)}</td></tr>)}</tbody>
                </table>
              </TableWrap>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
