import { useDeferredValue, useMemo, useState } from 'react';
import { PackageSearch } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { Button, Empty, Pill, Sheet } from '@/femini/components/ui';
import { fmt } from '@/femini/cn';
import { LOC_AR } from '@/femini/domain/constants';
import { qty } from '@/femini/domain/ledger';
import { skuCode } from '@/femini/domain/orders';
import { findStock } from '@/femini/domain/stock';
import { useNavigate } from '@/femini/router';

const SHOW = 40;

/** A button in the header of every page: type an item's code and read its balance beside the work that is open. It only reads. */
export function QuickStock({ d }: { d: Derived }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm text-muted transition hover:bg-lav" aria-label="رصيد سريع" title="رصيد سريع: اكتب الكود وشوف الرصيد">
        <PackageSearch className="size-4" /><span className="hidden lg:inline">رصيد</span>
      </button>
      {open && <Panel d={d} onClose={() => setOpen(false)} />}
    </>
  );
}

function Panel({ d, onClose }: { d: Derived; onClose: () => void }) {
  const nav = useNavigate(); const [q, setQ] = useState(''); const dq = useDeferredValue(q);
  const hits = useMemo(() => findStock(d.snap.skus, dq), [d, dq]);
  const ready = hits.reduce((a, k) => a + qty(d.snap.balances, k.id, 'READY'), 0);
  return (
    <Sheet title="رصيد سريع" onClose={onClose}>
      <input data-autofocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب الكود، مثلًا SH2 GRY XL" aria-label="كود الصنف" className="w-full" />
      {!dq.trim() ? <p className="text-sm text-muted">اكتب الموديل، أو الموديل واللون والمقاس. الصفحة اللي وراك هتفضل زي ما هي لما تقفل.</p>
        : !hits.length ? <Empty>مفيش صنف بالكود ده.</Empty> : <>
          <p className="text-sm text-muted"><b className="num text-ink">{fmt(hits.length)}</b> صنف · <b className="num text-ink">{fmt(ready)}</b> قطعة جاهزة للبيع</p>
          <ul className="grid gap-2">{hits.slice(0, SHOW).map((k) => {
            const r = qty(d.snap.balances, k.id, 'READY'); const asked = d.openAll[k.id] ?? 0;
            const rest = (['DIRTY', 'FACTORY', 'SCRAP', 'LOST'] as const).map((l) => [l, qty(d.snap.balances, k.id, l)] as const).filter(([, n]) => n);
            return (
              <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-surface p-3">
                <span className="min-w-0 flex-1"><b className="block">{k.model} · {k.color} · {k.size}</b><bdi dir="ltr" className="font-mono text-xs text-muted">{skuCode(k)}</bdi></span>
                <span className="text-end"><b className={`num block text-xl ${r <= 0 || r < asked ? 'text-crit' : ''}`}>{fmt(r)}</b><span className="text-xs text-muted">{LOC_AR.READY}</span></span>
                {(rest.length > 0 || asked > 0) && <span className="flex w-full flex-wrap gap-1.5">{asked > 0 && <Pill tone={r < asked ? 'crit' : 'info'}>مطلوب في أوردرات مفتوحة {fmt(asked)}</Pill>}{rest.map(([l, n]) => <Pill key={l}>{LOC_AR[l]} {fmt(n)}</Pill>)}</span>}
              </li>);
          })}</ul>
          {hits.length > SHOW && <p className="text-xs text-muted">ظاهر أول {SHOW} صنف. زوّد اللون أو المقاس عشان تضيّق البحث.</p>}
          <Button onClick={() => { onClose(); nav(`/stock?q=${encodeURIComponent(hits[0].model)}`); }}>افتح {hits[0].model} في صفحة المخزون</Button>
        </>}
    </Sheet>
  );
}
