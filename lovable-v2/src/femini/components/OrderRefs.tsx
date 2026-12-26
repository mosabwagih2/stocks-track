import { useState } from 'react';
import { Search } from 'lucide-react';
import { useNavigate } from '@/femini/router';
import { MK_NAME } from '@/femini/domain/market';
import { refsText, type DocRef } from '@/femini/domain/docRefs';
import { fmt } from '@/femini/cn';
import { Button, Chip, Pill } from './ui';
import { Photo } from './shared';

/** In a list: the first order of an operation (its code and waybill, or its Amazon / noon number) and how many more. */
export function RefsCell({ refs }: { refs: DocRef[] }) {
  const r = refs[0]; if (!r) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex max-w-64 flex-wrap items-center gap-x-1.5 gap-y-0.5">
      {r.ch && <span className="text-xs text-muted">{MK_NAME[r.ch]}</span>}
      <bdi dir="ltr" className="font-mono text-xs break-all">{r.code || r.waybill}</bdi>
      {r.code && r.waybill && <bdi dir="ltr" className="font-mono text-xs text-muted">{r.waybill}</bdi>}
      {refs.length > 1 && <span className="text-xs text-muted">و{fmt(refs.length - 1)} كمان</span>}
    </span>
  );
}

/** what an order of a return can have come back with, for filtering */
export type MarkKind = 'ml' | 'mp' | 'md' | 'mx' | 'swaps' | 'nEx';
export const MARK_KINDS: [MarkKind, string][] = [['ml', 'مفقود'], ['mp', 'تسليم جزئي'], ['md', 'نضافة'], ['mx', 'هالك'], ['swaps', 'رجع مختلف'], ['nEx', 'قطع زيادة']];

const STEP = 50;
/** On an operation: every order it is about, with its waybill, a search when there are many, and the way to each one. */
export function OrderRefs({ refs }: { refs: DocRef[] }) {
  const nav = useNavigate(); const [q, setQ] = useState(''); const [n, setN] = useState(STEP); const [kind, setKind] = useState<MarkKind | null>(null);
  if (!refs.length) return null;
  const w = q.trim().toLowerCase(); const list = refs.filter((r) => (!w || refsText([r]).includes(w)) && (!kind || (r.marks?.[kind] ?? 0) > 0));
  const kinds = MARK_KINDS.map(([k, label]) => [k, label, refs.filter((r) => (r.marks?.[k] ?? 0) > 0).length] as const).filter((x) => x[2] > 0);
  const to = (r: DocRef) => (r.ch ? `/market?order=${encodeURIComponent(`${r.ch}|${r.code}`)}` : r.live ? `/orders?ref=${encodeURIComponent(r.code)}` : '');
  return (
    <section aria-label="البوالص والأوردرات" className="grid gap-2">
      <h3 className="text-sm font-semibold">البوالص والأوردرات <span className="font-normal text-muted">· {fmt(refs.length)}</span></h3>
      {refs.length > 8 && <div className="relative"><Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="رقم الأوردر أو البوليصة" aria-label="بحث في الأوردرات" className="w-full ps-9" /></div>}
      {refs.length > 1 && kinds.length > 0 && <div className="flex flex-wrap gap-1.5"><Chip pressed={!kind} onClick={() => setKind(null)}>الكل ({fmt(refs.length)})</Chip>{kinds.map(([k, label, c]) => <Chip key={k} pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{label} ({fmt(c)})</Chip>)}</div>}
      <ul className="grid max-h-80 divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface">
        {list.slice(0, n).map((r) => { const m = r.marks; const go = to(r); return (
          <li key={`${r.ch ?? ''}|${r.code || r.waybill}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
            {r.ch && <Pill tone={r.ch === 'AMAZON' ? 'warn' : 'info'}>{MK_NAME[r.ch]}</Pill>}
            {r.code && <span className="inline-flex items-center gap-1.5"><span className="text-xs text-muted">أوردر</span><bdi dir="ltr" className="font-mono font-semibold break-all select-all">{r.code}</bdi></span>}
            {r.waybill && <span className="inline-flex items-center gap-1.5"><span className="text-xs text-muted">بوليصة</span><bdi dir="ltr" className="font-mono select-all">{r.waybill}</bdi></span>}
            {!!r.items?.length && <bdi dir="ltr" className="font-mono text-xs break-all text-muted">{r.items.join('، ')}</bdi>}
            {m && !m.plain && <span className="flex flex-wrap gap-1">{m.swaps > 0 && <Pill tone="info">رجع مختلف {m.swaps}</Pill>}{m.nEx > 0 && <Pill tone="info">قطع زيادة {m.nEx}</Pill>}{m.md > 0 && <Pill tone="warn">نضافة {m.md}</Pill>}{m.mx > 0 && <Pill tone="crit">هالك {m.mx}</Pill>}{m.ml > 0 && <Pill tone="crit">مفقود {m.ml}</Pill>}{m.mp > 0 && <Pill tone="info">تسليم جزئي {m.mp}</Pill>}</span>}
            {r.early && <Pill tone="info">اتسجل قبل الشيت</Pill>}
            {r.photos?.map((id) => <Photo key={id} path={`srvfile:${id}`} zoom className="size-12 rounded-lg border border-line object-cover" />)}
            {go && <Button size="sm" variant="ghost" className="ms-auto" onClick={() => nav(go)}>افتح الأوردر</Button>}
          </li>); })}
        {!list.length && <li className="px-3 py-2 text-sm text-muted">مفيش أوردر بالرقم ده في العملية.</li>}
      </ul>
      {list.length > n && <div><Button size="sm" variant="ghost" onClick={() => setN((v) => v + STEP)}>عرض {fmt(Math.min(STEP, list.length - n))} كمان</Button></div>}
    </section>
  );
}
