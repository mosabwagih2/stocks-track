import { useState } from 'react';
import { Info, X } from 'lucide-react';
import { useAct, type Derived } from '@/femini/hooks/data';
import type { Loc } from '@/femini/domain/types';
import { LOC_AR, LOC_COLOR } from '@/femini/domain/constants';
import { NEXT, stepOp, type Step } from '@/femini/domain/flow';
import { qty } from '@/femini/domain/ledger';
import { skuLabel } from '@/femini/domain/orders';
import { repo } from '@/femini/data';
import { cn, fmt } from '@/femini/cn';
import { Alert, Button, Dot, Field, Sheet, TableWrap, th, td } from './ui';

/**
 * Items chosen in the stock table of one state («هالك نظافة», «عند المصنع»…): how many they are, and one action for all of
 * them. The action opens what will be recorded: every piece of each item unless a smaller number is typed, as one operation.
 */
export function MoveMany({ d, loc, skus, onClear, onDetails }: { d: Derived; loc: Loc; skus: string[]; onClear: () => void; /** one item chosen: its own sheet */ onDetails: (sku: string) => void }) {
  const [step, setStep] = useState<Step | null>(null);
  const total = skus.reduce((a, s) => a + qty(d.snap.balances, s, loc), 0);
  if (!skus.length) return null;
  return (
    <>
      <div role="region" aria-label="الأصناف المختارة" className="sticky bottom-3 z-20 mt-4 grid gap-3 rounded-2xl border border-accent bg-surface p-3.5 shadow-pop">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <b className="flex items-center gap-2"><Dot className={LOC_COLOR[loc]} />اخترت <span className="num text-lg">{fmt(skus.length)}</span> خانة · <span className="num text-lg">{fmt(total)}</span> قطعة</b>
          <span className="ms-auto flex gap-1">{skus.length === 1 && <Button size="sm" variant="ghost" onClick={() => onDetails(skus[0])}><Info className="size-4" /> تفاصيل الصنف</Button>}<Button size="sm" variant="ghost" onClick={onClear}><X className="size-4" /> شيل الاختيار</Button></span>
        </div>
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted">انقلهم كلهم لـ:</span>{NEXT[loc].map((x, i) => <Button key={x.label} variant={i ? undefined : 'primary'} onClick={() => setStep(x)}>{x.label}</Button>)}</div>
      </div>
      {step && <Confirm d={d} loc={loc} skus={skus} step={step} onClose={() => setStep(null)} onDone={() => { setStep(null); onClear(); }} />}
    </>
  );
}

function Confirm({ d, loc, skus, step, onClose, onDone }: { d: Derived; loc: Loc; skus: string[]; step: Step; onClose: () => void; onDone: () => void }) {
  const act = useAct(); const have = (s: string) => Math.max(0, qty(d.snap.balances, s, loc));
  const [less, setLess] = useState<Record<string, number>>({}); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);
  const n = (s: string) => Math.min(have(s), less[s] ?? have(s)); const total = skus.reduce((a, s) => a + n(s), 0);
  const save = async () => {
    setBusy(true);
    const { type, hdr, lines } = stepOp(step, skus.map((sku) => ({ sku, q: n(sku) })), reason);
    const r = await act(() => repo.postOp({ type, date: d.today, hdr, lines }), (x) => `تم تسجيل ${x.doc} (${fmt(total)} قطعة)`);
    setBusy(false); if (r) onDone();
  };
  return (
    <Sheet title={step.label} onClose={onClose} footer={<Button variant="primary" className="w-full" disabled={!total || busy} onClick={() => void save()}>تأكيد: {fmt(total)} قطعة · {step.label}</Button>}>
      <Alert tone="info">القطع دي في «{LOC_AR[loc]}» دلوقتي، وهتتسجل كلها في عملية واحدة. لو مش كل القطع، قلّل العدد.</Alert>
      <TableWrap><table className="text-sm"><thead><tr>{['الصنف', 'الموجود', 'هيتنقل'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{skus.map((s) => <tr key={s} className={cn(!n(s) && 'opacity-50')}><td className={td}>{skuLabel(d.skuMap, s)}</td><td className={td + ' font-mono'}>{fmt(have(s))}</td>
          <td className={td}><input type="number" inputMode="numeric" min={0} max={have(s)} value={n(s)} aria-label={`هيتنقل ${skuLabel(d.skuMap, s)}`} className="w-20 text-center" onChange={(e) => setLess((x) => ({ ...x, [s]: Math.max(0, Math.min(have(s), Math.floor(+e.target.value || 0))) }))} /></td></tr>)}</tbody></table></TableWrap>
      {step.op === 'CLN' && <Field label="السبب (اختياري)"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="بقعة، خيط، غسيل..." /></Field>}
    </Sheet>
  );
}
