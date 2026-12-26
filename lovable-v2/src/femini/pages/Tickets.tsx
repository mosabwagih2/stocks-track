import { useEffect, useMemo, useState } from 'react';
import { Paperclip, Plus, RotateCcw, Search, Send } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Field, Pill, Seg, Sheet, TableWrap, th, td } from '@/femini/components/ui';
import { useToast } from '@/femini/components/toast';
import { useSearchParams } from '@/femini/router';
import { useServer } from '@/femini/hooks/ops';
import { ApiError, fmtDateTime, opsApi, uploadTicketFile, type Ticket, type TicketsData } from '@/femini/data/cpanel/ops';

const TONE: Record<string, 'good' | 'warn' | 'crit' | 'info'> = { return: 'crit', delivery: 'info', shop: 'good', market: 'warn' };
/** the part of the work a ticket is about: a customer return, a factory delivery, a shop supply … */
const Section = ({ t, data }: { t: Ticket; data: TicketsData }) => <Pill tone={TONE[t.section]}>{data.sections?.[t.section] ?? 'عام'}</Pill>;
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
  const [q, setQ] = useState(sp.get('q') ?? ''); const [sec, setSec] = useState('');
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
    return (data?.list ?? []).filter((x) => (!sec || x.section === sec) && (!t || x.no.includes(t) || x.refs.some((r) => r.includes(t)) || x.title.toUpperCase().includes(t)));
  }, [data, q, sec]);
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
        {data?.canOpen && <Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" /> تذكرة جديدة</Button>}
        <label className="relative ms-auto w-full max-w-xs"><Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-muted" />
          <input className="w-full ps-9" placeholder="كود أوردر، بوليصة، أو رقم تذكرة" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {error && <Alert tone="crit">{error}</Alert>}
      {data && !list.length ? <Card><Empty>{status === 'open' ? 'مفيش تذاكر مفتوحة.' : 'مفيش تذاكر.'}</Empty></Card> : data && (
        <TableWrap>
          <table className="w-full text-sm">
            <thead><tr><th className={th}>التذكرة</th><th className={th}>تبع قسم</th><th className={th}>النوع</th><th className={th}>الأوردرات</th><th className={th}>بتتابع مع</th><th className={th}>مسؤول</th><th className={th}>آخر تحديث</th><th className={th}>الحالة</th></tr></thead>
            <tbody>{list.map((t) => (
              <tr key={t.id} className="cursor-pointer hover:bg-lav" onClick={() => setOpen(t.id)}>
                <td className={td}><b className="num">{t.no}</b><div className="max-w-[260px] truncate text-xs text-muted">{t.title}</div></td>
                <td className={td}><Section t={t} data={data} /></td>
                <td className={td}>{data.types[t.type] ?? t.type}</td>
                <td className={td + ' font-mono tabular-nums text-xs'} dir="ltr">{t.refs.join(' ')}</td>
                <td className={td}>{data.follow[t.follow] ?? t.follow}</td>
                <td className={td}>{t.ownerName}</td>
                <td className={td + ' font-mono tabular-nums text-xs'}>{fmtDateTime(t.updatedAt)}{t.status === 'open' && ageDays(t.updatedAt) >= 3 ? <> <Pill tone="warn">{ageDays(t.updatedAt)} يوم</Pill></> : null}</td>
                <td className={td}>{t.status === 'open' ? <Pill tone="info">مفتوحة</Pill> : <Pill tone="good">{data.outcomes[t.outcome ?? ''] ?? 'مقفولة'}</Pill>}</td>
              </tr>))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {creating && data && <NewTicket data={data} preset={sp.get('refs') ?? ''} onClose={() => { setCreating(false); if (askNew) setOpen(0); }} onDone={(t) => { setCreating(false); replace(t); setOpen(t.id); }} />}
      {current && data && <TicketSheet t={current} data={data} onClose={() => setOpen(0)} onChange={replace} reload={reload} />}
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
        <Field label="النوع"><select data-autofocus value={type} onChange={(e) => setType(e.target.value)}><option value="">اختار…</option>{Object.entries(data.types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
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

function TicketSheet({ t, data, onClose, onChange, reload }: { t: Ticket; data: TicketsData; onClose: () => void; onChange: (t: Ticket) => void; reload: () => Promise<void> }) {
  const [text, setText] = useState(''); const [files, setFiles] = useState<number[]>([]); const [outcome, setOutcome] = useState('');
  const [reason, setReason] = useState(''); const [err, setErr] = useState(''); const toast = useToast();
  const act = async (action: string, body: Record<string, unknown>, msg: string) => {
    setErr('');
    try { const r = await opsApi<{ ticket: Ticket }>('POST', '/api/tickets', { action, id: t.id, ...body }); onChange(r.ticket); toast(msg); setText(''); setFiles([]); setReason(''); }
    catch (e) { setErr((e as Error).message); await reload(); }
  };
  const KIND: Record<string, string> = { open: 'فتح', update: 'تحديث', follow: 'تغيير المتابعة', owner: 'تغيير المسؤول', close: 'قفل', reopen: 'إعادة فتح' };
  return (
    <Sheet wide title={<span><span className="num">{t.no}</span> · {data.types[t.type] ?? t.type}</span>} onClose={onClose}>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">تبع قسم:</span><Section t={t} data={data} />
          {t.status === 'open' ? <Pill tone="info">مفتوحة</Pill> : <Pill tone="good">{data.outcomes[t.outcome ?? ''] ?? 'مقفولة'}</Pill>}
          {t.refs.length > 0 && <span className="num text-xs" dir="ltr">{t.refs.join(' · ')}</span>}
          <span className="text-xs text-muted">فتحها {t.openedByName} · {fmtDateTime(t.createdAt)}</span>
        </div>
        <p className="font-medium">{t.title}</p>
        {t.status === 'open' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="بتتابع مع"><select value={t.follow} onChange={(e) => act('follow', { follow: e.target.value }, 'اتغيرت المتابعة')}>{Object.entries(data.follow).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="المسؤول"><select value={t.owner} onChange={(e) => act('owner', { owner: e.target.value }, 'اتغير المسؤول')}>{data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          </div>
        )}
        <ol className="grid gap-2 border-s-2 border-line ps-4">{t.timeline.map((e, i) => (
          <li key={i} className="text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted"><Pill>{KIND[e.kind] ?? e.kind}</Pill>{e.by} · {fmtDateTime(e.t)}</div>
            {e.text && <p className="mt-1 whitespace-pre-wrap">{e.text}</p>}
            {!!e.files?.length && <div className="mt-1 flex flex-wrap gap-2">{e.files.map((id) => <a key={id} href={`/api/files/${id}`} target="_blank" rel="noreferrer" className="text-xs text-accent underline">ملف {id}</a>)}</div>}
          </li>))}
        </ol>
        {t.status === 'open' ? (
          <>
            <Card title="تحديث">
              <textarea rows={3} className="w-full" value={text} onChange={(e) => setText(e.target.value)} placeholder="إيه الجديد؟" />
              <div className="mt-2 flex flex-wrap items-start gap-2"><Attach files={files} setFiles={setFiles} draft={`t${t.id}`} />
                <Button className="ms-auto" disabled={!text.trim() && !files.length} onClick={() => act('update', { text, files }, 'اتضاف التحديث')}><Send className="size-4" /> ضيف</Button></div>
            </Card>
            <Card title="قفل التذكرة">
              <div className="flex flex-wrap items-end gap-2">
                <Field label="النتيجة"><select value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="">اختار…</option>{Object.entries(data.outcomes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                <Field label="ملاحظة" className="min-w-48 flex-1"><input value={text} onChange={(e) => setText(e.target.value)} /></Field>
                <Button variant="primary" disabled={!outcome} onClick={() => act('close', { outcome, note: text, files }, 'اتقفلت التذكرة')}>اقفل</Button>
              </div>
              <p className="mt-2 text-xs text-muted">التذكرة مش بتحرّك مخزون. لو القطعة رجعت أو اتعوضت، سجّلها من العمليات.</p>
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
