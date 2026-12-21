/**
 * المبيعات: each client's orders (numbered per client) and what was delivered of them on what day; the samples waiting for the
 * client's answer (and the bulk order from an approved one), and what each client owes by how late it is.
 */
import { useState } from 'react';
import { Ban, Check, PackageCheck, Pencil, Plus, X } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Button, Empty, Kpi, Pill, Seg, Tabs, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { AGE_BUCKETS, aging, credit, dlvQty, extraQty, isOpen, jobQty, leftQty, clientMoney, samplesWaiting, statement, type FacJob } from '@/femini/domain/factory';
import { DeliverSheet } from '@/femini/components/factory/Deliver';
import { cancelJob, JobSheet, NewJobSheet } from '@/femini/components/factory/JobSheet';
import { clientName, DlvPill, modelLabel, modelOf, money, ordLabel, useFac, useFacRun } from '@/femini/components/factory/kit';

type Tab = 'ord' | 'dlv' | 'sm' | 'age';

export default function FacSales() {
  const { d, f, isLoading, error } = useFac(); const run = useFacRun();
  const [tab, setTab] = useState<Tab>('ord');
  const [job, setJob] = useState<string | null>(null); const [editDlv, setEditDlv] = useState<{ j: string; x: string } | null>(null); const [bulk, setBulk] = useState<FacJob | null>(null);
  const [cl, setCl] = useState(''); const [st, setSt] = useState<'open' | 'done' | 'cx' | 'all'>('all'); const [editJob, setEditJob] = useState<string | null>(null);
  const [deliver, setDeliver] = useState(false); const [newJob, setNewJob] = useState<{ cl?: string } | null>(null);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const money$ = seesFactoryMoney(); const can = runsFactory();
  const samples = samplesWaiting(f);
  const approved = f.jobs.filter((j) => j.kind === 'sample' && !j.arch && !j.cx && j.appr?.ok && !f.jobs.some((x) => x.from === j.id));
  const ages = f.clients.filter((c) => !c.arch).map((c) => ({ c, a: aging(f, c.id, d.today), cr: credit(f, c.id), bal: statement(f, c.id).bal })).filter((r) => r.bal > 0 || r.cr.over).sort((a, b) => b.a.overdue - a.a.overdue || b.bal - a.bal);
  // orders and deliveries: the newest day first
  const mine = f.jobs.filter((j) => !j.arch && (!cl || j.cl === cl));
  const orders = mine.filter((j) => st === 'all' || (st === 'open' ? isOpen(j) : st === 'cx' ? !!j.cx : !j.cx && j.st === 'done')).sort((a, b) => b.date.localeCompare(a.date) || b.no - a.no);
  const dlvs = mine.flatMap((j) => j.dlv.map((x) => ({ j, x }))).sort((a, b) => b.x.date.localeCompare(a.x.date) || b.x.t.localeCompare(a.x.t));
  // the client picked, or everyone; cancelled orders are not counted
  const live = mine.filter((j) => !j.cx); const who = cl ? `${clientName(f, cl)}: ` : '';
  const sum = live.reduce((a, j) => { const q = jobQty(j), s = dlvQty(j); return { ordered: a.ordered + q * j.price, orderedQ: a.orderedQ + q, sent: a.sent + s * j.price, sentQ: a.sentQ + s, extraQ: a.extraQ + extraQty(j) }; }, { ordered: 0, orderedQ: 0, sent: 0, sentQ: 0, extraQ: 0 });
  const cash = clientMoney(f, d.today, cl || undefined);
  const left$ = [cash.overdue ? `منهم ${money(cash.overdue)} متأخر` : '', cash.open ? `فيهم ${money(cash.open)} رصيد افتتاحي` : '', cash.disc ? `بعد خصم ${money(cash.disc)}` : '', cash.ahead ? `وفيه ${money(cash.ahead)} مدفوع مقدم` : ''].filter(Boolean).join(' · ');
  const pick = <select value={cl} onChange={(e) => setCl(e.target.value)} aria-label="العميل"><option value="">كل العملاء</option>{f.clients.filter((c) => !c.arch).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>;
  const num = cn(td, 'font-mono tabular-nums');
  return (
    <div className="grid gap-4">
      <PageHead title="المبيعات" sub="أوردرات كل عميل والتوريدات بتاريخها، العينات اللي مستنية رد، واللي اتحصل واللي باقي عند كل عميل.">
        {can && <div className="flex flex-wrap gap-2"><Button onClick={() => setNewJob({ cl: cl || undefined })}><Plus className="size-4" /> أوردر جديد</Button><Button variant="primary" onClick={() => setDeliver(true)}><PackageCheck className="size-4" /> توريد لعميل</Button></div>}
      </PageHead>
      <div className={cn('grid grid-cols-2 gap-3', money$ && 'lg:grid-cols-4')}>
        <Kpi label="قيمة الطلبات" value={money$ ? money(sum.ordered) : `${fmt(sum.orderedQ)} قطعة`} sub={`${who}${fmt(live.length)} أوردر · ${fmt(sum.orderedQ)} قطعة`} onClick={() => setTab('ord')} />
        <Kpi label="قيمة اللي اتورد" value={money$ ? money(sum.sent) : `${fmt(sum.sentQ)} قطعة`} sub={`${who}${fmt(sum.sentQ)} قطعة${sum.extraQ ? ` · منهم ${fmt(sum.extraQ)} زيادة` : ''}`} onClick={() => setTab('dlv')} />
        {money$ && <Kpi label="قيمة اللي اتحصل" value={money(cash.paid)} sub={`${who}${fmt(cash.pays)} دفعة`} tone="good" />}
        {money$ && <Kpi label="المتبقي عند العملاء" value={money(cash.left)} sub={left$ ? `${who}${left$}` : cl ? clientName(f, cl) : undefined} tone={cash.overdue ? 'crit' : cash.left ? 'warn' : 'good'} onClick={() => setTab('age')} />}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['ord', `الأوردرات (${f.jobs.filter((j) => !j.arch && !j.cx).length})`], ['dlv', 'التوريدات'], ['sm', `العينات (${samples.length + approved.length})`], ...(money$ ? [['age', 'أعمار الديون'] as [Tab, string]] : [])]} />

      {tab === 'ord' && (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-3">{pick}<Seg value={st} onChange={setSt} options={[['all', 'الكل'], ['open', 'لسه عليها توريد'], ['done', 'اتوردت كلها'], ['cx', 'ملغية']]} label="الحالة" /></div>
          {!orders.length ? <Empty>مفيش أوردرات هنا. سجّل «أوردر جديد» للعميل بأي تاريخ، وبعدها سجّل التوريدات عليه.</Empty> : (
            <TableWrap>
              <table className="w-full border-collapse text-sm">
                <thead><tr><th className={th}>الأوردر</th><th className={th}>العميل</th><th className={th}>التاريخ</th><th className={th}>الموديل</th><th className={th}>الكمية</th><th className={th}>اتورد</th><th className={th}>الباقي</th><th className={th}>الحالة</th>{money$ && <th className={th}>القيمة</th>}<th className={th} /></tr></thead>
                <tbody>{orders.map((j) => { const q = jobQty(j), sent = dlvQty(j), extra = extraQty(j); return (
                  <tr key={j.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setJob(j.id)}>
                    <td className={cn(td, 'font-semibold whitespace-nowrap')}>{ordLabel(f, j)}</td><td className={td}>{clientName(f, j.cl)}</td><td className={num}>{j.date}</td><td className={td}>{modelLabel(modelOf(f, j.md))}</td>
                    <td className={num}>{fmt(q)}</td><td className={num}>{fmt(sent)}{extra > 0 && <span className="block text-xs text-warn">+{fmt(extra)} زيادة</span>}</td><td className={cn(num, 'font-semibold')}>{j.cx ? '—' : fmt(leftQty(j))}</td><td className={td}><DlvPill j={j} /></td>
                    {money$ && <td className={num}>{money(q * j.price)}</td>}
                    <td className={td} onClick={(e) => e.stopPropagation()}>{can && !j.cx && <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setEditJob(j.id)}><Pencil className="size-3.5" /> تعديل</Button><Button size="sm" variant="ghost" onClick={() => cancelJob(f, j, run)}><Ban className="size-3.5" /> إلغاء</Button></span>}</td>
                  </tr>
                ); })}</tbody>
              </table>
            </TableWrap>
          )}
        </div>
      )}

      {tab === 'dlv' && (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-3">{pick}<span className="text-sm text-muted">إجمالي اللي اتورد: <b className="num text-ink">{fmt(dlvs.reduce((a, r) => a + r.x.q, 0))}</b> قطعة في <span className="num">{fmt(dlvs.length)}</span> توريد</span></div>
          {!dlvs.length ? <Empty>لسه مفيش توريدات. اضغط «توريد لعميل» وسجّل اللي وردته بتاريخه.</Empty> : (
            <TableWrap>
              <table className="w-full border-collapse text-sm">
                <thead><tr><th className={th}>تاريخ التوريد</th><th className={th}>العميل</th><th className={th}>الأوردر</th><th className={th}>الموديل</th><th className={th}>القطع</th>{money$ && <th className={th}>القيمة</th>}<th className={th} /><th className={th}>التفاصيل</th></tr></thead>
                <tbody>{dlvs.map(({ j, x }) => (
                  <tr key={x.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setJob(j.id)}>
                    <td className={num}>{x.date}</td><td className={cn(td, 'font-semibold')}>{clientName(f, j.cl)}</td><td className={cn(td, 'whitespace-nowrap')}>{ordLabel(f, j)}</td><td className={td}>{modelLabel(modelOf(f, j.md))}</td>
                    <td className={cn(num, 'font-semibold')}>{fmt(x.q)}</td>{money$ && <td className={num}>{money(x.q * j.price)}</td>}
                    <td className={td} onClick={(e) => e.stopPropagation()}>{can && !x.fd && <Button size="sm" variant="ghost" onClick={() => setEditDlv({ j: j.id, x: x.id })}><Pencil className="size-3.5" /> تعديل</Button>}</td>
                    <td className={cn(td, 'max-w-72 text-xs text-muted')}>{Object.entries(x.grid).map(([k, q]) => `${k.replace('|', ' ')}: ${q}`).join('، ')}{x.note ? ` · ${x.note}` : ''}</td>
                  </tr>
                ))}</tbody>
              </table>
            </TableWrap>
          )}
        </div>
      )}

      {tab === 'sm' && (
        <div className="grid gap-4">
          <b className="text-sm">عينات اتسلّمت ومستنية رد العميل</b>
          {!samples.length ? <Empty>مفيش.</Empty> : (
            <TableWrap>
              <table className="w-full border-collapse text-sm">
                <thead><tr><th className={th}>العينة</th><th className={th}>العميل</th><th className={th}>الموديل</th><th className={th}>اتسلمت</th><th className={th} /></tr></thead>
                <tbody>{samples.map((j) => (
                  <tr key={j.id}>
                    <td className={td}><button type="button" onClick={() => setJob(j.id)}>{ordLabel(f, j)}</button></td><td className={td}>{clientName(f, j.cl)}</td><td className={td}>{modelLabel(modelOf(f, j.md))}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{j.dlv.at(-1)?.date}</td>
                    <td className={td}>{can && <span className="flex gap-2">
                      <Button size="sm" variant="primary" onClick={() => { const note = prompt('ملاحظات العميل على العينة (اختياري)'); if (note !== null) void run({ k: 'sample', id: j.id, ok: true, note }, 'العميل وافق على العينة'); }}><Check className="size-4" /> وافق</Button>
                      <Button size="sm" variant="danger" onClick={() => { const note = prompt('العميل رفض ليه؟'); if (note !== null) void run({ k: 'sample', id: j.id, ok: false, note }, 'العميل رفض العينة'); }}><X className="size-4" /> رفض</Button>
                    </span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </TableWrap>
          )}
          <b className="text-sm">عينات العميل وافق عليها ولسه ما اتفتحش منها أمر إنتاج</b>
          {!approved.length ? <Empty>مفيش.</Empty> : (
            <TableWrap>
              <table className="w-full border-collapse text-sm">
                <thead><tr><th className={th}>العينة</th><th className={th}>العميل</th><th className={th}>الموديل</th><th className={th}>ملاحظات العميل</th><th className={th} /></tr></thead>
                <tbody>{approved.map((j) => (
                  <tr key={j.id}>
                    <td className={td}><button type="button" onClick={() => setJob(j.id)}>{ordLabel(f, j)}</button></td><td className={td}>{clientName(f, j.cl)}</td><td className={td}>{modelLabel(modelOf(f, j.md))}</td>
                    <td className={cn(td, 'text-xs')}>{j.appr?.note || '—'}</td>
                    <td className={td}>{can && <Button size="sm" variant="primary" onClick={() => setBulk(j)}>افتح أمر إنتاج</Button>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </TableWrap>
          )}
        </div>
      )}

      {tab === 'age' && money$ && (!ages.length ? <Empty>مفيش فلوس عند العملاء.</Empty> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>العميل</th><th className={th}>السداد</th>{AGE_BUCKETS.map((b) => <th key={b} className={th}>{b}</th>)}<th className={th}>الرصيد</th><th className={th}>حد الائتمان</th></tr></thead>
            <tbody>{ages.map(({ c, a, cr, bal }) => (
              <tr key={c.id}>
                <td className={cn(td, 'font-semibold')}>{c.name}</td><td className={cn(td, 'text-xs')}>{a.terms ? `${a.terms} يوم` : 'عند التسليم'}</td>
                {a.buckets.map((n, i) => <td key={i} className={cn(td, 'font-mono tabular-nums', n > 0 && i >= 2 && 'font-semibold text-crit', n > 0 && i === 1 && 'text-warn')}>{n ? money(n) : ''}</td>)}
                <td className={cn(td, 'font-mono tabular-nums font-semibold')}>{money(bal)}</td>
                <td className={cn(td, 'font-mono tabular-nums text-xs', cr.over && 'font-semibold text-crit')}>{cr.limit ? `${money(cr.used)} من ${money(cr.limit)}` : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </TableWrap>
      ))}

      {deliver && <DeliverSheet f={f} d={d} onClose={() => setDeliver(false)} onNewOrder={(c) => { setDeliver(false); setNewJob({ cl: c }); }} />}
      {newJob && <NewJobSheet f={f} d={d} cl={newJob.cl} onClose={() => setNewJob(null)} onMade={(id) => { setNewJob(null); setTab('ord'); setJob(id); }} />}
      {editDlv && <JobSheet f={f} d={d} id={editDlv.j} tab="dlv" dlv={editDlv.x} onClose={() => setEditDlv(null)} />}
      {editJob && <JobSheet f={f} d={d} id={editJob} tab="work" onClose={() => setEditJob(null)} />}
      {job && <JobSheet f={f} d={d} id={job} onClose={() => setJob(null)} />}
      {bulk && <NewJobSheet f={f} d={d} init={{ cl: bulk.cl, md: bulk.md, from: bulk.id }} onClose={() => setBulk(null)} onMade={(id) => { setBulk(null); setJob(id); }} />}
    </div>
  );
}
