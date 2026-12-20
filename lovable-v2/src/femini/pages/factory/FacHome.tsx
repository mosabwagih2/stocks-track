/**
 * لوحة المصنع: where the factory stands today. The numbers that need a decision (late, short materials, ready to deliver,
 * what the clients owe), then every open order on a board by stage.
 */
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Button, Card, Empty, Kpi, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { buyPlan, aging, dueActs, facSettings, FAC_STAGES, hallPlan, isOpen, jobQty, lineEfficiency, mrp, outputByDay, salesFunnel, statement } from '@/femini/domain/factory';
import { addDays, dmy } from '@/femini/domain/dates';
import { useWarehouseOrders } from '@/femini/components/factory/WarehouseOrders';
import { JobSheet, NewJobSheet } from '@/femini/components/factory/JobSheet';
import { ExportButton } from '@/femini/components/factory/facExcel';
import { Bar, clientName, JobNo, minutesFmt, modelLabel, modelOf, money, useFac } from '@/femini/components/factory/kit';

export default function FacHome() {
  const { d, f, isLoading, error } = useFac();
  const [open, setOpen] = useState<string | null>(null); const [add, setAdd] = useState(false);
  const wh = useWarehouseOrders(f, d).filter((w) => !w.jobs.length && w.plans.length);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const jobs = f.jobs.filter(isOpen);
  const plan = hallPlan(f, d.today);
  const late = plan.rows.filter((r) => r.late || r.overdue);
  const short = mrp(f).filter((r) => r.short > 0 || r.low);
  const ready = jobs.filter((j) => j.st === 'ready');
  const pieces = jobs.reduce((a, j) => a + jobQty(j), 0);
  const owed = seesFactoryMoney() ? f.clients.filter((c) => !c.arch).reduce((a, c) => a + Math.max(0, statement(f, c.id).bal), 0) : 0;
  const empty = !f.clients.length && !f.models.length && !f.jobs.length;
  const fn = salesFunnel(f); const due = dueActs(f, d.today);
  const late$ = seesFactoryMoney() ? f.clients.filter((c) => !c.arch).map((c) => ({ c, o: aging(f, c.id, d.today).overdue })).filter((x) => x.o > 0).sort((a, b) => b.o - a.o) : [];
  const lateBuy = buyPlan(f, d.today).flatMap((g) => g.lines).filter((l) => l.late && l.lead > 0);
  const s = facSettings(f); const week = outputByDay(f, addDays(d.today, -6), d.today); const now = week.find((x) => x.date === d.today);
  return (
    <div className="grid gap-5">
      <PageHead title="المصنع" sub="أوامر الشغل والخامات والتخطيط وحسابات العملاء. المخزن والمصنع في نفس السيستم.">
        <div className="flex gap-2"><ExportButton f={f} today={d.today} />{runsFactory() && <Button variant="primary" onClick={() => setAdd(true)}><Plus className="size-4" /> أمر شغل جديد</Button>}</div>
      </PageHead>
      {lateBuy.length > 0 && <Link to={'/factory/purchasing' as never} className="block rounded-xl border border-crit-line bg-crit-bg px-4 py-3 text-sm text-crit">ميعاد طلب {fmt(lateBuy.length)} خامة فات ({lateBuy.slice(0, 3).map((l) => l.mat.name).join('، ')}{lateBuy.length > 3 ? '…' : ''}) حسب مهلة التوريد وجدول الصالة. اطلبها دلوقتي ←</Link>}
      {empty && (
        <Card title="ابدأ من هنا">
          <ol className="grid gap-2 text-sm">
            <li>1. <Link to={'/factory/clients' as never} className="text-accent underline">ضيف عملاء المصنع</Link> (والمخزن نفسه كعميل علشان أوردراته تروح توريد للمخزن).</li>
            <li>2. <Link to={'/factory/materials' as never} className="text-accent underline">ضيف الخامات</Link>: القماش (قطن ميلتون، ديربي…) والإكسسوار (استك، كبس، كارت، ليبل مقاس) بأرصدتها.</li>
            <li>3. <Link to={'/factory/models' as never} className="text-accent underline">ضيف الموديلات</Link>: خامات القطعة، عمليات الخياطة بالثواني، والسعر.</li>
            <li>4. افتح أمر شغل وتابعه من الباترون لحد التسليم.</li>
          </ol>
        </Card>
      )}
      {wh.length > 0 && <Link to={'/factory/plan' as never} className="block rounded-xl border border-warn-line bg-warn-bg px-4 py-3 text-sm text-warn">المخزن طالب {fmt(wh.reduce((a, w) => a + w.left, 0))} قطعة ({wh.length} أوردر) ولسه ما اتحولتش لأوامر شغل. افتح التخطيط وحوّلها ←</Link>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="إنتاج النهارده" value={`${fmt(now?.sew ?? 0)} قطعة`} sub={now ? `قص ${fmt(now.cut)} · تشطيب ${fmt(now.fin)} · كفاءة ${lineEfficiency(now.earned, s)}%` : 'لسه ما اتسجلش إنتاج'} />
        <Kpi label="أوامر مفتوحة" value={fmt(jobs.length)} sub={`${fmt(pieces)} قطعة`} />
        <Kpi label="متأخرة أو هتتأخر" value={fmt(late.length)} tone={late.length ? 'crit' : 'good'} sub="حسب طاقة الصالة" />
        <Kpi label="جاهزة للتسليم" value={fmt(ready.length)} tone={ready.length ? 'warn' : undefined} sub={`${fmt(ready.reduce((a, j) => a + jobQty(j), 0))} قطعة`} />
        <Kpi label="خامات ناقصة" value={fmt(short.length)} tone={short.length ? 'crit' : 'good'} sub="عايزة شراء" />
        {seesFactoryMoney() ? <Kpi label="فلوس عند العملاء" value={money(owed)} /> : <Kpi label="شغل الصالة" value={`${plan.load} يوم`} sub={minutesFmt(plan.day) + ' في اليوم'} />}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7">
        {FAC_STAGES.filter((s) => s.key !== 'done').map((s) => {
          const list = jobs.filter((j) => j.st === s.key).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
          return (
            <section key={s.key} className="flex min-h-40 flex-col gap-2 rounded-2xl border border-line bg-lav/40 p-2.5" aria-label={s.label}>
              <header className="flex items-center justify-between px-1 text-sm font-semibold"><span>{s.label}</span><span className="num rounded-full bg-surface px-2 text-xs text-muted">{list.length}</span></header>
              {list.map((j) => {
                const q = jobQty(j); const lateJ = plan.rows.find((r) => r.job.id === j.id);
                return (
                  <button key={j.id} type="button" onClick={() => setOpen(j.id)} className="grid gap-1.5 rounded-xl border border-line bg-surface p-2.5 text-start text-sm shadow-sm transition hover:border-accent">
                    <div className="flex items-center gap-2"><JobNo j={j} />{j.kind === 'sample' && <span className="text-xs text-info">عينة</span>}<span className={cn('num ms-auto text-xs', lateJ?.late || lateJ?.overdue ? 'font-semibold text-crit' : 'text-muted')}>{j.due || ''}</span></div>
                    <div className="truncate font-medium">{modelLabel(modelOf(f, j.md))}</div>
                    <div className="truncate text-xs text-muted">{clientName(f, j.cl)} · <span className="num">{q}</span> قطعة</div>
                    <Bar value={j.st === 'finish' || j.st === 'ready' ? j.fin : j.sewn} total={q} tone={lateJ?.late ? 'crit' : 'accent'} />
                  </button>
                );
              })}
              {!list.length && <p className="px-1 text-xs text-muted">—</p>}
            </section>
          );
        })}
      </div>
      <Card title="الإنتاج آخر 7 أيام" hint="من تسجيل الإنتاج في أوامر الشغل. الكفاءة = دقايق الخياطة المكتسبة (القطع × وقت الموديل) من دقايق العمال">
        {!week.length ? <Empty>لسه ما اتسجلش إنتاج بالمقاس. سجّله من أمر الشغل ← الإنتاج.</Empty> : (
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>اليوم</th><th className={th}>قص</th><th className={th}>خياطة</th><th className={th}>تشطيب</th><th className={th}>دقايق مكتسبة</th><th className={th}>الكفاءة</th></tr></thead>
              <tbody>{week.map((x) => { const e = lineEfficiency(x.earned, s); return (
                <tr key={x.date}><td className={td}>{dmy(x.date)}</td><td className={cn(td, 'font-mono tabular-nums')}>{fmt(x.cut)}</td><td className={cn(td, 'font-mono tabular-nums font-semibold')}>{fmt(x.sew)}</td><td className={cn(td, 'font-mono tabular-nums')}>{fmt(x.fin)}</td><td className={cn(td, 'font-mono tabular-nums')}>{minutesFmt(x.earned)}</td><td className={cn(td, 'font-mono tabular-nums', e < s.eff - 10 ? 'text-crit' : e >= s.eff ? 'text-good' : '')}>{e}%</td></tr>
              ); })}</tbody>
            </table>
          </TableWrap>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="محتاج متابعة" hint="أوامر هتعدّي ميعاد التسليم بالطاقة الحالية">
          {late.length ? <ul className="grid gap-2 text-sm">{late.map((r) => <li key={r.job.id} className="flex items-center gap-2"><button type="button" className="text-accent" onClick={() => setOpen(r.job.id)}><JobNo j={r.job} /></button><span className="truncate">{modelLabel(r.model)}</span><span className="num ms-auto text-xs text-crit">التسليم {r.job.due} · هيخلص {r.end}</span></li>)}</ul> : <Empty>كل الأوامر في ميعادها.</Empty>}
        </Card>
        <Card title="خامات لازم تتشرى" hint="المطلوب للأوامر المفتوحة ناقص الرصيد" action={<Link to={'/factory/purchasing' as never} className="text-sm text-accent">التفاصيل</Link>}>
          {short.length ? <ul className="grid gap-2 text-sm">{short.map((r) => <li key={r.mat.id} className="flex items-center gap-2"><b>{r.mat.name}</b><span className="num ms-auto text-xs text-crit">{r.short ? `ناقص ${fmt(r.short)} ${r.mat.unit}` : `تحت الحد (${fmt(r.bal)})`}</span></li>)}</ul> : <Empty>الخامات مكفية.</Empty>}
        </Card>
      </div>
      {(due.length > 0 || fn.samples.length > 0 || fn.open.length > 0 || late$.length > 0) && (
        <Card title="المبيعات والعملاء" hint="متابعات ميعادها جه، عينات مستنية رد، عروض أسعار مفتوحة، وفلوس متأخرة" action={<Link to={'/factory/sales' as never} className="text-sm text-accent">التفاصيل</Link>}>
          <ul className="grid gap-2 text-sm">
            {due.slice(0, 5).map((a) => <li key={a.id} className="flex items-center gap-2"><b>{clientName(f, a.cl)}</b><span className="truncate text-muted">{a.note}</span><span className={cn('num ms-auto text-xs', a.next < d.today ? 'text-crit' : 'text-warn')}>متابعة {a.next}</span></li>)}
            {fn.samples.length > 0 && <li>{fn.samples.length} عينة اتسلّمت ومستنية رد العميل</li>}
            {fn.open.length > 0 && <li>{fn.open.length} عرض سعر مستني رد</li>}
            {late$.slice(0, 5).map((x) => <li key={x.c.id} className="flex items-center gap-2"><b>{x.c.name}</b><span className="num ms-auto text-xs text-crit">متأخر {money(x.o)}</span></li>)}
          </ul>
        </Card>
      )}
      {open && <JobSheet f={f} d={d} id={open} onClose={() => setOpen(null)} />}
      {add && <NewJobSheet f={f} d={d} onClose={() => setAdd(false)} onMade={(id) => { setAdd(false); setOpen(id); }} />}
    </div>
  );
}
