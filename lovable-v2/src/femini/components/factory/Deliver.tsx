/** توريد لعميل: what was delivered to a client on any day (an old one too), against one of the client's orders. */
import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { Alert, Button, Field, Sheet } from '@/femini/components/ui';
import { jobAxes, jobQty, leftQty, remainCells, type FacState } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { seesFactoryMoney } from '@/femini/access';
import { ExtraNote, GridTable, modelLabel, modelOf, ordLabel, useFacRun } from './kit';

export function DeliverSheet({ f, d, onClose, onNewOrder }: { f: FacState; d: Derived; onClose: () => void; onNewOrder: (cl: string) => void }) {
  const run = useFacRun(); const clients = f.clients.filter((c) => !c.arch);
  const ordersOf = (id: string) => f.jobs.filter((j) => j.cl === id && !j.arch && !j.cx).sort((a, b) => Number(leftQty(b) > 0) - Number(leftQty(a) > 0) || b.no - a.no);   // a finished one still takes extra pieces
  const first = clients.find((c) => ordersOf(c.id).some((j) => leftQty(j) > 0)) ?? clients.find((c) => ordersOf(c.id).length) ?? clients[0];
  const [cl, setCl] = useState(first?.id ?? ''); const [jb, setJb] = useState(first ? ordersOf(first.id)[0]?.id ?? '' : '');
  const [date, setDate] = useState(d.today); const [grid, setGrid] = useState<Record<string, number>>({}); const [note, setNote] = useState('');
  const orders = ordersOf(cl); const j = orders.find((x) => x.id === jb); const rem = j ? remainCells(j) : {};
  const q = jobQty({ grid });
  const save = async () => { if (j && await run({ k: 'deliver', id: j.id, grid, date, note }, `اتسجل توريد ${q} قطعة`)) onClose(); };
  return (
    <Sheet wide title="توريد لعميل" onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" disabled={!j || !q || !date} onClick={() => void save()}><Check className="size-4" /> سجّل التوريد{q ? ` (${q} قطعة)` : ''}</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      {!clients.length ? <Alert tone="warn">ضيف عميل الأول من صفحة العملاء.</Alert> : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="العميل"><select value={cl} onChange={(e) => { setCl(e.target.value); setJb(ordersOf(e.target.value)[0]?.id ?? ''); setGrid({}); }}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field label="تاريخ التوريد"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
            {orders.length > 0 && <Field label="الأوردر"><select value={jb} onChange={(e) => { setJb(e.target.value); setGrid({}); }}>{orders.map((x) => <option key={x.id} value={x.id}>{ordLabel(f, x)} · {modelLabel(modelOf(f, x.md))} · {leftQty(x) ? `باقي ${leftQty(x)}` : 'اتورد كله'}</option>)}</select></Field>}
            {orders.length > 0 && <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="رقم الإذن، اسم المستلم…" /></Field>}
          </div>
          {!j ? <Alert><span className="flex flex-wrap items-center gap-3">العميل ده مالوش أوردرات.<Button size="sm" variant="primary" onClick={() => onNewOrder(cl)}><Plus className="size-4" /> افتح أوردر</Button></span></Alert> : (
            <div className="grid gap-2">
              <div className="flex items-center gap-2"><b className="text-sm">القطع اللي وردتها</b><Button size="sm" variant="ghost" className="ms-auto" onClick={() => setGrid({ ...rem })}>كل الباقي</Button></div>
              <GridTable key={j.id} {...jobAxes(j, modelOf(f, j.md))} value={grid} onChange={setGrid} soft max={Object.fromEntries(Object.keys(j.grid).map((k) => [k, rem[k] ?? 0]))} />
              <ExtraNote grid={grid} left={rem} price={seesFactoryMoney() ? j.price : undefined} />
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
