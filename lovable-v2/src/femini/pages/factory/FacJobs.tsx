/** أوامر الشغل: every work order by its state, searchable; a new one; one opens in its sheet. */
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Button, Empty, Pill, Tabs, TableWrap, td, th } from '@/femini/components/ui';
import { cn } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { dlvQty, isOpen, jobNo, jobQty, readiness, READY_AR, type FacJob, type FacState } from '@/femini/domain/factory';
import { JobSheet, NewJobSheet } from '@/femini/components/factory/JobSheet';
import { Bar, clientName, JobNo, KIND_AR, modelLabel, modelOf, money, StagePill, useFac } from '@/femini/components/factory/kit';

type Filter = 'open' | 'blocked' | 'ready' | 'late' | 'done' | 'cx' | 'all';
const READY_TONE = { ready: 'good', part: 'warn', blocked: 'crit', none: 'neutral' } as const;

export function jobRow(f: FacState, j: FacJob, today: string) {
  const total = jobQty(j);
  return { total, sent: dlvQty(j), late: isOpen(j) && !!j.due && j.due < today, text: `${jobNo(j)} ${clientName(f, j.cl)} ${modelLabel(modelOf(f, j.md))} ${j.note}`.toLowerCase() };
}

export default function FacJobs() {
  const { d, f, isLoading, error } = useFac();
  const [filter, setFilter] = useState<Filter>('open'); const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null); const [add, setAdd] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const all = [...f.jobs].filter((j) => !j.arch).sort((a, b) => b.no - a.no);
  const rd = readiness(f, d.today);
  const test: Record<Filter, (j: FacJob) => boolean> = {
    open: (j) => isOpen(j), blocked: (j) => isOpen(j) && j.st !== 'ready' && (rd.get(j.id)?.st === 'blocked' || rd.get(j.id)?.st === 'part'), ready: (j) => isOpen(j) && j.st === 'ready', late: (j) => jobRow(f, j, d.today).late,
    done: (j) => j.st === 'done' && !j.cx, cx: (j) => !!j.cx, all: () => true,
  };
  const n = (k: Filter) => all.filter(test[k]).length;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.filter(test[filter]).filter((j) => { const t = jobRow(f, j, d.today).text; return words.every((w) => t.includes(w)); });
  return (
    <div className="grid gap-4">
      <PageHead title="أوامر الشغل" sub="كل أمر: موديل لعميل بكميات لون × مقاس، بيعدّي على الباترون والماركر والقص وصالة الإنتاج والتشطيب لحد التسليم.">
        {runsFactory() && <Button variant="primary" onClick={() => setAdd(true)}><Plus className="size-4" /> أمر شغل جديد</Button>}
      </PageHead>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={filter} onChange={setFilter} tabs={[['open', `مفتوحة (${n('open')})`], ['blocked', `ناقصها خامات (${n('blocked')})`], ['late', `متأخرة (${n('late')})`], ['ready', `جاهزة للتسليم (${n('ready')})`], ['done', `اتسلمت (${n('done')})`], ['cx', `ملغية (${n('cx')})`], ['all', 'الكل']]} />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث برقم الأمر، العميل أو الموديل…" aria-label="ابحث في أوامر الشغل" className="ms-auto w-72 max-w-full" />
      </div>
      {!shown.length ? <Empty>{all.length ? 'مفيش أوامر هنا.' : 'لسه مفيش أوامر شغل. ابدأ بإضافة عميل وموديل، وبعدين افتح أمر.'}</Empty> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>الأمر</th><th className={th}>العميل</th><th className={th}>الموديل</th><th className={th}>المرحلة</th><th className={th}>الخامات</th><th className={th}>الإنتاج</th><th className={th}>التسليم</th><th className={th}>تسليم العميل</th>{seesFactoryMoney() && <th className={th}>القيمة</th>}</tr></thead>
            <tbody>
              {shown.map((j) => {
                const r = jobRow(f, j, d.today);
                return (
                  <tr key={j.id} className="cursor-pointer transition hover:bg-lav/50" onClick={() => setOpen(j.id)}>
                    <td className={td}><JobNo j={j} />{j.kind === 'sample' && <span className="ms-1 text-xs text-info">{KIND_AR.sample}</span>}</td>
                    <td className={td}>{clientName(f, j.cl)}</td>
                    <td className={td}>{modelLabel(modelOf(f, j.md))}</td>
                    <td className={td}><StagePill j={j} /></td>
                    <td className={td}>{isOpen(j) && rd.get(j.id) && rd.get(j.id)!.st !== 'none' && <Pill tone={READY_TONE[rd.get(j.id)!.st]}>{READY_AR[rd.get(j.id)!.st]}</Pill>}</td>
                    <td className={cn(td, 'min-w-28')}><span className="num text-xs text-muted">خياطة {j.sewn}/{r.total}</span><Bar value={j.sewn} total={r.total} className="mt-1" /></td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{r.sent}/{r.total}</td>
                    <td className={cn(td, 'font-mono tabular-nums', r.late && 'font-semibold text-crit')}>{j.due || '—'}</td>
                    {seesFactoryMoney() && <td className={cn(td, 'font-mono tabular-nums')}>{money(r.total * j.price)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      {open && <JobSheet f={f} d={d} id={open} onClose={() => setOpen(null)} />}
      {add && <NewJobSheet f={f} d={d} onClose={() => setAdd(false)} onMade={(id) => { setAdd(false); setOpen(id); }} />}
    </div>
  );
}
