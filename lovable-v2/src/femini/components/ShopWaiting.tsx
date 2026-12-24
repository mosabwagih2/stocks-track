import { useState } from 'react';
import { ExternalLink, Store } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { serverEdition } from '@/femini/data';
import { actor } from '@/femini/data/repo';
import { confirmsShopSupply } from '@/femini/access';
import { useNavigate } from '@/femini/router';
import { Button, Card, Pill, ScrollList } from '@/femini/components/ui';
import { fmt } from '@/femini/cn';
import { dmy } from '@/femini/domain/dates';
import { shopWaiting } from '@/femini/domain/waiting';
import { DocDetails } from '@/femini/components/DocDetails';
import { ShopDetails } from '@/femini/components/ShopDetails';
import type { Doc } from '@/femini/domain/types';

/** The home page's shop supplies waiting for «اتسلم»: opened, checked and confirmed here by whoever may (never by whoever recorded it), and followed by whoever sent them. */
export function ShopWaiting({ d }: { d: Derived }) {
  const nav = useNavigate();
  const [open, setOpen] = useState<string | null>(null);   // the supply shown over the page
  const { todo, mine } = shopWaiting(d.snap.docs, { name: serverEdition ? actor() : '', confirms: (by) => confirmsShopSupply(by, actor()) });
  const doc = open ? d.snap.docs.find((x) => x.no === open) : undefined;
  if (!todo.length && !mine.length && !doc) return null;
  // one way to confirm: open the supply, check it, tick, confirm
  const row = (x: Doc, can: boolean) => (
    <button key={x.no} type="button" aria-haspopup="dialog" onClick={() => setOpen(x.no)} className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line p-3 text-start hover:bg-lav">
      <Store className={can ? 'size-5 shrink-0 text-warn' : 'size-5 shrink-0 text-muted'} />
      <span className="min-w-0 flex-1 basis-44"><b className="block truncate">{String(x.hdr.shop ?? '')}</b><span className="text-xs text-muted"><bdi dir="ltr" className="font-mono">{x.no}</bdi> · {x.by} · {dmy(x.date)}</span></span>
      <bdi dir="rtl" className="text-sm tabular-nums">{fmt(x.lines.reduce((a, l) => a + l.qty, 0))} قطعة</bdi>
      {can ? <Pill tone="warn">راجع واستلم</Pill> : <Pill>مستني حد تاني يأكّد</Pill>}
    </button>);
  return (
    <Card title={`توريدات محل مستنية تأكيد التسليم (${fmt(todo.length + mine.length)})`} hint="افتح التوريد لما يوصل المحل: وصل كله، أو وصل مع تعديل، أو ما وصلش. اللي سجّله مش هو اللي يرد عليه.">
      <ScrollList>{[...todo.map((x) => row(x, true)), ...mine.map((x) => row(x, false))]}</ScrollList>
      {doc && (doc.type === 'SHP' || doc.type === 'SRT' ? <ShopDetails key={doc.no} card d={d} doc={doc} onClose={() => setOpen(null)} onOpen={setOpen}
        link={<Button size="sm" variant="ghost" onClick={() => nav('/operations?tab=shops')}><ExternalLink className="size-4" /> افتح صفحة العمليات</Button>} />
        : <DocDetails key={doc.no} d={d} doc={doc} onClose={() => setOpen(null)} onOpen={setOpen} />)}
    </Card>
  );
}
