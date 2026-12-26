import { useMemo } from 'react';
import { Check, Plus } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import type { Loc } from '@/femini/domain/types';
import { qty } from '@/femini/domain/ledger';
import { LOC_AR, sortColors } from '@/femini/domain/constants';
import { cn, fmt } from '@/femini/cn';
import { Thumb } from './Thumb';
import { Button, Empty } from './ui';

interface Cell { sku: string; size: string; q: number }
/** what one stock state holds: by model (the most pieces first), then colour, then size. Items it does not hold are left out. */
export function piecesIn(d: Derived, loc: Loc) {
  const by = new Map<string, Map<string, Cell[]>>();
  for (const s of d.snap.skus) {
    const q = qty(d.snap.balances, s.id, loc); if (q <= 0) continue;
    const m = by.get(s.model) ?? by.set(s.model, new Map()).get(s.model)!; (m.get(s.color) ?? m.set(s.color, []).get(s.color)!).push({ sku: s.id, size: s.size, q });
  }
  const at = new Map(d.snap.sizes.map((z, i) => [z, i])); const sum = (cs: Cell[]) => cs.reduce((a, c) => a + c.q, 0);
  return [...by].map(([model, m]) => ({ model, total: sum([...m.values()].flat()), colors: sortColors([...m.keys()]).map((color) => ({ color, cells: m.get(color)!.sort((a, b) => (at.get(a.size) ?? 99) - (at.get(b.size) ?? 99)) })) }))
    .sort((a, b) => b.total - a.total || a.model.localeCompare(b.model));
}

/**
 * Every piece in a stock state, in sight: model, colour, size and how many of each. With `onAdd` it is also how an operation
 * is filled: a tap on a size adds all of its pieces, or the whole model, or everything.
 */
export function StatePieces({ d, loc, onAdd, picked }: { d: Derived; loc: Loc; onAdd?: (items: { sku: string; q: number }[]) => void; /** already in the operation */ picked?: Map<string, number> }) {
  const models = useMemo(() => piecesIn(d, loc), [d, loc]);
  const left = (c: Cell) => Math.max(0, c.q - (picked?.get(c.sku) ?? 0));
  const rest = (cs: Cell[]) => cs.map((c) => ({ sku: c.sku, q: left(c) })).filter((x) => x.q > 0);
  if (!models.length) return <Empty>مفيش ولا قطعة في «{LOC_AR[loc]}» دلوقتي.</Empty>;
  const all = models.flatMap((m) => m.colors.flatMap((c) => c.cells)); const todo = rest(all); const n = todo.reduce((a, x) => a + x.q, 0);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {onAdd && <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">دوس على المقاس يتضاف بكل قطعه.</p>
        <Button size="sm" variant="primary" disabled={!n} onClick={() => onAdd(todo)}>{n ? <><Plus className="size-4" /> ضيف كل القطع ({fmt(n)})</> : <><Check className="size-4" /> كل القطع اتضافت</>}</Button>
      </div>}
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">{models.map((m) => { const mine = rest(m.colors.flatMap((c) => c.cells)); return (
        <li key={m.model} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-xl border border-line bg-surface p-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Thumb model={d.modelMap.get(m.model)} size={40} className="shrink-0" />
            <span className="min-w-28 flex-1 truncate"><b>{m.model}</b> <span className="text-sm text-muted">{d.modelMap.get(m.model)?.name}</span></span>
            <b className="text-sm whitespace-nowrap"><span className="num text-lg">{fmt(m.total)}</span> قطعة</b>
            {onAdd && mine.length > 0 && <Button size="sm" onClick={() => onAdd(mine)}><Plus className="size-4" /> الموديل كله</Button>}
          </div>
          <dl className="grid gap-1.5">{m.colors.map((c) => (
            <div key={c.color} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <dt className="w-16 shrink-0 sm:w-24 truncate text-sm">{c.color}</dt>
              <dd className="flex flex-wrap gap-1.5">{c.cells.map((x) => { const done = !!picked && left(x) === 0; const body = <><span>{x.size}</span><b className="num">×{fmt(x.q)}</b></>; return onAdd
                ? <button key={x.sku} type="button" disabled={done} onClick={() => onAdd(rest([x]))} aria-label={`ضيف ${m.model} ${c.color} ${x.size}: ${left(x)}`} className={cn('inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm transition', done ? 'border-good/40 bg-good/10 text-good' : 'border-line2 bg-lav hover:border-accent')}>{done && <Check className="size-3.5" />}{body}</button>
                : <span key={x.sku} className="inline-flex items-center gap-1.5 rounded-lg bg-lav px-2.5 py-1 text-sm">{body}</span>; })}</dd>
            </div>))}</dl>
        </li>); })}</ul>
    </div>
  );
}
