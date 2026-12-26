import { uiLocale } from '@/femini/i18n';
import { useMemo, useState, type ReactNode } from 'react';
import { Download, PackageCheck, PackageOpen, PackageX, Printer, Send } from 'lucide-react';
import { useAct, type Derived } from '@/femini/hooks/data';
import { repo, serverEdition } from '@/femini/data';
import { actor } from '@/femini/data/repo';
import { confirmsShopSupply } from '@/femini/access';
import type { Doc } from '@/femini/domain/types';
import { deliveryDiff } from '@/femini/domain/delivery';
import { dmy } from '@/femini/domain/dates';
import { skuLabel } from '@/femini/domain/orders';
import { shopNotes, shopReceipt, supplyState } from '@/femini/domain/shop';
import { fmt } from '@/femini/cn';
import { Alert, Button, Field, NoteBox, Seg } from '@/femini/components/ui';
import { PhotoInput } from '@/femini/components/shared';
import { VariantPicker } from '@/femini/components/VariantPicker';
import { deliveryNoteExcel, downloadDeliveryNote, printDeliveryNote } from '@/femini/components/DeliveryNote';
import { DocDetails } from '@/femini/components/DocDetails';

type Kind = 'full' | 'partial' | 'none';

/**
 * A shop supply (or a shop return): its pieces, the delivery note to print or save, the notes, and while it waits, its
 * answer fixed at the bottom, as the warehouse answers a factory delivery: all of it, what actually arrived (typed in the
 * table itself), or none. A card in the middle on the home page, the panel at the side anywhere else.
 */
export function ShopDetails({ d, doc, onClose, onOpen, link, card }: { d: Derived; doc: Doc; onClose: () => void; onOpen: (no: string) => void; /** a way to the full page */ link?: ReactNode; card?: boolean }) {
  const act = useAct();
  const waits = doc.type === 'SHP' && supplyState(doc) === 'wait'; const mine = serverEdition && doc.by === actor(); const may = confirmsShopSupply(doc.by, actor());
  const sent = useMemo(() => { const m = new Map<string, number>(); for (const l of doc.lines) m.set(l.sku, (m.get(l.sku) ?? 0) + l.qty); return m; }, [doc.lines]);
  const [kind, setKind] = useState<Kind>('full');
  const [came, setCame] = useState(sent);   // starts as what was sent
  const [checked, setChecked] = useState(false); const [note, setNote] = useState(''); const [photo, setPhoto] = useState<File | null>(null); const [busy, setBusy] = useState(false);
  const set = (sku: string, q: number) => { setChecked(false); setCame((m) => new Map(m).set(sku, q)); };
  const editing = waits && may && kind === 'partial';
  const arrived = useMemo(() => (editing ? { sent, came, set } : undefined), [editing, sent, came]);
  const lines = (m: Map<string, number>) => [...m].filter(([, q]) => q > 0).map(([sku, q]) => ({ sku, q }));
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, q) => a + q, 0);
  const diff = deliveryDiff(lines(sent), lines(came)); const total = sum(sent); const got = sum(came); const shop = String(doc.hdr.shop ?? '') || 'المحل';
  const pick = (k: Kind) => { setKind(k); setChecked(false); };
  const ready = checked && !busy && (kind === 'none' ? !!note.trim() : kind === 'full' || (got > 0 && diff.length > 0));
  const save = async () => {
    setBusy(true);
    const r = await act(() => repo.receiveShopSupply({ doc: doc.no, kind, got: kind === 'partial' ? Object.fromEntries(came) : undefined, note, photo }),
      (x) => (x.status === 'none' ? 'اتسجل إنه ما وصلش، والقطع رجعت للجاهز' : x.status === 'partial' ? `اتسلم ${fmt(x.pieces)} قطعة للمحل، والفرق اتفتحله تذكرة` : `اتسلم ${fmt(x.pieces)} قطعة للمحل`));
    setBusy(false); if (r) onClose();
  };
  const footer = !waits ? undefined
    : mine ? <p className="text-sm text-warn">إنت اللي عملت التوريد ده، فلازم حد تاني يرد إنه وصل المحل.</p>
      : !may ? <p className="text-sm text-warn">مستني حد معاه صلاحية «توريد للمحل» يرد إنه وصل.</p>
        : <div className="grid gap-3">
          <div className="grid [&>div]:flex [&_button]:flex-1"><Seg<Kind> label="وصل إيه" value={kind} onChange={pick} options={[['full', 'وصل كله'], ['partial', 'وصل مع تعديل'], ['none', 'ما وصلش']]} /></div>
          {kind === 'none' && <NoteBox value={note} onChange={setNote} placeholder="ليه ما وصلش؟ (إجباري)" className="w-full" />}
          <label className="flex cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-5 shrink-0" checked={checked} disabled={busy} onChange={(e) => setChecked(e.target.checked)} />
            <b>{kind === 'full' ? `راجعت القطع، ووصلت ${shop} فعلًا` : kind === 'partial' ? `عدّيت القطع، وده اللي وصل ${shop} فعلًا` : `اتأكدت إن مفيش حاجة وصلت ${shop}`}</b></label>
          <Button variant="primary" className="h-11 w-full" disabled={!ready} onClick={() => void save()}>
            {kind === 'full' ? <><PackageCheck className="size-4" /> أكّد وصول {fmt(total)} قطعة</> : kind === 'partial' ? <><PackageOpen className="size-4" /> أكّد وصول {fmt(got)} من {fmt(total)} قطعة</> : <><PackageX className="size-4" /> أكّد إنه ما وصلش</>}</Button>
        </div>;
  const past = doc.type === 'SHP' ? shopReceipt(doc) : null;
  const answer = past?.kind === 'partial' ? <Diff d={d} diff={deliveryDiff(lines(sent), past.lines)}>{past.note || 'الناقص رجع للجاهز، والزيادة اتخصمت منه.'}</Diff>
    : !waits || !may || mine ? null : kind === 'none' ? <Alert tone="crit">كل القطع ({fmt(total)}) هترجع للجاهز، والتوريد هيتقفل «ما وصلش».</Alert>
    : <>
      {editing && <section aria-label="الفرق" className="grid gap-3">
        {diff.length ? <Diff d={d} diff={diff}>الناقص هيرجع للجاهز، والزيادة هتتخصم منه، وهتتفتح تذكرة بالفرق.</Diff>
          : <Alert tone="info">اكتب في الجدول اللي وصل فعلًا. لو وصل زي ما اتبعت، اختار «وصل كله».</Alert>}
        <details className="rounded-2xl border border-line bg-surface px-4 py-3"><summary className="cursor-pointer text-sm font-semibold">وصل صنف مش في التوريد؟</summary>
          <div className="pt-3"><VariantPicker narrow d={d} onAdd={(sku, q) => set(sku, (came.get(sku) ?? 0) + q)} addLabel="ضيف اللي وصل" /></div></details>
      </section>}
      <details className="rounded-2xl border border-line bg-surface px-4 py-3"><summary className="cursor-pointer text-sm font-semibold">ملاحظة أو صورة الإذن الموقّع <span className="font-normal text-muted">(اختياري)</span></summary>
        <div className="grid gap-3 pt-3"><Field label="ملاحظة"><NoteBox value={note} onChange={setNote} className="w-full" /></Field><PhotoInput file={photo} onChange={setPhoto} label="صورة الإذن الموقّع" /></div></details>
    </>;
  return <DocDetails d={d} doc={doc} onClose={onClose} onOpen={onOpen} link={link} card={card} arrived={arrived} answer={answer} footer={footer}
    actions={<><NoteFiles d={d} doc={doc} />{doc.type === 'SHP' && <Notes doc={doc} may={mine || may} />}</>} />;
}

/** what arrived different from what was sent, one item to a line */
function Diff({ d, diff, children }: { d: Derived; diff: ReturnType<typeof deliveryDiff>; children: ReactNode }) {
  return <Alert tone="warn"><b>الفرق</b>
    <ul className="my-1.5 grid gap-1">{diff.map((f) => <li key={f.sku} className="flex justify-between gap-3"><span>{skuLabel(d.skuMap, f.sku)}</span><b className="whitespace-nowrap">{f.got > f.sent ? 'زيادة' : 'ناقص'} <span className="num">{fmt(Math.abs(f.got - f.sent))}</span></b></li>)}</ul>
    <span className="block">{children}</span></Alert>;
}

function NoteFiles({ d, doc }: { d: Derived; doc: Doc }) {
  const act = useAct();
  return (
    <section aria-label="إذن التسليم" className="flex flex-wrap items-center gap-2">
      <h3 className="me-1 text-sm font-semibold max-sm:w-full">إذن التسليم</h3>
      <Button size="sm" onClick={() => printDeliveryNote(doc, d.skuMap, d.modelMap)}><Printer className="size-4" /> طباعة</Button>
      <Button size="sm" onClick={() => act(() => downloadDeliveryNote(doc, d.skuMap, 'pdf', d.modelMap), 'تم تجهيز PDF')}><Download className="size-4" /> PDF</Button>
      <Button size="sm" onClick={() => act(() => downloadDeliveryNote(doc, d.skuMap, 'png', d.modelMap), 'تم تجهيز الصورة')}><Download className="size-4" /> صورة</Button>
      <Button size="sm" onClick={() => act(() => deliveryNoteExcel(doc, d.skuMap, d.modelMap).then(() => true), 'تم تجهيز Excel')}><Download className="size-4" /> Excel</Button>
    </section>
  );
}

const time = (at: string) => `${dmy(new Date(at).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }))} ${new Date(at).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' })}`;

/** what whoever sent the supply and whoever receives it write to each other under it */
function Notes({ doc, may }: { doc: Doc; may: boolean }) {
  const act = useAct(); const [text, setText] = useState(''); const notes = shopNotes(doc);
  if (!may && !notes.length) return null;
  const send = async () => { const ok = await act(() => repo.noteShopSupply(doc.no, text).then(() => true), 'اتكتبت الملاحظة'); if (ok) setText(''); };
  return (
    <section aria-label="الملاحظات" className="grid gap-2">
      <h3 className="text-sm font-semibold">الملاحظات {notes.length ? `(${fmt(notes.length)})` : ''}</h3>
      {notes.length > 0 && <ol className="grid gap-1.5 border-s-2 border-line ps-3">{notes.map((n, i) => <li key={i} className="text-sm"><span className="text-xs text-muted">{n.by} · <span className="num">{time(n.at)}</span></span><p className="break-words whitespace-pre-wrap">{n.text}</p></li>)}</ol>}
      {may && <div className="flex items-end gap-2"><NoteBox value={text} onChange={setText} onSend={() => void send()} placeholder="اكتب ملاحظة…" /><Button size="sm" variant="ghost" disabled={!text.trim()} onClick={() => void send()}><Send className="size-4" /> ابعت</Button></div>}
    </section>
  );
}
