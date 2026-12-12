import { useState, type ReactNode } from 'react';
import { DateField } from '@/femini/components/DateField';
import { dmy } from '@/femini/domain/dates';
import { DateFilter } from '@/femini/components/PeriodPicker';
import type { Range } from '@/femini/domain/range';
import { Download } from 'lucide-react';
import { downloadBlob } from '@/femini/data/backup';
import { useNavigate } from '@/femini/router';
import { useAct, useDerived } from '@/femini/hooks/data';
import { PageHead } from '@/femini/components/PageHead';
import Ledger from '@/femini/pages/Ledger';
import { serverEdition } from '@/femini/data';
import { useSearchParams } from '@/femini/router';
import { Alert, Button, Card, Empty, Field, Kpi, Pill, Sheet, TableWrap, Tabs, th, td } from '@/femini/components/ui';
import { ErrorBox, Photo } from '@/femini/components/shared';
import { OrderSheet } from '@/femini/components/OrderSheets';
import { Spinner } from '@/femini/components/Spinner';
import { CHANNELS, channelName, TYPE_AR } from '@/femini/domain/constants';
import { isManager, repo } from '@/femini/data';
import { dayClosed } from '@/femini/domain/reports';
import { fmt } from '@/femini/cn';
import type { Derived } from '@/femini/hooks/data';
import type { Doc, OriginalFile, Pickup } from '@/femini/domain/types';
import { skuLabel } from '@/femini/domain/orders';

function PickupSheet({ d, p, onClose }: { d: Derived; p: Pickup; onClose: () => void }) {
  const act = useAct(); const nav = useNavigate(); const admin = isManager();
  const [label, setLabel] = useState(p.label); const [date, setDate] = useState(p.date); const [channel, setChannel] = useState(p.channel); const [del, setDel] = useState(false);
  const os = d.snap.orders.filter((o) => o.pickupId === p.id); const shipped = os.filter((o) => o.status === 'shipped').length;
  return (
    <Sheet title={p.label} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3"><Kpi label="أوردرات" value={os.length} sub={`${fmt(os.reduce((a, o) => a + o.lines.length, 0))} قطعة`} /><Kpi label="مشحون" value={shipped} tone={shipped ? 'good' : undefined} /></div>
      <p className="text-[13px] text-muted">الملف الأصلي: <b>{p.source || '—'}</b></p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="اسم البيك أب" className="col-span-2"><input value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <Field label="التاريخ (اليوم اللي اتطلب فيه)"><DateField value={date} max={d.today} onChange={setDate} /></Field>
        <Field label="القناة"><select value={channel} onChange={(e) => setChannel(e.target.value)}>{CHANNELS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      </div>
      {admin && (dayClosed(d.snap, p.date) || dayClosed(d.snap, date)) && <p className="-mt-2 text-xs text-muted">اليوم مقفول، بس كمدير تقدر تصحّح تاريخ البيك أب. البيك أب ما بيحرّكش مخزون، فالسجل ما بيتأثرش.</p>}
      <div className="flex gap-2"><Button variant="primary" disabled={!label.trim()} onClick={async () => { const r = await act(() => repo.pickupUpdate({ id: p.id, label, date, channel, force: admin }).then(() => true), 'تم حفظ التعديل'); if (r) onClose(); }}>حفظ التعديل</Button><Button onClick={() => { onClose(); nav(`/orders?pk=${p.id}`); }}>عرض أوردراته</Button></div>
      <div className="rounded-xl border border-line p-3"><h3 className="mb-1 font-display font-semibold">أرشفة البيك أب</h3>
        {shipped ? <Alert tone="warn">لا يمكن الأرشفة لأن فيه {shipped} أوردر مشحون (خُصم رصيده). يبقى البيك أب محفوظًا لحماية سجل الشحن.</Alert>
          : del ? <Alert tone="crit">سيتم أرشفة {os.length} أوردر من «{p.label}» ولن تُحتسب طلبًا. لا يتأثر المخزون لأن البيك أب لا يخصم. هل أنت متأكد؟<div className="mt-2 flex gap-2"><Button variant="danger" size="sm" onClick={async () => { const r = await act(() => repo.pickupDelete(p.id), (n) => `تمت أرشفة ${p.label} (${n} أوردر)`); if (r !== undefined) onClose(); }}>نعم، أرشف</Button><Button size="sm" onClick={() => setDel(false)}>لا</Button></div></Alert>
          : <Button variant="danger" size="sm" onClick={() => setDel(true)}>أرشفة البيك أب</Button>}
      </div>
    </Sheet>
  );
}

function ShipmentSheet({ d, doc, onClose }: { d: Derived; doc: Doc; onClose: () => void }) {
  const act = useAct(); const [emp, setEmp] = useState(String(doc.hdr.employee ?? doc.by)); const admin = isManager();
  const refs = d.snap.orders.filter((o) => o.shipDoc === doc.no); const done = doc.status === 'done';
  // pieces of the sheet from the ledger (older sheets did not store the count)
  const pieces = d.snap.moves.filter((m) => m.doc === doc.no).reduce((a, m) => a + m.qty, 0);
  const orders = Number(doc.hdr.orders ?? (Array.isArray(doc.hdr.refs) ? (doc.hdr.refs as unknown[]).length : refs.length));
  const [newDate, setNewDate] = useState(() => { const days = [...new Set(refs.filter((o) => o.status === 'shipped').map((o) => d.snap.pickups.find((p) => p.id === o.pickupId)?.date ?? ''))].filter(Boolean); return days.length === 1 ? days[0] : doc.date; }); const closed = dayClosed(d.snap, newDate);
  // orders this sheet still carries out (a customer return stays on the order and moves with it)
  const movable = refs.filter((o) => o.status === 'shipped').length;
  const pkDays = [...new Set(refs.filter((o) => o.status === 'shipped').map((o) => d.snap.pickups.find((p) => p.id === o.pickupId)?.date ?? ''))].filter(Boolean);
  const redate = admin && movable > 0 && <div className="grid gap-2 rounded-xl border border-line bg-surface p-3">
            <h3 className="text-sm font-semibold">تصحيح تاريخ الورقة <span className="text-xs font-normal text-muted">(للمدير)</span></h3>
            <p className="text-xs text-muted">الورقة المؤكدة ما بتتعدلش في السجل. النقل بيعكسها على يومها، ويسجّل أوردراتها ({movable}) تاني على اليوم الصحيح في حفظة واحدة، باسم نفس الموظف. المرتجعات بتفضل زي ما هي.{pkDays.length === 1 && pkDays[0] !== doc.date ? ` يوم البيك أب بتاعها: ${pkDays[0]}.` : ''}</p>
            <div className="flex flex-wrap items-end gap-2">
              <Field label="اليوم الصحيح"><DateField value={newDate} max={d.today} onChange={setNewDate} /></Field>
              {closed && newDate !== doc.date && <Button size="sm" onClick={() => act(() => repo.reopenDay(newDate), `اتفتح يوم ${dmy(newDate)}`)}>افتح يوم {dmy(newDate)}</Button>}
              <Button variant="primary" disabled={newDate === doc.date || closed || !movable} onClick={async () => { const r = await act(() => repo.redateShipment(doc.no, newDate), (x) => `اتنقلت الورقة: ${x.doc} على ${newDate} (${x.orders} أوردر)`); if (r) onClose(); }}>نقل الورقة لليوم ده</Button>
            </div>
            {closed && newDate !== doc.date && <p className="text-xs text-warn">يوم {dmy(newDate)} مقفول؛ افتحه الأول (بيفتح الأيام اللي بعده لحد النهارده، وبتتقفل تاني بكره لوحدها).</p>}
          </div>;
  return (
    <Sheet title={`ملف شحن ${doc.no}`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3"><Kpi label="أوردرات" value={orders} sub={`${fmt(pieces)} قطعة`} /><Kpi label="الحالة" value={<span className="font-sans text-lg">{done ? 'مؤكد' : 'معكوس'}</span>} /></div>
      <p className="text-[13px] text-muted">{dmy(doc.date)} · الملف الأصلي: <b>{String(doc.hdr.source ?? '—')}</b></p>
      {done ? (
        <>
          <Field label="اسم الموظف"><input value={emp} onChange={(e) => setEmp(e.target.value)} /></Field>
          <div><Button variant="primary" disabled={!emp.trim() || emp.trim() === String(doc.hdr.employee ?? doc.by)} onClick={async () => { const r = await act(() => repo.renameShipmentEmployee(doc.no, emp), 'تم تحديث اسم الموظف'); if (r !== undefined) onClose(); }}>حفظ اسم الموظف</Button>
            <p className="mt-1 text-xs text-muted">يحدّث الأوردرات وإحصائيات الموظفين. تبقى حركات المخزون القديمة كما هي في السجل.</p></div>

          {redate}
        </>
      ) : <><Alert>تم عكس هذا الملف.{movable ? ` لسه عليه ${movable} أوردر (ليهم مرتجع).` : ''}</Alert>{redate}</>}
    </Sheet>
  );
}

type FileTab = 'pk' | 'sc' | 'st' | 'rt' | 'ph' | 'hd' | 'cx' | 'lg';

/** the original file of a pickup / scan sheet, kept on the server: downloads from any device */
function useDownload() {
  const act = useAct();
  return (f: OriginalFile) => act(async () => {
    const url = await repo.photoUrl(f.path);
    if (!url) throw new Error('الملف ده مش محفوظ (اترفع قبل ما النظام يحفظ الملفات الأصلية).');
    const r = await fetch(url.replace(/[?&]thumb=1$/, ''), { credentials: 'same-origin' });
    if (!r.ok) throw new Error('مقدرتش أنزّل الملف من السيرفر؛ جرّب تاني.');
    downloadBlob(await r.blob(), f.name); return true;
  }, 'تم تجهيز الملف للتنزيل');
}
const fileOf = (d: Derived, owner: string, kind: string) => d.snap.files.filter((f) => f.owner === owner && f.kind === kind).at(-1);

/** a confirmed document with its signed photo */
function DocSheet({ d, doc, onClose }: { d: Derived; doc: Doc; onClose: () => void }) {
  const pieces = doc.lines.reduce((a, l) => a + l.qty, 0);
  const hdr = doc.hdr as Record<string, unknown>; const delivered = hdr.delivered as { by?: string; date?: string; receiver?: string } | true | undefined;
  return (
    <Sheet title={`${doc.no} · ${TYPE_AR[doc.type] ?? doc.type}`} onClose={onClose} wide>
      <div className="flex flex-wrap items-center gap-2">{doc.status === 'done' ? <Pill tone="good">مؤكد</Pill> : <Pill>معكوس</Pill>}<span className="text-muted">{dmy(doc.date)} · {doc.by}</span></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Kpi label="القطع" value={fmt(pieces)} />
        <Kpi label="الأصناف" value={doc.lines.length} />
        {hdr.shop ? <Kpi label="المحل" value={<span className="font-sans text-lg">{String(hdr.shop)}</span>} /> : hdr.ref ? <Kpi label="المرجع" value={<span className="text-lg">{String(hdr.ref)}</span>} /> : null}
      </div>
      {delivered && typeof delivered === 'object' && <Alert tone="good">اتسلّم{delivered.receiver ? ` لـ ${delivered.receiver}` : ''}{delivered.date ? ` يوم ${delivered.date}` : ''}{delivered.by ? ` · سجّله ${delivered.by}` : ''}</Alert>}
      <Photo path={doc.attachment} zoom className="max-h-[70vh] w-full rounded-xl border border-line object-contain" />
      {doc.lines.length > 0 && <TableWrap><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>الكمية</th></tr></thead>
        <tbody>{doc.lines.map((l) => <tr key={l.sku}><td className={td}>{skuLabel(d.skuMap, l.sku)}</td><td className={td + ' font-mono'}>{fmt(l.qty)}</td></tr>)}</tbody></table></TableWrap>}
    </Sheet>
  );
}

/** a card that opens its details wherever it is clicked (the photo too) */
function OpenCard({ label, onOpen, children }: { label: string; onOpen: () => void; children: ReactNode }) {
  return <div role="button" tabIndex={0} aria-label={label} onClick={onOpen} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen())} className="cursor-pointer rounded-2xl outline-none transition hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-accent"><Card className="h-full hover:border-accent">{children}</Card></div>;
}

/** phone: a file as a card (name, date, numbers, the buttons always in view); the tables below are for wider screens */
function FileCard({ title, sub, meta, actions }: { title: ReactNode; sub?: ReactNode; meta: ReactNode; actions: ReactNode }) {
  return <li className="rounded-xl border border-line bg-surface p-3"><div className="flex items-start justify-between gap-2"><b>{title}</b><span className="flex shrink-0 gap-1.5">{actions}</span></div>{sub && <div className="mt-1 break-all text-xs text-muted" dir="auto">{sub}</div>}<div className="num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">{meta}</div></li>;
}

export default function Files() {
  const { d, isLoading, error } = useDerived(); const download = useDownload();
  const [range, setRange] = useState<Range | null>(null); const [sp, setSp] = useSearchParams(); const tab: FileTab = serverEdition && sp.get('tab') === 'lg' ? 'lg' : ((sp.get('tab') as FileTab | null) ?? 'pk'); const setTab = (t: FileTab) => { const p = new URLSearchParams(sp); if (t === 'pk') p.delete('tab'); else p.set('tab', t); setSp(p, { replace: true }); }; const [doc, setDoc] = useState<Doc | null>(null); const [pk, setPk] = useState<Pickup | null>(null); const [sc, setSc] = useState<Doc | null>(null); const [ord, setOrd] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const inR = (day: string) => !range || (day >= range.from && day <= range.to);   // the date filter, on every tab
  const ships = d.snap.docs.filter((x) => x.type === 'SCN' && inR(x.date)).slice().reverse(); const rcv = d.snap.docs.filter((x) => x.attachment && inR(x.date)).slice().reverse();
  const pickups = [...d.snap.pickups].reverse().filter((p) => inR(p.date));
  // customer returns with the sheets they were made from (kept as originals, like the pickup and shipping files), and the photos of holds
  const rets = d.snap.docs.filter((x) => x.type === 'RTN' && inR(x.date)).slice().reverse();
  const retFiles = (x: Doc): OriginalFile[] => { const own = d.snap.files.filter((f) => f.owner === x.no && (f.kind === 'sheet' || f.kind === 'doc_file')); const was = String(x.hdr.editOf ?? ''); return own.length || !was ? own : d.snap.files.filter((f) => f.owner === was && (f.kind === 'sheet' || f.kind === 'doc_file')); };
  const retNames = (x: Doc): string[] => { const h = x.hdr.sheets as string[] | undefined; return h?.length ? h : retFiles(x).map((f) => f.name); };
  const holds = (d.snap.holds ?? []).filter((h) => inR(h.date)).slice().reverse();
  const settles = (d.snap.settles ?? []).filter((x) => inR(x.date)).slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const cx = d.snap.orders.filter((o) => o.status === 'cancelled' && o.cancel && inR(o.cancel.at.slice(0, 10))).sort((a, b) => b.cancel!.at.localeCompare(a.cancel!.at));
  const piecesOf = (no: string) => d.snap.moves.filter((m) => m.doc === no).reduce((a, m) => a + m.qty, 0);
  return (
    <>
      <PageHead title="الملفات" sub="اختار نوع الملفات. تعديل أي ملف وتنزيل الأصلي من نفس السطر، والكارت بيفتح التفاصيل." />
      {tab !== 'lg' && <div className="mb-3 flex flex-wrap items-center gap-2"><DateFilter value={range} today={d.today} onChange={setRange} />{range && <span className="text-xs text-muted">بتعرض الملفات اللي تاريخها في الفترة دي.</span>}</div>}
      <Tabs value={tab} onChange={setTab} tabs={[['pk', `ملفات البيك أب (${d.snap.pickups.length})`], ['sc', `ملفات الشحن (${ships.length})`], ...(settles.length ? [['st', `شيتات التسوية (${settles.length})`] as [FileTab, string]] : []), ['rt', `شيتات المرتجعات (${rets.length})`], ['ph', `صور المستندات (${rcv.length})`], ['hd', `صور الهولد (${holds.length})`], ['cx', `الإلغاءات (${cx.length})`], ...(serverEdition ? [['lg', 'السجل'] as [FileTab, string]] : [])]} />
      {tab === 'lg' && <Ledger embedded />}
      {tab === 'st' && settles.length > 0 && <ul className="grid gap-2 sm:hidden">{settles.map((x) => { const f = d.snap.files.filter((y) => y.owner === x.id).at(-1); return <FileCard key={x.id} title={<span className="font-mono">{x.id}</span>} sub={x.source} meta={<><span>{dmy(x.date)}</span><span>{fmt(x.rows.length)} أوردر</span><span>توريد {fmt(x.totals.due)}</span><span>{x.by}</span></>} actions={f ? <Button size="sm" aria-label="تنزيل الأصلي" onClick={() => download(f)}><Download className="size-4" /></Button> : null} />; })}</ul>}
      {tab === 'st' && <TableWrap className="max-sm:hidden"><table className="text-sm"><thead><tr>{['التاريخ', 'الرقم', 'الملف', 'الأوردرات', 'التوريد', 'رفعه', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{settles.map((x) => { const f = d.snap.files.filter((y) => y.owner === x.id).at(-1); return <tr key={x.id}><td className={td + ' font-mono'}>{dmy(x.date)}</td><td className={td + ' font-mono'}>{x.id}</td><td className={td + ' text-muted'}>{x.source}</td><td className={td + ' font-mono'}>{fmt(x.rows.length)}</td><td className={td + ' font-mono'}>{fmt(x.totals.due)}</td><td className={td}>{x.by}</td><td className={td}>{f ? <Button size="sm" onClick={() => download(f)}>تنزيل الأصلي</Button> : null}</td></tr>; })}</tbody></table></TableWrap>}
      {tab === 'pk' && pickups.length > 0 && <ul className="grid gap-2 sm:hidden">{pickups.map((p) => { const os = d.snap.orders.filter((o) => o.pickupId === p.id && o.status !== 'cancelled'); const f = fileOf(d, p.id, 'pickup'); return <FileCard key={p.id} title={p.label} sub={p.source} meta={<><span>{dmy(p.date)}</span><span>{channelName(p.channel)}</span><span>{os.length} أوردر</span><span>{os.filter((o) => o.status === 'shipped').length} مشحون</span></>} actions={<><Button size="sm" onClick={() => setPk(p)}>تعديل</Button>{f && <Button size="sm" aria-label={`تنزيل ${f.name}`} onClick={() => download(f)}><Download className="size-4" /></Button>}</>} />; })}</ul>}
      {tab === 'pk' && (d.snap.pickups.length ? <TableWrap className="max-sm:hidden"><table className="text-sm"><thead><tr>{['البيك أب', 'الملف', 'التاريخ', 'القناة', 'أوردرات', 'مشحون', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{pickups.map((p) => { const os = d.snap.orders.filter((o) => o.pickupId === p.id && o.status !== 'cancelled'); return <tr key={p.id}><td className={td}><b>{p.label}</b></td><td className={td + ' text-muted'}>{p.source}</td><td className={td + ' font-mono'}>{dmy(p.date)}</td><td className={td}>{channelName(p.channel)}</td><td className={td + ' font-mono'}>{os.length}</td><td className={td + ' font-mono'}>{os.filter((o) => o.status === 'shipped').length}</td><td className={td}><div className="flex gap-1.5"><Button size="sm" onClick={() => setPk(p)}>تعديل</Button>{(() => { const f = fileOf(d, p.id, 'pickup'); return f ? <Button size="sm" aria-label={`تنزيل ${f.name}`} title={f.name} onClick={() => download(f)}><Download className="size-4" />تنزيل</Button> : null; })()}</div></td></tr>; })}</tbody></table></TableWrap> : <Card><Empty>لا توجد ملفات بيك أب بعد. ارفع ملفًا من صفحة الأوردرات.</Empty></Card>)}
      {tab === 'sc' && ships.length > 0 && <ul className="grid gap-2 sm:hidden">{ships.map((x) => { const f = fileOf(d, x.no, 'scan'); return <FileCard key={x.no} title={<span className="font-mono">{x.no}</span>} sub={String(x.hdr.source ?? '')} meta={<><span>{dmy(x.date)}</span><span>{String(x.hdr.employee ?? x.by)}</span><span>{String(x.hdr.orders ?? '')} أوردر</span><span>{fmt(piecesOf(x.no))} قطعة</span>{x.status === 'done' ? <Pill tone="good">مؤكد</Pill> : <Pill>معكوس</Pill>}</>} actions={<><Button size="sm" onClick={() => setSc(x)}>{x.status === 'done' ? 'تعديل' : 'عرض'}</Button>{f && <Button size="sm" aria-label={`تنزيل ${f.name}`} onClick={() => download(f)}><Download className="size-4" /></Button>}</>} />; })}</ul>}
      {tab === 'sc' && (ships.length ? <TableWrap className="max-sm:hidden"><table className="text-sm"><thead><tr>{['الرقم', 'الموظف', 'الملف', 'التاريخ', 'أوردرات', 'قطع', 'الحالة', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{ships.map((x) => <tr key={x.no}><td className={td + ' font-mono'}>{x.no}</td><td className={td}>{String(x.hdr.employee ?? x.by)}</td><td className={td + ' text-muted'}>{String(x.hdr.source ?? '')}</td><td className={td + ' font-mono'}>{dmy(x.date)}</td><td className={td + ' font-mono'}>{String(x.hdr.orders ?? '')}</td><td className={td + ' font-mono'}>{fmt(piecesOf(x.no))}</td><td className={td}>{x.status === 'done' ? <Pill tone="good">مؤكد</Pill> : <Pill>معكوس</Pill>}</td><td className={td}><div className="flex gap-1.5"><Button size="sm" onClick={() => setSc(x)}>{x.status === 'done' ? 'تعديل' : 'عرض'}</Button>{(() => { const f = fileOf(d, x.no, 'scan'); return f ? <Button size="sm" aria-label={`تنزيل ${f.name}`} title={f.name} onClick={() => download(f)}><Download className="size-4" />تنزيل</Button> : null; })()}</div></td></tr>)}</tbody></table></TableWrap> : <Card><Empty>لا توجد ملفات شحن بعد. ارفع ملف الإسكان من صفحة الأوردرات.</Empty></Card>)}
      {tab === 'ph' && (rcv.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rcv.map((x) => <OpenCard key={x.no} label={`تفاصيل ${x.no}`} onOpen={() => setDoc(x)}><div className="mb-2 flex items-center justify-between"><b className="font-mono">{x.no}</b>{x.status === 'done' ? <Pill tone="good">مؤكد</Pill> : <Pill>معكوس</Pill>}</div><div className="mb-2 text-muted">{TYPE_AR[x.type] ?? x.type} · {dmy(x.date)} · {fmt(x.lines.reduce((a, l) => a + l.qty, 0))} قطعة</div><Photo path={x.attachment} className={PHOTO} /></OpenCard>)}</div> : <Card><Empty>لا توجد صور بعد. تُرفق الصورة مع عملية الاستلام.</Empty></Card>)}
      {tab === 'rt' && rets.length > 0 && <ul className="grid gap-2 sm:hidden">{rets.map((x) => <FileCard key={x.no} title={<span className="font-mono">{x.no}</span>} sub={retNames(x).join('، ') || 'من غير شيت'} meta={<><span>{dmy(x.date)}</span><span>{x.by}</span><span>{String((x.hdr.refs as string[] | undefined)?.length ?? '')} بوليصة</span><span>{fmt(piecesOf(x.no))} قطعة</span>{x.status === 'done' ? <Pill tone="good">مؤكد</Pill> : <Pill>معكوس</Pill>}</>} actions={<><Button size="sm" onClick={() => setDoc(x)}>عرض</Button>{retFiles(x).map((f) => <Button key={f.id} size="sm" aria-label={`تنزيل ${f.name}`} onClick={() => download(f)}><Download className="size-4" /></Button>)}</>} />)}</ul>}
      {tab === 'rt' && (rets.length ? <TableWrap className="max-sm:hidden"><table className="text-sm"><thead><tr>{['الرقم', 'الشيت', 'التاريخ', 'بوالص', 'قطع', 'سجّله', 'الحالة', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{rets.map((x) => <tr key={x.no}><td className={td + ' font-mono'}>{x.no}</td><td className={td + ' text-muted'} dir="auto">{retNames(x).join('، ') || '—'}</td><td className={td + ' font-mono'}>{dmy(x.date)}</td><td className={td + ' font-mono'}>{String((x.hdr.refs as string[] | undefined)?.length ?? '')}</td><td className={td + ' font-mono'}>{fmt(piecesOf(x.no))}</td><td className={td}>{x.by}</td><td className={td}>{x.status === 'done' ? <Pill tone="good">مؤكد</Pill> : <Pill>معكوس</Pill>}</td><td className={td}><div className="flex flex-wrap gap-1.5"><Button size="sm" onClick={() => setDoc(x)}>عرض</Button>{retFiles(x).map((f) => <Button key={f.id} size="sm" aria-label={`تنزيل ${f.name}`} title={f.name} onClick={() => download(f)}><Download className="size-4" />تنزيل</Button>)}</div></td></tr>)}</tbody></table></TableWrap> : <Card><Empty>لا توجد مرتجعات عملاء بعد. بتظهر هنا كل مرتجع مع الشيت اللي اتعمل منه.</Empty></Card>)}
      {tab === 'hd' && (holds.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{holds.map((h) => (
        <div key={h.no} className="rounded-2xl border border-line bg-surface p-3 text-sm">
          <div className="mb-2 flex items-center justify-between"><b className="font-mono">{h.no}</b><Pill tone={h.status === 'open' ? 'warn' : 'good'}>{h.status === 'open' ? 'برا' : 'اتقفل'}</Pill></div>
          <div className="mb-2 text-muted">{h.who} · {dmy(h.date)} · {fmt(h.lines.reduce((a, l) => a + l.q, 0))} قطعة</div>
          {h.photo && <Photo path={h.photo} zoom className={PHOTO} />}
          {h.events.filter((e) => e.photo && e.photo !== h.photo).map((e, i) => <div key={i} className="mt-2"><div className="mb-1 text-xs text-muted">{e.kind === 'return' ? 'رجوع' : e.kind === 'writeoff' ? 'خصم' : 'خروج'} · {dmy(e.at.slice(0, 10))} · {e.by}</div><Photo path={e.photo} zoom className={PHOTO} /></div>)}
        </div>))}</div> : <Card><Empty>لا توجد صور هولد. بتظهر هنا صورة كل خروج ورجوع وخصم.</Empty></Card>)}
      {tab === 'cx' && (cx.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{cx.map((o) => (
        <OpenCard key={o.ref} label={`تفاصيل ${o.ref}`} onOpen={() => setOrd(o.ref)}>
          <div className="mb-2 flex items-center justify-between"><b className="font-mono">{o.ref}</b><Pill tone="lost">ملغي</Pill></div>
          <div className="mb-2 text-muted">أوردر {o.waybill} · {o.lines.length} قطعة · {o.cancel!.at.slice(0, 10)} · {o.cancel!.by}</div>
          {(o.cancel!.reason || o.cancel!.returned) && <div className="mb-2 text-xs text-muted">{o.cancel!.reason}{o.cancel!.reason && o.cancel!.returned ? ' · ' : ''}{o.cancel!.returned ? `القطع رجعت للمخزون (${o.cancel!.doc})` : ''}</div>}
          <Photo path={o.cancel!.attachment} className={PHOTO} />
        </OpenCard>))}</div> : <Card><Empty>لا توجد أوردرات ملغاة.</Empty></Card>)}
      {pk && <PickupSheet d={d} p={pk} onClose={() => setPk(null)} />}
      {sc && <ShipmentSheet d={d} doc={sc} onClose={() => setSc(null)} />}
      {doc && <DocSheet d={d} doc={doc} onClose={() => setDoc(null)} />}
      {ord && <OrderSheet d={d} orderRef={ord} onClose={() => setOrd(null)} onCancel={() => {}} />}
    </>
  );
}
const PHOTO = 'aspect-[4/3] w-full rounded-xl border border-line object-cover';
