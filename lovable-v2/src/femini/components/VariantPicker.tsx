import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Field } from './ui';
import type { Derived } from '@/femini/hooks/data';
import type { Loc } from '@/femini/domain/types';
import { qty } from '@/femini/domain/ledger';
import { LOC_AR, sortColors } from '@/femini/domain/constants';
import { Thumb } from './Thumb';
import { photoUrls, usePreload, usePreloadAll } from './preloadPhotos';

/** model -> color -> size selectors (three separate fields, never a typed code) */
export function VariantPicker({ d, onAdd, from, pick, addLabel, emptyQty, narrow }: { d: Derived; onAdd: (sku: string, q: number) => void; from?: Loc; /** choose a variant only: no quantity */ pick?: boolean; addLabel?: string;
  /** the quantity starts empty (and empties again after each add); «إضافة» waits for a number */ emptyQty?: boolean; /** inside a card: two columns at any screen width */ narrow?: boolean }) {
  // with a stock state to take from, every choice says how many pieces it has there; except for «جاهز», what has none is left out
  const have = useMemo(() => { const m = new Map<string, number>(); if (from) for (const s of d.snap.skus) { const n = qty(d.snap.balances, s.id, from); for (const k of [s.model, `${s.model}|${s.color}`, s.id]) m.set(k, (m.get(k) ?? 0) + n); } return m; }, [d, from]);
  const only = !!from && from !== 'READY'; const has = (k: string) => !only || (have.get(k) ?? 0) > 0; const n = (k: string) => (from ? ` (${have.get(k) ?? 0})` : '');
  const models = d.modelOrder.filter(has);
  const [chosen, setModel] = useState(''); const model = models.includes(chosen) ? chosen : models[0] ?? ''; const [color, setColor] = useState(''); const [size, setSize] = useState(''); const [q, setQ] = useState<number | ''>(emptyQty ? '' : 1);
  const ms = useMemo(() => d.snap.skus.filter((s) => s.model === model && (!only || (have.get(s.id) ?? 0) > 0)), [d, model, only, have]);
  const colors = useMemo(() => sortColors([...new Set(ms.map((s) => s.color))]), [ms]);
  const sizes = useMemo(() => d.snap.sizes.filter((z) => ms.some((s) => s.size === z)), [d, ms]);
  const c = colors.includes(color) ? color : colors[0] ?? ''; const here = only ? sizes.filter((x) => ms.some((s) => s.color === c && s.size === x)) : sizes;
  const z = here.includes(size) ? size : here[0] ?? '';
  const sku = ms.find((s) => s.color === c && s.size === z);
  usePreloadAll(d); usePreload(photoUrls(d.modelMap.get(model)), []);   // this model's colours go ahead of the others: ready before one is chosen
  if (only && !models.length) return null;
  return (
    <div className="grid gap-2 rounded-xl border border-line bg-lav p-3">
      <div className={narrow ? 'grid grid-cols-2 items-end gap-2' : pick ? 'grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]' : 'grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto]'}>
        <Field label="الموديل"><select value={model} onChange={(e) => setModel(e.target.value)}>{models.map((m) => <option key={m} value={m}>{m} · {d.modelMap.get(m)?.name}{n(m)}</option>)}</select></Field>
        <Field label="اللون"><select value={c} onChange={(e) => setColor(e.target.value)}>{colors.map((x) => <option key={x} value={x}>{x}{n(`${model}|${x}`)}</option>)}</select></Field>
        <Field label="المقاس"><select value={z} onChange={(e) => setSize(e.target.value)}>{here.map((x) => <option key={x} value={x}>{x}{n(ms.find((s) => s.color === c && s.size === x)?.id ?? '')}</option>)}</select></Field>
        {!pick && <Field label="الكمية"><input type="number" min={1} inputMode="numeric" value={q} placeholder={emptyQty ? 'العدد' : undefined}
          onChange={(e) => setQ(emptyQty ? (e.target.value.trim() === '' ? '' : Math.max(0, Math.floor(+e.target.value || 0)) || '') : Math.max(1, Math.floor(+e.target.value || 1)))}
          onKeyDown={(e) => { if (e.key === 'Enter' && sku && q) { onAdd(sku.id, q); if (emptyQty) setQ(''); } }} className={narrow ? 'w-full' : 'w-20'} /></Field>}
        <Button variant="primary" disabled={!sku || (!pick && !q)} onClick={() => { if (!sku || (!pick && !q)) return; onAdd(sku.id, pick ? 1 : (q as number)); if (emptyQty) setQ(''); }} className={narrow ? 'col-span-2' : undefined}><Plus className="size-4" /> {addLabel ?? 'إضافة'}</Button>
      </div>
      {sku && <p className="flex items-center gap-2 text-xs text-muted"><Thumb model={d.modelMap.get(model)} color={c} size={52} />{from ? `المتاح في ${LOC_AR[from]}` : 'جاهز حاليًا'}: <b className="font-mono">{qty(d.snap.balances, sku.id, from ?? 'READY')}</b></p>}
    </div>
  );
}
