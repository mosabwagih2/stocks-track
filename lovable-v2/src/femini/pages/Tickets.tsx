import { say } from '@/femini/i18n';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ExternalLink, Paperclip, Plus, RotateCcw, Search, Send } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Field, Pill, Seg, Sheet } from '@/femini/components/ui';
import { useDerived, type Derived } from '@/femini/hooks/data';
import { useNavigate } from '@/femini/router';
import { dmy } from '@/femini/domain/dates';
import { skuLabel } from '@/femini/domain/orders';
import { deliveryNo, PROBLEM_AR, PROBLEMS, problemSums, ticketFacts, type Problem, type ProblemKind } from '@/femini/domain/ticketText';
import { cn, fmt } from '@/femini/cn';
import { approvesReturns } from '@/femini/access';
import { useToast } from '@/femini/components/toast';
import { useSearchParams } from '@/femini/router';
import { useServer } from '@/femini/hooks/ops';
import { ApiError, fmtDateTime, opsApi, uploadTicketFile, type Ticket, type TicketsData } from '@/femini/data/cpanel/ops';

const TONE: Record<string, 'good' | 'warn' | 'crit' | 'info'> = { return: 'crit', delivery: 'info', shop: 'good', market: 'warn' };
/** the part of the work a ticket is about: a customer return, a factory delivery, a shop supply … */
const Section = ({ t, data }: { t: Ticket; data: TicketsData }) => <Pill tone={TONE[t.section]}>{data.sections?.[t.section] ?? 'عام'}</Pill>;
const PTONE: Record<ProblemKind, 'good' | 'warn' | 'crit' | 'info'> = { lost: 'crit', short: 'crit', swap: 'warn', extra: 'warn', more: 'warn', scrap: 'crit', dirty: 'warn', kept: 'info' };
/** what the ticket is about, always in this order: its section, then the number people look it up by (the order and its waybill, or the delivery) */
function Subject({ d, t, data, big }: { d?: Derived | null; t: Ticket; data: TicketsData; big?: boolean }) {
  const no = deliveryNo(t.title); const cls = cn('font-mono font-semibold select-all', big && 'text-lg font-bold');
  const order = t.refs.length === 1 ? d?.snap.orders.find((o) => o.ref.toUpperCase() === t.refs[0]) : undefined; const wb = factsOf(t)?.order?.waybill || order?.waybill || '';
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <Section t={t} data={data} />
      {t.refs.length > 0 ? <span>{say('أوردر', 'Order')} <bdi dir="ltr" className={cls}>{t.refs.join(' ')}</bdi></span> : no && <span>{say('توريدة', 'Delivery')} <bdi dir="ltr" className={cls}>{no}</bdi></span>}
      {wb && wb.toUpperCase() !== t.refs[0] && <span className="text-muted">{say('بوليصة', 'Waybill')} <bdi dir="ltr" className="font-mono text-ink select-all">{wb}</bdi></span>}
    </span>
  );
}
const factsCache = new WeakMap<Ticket, ReturnType<typeof ticketFacts>>();
/** what the system wrote when it opened the ticket, read back; null for one written by hand */
const factsOf = (t: Ticket) => { let f = factsCache.get(t); if (f === undefined) { f = ticketFacts(t.timeline[0]?.text ?? ''); factsCache.set(t, f); } return f; };
const kindsOf = (t: Ticket) => { const f = factsOf(t); return f ? problemSums(f).map((x) => x.kind) : []; };
/** what is wrong, in a few words: how many pieces of each problem, or the title somebody wrote */
const Problems = ({ t, data }: { t: Ticket; data: TicketsData }) => { const f = factsOf(t); return f
  ? <>{problemSums(f).map((x) => <Pill key={x.kind} tone={PTONE[x.kind]}><b>{PROBLEM_AR[x.kind]} <span className="num">{fmt(x.n)}</span></b></Pill>)}</>
  : <><Pill>{data.types[t.type] ?? t.type}</Pill><b className="min-w-0 break-words">{t.title}</b></>; };
const ageDays = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 864e5);

/** Server edition: the tickets page, the only place they open (old links to the tab of Orders come here: spa/main.tsx) */
export default function TicketsPage() {
  return (
    <>
      <PageHead title="التذاكر" />
      <TicketsPanel />
    </>
  );
}

/** Server edition: tickets on orders (a return, a shipping problem, a lost or damaged piece …), followed until closed with an outcome. */
function TicketsPanel() {
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState<'open' | 'closed' | 'all'>('open');
  const [q, setQ] = useState(sp.get('q') ?? ''); const [sec, setSec] = useState(''); const [kind, setKind] = useState<ProblemKind | ''>('');
  const { d } = useDerived();
  const { data, error, reload, set } = useServer<TicketsData>(`/api/tickets${status === 'all' ? '' : `?status=${status}`}`, 120000);
  const openId = Number(sp.get('id') ?? 0);
  const [creating, setCreating] = useState(sp.get('new') === '1');
  const setOpen = (id: number) => { const p = new URLSearchParams(sp); p.delete('new'); if (id) p.set('id', String(id)); else p.delete('id'); setSp(p, { replace: true }); };
  // a link from the quick search while the page is already open
  const askQ = sp.get('q'); const askNew = sp.get('new') === '1';
  useEffect(() => { if (askQ) setQ(askQ); }, [askQ]);
  useEffect(() => { if (askNew) setCreating(true); }, [askNew]);
  const list = useMemo(() => {
    const t = q.trim().toUpperCase();
    return (data?.list ?? []).filter((x) => (!sec || x.section === sec) && (!t || x.no.includes(t) || x.refs.some((r) => r.includes(t)) || (factsOf(x)?.order?.waybill ?? '').includes(t) || x.title.toUpperCase().includes(t)) && (!kind || kindsOf(x).includes(kind)));
  }, [data, q, sec, kind]);
  const current = data?.list.find((t) => t.id === openId) ?? null;
  // a ticket opened from a link (notification) that is not in the current filter
  useEffect(() => { if (openId && data && !current && status !== 'all') setStatus('all'); }, [openId, data, current, status]);
  const replace = (t: Ticket) => data && set({ ...data, list: data.list.some((x) => x.id === t.id) ? data.list.map((x) => (x.id === t.id ? t : x)) : [t, ...data.list] });
  return (
    <>
      <p className="mb-3 text-sm text-muted">مرتجع، مشكلة شحن، قطعة مفقودة أو تالفة: افتح تذكرة على الأوردر وتابعها لحد ما تتقفل. التذكرة مش بتحرّك المخزون.</p>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Seg value={status} onChange={setStatus} options={[['open', 'مفتوحة'], ['closed', 'مقفولة'], ['all', 'الكل']]} />
        {data && <select aria-label="تبع قسم" className="w-auto" value={sec} onChange={(e) => setSec(e.target.value)}><option value="">كل الأقسام</option>{Object.entries(data.sections ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
        {data && <select aria-label="المشكلة" className="w-auto" value={kind} onChange={(e) => setKind(e.target.value as ProblemKind | '')}><option value="">كل المشاكل</option>{PROBLEMS.filter((k) => k === kind || data.list.some((t) => kindsOf(t).includes(k))).map((k) => <option key={k} value={k}>{PROBLEM_AR[k]}</option>)}</select>}
        {data?.canOpen && <Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" /> تذكرة جديدة</Button>}
        <label className="relative ms-auto w-full max-w-xs"><Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-muted" />
          <input className="w-full ps-9" placeholder="كود أوردر، بوليصة، أو رقم تذكرة" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {error && <Alert tone="crit">{error}</Alert>}
      {data && !list.length ? <Card><Empty>{status === 'open' ? 'مفيش تذاكر مفتوحة.' : 'مفيش تذاكر.'}</Empty></Card> : data && (
        <ul className="grid gap-2">{list.map((t) => { const age = ageDays(t.createdAt); const still = ageDays(t.updatedAt); return (
          <li key={t.id}><button type="button" onClick={() => setOpen(t.id)} className="grid w-full gap-2 rounded-2xl border border-line bg-surface p-4 text-start shadow-sm transition hover:border-accent/50 hover:shadow-md">
            <span className="flex flex-wrap items-center gap-2"><Problems t={t} data={data} /><span className="ms-auto">{t.status === 'open' ? (still >= 3 ? <Pill tone="warn">واقفة من {still} يوم</Pill> : <Pill tone="info">مفتوحة</Pill>) : <Pill tone="good">{data.outcomes[t.outcome ?? ''] ?? 'مقفولة'}</Pill>}</span></span>
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <Subject d={d} t={t} data={data} />
              <span className="text-muted">بتتابع مع <b className="font-medium text-ink">{data.follow[t.follow] ?? t.follow}</b></span>
              <span className="text-muted">المسؤول <b className="font-medium text-ink"><bdi>{t.ownerName}</bdi></b></span>
              <span className="text-xs text-muted sm:ms-auto"><span className="num">{t.no}</span> · {age ? `من ${age} يوم` : 'النهارده'}</span>
            </span>
          </button></li>); })}</ul>
      )}
      {creating && data && <NewTicket data={data} preset={sp.get('refs') ?? ''} onClose={() => { setCreating(false); if (askNew) setOpen(0); }} onDone={(t) => { setCreating(false); replace(t); setOpen(t.id); }} />}
      {current && data && <TicketSheet key={current.id} d={d} t={current} data={data} onClose={() => setOpen(0)} onChange={replace} reload={reload} />}
    </>
  );
}

function Attach({ files, setFiles, draft }: { files: number[]; setFiles: (f: number[]) => void; draft: string }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true); setErr('');
    try { const ids: number[] = []; for (const f of Array.from(list)) ids.push(await uploadTicketFile(f, draft)); setFiles([...files, ...ids]); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-1.5">
      <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-[10px] border border-line2 bg-surface px-3 py-1.5 text-sm hover:bg-lav">
        <Paperclip className="size-4" /> {busy ? 'بيترفع…' : 'صور أو PDF'}
        <input type="file" multiple accept="image/*,application/pdf" className="sr-only" disabled={busy} onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      </label>
      {files.length > 0 && <div className="flex flex-wrap gap-2">{files.map((id) => <a key={id} href={`/api/files/${id}?thumb=1`} target="_blank" rel="noreferrer"><img src={`/api/files/${id}?thumb=1`} alt="" className="size-14 rounded-lg border border-line object-cover" onError={(e) => { (e.target as HTMLImageElement).replaceWith(Object.assign(document.createElement('span'), { textContent: 'ملف', className: 'grid size-14 place-items-center rounded-lg border text-xs' })); }} /></a>)}</div>}
      {err && <Alert tone="crit">{err}</Alert>}
    </div>
  );
}

function NewTicket({ data, preset, onClose, onDone }: { data: TicketsData; preset: string; onClose: () => void; onDone: (t: Ticket) => void }) {
  const [type, setType] = useState(''); const [section, setSection] = useState(''); const [refs, setRefs] = useState(preset); const [title, setTitle] = useState('');
  const [follow, setFollow] = useState('courier'); const [owner, setOwner] = useState(''); const [text, setText] = useState('');
  const [files, setFiles] = useState<number[]>([]); const [err, setErr] = useState(''); const [dup, setDup] = useState<Ticket | null>(null);
  const [draft] = useState(() => 'new-' + Math.random().toString(36).slice(2, 12));
  const toast = useToast();
  const save = async (force = false) => {
    setErr('');
    try {
      const r = await opsApi<{ ticket: Ticket }>('POST', '/api/tickets', { action: 'create', force, t: { type, section, refs, title, follow, owner: owner || undefined, text, files } });
      toast(`اتفتحت ${r.ticket.no}`); onDone(r.ticket);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'duplicate') setDup(e.data.dup as Ticket); else setErr((e as Error).message);
    }
  };
  return (
    <Sheet title="تذكرة جديدة" onClose={onClose} footer={<Button variant="primary" disabled={!type || (!refs.trim() && !title.trim())} onClick={() => save(false)}><Send className="size-4" /> افتح التذكرة</Button>}>
      <div className="grid gap-3">
        <Field label="النوع"><select data-autofocus value={type} onChange={(e) => setType(e.target.value)}><option value="">اختار…</option>{(data.newTypes ?? Object.keys(data.types)).map((k) => <option key={k} value={k}>{data.types[k]}</option>)}</select></Field>
        <Field label="تبع قسم"><select value={section} onChange={(e) => setSection(e.target.value)}><option value="">يتحدد لوحده من النوع والأوردر</option>{Object.entries(data.sections ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="كود الأوردر أو البوليصة (ممكن أكتر من واحد)"><input dir="ltr" value={refs} onChange={(e) => setRefs(e.target.value)} placeholder="ED1234 WB-5566" /></Field>
        <Field label="عنوان قصير (اختياري)"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="بتتابع مع"><select value={follow} onChange={(e) => setFollow(e.target.value)}>{Object.entries(data.follow).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="مين هيتابعها"><select value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">أنا</option>{data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        </div>
        <Field label="التفاصيل"><textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="إيه اللي حصل؟ (من غير اسم أو رقم العميل)" /></Field>
        <Attach files={files} setFiles={setFiles} draft={draft} />
        {dup && (
          <Alert tone="warn">
            الأوردر ده عليه تذكرة مفتوحة بالفعل: <b className="num">{dup.no}</b> ({data.types[dup.type] ?? dup.type}، مع {dup.ownerName}).
            <div className="mt-2 flex gap-2"><Button size="sm" onClick={() => save(true)}>افتح تذكرة تانية برضه</Button><Button size="sm" variant="ghost" onClick={() => setDup(null)}>لأ</Button></div>
          </Alert>
        )}
        {err && <Alert tone="crit">{err}</Alert>}
      </div>
    </Sheet>
  );
}

/** The pieces of one problem, by model: «BR1» and its colours and sizes beside it. */
function ProblemBlock({ d, kind, items }: { d?: Derived | null; kind: ProblemKind; items: Problem[] }) {
  const n = items.reduce((a, p) => a + p.n, 0); const say = (x: string) => (d?.skuMap.has(x) ? skuLabel(d.skuMap, x) : x);
  const by = new Map<string, { what: string; n: number; to?: string; more?: string }[]>();
  for (const p of items) { const [model, ...rest] = say(p.item).split(' · '); (by.get(model) ?? by.set(model, []).get(model)!).push({ what: rest.join(' · '), n: p.n, to: p.to && say(p.to), more: p.more }); }
  return (
    <section className={cn('grid gap-2.5 rounded-xl border border-s-4 bg-surface p-3.5', PTONE[kind] === 'crit' ? 'border-crit/50' : PTONE[kind] === 'warn' ? 'border-warn/50' : 'border-info/50')}>
      <h4 className="flex flex-wrap items-baseline gap-x-2"><b>{PROBLEM_AR[kind]}</b><span className="text-sm"><b className="num text-lg">{fmt(n)}</b> قطعة</span><span className="text-xs text-muted">{WHAT[kind]}</span></h4>
      <dl className="grid gap-2">{[...by].map(([model, xs]) => (
        <div key={model} className="flex flex-wrap items-start gap-x-3 gap-y-1.5"><dt className="w-16 shrink-0 pt-1 font-semibold break-words">{model}</dt>
          <dd className="flex min-w-0 flex-1 flex-wrap gap-1.5">{xs.map((x, i) => <span key={i} className="inline-flex flex-wrap items-center gap-x-1.5 rounded-lg bg-lav px-2.5 py-1 text-sm">{x.what || model}{x.n > 1 && <b className="num">×{x.n}</b>}{x.to && <span className="text-accent">رجع بدلها {x.to}</span>}{x.more && <span className="text-xs text-muted">{x.more}</span>}</span>)}</dd></div>))}</dl>
    </section>
  );
}
const WHAT: Record<ProblemKind, string> = { lost: 'في الأوردر وما رجعتش', extra: 'رجعت ومش في الأوردر', swap: 'رجع صنف مكان صنف', scrap: 'رجعت ومش هتتباع', dirty: 'رجعت ومحتاجة نضافة', short: 'اتبعتت وما وصلتش', more: 'وصلت أكتر من اللي اتبعت', kept: 'العميل أخدها ودفع تمنها' };
/** what each way of closing means, under its name */
const CLOSE_HINT: Record<string, string> = { back_stock: 'لقيناها أو وصلت بعدين', with_customer: 'العميل أخدها ودفع تمنها، مش ضايعة', compensated: 'شركة الشحن أو غيرها دفع تمنها', lost: 'مش هترجع ومحدش عوّضها', solved: 'اتبدّلت، أو اتلغت، أو ما كانش فيه مشكلة' };

/** One ticket: what is wrong first, then the order it is about, what was done, and how it is closed. */
function TicketSheet({ d, t, data, onClose, onChange, reload }: { d?: Derived | null; t: Ticket; data: TicketsData; onClose: () => void; onChange: (t: Ticket) => void; reload: () => Promise<void> }) {
  const nav = useNavigate(); const [text, setText] = useState(''); const [files, setFiles] = useState<number[]>([]); const [outcome, setOutcome] = useState(''); const [note, setNote] = useState('');
  const [reason, setReason] = useState(''); const [err, setErr] = useState(''); const toast = useToast();
  const act = async (action: string, body: Record<string, unknown>, msg: string) => {
    setErr('');
    try { const r = await opsApi<{ ticket: Ticket }>('POST', '/api/tickets', { action, id: t.id, ...body }); onChange(r.ticket); toast(msg); setText(''); setFiles([]); setReason(''); setNote(''); setOutcome(''); }
    catch (e) { setErr((e as Error).message); await reload(); }
  };
  const KIND: Record<string, string> = { open: 'اتفتحت', update: 'تحديث', follow: 'المتابعة اتغيرت', owner: 'المسؤول اتغير', close: 'اتقفلت', reopen: 'اتفتحت تاني' };
  const f = factsOf(t); const sums = f ? problemSums(f) : []; const age = ageDays(t.createdAt);
  // the order and the confirmed return it is in, when they are in the system
  const same = (x: string) => t.refs.includes(x.toUpperCase());
  const order = d?.snap.orders.find((o) => same(o.ref)); const back = d?.snap.docs.find((x) => (x.type === 'RTN' || x.type === 'MKR') && x.status === 'done' && (((x.hdr.refs as string[] | undefined) ?? []).some(same) || Object.values((x.hdr.mk ?? {}) as Record<string, { order: string }>).some((l) => same(l.order))));
  const go = (to: string) => { onClose(); nav(to); };
  const facts: [string, ReactNode][] = f?.order ? [
    ['البوليصة', f.order.waybill && <bdi dir="ltr" className="font-mono">{f.order.waybill}</bdi>], ['المحافظة', f.order.gov], ['قطع الأوردر', f.order.pieces ? <span className="num">{f.order.pieces}</span> : ''],
    ['اتشحن', f.order.shipped && <><span className="num">{dmy(f.order.shipped)}</span>{f.order.by && <> · <bdi>{f.order.by}</bdi></>}</>], ['جرد المرتجع', f.counted && <><bdi>{f.counted.by}</bdi>{f.counted.at && <> · <span className="num">{dmy(f.counted.at.slice(0, 10))}</span></>}</>]].filter((x) => x[1]) as [string, ReactNode][] : [];
  // the first entry is the ticket itself: shown above, not again in what was done
  const log = t.timeline.map((e, i) => (i === 0 ? { ...e, text: '' } : e)); const first = t.timeline[0];
  return (
    <Sheet wide title={<span className="flex flex-wrap items-center gap-2"><span className="num">{t.no}</span>{t.status === 'open' ? <Pill tone="info">مفتوحة</Pill> : <Pill tone="good">{data.outcomes[t.outcome ?? ''] ?? 'مقفولة'}</Pill>}</span>} onClose={onClose}>
      <div className="grid gap-5">
        <header className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center gap-2 text-base"><Problems t={t} data={data} /></div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <Subject big d={d} t={t} data={data} />
            <span className="text-muted">فتحها <bdi>{t.openedByName}</bdi> · {age ? `من ${age} يوم` : 'النهارده'} (<span className="num">{fmtDateTime(t.createdAt)}</span>)</span>
          </div>
          {(order || back) && <div className="flex flex-wrap gap-2">{order && <Button size="sm" onClick={() => go(`/orders?ref=${encodeURIComponent(order.ref)}`)}><ExternalLink className="size-4" /> افتح الأوردر</Button>}{back && <Button size="sm" onClick={() => go(`/operations?tab=docs&doc=${encodeURIComponent(back.no)}`)}><ExternalLink className="size-4" /> افتح المرتجع {back.no}</Button>}</div>}
        </header>

        {f ? <section aria-label="المشكلة" className="grid gap-2"><h3 className="text-sm font-semibold">إيه المشكلة؟</h3>{sums.map((x) => <ProblemBlock key={x.kind} d={d} kind={x.kind} items={f.problems.filter((p) => p.kind === x.kind)} />)}</section>
          : first?.text && <section aria-label="المشكلة" className="grid gap-2"><h3 className="text-sm font-semibold">إيه المشكلة؟</h3><p className="rounded-xl border border-line bg-surface p-3.5 whitespace-pre-wrap">{first.text}</p></section>}
        {f?.note && <p className="rounded-xl bg-lav p-3 text-sm whitespace-pre-wrap" translate="no">{f.note}</p>}
        {!!first?.files?.length && <Files ids={first.files} />}
        {facts.length > 0 && <section aria-label="الأوردر" className="grid gap-2"><h3 className="text-sm font-semibold">بيانات الأوردر</h3><dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">{facts.map(([k, v]) => <div key={k} className="rounded-xl border border-line bg-surface px-3 py-2"><dt className="text-xs text-muted">{k}</dt><dd className="text-sm break-words">{v}</dd></div>)}</dl></section>}

        {t.status === 'open' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="بتتابع مع"><select value={t.follow} onChange={(e) => act('follow', { follow: e.target.value }, 'اتغيرت المتابعة')}>{Object.entries(data.follow).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="المسؤول"><select value={t.owner} onChange={(e) => act('owner', { owner: e.target.value }, 'اتغير المسؤول')}>{data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          </div>
        )}

        {log.length > 1 && <details open className="group rounded-xl border border-line bg-surface">
          <summary className="flex cursor-pointer items-center gap-2 p-3.5 text-sm font-semibold marker:content-none"><ChevronDown className="size-4 text-muted transition group-open:rotate-180" />اللي حصل فيها ({fmt(log.length - 1)})</summary>
          <ol className="grid gap-3 border-t border-line p-3.5">{log.slice(1).reverse().map((e, i) => (
            <li key={i} className="grid gap-1 text-sm">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted"><Pill tone={e.kind === 'close' ? 'good' : e.kind === 'reopen' ? 'warn' : undefined}>{KIND[e.kind] ?? e.kind}</Pill><bdi>{e.by}</bdi> · <span className="num">{fmtDateTime(e.t)}</span></div>
              {e.text && <p className="whitespace-pre-wrap">{e.text}</p>}
              {!!e.files?.length && <Files ids={e.files} />}
            </li>))}</ol>
        </details>}

        {t.status === 'open' ? (
          <>
            <Card title="اكتب تحديث">
              <textarea rows={2} className="w-full" value={text} onChange={(e) => setText(e.target.value)} placeholder="إيه الجديد؟" />
              <div className="mt-2 flex flex-wrap items-start gap-2"><Attach files={files} setFiles={setFiles} draft={`t${t.id}`} />
                <Button className="ms-auto" disabled={!text.trim() && !files.length} onClick={() => act('update', { text, files }, 'اتضاف التحديث')}><Send className="size-4" /> ضيف</Button></div>
            </Card>
            <Card title="خلصت؟ اقفل التذكرة" hint="القطعة راحت فين في الآخر؟">
              <div role="radiogroup" aria-label="النتيجة" className="grid gap-2 sm:grid-cols-2">{(data.closeWith ?? Object.keys(data.outcomes)).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={outcome === k} onClick={() => setOutcome(k)} className={cn('grid gap-0.5 rounded-xl border px-3.5 py-2.5 text-start transition', outcome === k ? 'border-accent bg-accent/5 ring-1 ring-accent' : 'border-line2 hover:border-accent/60')}><b className="text-sm">{data.outcomes[k]}</b><span className="text-xs text-muted">{CLOSE_HINT[k]}</span></button>))}</div>
              {outcome && <div className="mt-3 grid gap-3">
                {outcome === 'with_customer' && back && approvesReturns() && kindsOf(t).includes('lost') && <Alert tone="warn"><div className="flex flex-wrap items-center justify-between gap-2"><span>القطعة لسه متسجلة «مفقود» في المخزون. افتح المرتجع، «تعديل المرتجع»، وخليها «تسليم جزئي».</span><Button size="sm" onClick={() => go(`/operations?tab=docs&doc=${encodeURIComponent(back.no)}`)}>افتح {back.no}</Button></div></Alert>}
                {outcome !== 'with_customer' && kindsOf(t).includes('lost') && outcome !== 'solved' && <p className="text-xs text-muted">التذكرة مش بتحرّك مخزون: القطعة المفقودة بتتسوّى من <button type="button" className="text-accent underline" onClick={() => go('/operations?op=LOS')}>معالجة المفقود</button>.</p>}
                <Field label="ملاحظة (اختياري)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                <div><Button variant="primary" onClick={() => act('close', { outcome, note, files }, 'اتقفلت التذكرة')}>اقفل التذكرة</Button></div>
              </div>}
            </Card>
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="سبب إعادة الفتح" className="min-w-48 flex-1"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button disabled={!reason.trim()} onClick={() => act('reopen', { reason }, 'اتفتحت تاني')}><RotateCcw className="size-4" /> افتحها تاني</Button>
          </div>
        )}
        {err && <Alert tone="crit">{err}</Alert>}
      </div>
    </Sheet>
  );
}
const Files = ({ ids }: { ids: number[] }) => <div className="flex flex-wrap gap-2">{ids.map((id) => <a key={id} href={`/api/files/${id}`} target="_blank" rel="noreferrer"><img src={`/api/files/${id}?thumb=1`} alt={`ملف ${id}`} className="size-16 rounded-lg border border-line object-cover" /></a>)}</div>;
