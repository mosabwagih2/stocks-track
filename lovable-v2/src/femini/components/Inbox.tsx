import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Inbox as InboxIcon, X, XCircle } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { actInbox, inboxFile, INBOX_KEY, readRows, type InboxItem } from '@/femini/data/cpanel/inbox';
import { fmtDateTime, isAdminUser } from '@/femini/data/cpanel/ops';
import { inboxVisible, useHeld, useInbox } from '@/femini/hooks/inbox';
import { sheetKind } from '@/femini/domain/sheetKind';
import { KIND_AR } from '@/femini/domain/inbox';
import { cairoDay } from '@/femini/domain/dates';
import { fmt } from '@/femini/cn';
import { Alert, Button, Card, Pill, ScrollList } from './ui';
import { CancelSheet, UploadSheet } from './OrderSheets';
import { SettleUpload } from './Collections';
import { useNavigate } from '@/femini/router';

type Open = { it: InboxItem; file: File; kind: 'pickup' | 'scan' | 'settle' } | { it: InboxItem; file?: File; kind: 'cancel' };
const SLOT_AR = { ops: 'بيك أب أو إسكان', returns: 'مرتجعات', settle: 'تسوية', cancel: 'إلغاء' } as const;
/** what the person sees an item as: the sheet's name, or «إلغاء gc8988» for a cancel request */
const label = (it: InboxItem) => (it.slot === 'cancel' ? `إلغاء ${it.ref ?? ''}` : it.fileName);

/**
 * The home page's «وصل من الواتساب»: sheets sent in the Femini groups, waiting to be uploaded. A pickup or a scan opens in
 * its usual upload screen with the file already in it (the kind is read from the file itself, never from the group's name);
 * nothing is saved until the person confirms there. A returns sheet opens in the return form (العمليات ← مرتجع) the same way.
 * Settlements are recorded by themselves on the admin's page
 * (useInboxAutoSettle); one that needs a look waits here with the reason. A cancel request (a message in the Operation
 * group asking to cancel an order) opens the usual «إلغاء أوردر» with the code, and the waybill photo when one came with it.
 */
export function InboxCard({ d }: { d: Derived }) {
  const on = inboxVisible();
  const q = useInbox(on); const held = useHeld(); const qc = useQueryClient();
  const [open, setOpen] = useState<Open | null>(null);
  const [err, setErr] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(0);
  const list = q.data ?? [];
  const waiting = list.filter((x) => x.status === 'new' || x.status === 'busy');
  const refresh = () => qc.invalidateQueries({ queryKey: INBOX_KEY });
  const nav = useNavigate();

  async function openItem(it: InboxItem) {
    setBusy(it.id); setErr((e) => ({ ...e, [it.id]: '' }));
    try {
      if (it.slot === 'cancel') {
        const file = it.fileId ? await inboxFile(it).catch(() => undefined) : undefined;   // no photo: the person adds one
        setOpen({ it, file, kind: 'cancel' }); setBusy(0); return;
      }
      const file = await inboxFile(it);
      const k = sheetKind(await readRows(file, it.slot === 'settle'));
      // a returns sheet opens in the return form (العمليات ← مرتجع), which reads it like a dropped file
      if (k === 'returns') { nav(`/operations?op=RTN&inbox=${it.id}`); setBusy(0); return; }
      if (it.slot === 'settle' || k === 'settle') {
        if (!isAdminUser()) throw new Error('ده شيت تسوية؛ المدير بس اللي يسجله.');
        setOpen({ it, file, kind: 'settle' });
      } else if (k === 'pickup' || k === 'scan') setOpen({ it, file, kind: k });
      else throw new Error(k ? `ده شيت ${KIND_AR[k]}؛ مش بيترفع من هنا لسه. نزّله وارفعه من مكانه.` : 'مش عارف نوع الملف ده (مش بيك أب ولا إسكان ولا مرتجع ولا تسوية).');
    } catch (e) { setErr((x) => ({ ...x, [it.id]: String((e as Error).message ?? e) })); }
    setBusy(0);
  }
  async function dismiss(it: InboxItem) {
    if (!window.confirm(`تجاهل «${label(it)}»؟ مش هيتعمل، وهيفضل في اللي اتعمل فيه حاجة.`)) return;
    await actInbox(it.id, 'dismiss', 'اتجاهل').catch((e) => setErr((x) => ({ ...x, [it.id]: String((e as Error).message) })));
    await refresh();
  }

  // closed by itself: someone uploaded the same sheet by hand (Inbox::closeUploaded); it can be brought back
  const byHand = list.filter((x) => x.status === 'done' && !x.doneBy && x.result.startsWith('اترفع بإيد')).slice(0, 10);
  const back = async (it: InboxItem) => { await actInbox(it.id, 'reopen').catch((e) => window.alert(String((e as Error).message))); await refresh(); };

  // a notice links to /?inbox=<id>: that sheet opens by itself, once
  const linked = useRef(false);
  useEffect(() => {
    if (linked.current || !list.length) return;
    const id = Number(new URLSearchParams(window.location.search).get('inbox'));
    const it = id ? waiting.find((x) => x.id === id) : undefined;
    linked.current = true;
    if (it) void openItem(it);
  });   // eslint-disable-line react-hooks/exhaustive-deps

  if (!on || (!waiting.length && !open)) return null;
  const done = (r: string) => { if (open) void actInbox(open.it.id, 'done', r).finally(refresh); };
  const sent = (it: InboxItem) => (it.sentAt ? cairoDay(it.sentAt) : undefined);

  return (
    <>
      {waiting.length > 0 && (
        <Card title={<span className="flex items-center gap-2"><InboxIcon className="size-4 text-accent" />وصل من الواتساب ({fmt(waiting.length)})</span>} hint="الشيتات وطلبات الإلغاء اللي اتبعتت في الجروبات. دوس «افتح» وراجع، ومفيش حاجة بتتسجل غير لما تأكد." fold="inbox">
          <ScrollList>
            {waiting.map((it) => {
              const why = it.slot === 'settle' ? held.get(it.id) : undefined;
              return (
                <div key={it.id} className="min-w-0 rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    {it.slot === 'cancel' ? <XCircle className="size-5 shrink-0 text-crit" /> : <FileSpreadsheet className="size-5 shrink-0 text-muted" />}
                    <span className="min-w-0 flex-1 basis-[calc(100%-2rem)] sm:basis-0"><b className="block truncate" dir="auto">{label(it)}</b>
                      <span className="text-xs text-muted">{it.sender || '—'} · {it.group} · {it.sentAt ? fmtDateTime(it.sentAt) : fmtDateTime(it.at)}</span></span>
                    <Pill tone={it.slot === 'settle' ? 'info' : it.slot === 'cancel' ? 'crit' : 'warn'}>{SLOT_AR[it.slot] ?? it.slot}</Pill>
                    <Button size="sm" variant="primary" className="max-sm:ms-auto max-sm:h-9 max-sm:px-4" disabled={busy === it.id || it.status === 'busy'} onClick={() => void openItem(it)}>{busy === it.id ? 'بيفتح…' : 'افتح'}</Button>
                    <Button size="sm" variant="ghost" className="max-sm:size-9 max-sm:p-0" aria-label="تجاهل" title="تجاهل" onClick={() => void dismiss(it)}><X className="size-4" /></Button>
                  </div>
                  {it.caption && <p className="mt-1.5 text-xs text-muted" dir="auto">«{it.caption}»</p>}
                  {it.slot === 'cancel' && <p className="mt-1.5 text-xs text-muted">{it.fileId ? 'جت معاه صورة.' : 'من غير صورة البوليصة: هتضيفها وانت بتلغي.'}{d.snap.orders.find((o) => o.ref === it.ref)?.status === 'cancelled' ? ' الأوردر ده ملغي خلاص؛ شيله بـ ✕.' : ''}</p>}
                  {it.slot === 'settle' && it.status === 'new' && !why && <p className="mt-1.5 text-xs text-muted">بتتسجل لوحدها لو كل حاجة فيها سليمة.</p>}
                  {it.status === 'busy' && <p className="mt-1.5 text-xs text-muted">بتتسجل دلوقتي…</p>}
                  {why && <Alert tone="warn" className="mt-2">ما اتسجلتش لوحدها: {why} افتحها وراجعها.</Alert>}
                  {err[it.id] && <Alert tone="crit" className="mt-2">{err[it.id]}</Alert>}
                </div>
              );
            })}
          </ScrollList>
          {byHand.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">اتقفلوا لوحدهم لأنهم اترفعوا بإيد ({fmt(byHand.length)})</summary>
            <ul className="grid divide-y divide-line pt-2">{byHand.map((it) => <li key={it.id} className="flex flex-wrap items-center gap-2 py-1.5"><span className="min-w-0 flex-1 truncate" dir="auto">{it.fileName}</span><span className="num text-xs text-muted">{it.result.split(' · ')[1] ?? ''}</span><Button size="sm" variant="ghost" onClick={() => void back(it)}>رجّعه</Button></li>)}</ul></details>}
        </Card>
      )}
      {open && (open.kind === 'pickup' || open.kind === 'scan') && <UploadSheet d={d} mode={open.kind} file={open.file} date={sent(open.it)} onDone={done} onClose={() => setOpen(null)} />}
      {open && open.kind === 'settle' && <SettleUpload d={d} file={open.file} onDone={done} onClose={() => setOpen(null)} />}
      {open && open.kind === 'cancel' && <CancelSheet d={d} initial={open.it.ref ?? ''} photo0={open.file} reason0={open.it.caption ? `من الواتساب: ${open.it.caption}`.slice(0, 200) : ''} onDone={(ref) => done(`اتلغى ${ref}`)} onClose={() => setOpen(null)} />}
    </>
  );
}
