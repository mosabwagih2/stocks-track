import { useState } from 'react';
import { ChevronDown, Info, Minus, Plus, X } from 'lucide-react';
import { useAct, type Derived } from '@/femini/hooks/data';
import type { Loc } from '@/femini/domain/types';
import { LOC_AR, LOC_COLOR } from '@/femini/domain/constants';
import { NEXT, stepOp, type Step } from '@/femini/domain/flow';
import { qty } from '@/femini/domain/ledger';
import { skuLabel } from '@/femini/domain/orders';
import { repo } from '@/femini/data';
import { cn, fmt } from '@/femini/cn';
import { Alert, Button, Dot, Field, Sheet } from './ui';

/** how many of an item to move: − number +, and how many there are */
function Count({ v, max, label, on }: { v: number; max: number; label: string; on: (n: number) => void }) {
  const set = (n: number) => on(Math.max(0, Math.min(max, Math.floor(n || 0)))); const btn = 'grid size-9 place-items-center transition hover:bg-lav disabled:opacity-35';
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex items-center overflow-hidden rounded-lg border border-line2 bg-surface">
        <button type="button" className={btn} disabled={v <= 0} aria-label={`${label} -`} onClick={() => set(v - 1)}><Minus className="size-4" /></button>
        <input type="number" inputMode="numeric" min={0} max={max} value={v} aria-label={label} onFocus={(e) => e.target.select()} onChange={(e) => set(+e.target.value)} className="h-9 w-11 rounded-none border-0 px-0 text-center font-semibold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
        <button type="button" className={btn} disabled={v >= max} aria-label={`${label} +`} onClick={() => set(v + 1)}><Plus className="size-4" /></button>
      </span>
      <span className="w-12 text-xs whitespace-nowrap text-muted">من <b className="num text-ink">{fmt(max)}</b></span>
    </span>
  );
}

/**
 * Items chosen in the stock table of one state («هالك نظافة», «عند المصنع»…): each one with how many of its pieces are to move
 * (all of them until it is changed), and one action for them. The action is confirmed once, and recorded as one operation;
 * what was not moved stays where it is.
 */
export function MoveMany({ d, loc, skus, counts, setCount, onClear, onDrop, onDetails }: { d: Derived; loc: Loc; skus: string[]; /** a number smaller than all of an item's pieces */ counts: Record<string, number>; setCount: (sku: string, n: number) => void; onClear: () => void; onDrop: (sku: string) => void; /** one item chosen: its own sheet */ onDetails: (sku: string) => void }) {
  const [step, setStep] = useState<Step | null>(null); const [open, setOpen] = useState(true);
  if (!skus.length) return null;
  const have = (s: string) => Math.max(0, qty(d.snap.balances, s, loc)); const n = (s: string) => Math.min(have(s), counts[s] ?? have(s));
  const total = skus.reduce((a, s) => a + n(s), 0); const all = skus.reduce((a, s) => a + have(s), 0);
  const list = (drop: boolean) => (
    <ul className="grid divide-y divide-line">{skus.map((s) => (
      <li key={s} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 py-1.5', !n(s) && 'opacity-60')}>
        <span className="min-w-32 flex-1 text-sm font-medium">{skuLabel(d.skuMap, s)}</span>
        <Count v={n(s)} max={have(s)} label={`هيتنقل ${skuLabel(d.skuMap, s)}`} on={(x) => setCount(s, x)} />
        {drop && <Button size="sm" variant="ghost" aria-label={`شيل ${skuLabel(d.skuMap, s)}`} title="شيل الصنف من الاختيار" onClick={() => onDrop(s)}><X className="size-4" /></Button>}
      </li>))}</ul>);
  return (
    <>
      <div role="region" aria-label="الأصناف المختارة" className="sticky bottom-3 z-20 mt-4 grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-2xl border border-accent bg-surface p-3.5 shadow-pop">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex flex-wrap items-center gap-x-2 text-start font-semibold"><Dot className={LOC_COLOR[loc]} /><span>هيتنقل <span className="num text-lg">{fmt(total)}</span> قطعة من <span className="num">{fmt(all)}</span></span><span className="text-sm font-normal text-muted">في {fmt(skus.length)} صنف</span><ChevronDown className={cn('size-4 text-muted transition', open && 'rotate-180')} /></button>
          <span className="ms-auto flex gap-1">{skus.length === 1 && <Button size="sm" variant="ghost" onClick={() => onDetails(skus[0])}><Info className="size-4" /> تفاصيل الصنف</Button>}<Button size="sm" variant="ghost" onClick={onClear}><X className="size-4" /> شيل الاختيار</Button></span>
        </div>
        {open && <div className="max-h-[min(13rem,30dvh)] overflow-y-auto overscroll-contain border-y border-line pe-1">{list(true)}</div>}
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted">انقلهم لـ:</span>{NEXT[loc].map((x, i) => <Button key={x.label} variant={i ? undefined : 'primary'} disabled={!total} onClick={() => setStep(x)}>{x.label}</Button>)}</div>
      </div>
      {step && <Confirm d={d} loc={loc} step={step} total={total} left={all - total} items={skus.map((sku) => ({ sku, q: n(sku) }))} onClose={() => setStep(null)} onDone={() => { setStep(null); onClear(); }}>{list(false)}</Confirm>}
    </>
  );
}

function Confirm({ d, loc, step, total, left, items, onClose, onDone, children }: { d: Derived; loc: Loc; step: Step; total: number; left: number; items: { sku: string; q: number }[]; onClose: () => void; onDone: () => void; children: React.ReactNode }) {
  const act = useAct(); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await act(() => repo.postOp({ ...stepOp(step, items, reason), date: d.today }), (x) => `تم تسجيل ${x.doc} (${fmt(total)} قطعة)`);
    setBusy(false); if (r) onDone();
  };
  return (
    <Sheet title={step.label} onClose={onClose} footer={<Button variant="primary" className="w-full" disabled={!total || busy} onClick={() => void save()}>تأكيد: {fmt(total)} قطعة · {step.label}</Button>}>
      <Alert tone="info">{left > 0 ? `هيتنقل ${fmt(total)} قطعة، والباقي (${fmt(left)}) هيفضل في «${LOC_AR[loc]}».` : `كل القطع دي هتتنقل من «${LOC_AR[loc]}» في عملية واحدة.`}</Alert>
      <div className="rounded-xl border border-line bg-surface px-3.5 py-1">{children}</div>
      {step.op === 'CLN' && <Field label="السبب (اختياري)"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="بقعة، خيط، غسيل..." /></Field>}
    </Sheet>
  );
}
