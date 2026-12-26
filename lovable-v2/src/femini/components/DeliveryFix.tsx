import { useState } from 'react';
import { Check, PencilLine, Trash2, X } from 'lucide-react';
import { useAct, type Derived } from '@/femini/hooks/data';
import { repo, serverEdition } from '@/femini/data';
import { actor } from '@/femini/data/repo';
import { can } from '@/femini/data/cpanel/ops';
import { Alert, Button, Field, NoteBox, Pill, Sheet, TableWrap, th, td } from '@/femini/components/ui';
import { VariantPicker } from '@/femini/components/VariantPicker';
import { cn, fmt } from '@/femini/cn';
import { cairoDay, dmy, timeCairo } from '@/femini/domain/dates';
import { skuLabel } from '@/femini/domain/orders';
import { qty } from '@/femini/domain/ledger';
import { deliveryDiff, deliveryLabel, fixShort, pcs, type DeliveryLine, type FactoryDelivery } from '@/femini/domain/delivery';

const canSend = () => !serverEdition || can('fdsend');
const canReceive = () => !serverEdition || can('receive');
/** the objection waits for this person's answer: the factory's side, and not whoever wrote it */
export const answersFix = (x: FactoryDelivery) => x.fix?.state === 'pending' && canSend() && (!serverEdition || x.fix.by !== actor());
/** it can be objected to: the warehouse, on a delivery it received, while no objection is open */
export const canObject = (x: FactoryDelivery) => canReceive() && !x.fix && !!x.recv?.doc && (x.status === 'full' || x.status === 'partial');

const when = (at: string) => <>{dmy(cairoDay(at))} {timeCairo(at)}</>;
const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));

/** what an objection changes, item by item, with what is ready now and what would be left of it */
function Changes({ d, was, now, stock }: { d: Derived; was: DeliveryLine[]; now: DeliveryLine[]; stock?: boolean }) {
  return (
    <TableWrap><table className="text-sm">
      <thead><tr><th className={th}>الصنف</th><th className={th}>المتسجل</th><th className={th}>بعد التعديل</th><th className={th}>الفرق</th>{stock && <th className={th}>الجاهز هيبقى</th>}</tr></thead>
      <tbody>{deliveryDiff(was, now).map((f) => { const have = qty(d.snap.balances, f.sku, 'READY'), after = have + f.got - f.sent; const bad = f.got < f.sent && after < 0; return (
        <tr key={f.sku}><td className={td}>{skuLabel(d.skuMap, f.sku)}</td><td className={td + ' font-mono'}>{fmt(f.sent)}</td><td className={td + ' font-mono font-semibold'}>{fmt(f.got)}</td>
          <td className={cn(td, 'font-mono', f.got < f.sent ? 'text-crit' : 'text-good')}><bdi dir="ltr">{signed(f.got - f.sent)}</bdi></td>
          {stock && <td className={cn(td, 'font-mono', bad && 'bg-crit-bg font-semibold text-crit')}><bdi dir="ltr">{fmt(have)} → {fmt(after)}</bdi></td>}</tr>); })}</tbody>
    </table></TableWrap>);
}

/** which items cannot go that low, in words */
const shortText = (d: Derived, was: DeliveryLine[], now: DeliveryLine[]) => fixShort(was, now, (sku) => qty(d.snap.balances, sku, 'READY'))
  .map((x) => `${skuLabel(d.skuMap, x.sku)}: الجاهز ${x.have} والمطلوب يتشال ${x.need}`).join('، ');

/** An open objection under its delivery: what the warehouse wants changed; the factory agrees or refuses, the warehouse can take it back or ask again. */
export function FixPanel({ d, x, onAgain, onAnswered }: { d: Derived; x: FactoryDelivery; onAgain?: () => void; onAnswered?: () => void }) {
  const act = useAct(); const [no, setNo] = useState(false); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const f = x.fix; if (!f || !x.recv) return null;
  const mine = answersFix(x); const short = f.state === 'pending' ? shortText(d, x.recv.lines, f.lines) : '';
  const answer = async (ok: boolean) => {
    setBusy(true); const r = await act(() => repo.answerDeliveryFix({ id: x.id, ok, note }), ok ? 'اتوافق على التعديل واتسجل في المخزون' : 'اترفض الاعتراض، والمخزن وصله السبب');
    setBusy(false); if (r) { setNo(false); setNote(''); onAnswered?.(); }
  };
  const drop = async () => { setBusy(true); await act(() => repo.dropDeliveryFix(x.id), 'اتسحب الاعتراض'); setBusy(false); };
  return (
    <section aria-label="اعتراض المخزن" className={cn('grid gap-3 rounded-xl border p-3', f.state === 'rejected' ? 'border-crit-line bg-crit-bg/40' : 'border-warn-line bg-warn-bg/40')}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><b className="text-sm">اعتراض المخزن</b>
        <Pill tone={f.state === 'rejected' ? 'crit' : 'warn'}>{f.state === 'rejected' ? 'المصنع رفضه' : 'مستني موافقة المصنع'}</Pill><span className="text-xs text-muted">{f.by} · {when(f.at)}</span></div>
      <p className="text-sm whitespace-pre-wrap" translate="no">{f.note}</p>
      <Changes d={d} was={x.recv.lines} now={f.lines} stock={f.state === 'pending'} />
      {f.reply && <Alert tone="crit"><b>سبب الرفض:</b> <span translate="no">{f.reply.text}</span> <span className="text-xs opacity-80">({f.reply.by} · {when(f.reply.at)})</span></Alert>}
      {short && <Alert tone="crit"><b>مينفعش يتوافق عليه: هيخلي الرصيد بالسالب.</b> {short}.{mine ? ' ارفضه بالسبب، والمخزن يقدّمه تاني بعدد أقل.' : ''}</Alert>}
      {mine && (no
        ? <div className="grid gap-2"><Field label="سبب الرفض (إجباري)"><NoteBox value={note} onChange={setNote} className="w-full" /></Field>
          <div className="flex flex-wrap gap-2"><Button variant="danger" disabled={busy || !note.trim()} onClick={() => void answer(false)}><X className="size-4" /> أكّد الرفض</Button><Button variant="ghost" disabled={busy} onClick={() => setNo(false)}>رجوع</Button></div></div>
        : <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy || !!short} onClick={() => void answer(true)}><Check className="size-4" /> وافق على التعديل</Button><Button variant="ghost" disabled={busy} onClick={() => setNo(true)}><X className="size-4" /> ارفض</Button></div>)}
      {canReceive() && (f.state === 'rejected'
        ? <div className="flex flex-wrap gap-2">{onAgain && <Button onClick={onAgain}><PencilLine className="size-4" /> عدّله وابعته تاني</Button>}<Button variant="ghost" disabled={busy} onClick={() => void drop()}><Trash2 className="size-4" /> اقفل الاعتراض</Button></div>
        : !no && <div><Button size="sm" variant="ghost" disabled={busy} onClick={() => void drop()}><Trash2 className="size-4" /> اسحب الاعتراض</Button></div>)}
    </section>
  );
}

/** what was changed after the delivery was received, with who asked and who agreed */
export function FixHistory({ d, x }: { d: Derived; x: FactoryDelivery }) {
  if (!x.fixes?.length) return null;
  return (
    <details className="rounded-xl border border-line px-3 py-2 text-sm"><summary className="cursor-pointer">اتعدّل بعد الاستلام ({fmt(x.fixes.length)})</summary>
      <ol className="mt-2 grid gap-3">{x.fixes.map((f) => (
        <li key={f.ok.at} className="grid gap-1.5"><span className="text-xs text-muted">اعترض {f.by} {when(f.at)} · وافق {f.ok.by} {when(f.ok.at)}</span><p className="whitespace-pre-wrap" translate="no">{f.note}</p><Changes d={d} was={f.was} now={f.lines} /></li>))}</ol>
    </details>);
}

/** The warehouse writes what really came: it starts as what is recorded, a wrong model goes to zero and the right one is added. */
export function FixForm({ d, x, no, onClose }: { d: Derived; x: FactoryDelivery; no?: number; onClose: () => void }) {
  const act = useAct(); const was = x.recv?.lines ?? []; const again = x.fix?.state === 'rejected' ? x.fix : null;
  const [lines, setLines] = useState<DeliveryLine[]>(() => { const now = again?.lines ?? was; return [...was.map((l) => ({ sku: l.sku, q: now.find((y) => y.sku === l.sku)?.q ?? 0 })), ...now.filter((l) => !was.some((w) => w.sku === l.sku)).map((l) => ({ ...l }))]; });
  const [note, setNote] = useState(again?.note ?? ''); const [busy, setBusy] = useState(false);
  const now = lines.filter((l) => l.q > 0); const diff = deliveryDiff(was, now); const short = fixShort(was, now, (sku) => qty(d.snap.balances, sku, 'READY'));
  const set = (sku: string, q: number) => setLines((ls) => ls.map((l) => (l.sku === sku ? { ...l, q } : l)));
  const add = (sku: string, q: number) => setLines((ls) => (ls.some((l) => l.sku === sku) ? ls.map((l) => (l.sku === sku ? { ...l, q: l.q + q } : l)) : [...ls, { sku, q }]));
  const send = async () => {
    setBusy(true); const r = await act(() => repo.askDeliveryFix({ id: x.id, got: Object.fromEntries(now.map((l) => [l.sku, l.q])), note }).then(() => true), 'اتبعت الاعتراض للمصنع؛ المخزون هيتعدّل لما يوافق');
    setBusy(false); if (r) onClose();
  };
  return (
    <Sheet wide title={`اعتراض على التوريد ${deliveryLabel(no)}`} onClose={onClose} footer={<Button className="w-full" variant="primary" disabled={busy || !diff.length || !now.length || short.length > 0 || !note.trim()} onClick={() => void send()}>ابعت الاعتراض للمصنع</Button>}>
      <div className="grid gap-4">
        <p className="text-sm text-muted">اكتب اللي وصل فعلًا: نزّل عدد الموديل الغلط (لحد صفر) وضيف الصح. مفيش حاجة هتتغير في المخزون غير لما المصنع يوافق.</p>
        <TableWrap><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>المتسجل</th><th className={th}>وصل فعلًا</th><th className={th}>الجاهز دلوقتي</th><th className={th} /></tr></thead>
          <tbody>{lines.map((l) => { const old = was.find((w) => w.sku === l.sku)?.q ?? 0; const bad = short.find((s) => s.sku === l.sku); return (
            <tr key={l.sku} className={bad ? 'bg-crit-bg/60' : l.q !== old ? 'bg-warn-bg/50' : ''}>
              <td className={td}>{skuLabel(d.skuMap, l.sku)}{!old && <span className="ms-1.5 text-xs text-warn">جديد</span>}{bad && <span className="mt-0.5 block text-xs text-crit">أقل عدد ينفع يتسجل: {fmt(bad.min)}</span>}</td>
              <td className={td + ' font-mono'}>{fmt(old)}</td>
              <td className={td}><input type="number" min={0} inputMode="numeric" value={l.q} aria-label={`وصل فعلًا: ${skuLabel(d.skuMap, l.sku)}`} className="w-20 text-center" onChange={(e) => set(l.sku, Math.max(0, Math.floor(+e.target.value || 0)))} /></td>
              <td className={td + ' font-mono'}><bdi dir="ltr">{fmt(qty(d.snap.balances, l.sku, 'READY'))}</bdi></td>
              <td className={td}><Button size="sm" variant="ghost" aria-label="شيل" onClick={() => (old ? set(l.sku, 0) : setLines((ls) => ls.filter((y) => y.sku !== l.sku)))}><Trash2 className="size-4" /></Button></td></tr>); })}</tbody></table></TableWrap>
        <VariantPicker d={d} onAdd={add} addLabel="ضيف الموديل الصح" />
        {diff.length > 0 && <Alert tone={short.length ? 'crit' : 'warn'}>{short.length
          ? <><b>التعديل ده هيخلي الرصيد بالسالب، فمش هيتبعت.</b> {shortText(d, was, now)}. القطع دي خرجت من المخزن بعد الاستلام.</>
          : <>المتسجل {fmt(pcs(was))} قطعة، وبعد التعديل {fmt(pcs(now))} قطعة.</>}</Alert>}
        {diff.length > 0 && !now.length && !short.length && <Alert tone="crit">لازم يفضل صنف واحد على الأقل. لو التوريد كله ما وصلش، اعكس الاستلام من العمليات.</Alert>}
        <Field label="سبب الاعتراض (إجباري)"><NoteBox value={note} onChange={setNote} className="w-full" placeholder="مثلًا: الموديل اللي جه BR2 مش BR1" /></Field>
      </div>
    </Sheet>
  );
}
