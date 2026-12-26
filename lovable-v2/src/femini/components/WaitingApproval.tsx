import { FixPanel } from '@/femini/components/DeliveryFix';
import { useState } from 'react';
import { ClipboardCheck, ExternalLink, PackageOpen, RotateCcw, Shuffle } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { useMarketData, useMarketView } from '@/femini/hooks/market';
import { serverEdition } from '@/femini/data';
import { myWaiting } from '@/femini/data/waiting';
import { useNavigate } from '@/femini/router';
import { Alert, Button, Card, Pill, ScrollList, Sheet } from '@/femini/components/ui';
import { ReviewReturnSheet, type CountedReturn } from '@/femini/components/Market';
import { OpForm } from '@/femini/pages/Operations';
import { fmt } from '@/femini/cn';
import { fmtDateTime } from '@/femini/data/cpanel/ops';
import type { Waiting } from '@/femini/domain/waiting';

const ICON = { RTN: RotateCcw, MKR: RotateCcw, SWP: Shuffle, FDF: PackageOpen } as const;

/**
 * One request in a card over the page: who asked, what changes, and the answer in its foot. After an answer it
 * closes and the page stays as it was. Only the link on top goes to the page.
 */
function RequestCard({ d, x, onAnswered, onClose }: { d: Derived; x: Waiting; onAnswered: (id: string) => void; onClose: () => void }) {
  const nav = useNavigate(); const mk = useMarketData(); const v = useMarketView(d, mk.data);
  const top = (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
      <span className="me-auto text-sm text-muted">من <b className="text-ink"><bdi>{x.by}</bdi></b> · <bdi dir="ltr">{fmtDateTime(x.at)}</bdi></span>
      <Button size="sm" variant="ghost" onClick={() => nav(x.link)}><ExternalLink className="size-4" /> {x.kind === 'MKR' ? 'افتح صفحة أمازون ونون' : x.kind === 'FDF' ? 'افتح توريدات المصنع' : 'افتح صفحة العمليات'}</Button>
    </div>);
  const gone = <Sheet card title={x.title} onClose={onClose}>{top}<Alert tone="info">الطلب ده مش مستني دلوقتي: اترد عليه أو اتشال.</Alert></Sheet>;
  if (x.kind === 'MKR') {
    const p = (d.snap.mkposts ?? []).find((m) => m.id === x.key);
    if (!p || p.ret || p.count?.state !== 'pending') return gone;
    const r: CountedReturn = v?.returns.find((e) => e.id === x.key) ?? { id: p.id, ch: p.ch, order: p.order, code: p.code, qty: p.qty, of: p.qty, pieces: [], status: '', date: '', reason: '', count: p.count };
    return <ReviewReturnSheet d={d} r={r} card top={top} onClose={onClose} onAnswered={() => onAnswered(x.key)} />;
  }
  if (x.kind === 'FDF') {
    const del = (d.snap.deliveries ?? []).find((m) => m.id === x.key);
    return del?.fix ? <Sheet card="wide" title={x.title} onClose={onClose}>{top}<FixPanel d={d} x={del} onAnswered={() => onAnswered(x.key)} /></Sheet> : gone;
  }
  const draft = (d.snap.drafts ?? []).find((m) => m.id === x.key);
  if (!draft) return gone;
  return <OpForm d={d} type={x.kind} draft={draft} onBack={onClose} onSent={onClose} onDone={onClose} onAnswered={onAnswered} onOpen={() => undefined}
    card={(body, foot) => <Sheet card={x.kind === 'RTN' ? 'wide' : true} title={x.title} onClose={onClose} footer={foot}>{top}{body}</Sheet>} />;
}

/** The home page's «مستني موافقتك»: returns and size swaps waiting for the user's approval, answered in a card over the page; and what they sent (waiting, or sent back to fix). */
export function WaitingApproval({ d }: { d: Derived }) {
  const [open, setOpen] = useState<Waiting | null>(null);
  if (!serverEdition) return null;
  const { todo, mine } = myWaiting(d);
  const answered = (id: string) => setOpen((cur) => (cur?.key === id ? null : cur));   // unless another one was opened meanwhile
  const row = (x: Waiting, act: boolean) => { const I = ICON[x.kind]; return (
    <button key={x.key} type="button" aria-haspopup="dialog" onClick={() => setOpen(x)} className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line p-3 text-start hover:bg-lav">
      <I className={act ? 'size-5 shrink-0 text-warn' : 'size-5 shrink-0 text-muted'} />
      <span className="min-w-0 flex-1 basis-44"><b className="block truncate">{x.title}</b><span className="text-xs text-muted">{x.by} · {fmtDateTime(x.at)}</span></span>
      <bdi dir="rtl" className="text-sm tabular-nums">{x.size}</bdi>
      {act ? <Pill tone="warn">راجع ووافق</Pill> : x.back ? <Pill tone="crit">رجع للتعديل</Pill> : <Pill>مستني الطرف التاني</Pill>}
    </button>); };
  return (
    <>
      {(todo.length > 0 || mine.length > 0) && <Card title={todo.length ? `مستني موافقتك (${fmt(todo.length)})` : `طلباتك (${fmt(mine.length)})`} hint={todo.length ? 'المرتجعات وتبديل المقاس واعتراضات التوريد اللي مستنيين ردّك. دوس على أي واحد تراجعه وتوافق عليه هنا.' : undefined} fold="waiting">
        {todo.length > 0 && <ScrollList>{todo.map((x) => row(x, true))}</ScrollList>}
        {todo.length > 0 && mine.length > 0 && <p className="mt-3 mb-2 flex items-center gap-1.5 text-xs text-muted"><ClipboardCheck className="size-3.5" /> طلباتك ({fmt(mine.length)})</p>}
        {mine.length > 0 && <ScrollList>{mine.map((x) => row(x, false))}</ScrollList>}
      </Card>}
      {open && <RequestCard key={open.key} d={d} x={open} onAnswered={answered} onClose={() => setOpen(null)} />}
    </>
  );
}
