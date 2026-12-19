import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, FileSpreadsheet, Inbox as InboxIcon, X } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { actInbox, inboxFile, INBOX_KEY, readRows, type InboxItem } from '@/femini/data/cpanel/inbox';
import { fmtDateTime, isAdminUser } from '@/femini/data/cpanel/ops';
import { inboxVisible, useHeld, useInbox } from '@/femini/hooks/inbox';
import { sheetKind } from '@/femini/domain/sheetKind';
import { KIND_AR } from '@/femini/domain/inbox';
import { cairoDay } from '@/femini/domain/dates';
import { fmt } from '@/femini/cn';
import { Alert, Button, Card, Pill } from './ui';
import { UploadSheet } from './OrderSheets';
import { SettleUpload } from './Collections';
import { useNavigate } from '@/femini/router';

type Open = { it: InboxItem; file: File; kind: 'pickup' | 'scan' | 'settle' };
const SLOT_AR = { ops: 'بيك أب أو إسكان', returns: 'مرتجعات', settle: 'تسوية' } as const;

/**
 * The home page's «وصل من الواتساب»: sheets sent in the Femini groups, waiting to be uploaded. A pickup or a scan opens in
 * its usual upload screen with the file already in it (the kind is read from the file itself, never from the group's name);
 * nothing is saved until the person confirms there. A returns sheet opens in the return form (العمليات ← مرتجع) the same way.
 * Settlements are recorded by themselves on the admin's page
 * (useInboxAutoSettle); one that needs a look waits here with the reason.
 */
export function InboxCard({ d }: { d: Derived }) {
  const on = inboxVisible();
  const q = useInbox(on); const held = useHeld(); const qc = useQueryClient();
  const [open, setOpen] = useState<Open | null>(null);
  const [err, setErr] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(0);
  const list = q.data ?? [];
  const waiting = list.filter((x) => x.status === 'new' || x.status === 'busy');
  const recent = list.filter((x) => x.status === 'done' || x.status === 'dismissed').slice(0, 4);
  const refresh = () => qc.invalidateQueries({ queryKey: INBOX_KEY });
  const nav = useNavigate();

  async function openItem(it: InboxItem) {
    setBusy(it.id); setErr((e) => ({ ...e, [it.id]: '' }));
    try {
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
    if (!window.confirm(`تجاهل «${it.fileName}»؟ مش هيترفع، وهيفضل في الملفات اللي اتعمل فيها حاجة.`)) return;
    await actInbox(it.id, 'dismiss', 'اتجاهل').catch((e) => setErr((x) => ({ ...x, [it.id]: String((e as Error).message) })));
    await refresh();
  }

  // «تمام»: done by hand (uploaded from its usual place, or nothing to do): it leaves the list, recorded as done by this person
  async function markDone(it: InboxItem) {
    if (!window.confirm(`«${it.fileName}» اتعمل؟ هيتشال من هنا ويتسجل إنه اتعمل.`)) return;
    await actInbox(it.id, 'done', 'تمام (اتعمل بإيده)').catch((e) => setErr((x) => ({ ...x, [it.id]: String((e as Error).message) })));
    await refresh();
  }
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
        <Card title={<span className="flex items-center gap-2"><InboxIcon className="size-4 text-accent" />وصل من الواتساب ({fmt(waiting.length)})</span>} hint="الشيتات اللي اتبعتت في الجروبات. دوس «افتح» وراجع، ومفيش حاجة بتتسجل غير لما تأكد.">
          <div className="grid gap-2">
            {waiting.map((it) => {
              const why = it.slot === 'settle' ? held.get(it.id) : undefined;
              return (
                <div key={it.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <FileSpreadsheet className="size-5 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1"><b className="block truncate" dir="auto">{it.fileName}</b>
                      <span className="text-xs text-muted">{it.sender || '—'} · {it.group} · {it.sentAt ? fmtDateTime(it.sentAt) : fmtDateTime(it.at)}</span></span>
                    <Pill tone={it.slot === 'settle' ? 'info' : 'warn'}>{SLOT_AR[it.slot]}</Pill>
                    <Button size="sm" variant="primary" disabled={busy === it.id || it.status === 'busy'} onClick={() => void openItem(it)}>{busy === it.id ? 'بيفتح…' : 'افتح'}</Button>
                    <Button size="sm" disabled={it.status === 'busy'} aria-label="تمام، اتعمل" title="تمام، اتعمل" onClick={() => void markDone(it)}><Check className="size-4" />تمام</Button>
                    <Button size="sm" variant="ghost" aria-label="تجاهل" title="تجاهل" onClick={() => void dismiss(it)}><X className="size-4" /></Button>
                  </div>
                  {it.caption && <p className="mt-1.5 text-xs text-muted" dir="auto">«{it.caption}»</p>}
                  {it.slot === 'settle' && it.status === 'new' && !why && <p className="mt-1.5 text-xs text-muted">بتتسجل لوحدها لو كل حاجة فيها سليمة.</p>}
                  {it.status === 'busy' && <p className="mt-1.5 text-xs text-muted">بتتسجل دلوقتي…</p>}
                  {why && <Alert tone="warn" className="mt-2">ما اتسجلتش لوحدها: {why} افتحها وراجعها.</Alert>}
                  {err[it.id] && <Alert tone="crit" className="mt-2">{err[it.id]}</Alert>}
                </div>
              );
            })}
            {recent.length > 0 && <p className="mt-1 text-xs text-muted">آخر اللي اتعمل: {recent.map((x) => `${x.fileName} ← ${x.status === 'done' ? x.result : x.result || 'اتجاهل'}${x.doneByName ? ` (${x.doneByName})` : ''}`).join(' · ')}</p>}
          </div>
        </Card>
      )}
      {open && open.kind !== 'settle' && <UploadSheet d={d} mode={open.kind} file={open.file} date={sent(open.it)} onDone={done} onClose={() => setOpen(null)} />}
      {open && open.kind === 'settle' && <SettleUpload d={d} file={open.file} onDone={done} onClose={() => setOpen(null)} />}
    </>
  );
}
