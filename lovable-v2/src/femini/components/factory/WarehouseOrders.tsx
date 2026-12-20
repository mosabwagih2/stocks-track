/**
 * طلبات المخزن: the warehouse's production orders (أوردرات التصنيع, made every day from its stock and sales) that the factory
 * still owes, and one button that turns one into work orders for the warehouse's own client: one per factory model linked to
 * the warehouse model, colour × size from the order's lines. What the warehouse already received is off them (mfgProgress);
 * the work orders' deliveries go back with «ابعته للمخزن», and the warehouse's receipt takes them off what is owed.
 */
import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Factory } from 'lucide-react';
import { Alert, Button, Card, Empty, Pill } from '@/femini/components/ui';
import { repo } from '@/femini/data';
import { runsFactory } from '@/femini/access';
import { dmy } from '@/femini/domain/dates';
import { MFG_STATUS_AR, mfgProgress, receiptsByDay, type MfgOrder } from '@/femini/domain/mfg';
import { fromWarehouse, jobQty, type FacJob, type FacState, type WhPlan, type WhSku } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { JobNo, modelLabel, modelOf, StagePill, useFacRun } from './kit';

export interface WhOrder { o: MfgOrder; left: number; jobs: FacJob[]; plans: WhPlan[]; missing: { sku: string; qty: number; why: string }[] }

/** the warehouse's open production orders with what is still owed on each, as the factory would make it */
export function useWarehouseOrders(f: FacState, d: Derived | null): WhOrder[] {
  return useMemo(() => {
    if (!d) return [];
    const prog = mfgProgress(d.snap.mfg, receiptsByDay(d.snap.moves));
    const skus: WhSku[] = d.snap.skus.map((k) => ({ id: k.id, model: k.model, color: k.color, colorAr: d.snap.colors.find((c) => c.code === k.color)?.ar ?? k.color, size: k.size }));
    return d.snap.mfg.filter((o) => o.status !== 'closed' && (prog.sum[o.id]?.left ?? 0) > 0).sort((a, b) => b.day.localeCompare(a.day)).map((o) => {
      const lines = o.lines.map((l) => ({ sku: l.sku, qty: l.qty - Math.min(l.qty, prog.got[o.id]?.[l.sku] ?? 0) })).filter((l) => l.qty > 0);
      return { o, left: prog.sum[o.id]?.left ?? 0, jobs: f.jobs.filter((j) => j.mfg === o.id && !j.arch), ...fromWarehouse(f, lines, skus) };
    });
  }, [f, d]);
}

export function WarehouseOrders({ f, d, onOpen }: { f: FacState; d: Derived; onOpen: (id: string) => void }) {
  const list = useWarehouseOrders(f, d); const run = useFacRun(); const [busy, setBusy] = useState('');
  const own = f.clients.find((c) => c.own && !c.arch);
  const make = async (w: WhOrder) => {
    if (!own) return; setBusy(w.o.id); let made = 0;
    for (const p of w.plans) {
      const r = await run({ k: 'job', row: { cl: own.id, md: p.md.id, kind: 'order', due: '', grid: p.grid, mfg: w.o.id, note: `أوردر المخزن ${dmy(w.o.day)}` } }, `اتفتح أمر لـ ${modelLabel(p.md)}`);
      if (r) made++;
    }
    // the warehouse sees that the factory started its order (needs the production page's permission: the admin has it)
    if (made && w.o.status === 'new') { try { await repo.setMfgStatus(w.o.id, 'working'); } catch { /* the order stays «جديد» on the warehouse's side */ } }
    setBusy('');
  };
  return (
    <Card title="طلبات المخزن" hint="أوردرات التصنيع اللي المخزن بيعملها كل يوم من رصيده ومبيعاته، واللي لسه ما وصلتش له">
      {!list.length ? <Empty>المخزن مش مستني حاجة من المصنع دلوقتي.</Empty> : (
        <div className="grid gap-3">
          {!own && runsFactory() && <Alert tone="warn">علشان تحوّل طلبات المخزن لأوامر شغل، ضيف المخزن كعميل وعلّم عليه «ده المخزن نفسه» من <Link to={'/factory/clients' as never} className="underline">العملاء والحسابات</Link>.</Alert>}
          {list.map((w) => (
            <div key={w.o.id} className="grid gap-2 rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <b>أوردر المخزن {dmy(w.o.day)}</b><Pill tone={w.o.status === 'new' ? 'warn' : 'info'}>{MFG_STATUS_AR[w.o.status]}</Pill>
                <span className="num ms-auto text-sm text-muted">باقي {w.left} قطعة</span>
              </div>
              {w.jobs.length ? (
                <ul className="grid gap-1 text-sm">
                  {w.jobs.map((j) => <li key={j.id} className="flex items-center gap-2"><button type="button" className="hover:text-accent" onClick={() => onOpen(j.id)}><JobNo j={j} /></button><span className="truncate">{modelLabel(modelOf(f, j.md))}</span><span className="num text-xs text-muted">{jobQty(j)} قطعة</span><span className="ms-auto"><StagePill j={j} /></span></li>)}
                </ul>
              ) : (
                <>
                  {w.plans.length > 0 && <ul className="grid gap-1 text-sm">{w.plans.map((p) => <li key={p.md.id} className="flex gap-2"><span>{modelLabel(p.md)}</span><span className="num ms-auto text-muted">{p.q} قطعة</span></li>)}</ul>}
                  {w.missing.length > 0 && <Alert tone="warn">{w.missing.length} صنف مش هيتعمل له أمر: {[...new Set(w.missing.map((x) => x.why))].join('، ')}. اربط الموديل من صفحة الموديلات (موديل المخزن، ونفس الألوان والمقاسات).</Alert>}
                  {runsFactory() && w.plans.length > 0 && <div><Button variant="primary" disabled={!own || busy === w.o.id} onClick={() => void make(w)}><Factory className="size-4" /> افتح {w.plans.length} أمر شغل</Button></div>}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
