import { useMemo, useState } from 'react';
import { MessageSquare, PackageCheck, PackageX, PackageOpen, Plus, Send, Trash2 } from 'lucide-react';
import { useAct, useDerived, type Derived } from '@/femini/hooks/data';
import { repo, serverEdition } from '@/femini/data';
import { can } from '@/femini/data/cpanel/ops';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Field, NoteBox, Pill, Seg, Sheet, TableWrap, th, td } from '@/femini/components/ui';
import { ErrorBox, PhotoInput } from '@/femini/components/shared';
import { Spinner } from '@/femini/components/Spinner';
import { VariantPicker } from '@/femini/components/VariantPicker';
import { cn, fmt } from '@/femini/cn';
import { dmy, timeCairo } from '@/femini/domain/dates';
import { skuLabel } from '@/femini/domain/orders';
import { DELIVERY_AR, DELIVERY_TONE, deliveryLabel, deliveryNumbers, pcs, type DeliveryLine, type DeliveryStatus, type FactoryDelivery } from '@/femini/domain/delivery';
import { actor } from '@/femini/data/repo';

/** who writes a delivery (the factory or the manager: «fdsend») and who confirms it (the warehouse: «receive»), never the same
 * person for one delivery; on one computer, whoever uses it does both */
const canSend = () => !serverEdition || can('fdsend');
const canReceive = () => !serverEdition || can('receive');

const EDGE: Record<DeliveryStatus, string> = { sent: 'border-s-info', full: 'border-s-good', partial: 'border-s-warn', none: 'border-s-crit' };
type Filter = 'all' | DeliveryStatus;

export default function Deliveries() {
  const { d, isLoading, error } = useDerived();
  const [filter, setFilter] = useState<Filter>('all');
  const [newOpen, setNewOpen] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const all = [...(d.snap.deliveries ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  const count = (s: DeliveryStatus) => all.filter((x) => x.status === s).length;
  const shown = filter === 'all' ? all : all.filter((x) => x.status === filter);
  const nos = deliveryNumbers(all);
  return (
    <div className="grid gap-4">
      <PageHead title="توريدات المصنع" sub="المصنع بيكتب اللي بعته، والمخزن بيستلم. اللي اتستلم بس هو اللي بيدخل المخزون.">
        {canSend() && <Button onClick={() => setNewOpen(true)}><Plus className="size-4" /> توريد جديد</Button>}
      </PageHead>
      {!canSend() && canReceive() && <Alert tone="info">التوريد بيكتبه المصنع. إنت بتستلمه بس: «استلمت كله»، أو «استلمت مع تعديل» واكتب التعديل، أو «ما استلمتش».</Alert>}
      <Seg<Filter> label="فلتر التوريدات" value={filter} onChange={setFilter} options={[
        ['all', `الكل (${fmt(all.length)})`], ['sent', `${DELIVERY_AR.sent} (${fmt(count('sent'))})`], ['full', `${DELIVERY_AR.full} (${fmt(count('full'))})`],
        ['partial', `${DELIVERY_AR.partial} (${fmt(count('partial'))})`], ['none', `${DELIVERY_AR.none} (${fmt(count('none'))})`]]} />
      {shown.length ? shown.map((x) => <DeliveryCard key={x.id} d={d} x={x} no={nos.get(x.id)} />)
        : <Card><Empty>{all.length ? 'مفيش توريدات بالحالة دي.' : canSend() ? 'لسه مفيش توريدات. دوس «توريد جديد» واكتب اللي بعته.' : 'لسه المصنع ما بعتش توريدات.'}</Empty></Card>}
      {newOpen && <NewDelivery d={d} onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function DeliveryCard({ d, x, no }: { d: Derived; x: FactoryDelivery; no?: number }) {
  const act = useAct();
  const [recv, setRecv] = useState<null | 'full' | 'partial' | 'none'>(null);
  const [note, setNote] = useState('');
  const got = new Map((x.recv?.lines ?? []).map((l) => [l.sku, l.q]));
  const addNote = async () => { const ok = await act(() => repo.noteDelivery(x.id, note), 'اتكتبت الملاحظة'); if (ok !== undefined) setNote(''); };
  return (
    <section className={cn('fade-up grid gap-3 rounded-2xl border border-s-4 border-line bg-surface p-4 shadow-card', EDGE[x.status])}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="font-mono text-lg">{deliveryLabel(no)}</b>
        <Pill tone={DELIVERY_TONE[x.status]}>{DELIVERY_AR[x.status]}</Pill>
        <span className="text-sm text-muted">{dmy(x.day)} · {timeCairo(x.at)} · بعته {x.by}</span>
        <span className="ms-auto text-sm">بعت <b className="font-mono">{fmt(pcs(x.lines))}</b> قطعة{x.recv ? <> · اتستلم <b className="font-mono">{fmt(pcs(x.recv.lines))}</b></> : null}</span>
      </div>
      {x.note && <p className="rounded-xl bg-lav px-3 py-2 text-sm">{x.note}</p>}
      <TableWrap><table className="text-sm"><thead><tr>
        <th className={th}>الصنف</th><th className={th}>المصنع بعت</th>{x.recv && <th className={th}>المخزن استلم</th>}</tr></thead>
        <tbody>{x.lines.map((l) => { const g = got.get(l.sku) ?? 0; return (
          <tr key={l.sku}><td className={td}>{skuLabel(d.skuMap, l.sku)}</td><td className={td + ' font-mono'}>{fmt(l.q)}</td>
            {x.recv && <td className={cn(td, 'font-mono', g < l.q && 'font-semibold text-crit')}>{fmt(g)}</td>}</tr>); })}</tbody></table></TableWrap>
      {x.recv && <p className="text-xs text-muted">ردّ المخزن: {x.recv.by} · {dmy(x.recv.at.slice(0, 10))} {timeCairo(x.recv.at)}{x.recv.doc ? ` · مستند ${x.recv.doc}` : ''}</p>}
      {x.status === 'sent' && (canReceive() || canSend()) && (
        <div className="flex flex-wrap gap-2">
          {canReceive() && (serverEdition && x.by === actor() ? <span className="text-xs text-muted">إنت اللي بعته، فحد تاني من المخزن هو اللي يأكد استلامه.</span> : <>
            <Button onClick={() => setRecv('full')}><PackageCheck className="size-4" /> استلمت كله</Button>
            <Button variant="ghost" onClick={() => setRecv('partial')}><PackageOpen className="size-4" /> استلمت مع تعديل</Button>
            <Button variant="ghost" onClick={() => setRecv('none')}><PackageX className="size-4" /> ما استلمتش</Button></>)}
          {canSend() && <Button variant="ghost" className="ms-auto" onClick={() => { if (confirm(`تشيل التوريد ${deliveryLabel(no)}؟ ده بس لو اتكتب غلط.`)) void act(() => repo.deleteDelivery(x.id), 'اتشال التوريد'); }}><Trash2 className="size-4" /> شيله</Button>}
        </div>)}
      <div className="grid gap-2">
        <b className="flex items-center gap-1.5 text-sm"><MessageSquare className="size-4" /> الملاحظات {x.notes.length ? `(${fmt(x.notes.length)})` : ''}</b>
        {x.notes.length > 0 && <ol className="grid gap-1.5 border-s-2 border-line ps-3">{x.notes.map((n, i) => (
          <li key={i} className="text-sm"><span className="text-xs text-muted">{n.by} · {dmy(n.at.slice(0, 10))} {timeCairo(n.at)}</span><p className="whitespace-pre-wrap">{n.text}</p></li>))}</ol>}
        {(canSend() || canReceive()) && <div className="flex items-end gap-2">
          <NoteBox value={note} onChange={setNote} onSend={() => void addNote()} placeholder={canSend() && !canReceive() ? 'رد على المخزن…' : 'اكتب ملاحظة…'} />
          <Button size="sm" variant="ghost" disabled={!note.trim()} onClick={() => void addNote()}><Send className="size-4" /> ابعت</Button></div>}
      </div>
      {recv && <ReceiveSheet d={d} x={x} no={no} kind={recv} onKind={setRecv} onClose={() => setRecv(null)} />}
    </section>
  );
}

function ReceiveSheet({ d, x, no, kind, onKind, onClose }: { d: Derived; x: FactoryDelivery; no?: number; kind: 'full' | 'partial' | 'none'; onKind: (k: 'full' | 'partial' | 'none') => void; onClose: () => void }) {
  const act = useAct();
  // «استلمت مع تعديل»: every line counts as sent; only the lines ticked are changed, to what was counted
  const [edit, setEdit] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const got = Object.fromEntries(x.lines.map((l) => [l.sku, edit[l.sku] ?? l.q]));
  const total = kind === 'full' ? pcs(x.lines) : kind === 'none' ? 0 : Object.values(got).reduce((a, b) => a + (b || 0), 0);
  const changed = Object.keys(edit).filter((k) => edit[k] !== x.lines.find((l) => l.sku === k)?.q).length;
  const needNote = kind !== 'full' && !note.trim();
  const save = async () => {
    setBusy(true);
    const r = await act(() => repo.receiveDelivery({ id: x.id, kind, got: kind === 'partial' ? got : undefined, note, photo }),
      (r) => r.status === 'none' ? 'اتسجل إن التوريد ما اتستلمش' : `اتستلم ${fmt(r.pieces)} قطعة ودخلوا المخزن`);
    setBusy(false); if (r) onClose();
  };
  return (
    <Sheet title={`استلام التوريد ${deliveryLabel(no)}`} onClose={onClose} footer={<Button className="w-full" disabled={busy || needNote || (kind === 'partial' && (total === 0 || !changed))} onClick={() => void save()}>{kind === 'none' ? 'أكّد إنه ما اتستلمش' : `أكّد استلام ${fmt(total)} قطعة`}</Button>}>
      <div className="grid gap-4">
        <Seg value={kind} onChange={onKind} label="اتستلم إيه" options={[['full', 'استلمت كله'], ['partial', 'استلمت مع تعديل'], ['none', 'ما استلمتش']]} />
        {kind === 'partial' && <>
          <p className="text-sm text-muted">علّم على الصنف اللي فيه تعديل بس، واكتب اللي استلمته منه. الباقي بيتحسب زي ما المصنع بعته.</p>
          <TableWrap><table className="text-sm"><thead><tr><th className={th} /><th className={th}>الصنف</th><th className={th}>بعت</th><th className={th}>استلمت</th></tr></thead>
            <tbody>{x.lines.map((l) => { const on = l.sku in edit; return (
              <tr key={l.sku} className={on ? 'bg-warn-bg/50' : ''}>
                <td className={td}><input type="checkbox" aria-label={`عدّل ${skuLabel(d.skuMap, l.sku)}`} checked={on} onChange={(e) => setEdit((m) => { const n = { ...m }; if (e.target.checked) n[l.sku] = l.q; else delete n[l.sku]; return n; })} /></td>
                <td className={td}>{skuLabel(d.skuMap, l.sku)}</td><td className={td + ' font-mono'}>{fmt(l.q)}</td>
                <td className={td}>{on ? <input type="number" min={0} max={l.q} value={edit[l.sku]} aria-label="استلمت" className="w-20 text-center"
                  onChange={(e) => setEdit({ ...edit, [l.sku]: Math.max(0, Math.min(l.q, Math.floor(+e.target.value || 0))) })} /> : <span className="font-mono text-muted">{fmt(l.q)}</span>}</td></tr>); })}</tbody></table></TableWrap>
          {!changed && <p className="text-xs text-warn">علّم على صنف واحد على الأقل وغيّر عدده.</p>}
        </>}
        {kind === 'none' ? <Alert tone="crit">مفيش قطع هتدخل المخزن.</Alert>
          : <Alert tone="info">{fmt(total)} قطعة هيدخلوا المخزن «جاهز» النهارده.</Alert>}
        {kind !== 'none' && <PhotoInput file={photo} onChange={setPhoto} label="صورة الورقة الموقّعة (اختياري)" />}
        <Field label={kind === 'full' ? 'ملاحظة (اختياري)' : kind === 'none' ? 'ليه ما اتستلمش؟ (إجباري)' : 'التعديل اللي حصل (إجباري)'}><NoteBox value={note} onChange={setNote} placeholder={kind === 'partial' ? 'مثلًا: الشورت الأحمر جه منه 30 مش 34' : ''} className="w-full" /></Field>
        <p className="text-xs text-muted">ردّك والملاحظة بيوصلوا إشعار لكل اللي ليهم علاقة بالتوريدات.</p>
      </div>
    </Sheet>
  );
}

function NewDelivery({ d, onClose }: { d: Derived; onClose: () => void }) {
  const act = useAct();
  const [lines, setLines] = useState<DeliveryLine[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const total = useMemo(() => pcs(lines), [lines]);
  const add = (sku: string, q: number) => setLines((ls) => ls.some((l) => l.sku === sku) ? ls.map((l) => (l.sku === sku ? { ...l, q: l.q + q } : l)) : [...ls, { sku, q }]);
  const save = async () => {
    setBusy(true);
    const id = await act(() => repo.sendDelivery({ lines, note }), (id) => `اتبعت التوريد ${id}؛ المخزن هيستلمه`);
    setBusy(false); if (id) onClose();
  };
  return (
    <Sheet wide title="توريد جديد من المصنع" onClose={onClose} footer={<Button className="w-full" disabled={busy || !total} onClick={() => void save()}><Send className="size-4" /> ابعت التوريد ({fmt(total)} قطعة)</Button>}>
      <div className="grid gap-4">
        <VariantPicker d={d} onAdd={add} />
        {lines.length ? <TableWrap><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>العدد</th><th className={th} /></tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={l.sku}><td className={td}>{skuLabel(d.skuMap, l.sku)}</td>
              <td className={td}><input type="number" min={1} value={l.q} aria-label="العدد" className="w-20 text-center" onChange={(e) => { const q = Math.max(1, Math.floor(+e.target.value || 1)); setLines((ls) => ls.map((y) => (y.sku === l.sku ? { ...y, q } : y))); }} /></td>
              <td className={td}><Button size="sm" variant="ghost" aria-label="حذف" onClick={() => setLines((ls) => ls.filter((y) => y.sku !== l.sku))}><Trash2 className="size-4" /></Button></td></tr>))}</tbody></table></TableWrap>
          : <Empty>اختار الموديل واللون والمقاس والعدد ودوس إضافة.</Empty>}
        <Field label="ملاحظة (اختياري)"><textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="رقم الإذن، اسم السواق…" /></Field>
      </div>
    </Sheet>
  );
}
