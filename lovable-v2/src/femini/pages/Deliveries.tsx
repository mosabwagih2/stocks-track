import { answersFix, canObject, FixForm, FixHistory, FixPanel } from '@/femini/components/DeliveryFix';
import { searchable } from '@/femini/i18n';
import { useMemo, useRef, useState } from 'react';
import { FilePen, FileSpreadsheet, MessageSquare, PencilLine, Save, Search, PackageCheck, PackageX, PackageOpen, Plus, Send, Trash2 } from 'lucide-react';
import { useAct, useDerived, type Derived } from '@/femini/hooks/data';
import { usePreloadAll } from '@/femini/components/preloadPhotos';
import { repo, serverEdition } from '@/femini/data';
import { can } from '@/femini/data/cpanel/ops';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Field, Kpi, NoteBox, Pill, Seg, Sheet, TableWrap, th, td } from '@/femini/components/ui';
import { ErrorBox, PhotoInput } from '@/femini/components/shared';
import { Spinner } from '@/femini/components/Spinner';
import { VariantPicker } from '@/femini/components/VariantPicker';
import { cn, fmt } from '@/femini/cn';
import { cairoDay, dmy, timeCairo } from '@/femini/domain/dates';
import { modelOfItem, skuLabel } from '@/femini/domain/orders';
import { DELIVERY_AR, DELIVERY_TONE, deliveryDiff, deliveryLabel, deliveryNumbers, deliveryPieceRows, deliveryStats, pcs, type DeliveryLine, type DeliveryStatus, type FactoryDelivery } from '@/femini/domain/delivery';
import { findStock } from '@/femini/domain/stock';
import { actor } from '@/femini/data/repo';
import { deliveriesExcel } from '@/femini/components/deliveriesExcel';
import { DeliveryTemplate } from '@/femini/components/DeliveryTemplate';
import { PeriodPicker } from '@/femini/components/PeriodPicker';
import { PiecesSheet, type PieceCol } from '@/femini/components/ModelPieces';
import { useRangeParam } from '@/femini/hooks/range';

/** who writes a delivery (the factory or the manager: «fdsend») and who confirms it (the warehouse: «receive»), never the same
 * person for one delivery; on one computer, whoever uses it does both */
const canSend = () => !serverEdition || can('fdsend');
const canReceive = () => !serverEdition || can('receive');

const EDGE: Record<DeliveryStatus, string> = { sent: 'border-s-info', full: 'border-s-good', partial: 'border-s-warn', none: 'border-s-crit', draft: 'border-s-line' };
type Filter = 'all' | DeliveryStatus;

type CardKey = 'sent' | 'got' | 'diff';
const PIECE_COLS: PieceCol[] = [{ key: 'sent', label: 'المصنع بعت' }, { key: 'got', label: 'دخل المخزن', tone: 'good' }, { key: 'diff', label: 'الفرق', tone: 'crit', signed: true }];

/**
 * A search narrows the deliveries and, inside them, the pieces: a line is kept when every word is in the delivery's own
 * text (number, sender, note, receiver) or in the line's item (code, model name, colour, size). So «#003» keeps the whole
 * delivery, «بيج 4XL» keeps only beige 4XL. Null: nothing in the delivery matches.
 */
function narrow(d: Derived, x: FactoryDelivery, no: number | undefined, q: string): FactoryDelivery | null {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return x;
  const head = [deliveryLabel(no), String(no ?? ''), x.by, x.note, x.recv?.by ?? ''].join(' ').toLowerCase();
  const item = (sku: string) => [sku, searchable(skuLabel(d.skuMap, sku)), searchable(d.modelMap.get(d.skuMap.get(sku)?.model ?? '')?.name ?? '')].join(' ').toLowerCase();
  const keep = (l: DeliveryLine) => { const t = `${head} ${item(l.sku)}`; return words.every((w) => t.includes(w)); };
  const lines = x.lines.filter(keep); const got = x.recv?.lines.filter(keep) ?? [];
  if (!lines.length && !got.length) return null;
  return { ...x, lines, recv: x.recv ? { ...x.recv, lines: got } : undefined };
}

export default function Deliveries() {
  const { d, isLoading, error } = useDerived(); usePreloadAll(d);
  const [filter, setFilter] = useState<Filter>('all');
  // the new-delivery form: closed, a new one (true), or a draft carried on
  const [newOpen, setNewOpen] = useState<boolean | FactoryDelivery>(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [q, setQ] = useState('');
  const [card, setCard] = useState<CardKey | null>(null);
  const [fixOf, setFixOf] = useState<string | null>(null);
  const { range, setRange, label } = useRangeParam(d?.today);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d || !range) return <Spinner />;
  const every = [...(d.snap.deliveries ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  const nos = deliveryNumbers(every); const fixing = every.find((x) => x.id === fixOf);
  const first = every.reduce((f, x) => (x.day < f ? x.day : f), d.today);
  // the period and the search pick the deliveries; the cards and the state tabs count those, the tab narrows the list
  // the deliveries of the period that the search finds; `pieces` keeps only the lines it finds (the cards count those)
  const found = every.filter((x) => x.day >= range.from && x.day <= range.to).map((x) => [x, narrow(d, x, nos.get(x.id), q)] as const).filter(([, n]) => n);
  const all = found.map(([x]) => x); const pieces = found.map(([, n]) => n!);
  const count = (s: DeliveryStatus) => all.filter((x) => x.status === s).length;
  const shown = filter === 'all' ? all : all.filter((x) => x.status === filter);
  const st = deliveryStats(pieces);
  // each item with the deliveries it comes from (for the difference: only those where it came different)
  const rows = card ? deliveryPieceRows(pieces).filter((r) => r.v[card] !== 0).map((r) => ({ sku: r.sku, v: r.v, refs: r.ids[card].map((id) => deliveryLabel(nos.get(id))).filter(Boolean) })) : [];
  // a delivery number in the sheet: show that delivery alone in the list
  const openRef = (ref: string) => { setCard(null); setFilter('all'); setQ(ref); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const drafts = d.snap.deliveryDrafts ?? [];
  // open objections stay in front whatever the period or the search: the factory's to answer first, then the ones that wait or came back
  const objections = every.filter((x) => x.fix).sort((a, b) => Number(answersFix(b)) - Number(answersFix(a)));
  const toAnswer = objections.filter(answersFix).length;
  return (
    <div className="grid gap-4">
      <PageHead title="توريدات المصنع" sub="المصنع بيكتب اللي بعته، والمخزن بيستلم. اللي اتستلم بس هو اللي بيدخل المخزون.">
        <PeriodPicker value={range} today={d.today} first={first} onChange={setRange} />
        <Button variant="ghost" disabled={!all.length} title="Excel: ورقة للكل وورقة لكل حالة (التوريدات اللي ظاهرة)" onClick={() => void deliveriesExcel(d, all, `${d.today} ${new Date().toTimeString().slice(0, 5)}`)}><FileSpreadsheet className="size-4" /> Excel</Button>
        {canSend() && <Button variant="ghost" title="نزّل تمبليت Excel واملاه، أو ارفعه بعد ما تملاه" onClick={() => setTplOpen(true)}><FileSpreadsheet className="size-4" /> توريد من شيت</Button>}
        {canSend() && <Button onClick={() => setNewOpen(true)}><Plus className="size-4" /> توريد جديد</Button>}
      </PageHead>
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="المصنع بعت" value={fmt(st.sent)} sub={`قطعة في ${fmt(st.n)} توريد${st.waitingN ? ` · ${fmt(st.waiting)} مستنيين الاستلام (${fmt(st.waitingN)} توريد)` : ''}`} onClick={st.sent ? () => setCard('sent') : undefined} />
        <Kpi label="دخل المخزن" value={fmt(st.got)} tone="good" sub={st.answeredSent ? `قطعة · ${Math.round((st.got / st.answeredSent) * 100)}% من اللي اترد عليه (${fmt(st.answeredSent)})` : 'لسه مفيش توريد اتستلم'} onClick={st.got ? () => setCard('got') : undefined} />
        <Kpi label="فرق الاستلام" value={fmt(st.missing)} tone={st.missing ? 'crit' : 'good'} sub={st.missing || st.extra ? `قطعة ناقصة${st.extra ? ` · ${fmt(st.extra)} زيادة` : ''} · في ${fmt(st.diffN)} توريد` : 'كل اللي اترد عليه جه زي ما اتبعت'} onClick={st.missing || st.extra ? () => setCard('diff') : undefined} />
      </div>
      {canSend() && drafts.length > 0 && <Card title={`مسودات (${fmt(drafts.length)})`} hint="توريدات اتكتبت ولسه ما اتبعتتش. بتظهر لكل اللي بيبعتوا توريدات؛ كمّل من مكان ما وقفت أو امسحها.">
        <ul className="grid gap-2">{drafts.map((x) => <DraftRow key={x.id} d={d} x={x} onOpen={() => setNewOpen(x)} />)}</ul>
      </Card>}
      {objections.length > 0 && <Card title={toAnswer ? `اعتراضات مستنية موافقتك (${fmt(toAnswer)})` : `اعتراضات المخزن (${fmt(objections.length)})`} hint="المخزن استلم التوريد ولقى فيه غلط. المخزون بيتعدّل لما المصنع يوافق.">
        <ul className="grid gap-3">{objections.map((x) => <li key={x.id} className="grid gap-2"><span className="flex flex-wrap items-center gap-2 text-sm"><b className="font-mono">{deliveryLabel(nos.get(x.id))}</b><span className="text-muted">{dmy(x.day)} · بعته {x.by}</span></span><FixPanel d={d} x={x} onAgain={() => setFixOf(x.id)} /></li>)}</ul>
      </Card>}
      {fixing && <FixForm d={d} x={fixing} no={nos.get(fixing.id)} onClose={() => setFixOf(null)} />}
      {!canSend() && canReceive() && <Alert tone="info">التوريد بيكتبه المصنع. إنت بتستلمه بس: «استلمت كله»، أو «استلمت مع تعديل» واكتب التعديل، أو «ما استلمتش».</Alert>}
      <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
        <Search className="size-4 text-muted" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بموديل، لون، مقاس، رقم التوريد أو ملاحظة… (مثلًا: SH1 احمر)" aria-label="ابحث في التوريدات" className="w-full border-0 bg-transparent p-0 outline-none focus:ring-0" />
      </label>
      <Seg<Filter> label="فلتر التوريدات" value={filter} onChange={setFilter} options={[
        ['all', `الكل (${fmt(all.length)})`], ['sent', `${DELIVERY_AR.sent} (${fmt(count('sent'))})`], ['full', `${DELIVERY_AR.full} (${fmt(count('full'))})`],
        ['partial', `${DELIVERY_AR.partial} (${fmt(count('partial'))})`], ['none', `${DELIVERY_AR.none} (${fmt(count('none'))})`]]} />
      {shown.length ? shown.map((x) => <DeliveryCard key={x.id} d={d} x={x} no={nos.get(x.id)} onObject={() => setFixOf(x.id)} />)
        : <Card><Empty>{every.length ? (q.trim() ? 'مفيش توريدات بالبحث ده في الفترة دي.' : all.length ? 'مفيش توريدات بالحالة دي.' : `مفيش توريدات في ${label}.`) : canSend() ? 'لسه مفيش توريدات. دوس «توريد جديد» واكتب اللي بعته.' : 'لسه المصنع ما بعتش توريدات.'}</Empty></Card>}
      {tplOpen && <DeliveryTemplate d={d} onClose={() => setTplOpen(false)} />}
      {newOpen && <NewDelivery key={newOpen === true ? 'new' : newOpen.id} d={d} draft={newOpen === true ? null : newOpen} onClose={() => setNewOpen(false)} />}
      {card && <PiecesSheet d={d} title={card === 'sent' ? 'المصنع بعت' : card === 'got' ? 'دخل المخزن' : 'فرق الاستلام'}
        sub={`${label} · ${fmt(st.n)} توريد${q.trim() ? ` · بحث «${q.trim()}»` : ''}. الفرق = اللي اتستلم − اللي اتبعت، على التوريدات اللي اترد عليها بس.`}
        rows={rows} cols={PIECE_COLS} sortBy={card} refs={{ label: card === 'diff' ? 'التوريدات اللي فيها فرق' : 'أرقام التوريد', onRef: openRef }} onClose={() => setCard(null)} />}
    </div>
  );
}

function DeliveryCard({ d, x, no, onObject }: { d: Derived; x: FactoryDelivery; no?: number; onObject: () => void }) {
  const act = useAct();
  const [recv, setRecv] = useState<null | 'full' | 'partial' | 'none'>(null);
  const [note, setNote] = useState('');
  const got = new Map((x.recv?.lines ?? []).map((l) => [l.sku, l.q]));
  const addNote = async () => { const ok = await act(() => repo.noteDelivery(x.id, note), 'اتكتبت الملاحظة'); if (ok !== undefined) setNote(''); };
  return (
    <section className={cn('fade-up grid gap-3 rounded-2xl border border-s-4 border-line bg-surface p-4 shadow-card', EDGE[x.status])}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="font-mono text-lg">{deliveryLabel(no)}</b>
        <Pill tone={DELIVERY_TONE[x.status]}>{DELIVERY_AR[x.status]}</Pill>{x.fix && <Pill tone={x.fix.state === 'pending' ? 'warn' : 'crit'}>{x.fix.state === 'pending' ? 'عليه اعتراض' : 'الاعتراض اترفض'}</Pill>}
        <span className="text-sm text-muted">{dmy(x.day)} · {timeCairo(x.at)} · بعته {x.by}</span>
        <span className="ms-auto text-sm">بعت <b className="font-mono">{fmt(pcs(x.lines))}</b> قطعة{x.recv ? <> · اتستلم <b className="font-mono">{fmt(pcs(x.recv.lines))}</b></> : null}</span>
      </div>
      {x.note && <p className="rounded-xl bg-lav px-3 py-2 text-sm">{x.note}</p>}
      <TableWrap><table className="text-sm"><thead><tr>
        <th className={th}>الصنف</th><th className={th}>المصنع بعت</th>{x.recv && <><th className={th}>المخزن استلم</th><th className={th}>الفرق</th></>}</tr></thead>
        <tbody>{[...x.lines.map((l) => l.sku), ...(x.recv?.lines ?? []).map((l) => l.sku).filter((s) => !x.lines.some((l) => l.sku === s))].map((sku) => {
          const sent = x.lines.find((l) => l.sku === sku)?.q ?? 0; const g = got.get(sku) ?? 0; const diff = g - sent; return (
          <tr key={sku}><td className={td}>{skuLabel(d.skuMap, sku)}{!sent && <span className="ms-1.5 text-xs text-warn">(ما اتبعتش)</span>}</td><td className={td + ' font-mono'}>{fmt(sent)}</td>
            {x.recv && <><td className={cn(td, 'font-mono', diff !== 0 && 'font-semibold')}>{fmt(g)}</td><td className={cn(td, 'font-mono', diff < 0 ? 'text-crit' : diff > 0 ? 'text-warn' : 'text-muted')}>{diff ? (diff > 0 ? `+${fmt(diff)}` : fmt(diff)) : '·'}</td></>}</tr>); })}</tbody></table></TableWrap>
      {x.recv && <p className="text-xs text-muted">ردّ المخزن: {x.recv.by} · {dmy(cairoDay(x.recv.at))} {timeCairo(x.recv.at)}{x.recv.doc ? ` · مستند ${x.recv.doc}` : ''}</p>}
      <FixHistory d={d} x={x} />
      {canObject(x) && <div><Button size="sm" variant="ghost" title="لقيت غلط بعد الاستلام؟ اكتب اللي وصل فعلًا والمصنع يوافق" onClick={onObject}><PencilLine className="size-4" /> اعترض على التوريد</Button></div>}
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
          <li key={i} className="text-sm"><span className="text-xs text-muted">{n.by} · {dmy(cairoDay(n.at))} {timeCairo(n.at)}</span><p className="whitespace-pre-wrap">{n.text}</p></li>))}</ol>}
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
  // «استلمت مع تعديل»: what actually came, written like a delivery (it starts as what was sent): change a count, take a line
  // out, or add what came instead (another colour, another model); the difference is worked out and becomes a ticket
  const [came, setCame] = useState<DeliveryLine[]>(() => x.lines.map((l) => ({ ...l })));
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const diff = deliveryDiff(x.lines, came.filter((l) => l.q > 0));
  const total = kind === 'full' ? pcs(x.lines) : kind === 'none' ? 0 : pcs(came);
  const needNote = kind === 'none' && !note.trim();
  const add = (sku: string, q: number) => setCame((ls) => ls.some((l) => l.sku === sku) ? ls.map((l) => (l.sku === sku ? { ...l, q: l.q + q } : l)) : [...ls, { sku, q }]);
  const save = async () => {
    setBusy(true);
    const got = Object.fromEntries(came.filter((l) => l.q > 0).map((l) => [l.sku, l.q]));
    const r = await act(() => repo.receiveDelivery({ id: x.id, kind, got: kind === 'partial' ? got : undefined, note, photo }),
      (r) => r.status === 'none' ? 'اتسجل إن التوريد ما اتستلمش' : r.status === 'partial' ? `اتستلم ${fmt(r.pieces)} قطعة، والفرق اتفتحله تذكرة` : `اتستلم ${fmt(r.pieces)} قطعة ودخلوا المخزن`);
    setBusy(false); if (r) onClose();
  };
  return (
    <Sheet wide title={`استلام التوريد ${deliveryLabel(no)}`} onClose={onClose} footer={<Button className="w-full" disabled={busy || needNote || (kind === 'partial' && (total === 0 || !diff.length))} onClick={() => void save()}>{kind === 'none' ? 'أكّد إنه ما اتستلمش' : `أكّد استلام ${fmt(total)} قطعة`}</Button>}>
      <div className="grid gap-4">
        <Seg value={kind} onChange={onKind} label="اتستلم إيه" options={[['full', 'استلمت كله'], ['partial', 'استلمت مع تعديل'], ['none', 'ما استلمتش']]} />
        {kind === 'partial' && <>
          <p className="text-sm text-muted">اكتب اللي استلمته فعلًا: غيّر العدد، شيل اللي ما جاش، وضيف اللي جه بداله (لون أو موديل غلط). الفرق بيتحسب لوحده وبيتفتحله تذكرة.</p>
          <TableWrap><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>بعت</th><th className={th}>استلمت</th><th className={th} /></tr></thead>
            <tbody>{came.map((l) => { const sent = x.lines.find((s) => s.sku === l.sku)?.q ?? 0; return (
              <tr key={l.sku} className={l.q !== sent ? 'bg-warn-bg/50' : ''}>
                <td className={td}>{skuLabel(d.skuMap, l.sku)}{!sent && <span className="ms-1.5 text-xs text-warn">(ما اتبعتش)</span>}</td><td className={td + ' font-mono'}>{fmt(sent)}</td>
                <td className={td}><input type="number" min={0} value={l.q} aria-label="استلمت" className="w-20 text-center" onChange={(e) => { const q = Math.max(0, Math.floor(+e.target.value || 0)); setCame((ls) => ls.map((y) => (y.sku === l.sku ? { ...y, q } : y))); }} /></td>
                <td className={td}><Button size="sm" variant="ghost" aria-label="شيل" onClick={() => setCame((ls) => (sent ? ls.map((y) => (y.sku === l.sku ? { ...y, q: 0 } : y)) : ls.filter((y) => y.sku !== l.sku)))}><Trash2 className="size-4" /></Button></td></tr>); })}</tbody></table></TableWrap>
          <VariantPicker d={d} onAdd={add} addLabel="ضيف اللي جه" />
          {diff.length > 0 ? <Alert tone="warn"><b>الفرق:</b> {diff.map((f) => `${skuLabel(d.skuMap, f.sku)} ${f.got - f.sent > 0 ? '+' : ''}${f.got - f.sent}`).join('، ')}</Alert>
            : <p className="text-xs text-warn">اللي كتبته زي اللي اتبعت بالظبط؛ لو كده اختار «استلمت كله».</p>}
        </>}
        {kind === 'none' ? <Alert tone="crit">مفيش قطع هتدخل المخزن.</Alert>
          : <Alert tone="info">{fmt(total)} قطعة هيدخلوا المخزن «جاهز» النهارده.</Alert>}
        {kind !== 'none' && <PhotoInput file={photo} onChange={setPhoto} label="صورة الورقة الموقّعة (اختياري)" />}
        <Field label={kind === 'none' ? 'ليه ما اتستلمش؟ (إجباري)' : 'ملاحظة (اختياري)'}><NoteBox value={note} onChange={setNote} className="w-full" /></Field>
        <p className="text-xs text-muted">الرد والفرق بيوصلوا إشعار (والتليجرام) لكل اللي ليهم علاقة بالتوريدات.</p>
      </div>
    </Sheet>
  );
}

/** one saved draft: what is in it, who saved it last and when; carry on or delete */
function DraftRow({ d, x, onOpen }: { d: Derived; x: FactoryDelivery; onOpen: () => void }) {
  const act = useAct();
  const models = [...new Set(x.lines.map((l) => modelOfItem(d.skuMap, l.sku)))];
  const del = () => { if (confirm(`تمسح المسودة دي (${fmt(pcs(x.lines))} قطعة)؟`)) void act(() => repo.deleteDelivery(x.id), 'اتمسحت المسودة'); };
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-line bg-lav/50 px-3 py-2.5">
      <FilePen className="size-4 text-muted" />
      <span className="grid gap-0.5"><b className="text-sm">{fmt(pcs(x.lines))} قطعة · {fmt(x.lines.length)} صنف <span className="font-mono font-normal text-muted">({models.slice(0, 4).join('، ')}{models.length > 4 ? '…' : ''})</span></b>
        <span className="text-xs text-muted">آخر حفظ {dmy(cairoDay(x.at))} · {timeCairo(x.at)} · {x.by}{x.note ? ` · ${x.note}` : ''}</span></span>
      <span className="ms-auto flex gap-2">
        <Button size="sm" variant="primary" onClick={onOpen}><FilePen className="size-4" /> كمّل</Button>
        <Button size="sm" variant="ghost" aria-label="امسح المسودة" onClick={del}><Trash2 className="size-4" /></Button>
      </span>
    </li>
  );
}

/**
 * The factory writes what it sent. The newest line is on top; a number can be cleared and typed again (an empty one is
 * not sent). What is written can be saved as a draft that anyone who sends deliveries can carry on. The search over the lines
 * only shows less of them, to see what is already written: the totals, the draft and what is sent are always all of them.
 */
export function NewDelivery({ d, draft, onClose }: { d: Derived; draft: FactoryDelivery | null; onClose: () => void }) {
  const act = useAct();
  // a quantity while it is typed: '' is a cleared box
  const [lines, setLines] = useState<{ sku: string; q: number | '' }[]>(() => (draft ? draft.lines.map((l) => ({ ...l })) : []));
  const [note, setNote] = useState(draft?.note ?? '');
  // the draft's name is fixed when the form opens: every save of this form updates the same draft
  const [draftId] = useState(() => draft?.id ?? `FD-${d.today}-d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  const [stored, setStoredState] = useState(!!draft); const storedRef = useRef(!!draft);
  const setStored = (v: boolean) => { storedRef.current = v; setStoredState(v); };
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const [saved, setSaved] = useState(() => JSON.stringify([draft?.lines ?? [], draft?.note ?? '']));
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  // matched against the whole catalog, not the lines alone: «XL» is that size even when only 2XL is written, so it says «not written»
  const hits = useMemo(() => {
    if (!q.trim()) return null;
    const gone = lines.filter((l) => !d.skuMap.has(l.sku)).map((l) => ({ id: l.sku, model: '', color: '', size: '', minAlert: 0 }));
    return new Set(findStock([...d.snap.skus, ...gone], q, (m) => d.modelMap.get(m)?.name ?? '').map((k) => k.id));
  }, [d, q, lines]);
  const shown = hits ? lines.filter((l) => hits.has(l.sku)) : lines;
  const filled = lines.filter((l): l is DeliveryLine => typeof l.q === 'number' && l.q > 0);
  const empty = lines.length - filled.length;
  const total = pcs(filled);
  const dirty = JSON.stringify([filled, note]) !== saved;
  // an item added again goes back on top with the pieces added; the search is emptied so the line just added is always seen
  const add = (sku: string, n: number) => { setQ(''); setLines((ls) => { const was = ls.find((l) => l.sku === sku); return [{ sku, q: (typeof was?.q === 'number' ? was.q : 0) + n }, ...ls.filter((l) => l.sku !== sku)]; }); };
  const send = async () => {
    setBusy(true);
    await saving.current;
    const id = await act(() => repo.sendDelivery({ lines: filled, note, draft: storedRef.current ? draftId : undefined }), (id) => `اتبعت التوريد ${id}؛ المخزن هيستلمه`);
    setBusy(false); if (id) onClose();
  };
  // saves run one after the other (a second click waits for the first), always on the same draft
  const keep = () => {
    const snap = JSON.stringify([filled, note]); const body = { id: draftId, lines: filled, note };
    const run = saving.current.then(async () => {
      setBusy(true);
      const id = await act(() => repo.saveDeliveryDraft(body), 'اتحفظت المسودة؛ تقدر تكمّلها من «مسودات»');
      setBusy(false); if (id) { setStored(true); setSaved(snap); }
      return id;
    });
    saving.current = run; return run;
  };
  // closing keeps what was written as a draft, without asking
  const close = async () => {
    await saving.current;
    if (dirty && filled.length && !(await keep())) return;   // not saved: the form stays open with its lines
    onClose();
  };
  return (
    <Sheet wide title={draft ? 'تكملة مسودة توريد' : 'توريد جديد من المصنع'} onClose={() => void close()} footer={<div className="grid gap-2">
      {empty > 0 && <p className="text-center text-xs text-warn">فيه {fmt(empty)} صنف من غير عدد؛ اكتب العدد أو امسحه.</p>}
      <div className="flex gap-2">
        <Button className="flex-1" variant="primary" disabled={busy || !total || empty > 0} onClick={() => void send()}><Send className="size-4" /> ابعت التوريد ({fmt(total)} قطعة)</Button>
        <Button disabled={busy || !filled.length || !dirty} onClick={() => void keep()}><Save className="size-4" /> {stored ? 'احفظ المسودة' : 'احفظ كمسودة'}</Button>
      </div></div>}>
      <div className="grid gap-4">
        {draft && <Alert tone="info">مسودة آخر حفظ لها {timeCairo(draft.at)} · {draft.by}. لما تبعتها بتاخد رقم وتتسجل باسمك النهارده.</Alert>}
        <VariantPicker d={d} onAdd={add} emptyQty />
        {lines.length > 0 && <div className="grid gap-1.5">
          <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 focus-within:border-accent">
            <Search className="size-4 shrink-0 text-muted" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث في اللي ضفته: موديل، لون، مقاس… (مثلًا: 1328 موف)" aria-label="ابحث في الأصناف اللي ضفتها" className="w-full border-0 bg-transparent p-0 shadow-none outline-none focus:shadow-none focus:ring-0"
              onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} />
          </label>
          {hits && shown.length > 0 && <p role="status" className="px-1 text-xs text-muted">ظاهر <b className="num text-ink">{fmt(shown.length)}</b> من {fmt(lines.length)} صنف · <b className="num text-ink">{fmt(shown.reduce((a, l) => a + (l.q || 0), 0))}</b> قطعة</p>}
        </div>}
        {lines.length ? !shown.length ? <p role="status" className="rounded-xl border border-line bg-surface px-3 py-6 text-center text-sm text-muted">«{q.trim()}» مش موجود في اللي ضفته.</p>
          : <TableWrap><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>العدد</th><th className={th} /></tr></thead>
          <tbody>{shown.map((l) => (
            <tr key={l.sku} className={l === lines[0] ? 'bg-accent-soft/40' : ''}><td className={td}>{skuLabel(d.skuMap, l.sku)}</td>
              <td className={td}><input type="number" min={1} inputMode="numeric" value={l.q} placeholder="العدد" aria-label="العدد" className={cn('w-20 text-center', l.q === '' && 'border-warn')}
                onChange={(e) => { const v = e.target.value.trim(); const q: number | '' = v === '' ? '' : Math.max(0, Math.floor(+v || 0)) || ''; setLines((ls) => ls.map((y) => (y.sku === l.sku ? { ...y, q } : y))); }} /></td>
              <td className={td}><Button size="sm" variant="ghost" aria-label="حذف" onClick={() => setLines((ls) => ls.filter((y) => y.sku !== l.sku))}><Trash2 className="size-4" /></Button></td></tr>))}</tbody></table></TableWrap>
          : <Empty>اختار الموديل واللون والمقاس واكتب العدد ودوس إضافة.</Empty>}
        <Field label="ملاحظة (اختياري)"><textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="رقم الإذن، اسم السواق…" /></Field>
      </div>
    </Sheet>
  );
}
