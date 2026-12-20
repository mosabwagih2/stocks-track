import { ClipboardCheck, RotateCcw, Shuffle } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { serverEdition } from '@/femini/data';
import { actor } from '@/femini/data/repo';
import { approvesReturns, canSwap, swapSide } from '@/femini/access';
import { useNavigate } from '@/femini/router';
import { Card, Pill, ScrollList } from '@/femini/components/ui';
import { fmt } from '@/femini/cn';
import { fmtDateTime } from '@/femini/data/cpanel/ops';
import { waitingItems, type Waiting } from '@/femini/domain/waiting';

const ICON = { RTN: RotateCcw, MKR: RotateCcw, SWP: Shuffle } as const;

/** The home page's «مستني موافقتك»: returns and size swaps waiting for the user's approval, one click away; and what they sent (waiting, or sent back to fix). */
export function WaitingApproval({ d }: { d: Derived }) {
  const nav = useNavigate();
  if (!serverEdition) return null;
  const { todo, mine } = waitingItems(d.snap.drafts ?? [], d.snap.mkposts ?? [], { approvesReturns: approvesReturns(), swaps: canSwap(), side: swapSide(), name: actor() });
  if (!todo.length && !mine.length) return null;
  const row = (x: Waiting, act: boolean) => { const I = ICON[x.kind]; return (
    <button key={x.key} onClick={() => nav(x.link)} className="flex w-full items-center gap-3 rounded-xl border border-line p-3 text-start hover:bg-lav">
      <I className={act ? 'size-5 shrink-0 text-warn' : 'size-5 shrink-0 text-muted'} />
      <span className="min-w-0 flex-1"><b className="block truncate">{x.title}</b><span className="text-xs text-muted">{x.by} · {fmtDateTime(x.at)}</span></span>
      <span className="num text-sm">{x.size}</span>
      {act ? <Pill tone="warn">راجع ووافق</Pill> : x.back ? <Pill tone="crit">رجع للتعديل</Pill> : <Pill>مستني الطرف التاني</Pill>}
    </button>); };
  return (
    <Card title={todo.length ? `مستني موافقتك (${fmt(todo.length)})` : `طلباتك (${fmt(mine.length)})`} hint={todo.length ? 'المرتجعات وتبديل المقاس اللي مستنيين ردّك. دوس على أي واحد تفتحه.' : undefined} fold="waiting">
      {todo.length > 0 && <ScrollList>{todo.map((x) => row(x, true))}</ScrollList>}
      {todo.length > 0 && mine.length > 0 && <p className="mt-3 mb-2 flex items-center gap-1.5 text-xs text-muted"><ClipboardCheck className="size-3.5" /> طلباتك ({fmt(mine.length)})</p>}
      {mine.length > 0 && <ScrollList>{mine.map((x) => row(x, false))}</ScrollList>}
    </Card>
  );
}
