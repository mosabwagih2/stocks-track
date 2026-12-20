/**
 * التخطيط والاحتياجات: the hall's capacity and when each open order will be done (by due date, one after another), and
 * what the open orders still need of each material against the stock (MRP): the buy list.
 */
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Button, Card, Empty, Field, Kpi, Pill, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { buyPlan, dayMinutes, facSettings, hallPlan, mrp, readiness, READY_AR, type FacSettings } from '@/femini/domain/factory';
import { JobSheet } from '@/femini/components/factory/JobSheet';
import { WarehouseOrders } from '@/femini/components/factory/WarehouseOrders';
import { clientName, JobNo, minutesFmt, modelLabel, money, qtyFmt, StagePill, useFac, useFacRun } from '@/femini/components/factory/kit';

const FIELDS: [keyof FacSettings, string, string][] = [
  ['workers', 'عدد العمال على الخط', ''], ['hours', 'ساعات الشغل في اليوم', ''], ['eff', 'الكفاءة %', 'الوقت الفعلي من وقت الوردية'],
  ['days', 'أيام الشغل في الأسبوع', '6: الجمعة إجازة، 5: الجمعة والسبت'], ['minCost', 'تكلفة دقيقة الخياطة (ج)', 'للعمليات اللي مالهاش أجر قطعة'], ['overhead', 'مصاريف عامة %', 'كهربا، إيجار، إدارة'],
];

export default function FacPlan() {
  const { d, f, isLoading, error } = useFac(); const run = useFacRun();
  const [st, setSt] = useState<Record<string, string> | null>(null); const [open, setOpen] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const s = facSettings(f); const plan = hallPlan(f, d.today); const need = mrp(f);
  const buy = need.filter((r) => r.short > 0 || r.low);
  const form = st ?? Object.fromEntries(FIELDS.map(([k]) => [k, String(s[k])]));
  const lateN = plan.rows.filter((r) => r.late).length; const rd = readiness(f, d.today);
  const when = new Map(buyPlan(f, d.today).flatMap((g) => g.lines).map((l) => [l.mat.id, l]));
  const READY_TONE = { ready: 'good', part: 'warn', blocked: 'crit', none: 'neutral' } as const;
  return (
    <div className="grid gap-5">
      <PageHead title="التخطيط والاحتياجات" sub="الأوامر بترتيب ميعاد التسليم على طاقة الصالة، وإيه الخامات اللي لازم تتشرى علشان تخلص." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="طاقة الصالة في اليوم" value={minutesFmt(dayMinutes(s))} sub={`${s.workers} عامل × ${s.hours} ساعة × ${s.eff}%`} />
        <Kpi label="الشغل اللي على الصالة" value={`${plan.load} يوم`} sub={`${fmt(plan.rows.reduce((a, r) => a + r.left, 0))} قطعة باقية خياطة`} />
        <Kpi label="هتتأخر" value={fmt(lateN)} tone={lateN ? 'crit' : 'good'} />
        <Kpi label="خامات لازم تتشرى" value={fmt(buy.length)} tone={buy.length ? 'crit' : 'good'} sub={seesFactoryMoney() ? money(buy.reduce((a, r) => a + r.short * r.mat.cost, 0)) : undefined} />
      </div>
      <WarehouseOrders f={f} d={d} onOpen={setOpen} />
      <Card title="جدول الصالة" hint="كل أمر بيبدأ بعد اللي قبله، والتاريخ آخر يوم شغل فيه">
        {!plan.rows.length ? <Empty>مفيش أوامر مفتوحة.</Empty> : (
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>الأمر</th><th className={th}>الموديل</th><th className={th}>العميل</th><th className={th}>المرحلة</th><th className={th}>الخامات</th><th className={th}>باقي خياطة</th><th className={th}>وقت القطعة</th><th className={th}>الشغل</th><th className={th}>هيخلص</th><th className={th}>تسليم العميل</th></tr></thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr key={r.job.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setOpen(r.job.id)}>
                    <td className={td}><JobNo j={r.job} /></td>
                    <td className={td}>{modelLabel(r.model)}</td>
                    <td className={td}>{clientName(f, r.job.cl)}</td>
                    <td className={td}><StagePill j={r.job} /></td>
                    <td className={td}>{rd.get(r.job.id) && rd.get(r.job.id)!.st !== 'none' && <Pill tone={READY_TONE[rd.get(r.job.id)!.st]}>{READY_AR[rd.get(r.job.id)!.st]}</Pill>}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{fmt(r.left)}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{r.sam ? `${fmt(r.sam)} ث` : <span className="text-warn">مش متسجل</span>}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{minutesFmt(r.minutes)}</td>
                    <td className={cn(td, 'font-mono tabular-nums font-semibold', r.late && 'text-crit')}>{r.left ? r.end : '—'}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{r.job.due || '—'} {r.late ? <Pill tone="crit">هيتأخر</Pill> : r.overdue ? <Pill tone="warn">فات ميعاده</Pill> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
      <Card title="احتياجات الخامات (MRP)" hint="المطلوب = كمية الأوامر المفتوحة × خامات القطعة + الهالك − اللي اتصرف" action={<Link to={'/factory/purchasing' as never} className="text-sm text-accent">اعمل أوامر شراء</Link>}>
        {!need.length ? <Empty>مفيش خامات.</Empty> : (
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>الخامة</th><th className={th}>مطلوب للأوامر</th><th className={th}>الرصيد</th><th className={th}>لازم يتشرى</th><th className={th}>اطلبها قبل</th>{seesFactoryMoney() && <th className={th}>التكلفة التقريبية</th>}<th className={th}>الأوامر</th></tr></thead>
              <tbody>
                {need.sort((a, b) => b.short - a.short).map((r) => (
                  <tr key={r.mat.id}>
                    <td className={td}><b>{r.mat.name}</b> <span className="text-xs text-muted">({r.mat.unit})</span></td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(r.req)}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(r.bal)}</td>
                    <td className={cn(td, 'font-mono tabular-nums font-semibold', r.short ? 'text-crit' : 'text-good')}>{r.short ? qtyFmt(r.short) : r.low ? <span className="text-warn">تحت الحد</span> : 'مكفي'}</td>
                    <td className={cn(td, 'font-mono tabular-nums', when.get(r.mat.id)?.late && 'font-semibold text-crit')}>{when.get(r.mat.id) ? <>{when.get(r.mat.id)!.orderBy}{when.get(r.mat.id)!.late && <> <Pill tone="crit">اتأخرنا</Pill></>}<span className="block text-xs font-normal text-muted">مهلة {when.get(r.mat.id)!.lead} يوم · لازم توصل {when.get(r.mat.id)!.needBy}</span></> : '—'}</td>
                    {seesFactoryMoney() && <td className={cn(td, 'font-mono tabular-nums')}>{r.short ? money(r.short * r.mat.cost) : '—'}</td>}
                    <td className={cn(td, 'text-xs text-muted')}>{r.jobs.map((x) => <button key={x.job.id} type="button" className="me-2 hover:text-accent" onClick={() => setOpen(x.job.id)}><JobNo j={x.job} /> ({qtyFmt(x.left)})</button>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
      <Card title="إعدادات الصالة" hint="بتتحسب منها الطاقة ومواعيد الخلوص وتكلفة القطعة">
        <fieldset disabled={!runsFactory()} className="grid gap-3 sm:grid-cols-3">
          {FIELDS.filter(([k]) => seesFactoryMoney() || (k !== 'minCost' && k !== 'overhead')).map(([k, label, hint]) => (
            <Field key={k} label={label}><input type="number" min={0} step="any" value={form[k]} title={hint} onChange={(e) => setSt({ ...form, [k]: e.target.value })} />{hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}</Field>
          ))}
          {runsFactory() && <div className="flex gap-2 sm:col-span-3"><Button variant="primary" disabled={!st} onClick={async () => { if (await run({ k: 'settings', st: Object.fromEntries(Object.entries(form).map(([k, v]) => [k, Number(v)])) }, 'اتحفظت إعدادات الصالة')) setSt(null); }}>احفظ</Button>{st && <Button variant="ghost" onClick={() => setSt(null)}>إلغاء</Button>}</div>}
        </fieldset>
      </Card>
      {open && <JobSheet f={f} d={d} id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
