/** The factory's own fields: a decimal typed freely (.1, 0.01, .0001) and sizes picked from a drop-down list, several at once, colours one per line. */
import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { cn } from '@/femini/cn';
import { toLatinDigits } from '@/femini/digits';
import { isFreeSize } from '@/femini/domain/freeSize';

const n = (x: unknown) => Number(x) || 0;
const show = (v: number | string) => (typeof v === 'string' ? v : v ? String(v) : '');
/** digits and one dot, as typed */
export const cleanDecimal = (raw: string) => { const s = toLatinDigits(raw).replace(/[^\d.]/g, ''); const i = s.indexOf('.'); return i < 0 ? s : s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, ''); };

/** Keeps the text as typed («.», «0.0») while the parent holds a number; a number field dropped the half-typed ones. */
export function DecInput({ value, onChange, className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & { value: number | string; onChange: (v: string) => void }) {
  const [s, setS] = useState(show(value));
  const shown = typeof value === 'number' && n(s) === value ? s : show(value);
  return <input {...p} type="text" inputMode="decimal" autoComplete="off" dir="ltr" value={shown} className={cn('text-center font-mono tabular-nums', className)}
    onChange={(e) => { const v = cleanDecimal(e.target.value); setS(v); onChange(v); }} />;
}

const FREE = 'Free Size';
/** one free size in the list, whatever way it was written («فري سايز», «FREE SIZE»); a model that has an older spelling keeps it */
export const sizeOptions = (value: string[], more: string[] = []) => { const mine = value.find(isFreeSize); return [...new Set([...SIZES, ...more, ...value].map((z) => (isFreeSize(z) ? mine ?? FREE : z)))]; };
export const SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', FREE];
/** sizes in the list's order; one that is not in the list goes last */
export const sortSizes = (xs: string[], all: string[]) => [...xs].sort((a, b) => (all.indexOf(a) + 1 || 999) - (all.indexOf(b) + 1 || 999));

export function SizePicker({ value, onChange, more = [] }: { value: string[]; onChange: (v: string[]) => void; /** sizes used elsewhere */ more?: string[] }) {
  const [open, setOpen] = useState(false); const [extra, setExtra] = useState(''); const box = useRef<HTMLDivElement>(null);
  const all = sizeOptions(value, more); const label = (z: string) => (isFreeSize(z) ? FREE : z);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', out); return () => document.removeEventListener('pointerdown', out);
  }, [open]);
  const toggle = (z: string) => onChange(value.includes(z) ? value.filter((x) => x !== z) : sortSizes([...value, z], all));
  const add = () => { const z = label(extra.trim()); if (z && !value.includes(z)) onChange([...value, z]); setExtra(''); };
  return (
    <div ref={box} className="relative grid content-start gap-1.5 text-xs font-medium text-muted" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      المقاسات
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label="المقاسات" onClick={() => setOpen(!open)}
        className={cn('flex min-h-[38px] w-full items-center gap-2 rounded-[0.625rem] border bg-surface px-3 py-2 text-start text-sm text-ink', open ? 'border-accent' : 'border-line2')}>
        <span className={cn('flex-1', !value.length && 'text-muted')}>{value.length ? <bdi>{value.map(label).join('، ')}</bdi> : 'اختار المقاسات…'}</span><ChevronDown className="size-4 shrink-0" />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 min-w-52 rounded-xl border border-line bg-surface p-1.5 text-sm text-ink shadow-pop">
          <div role="listbox" aria-multiselectable="true" aria-label="المقاسات" className="max-h-60 overflow-y-auto">
            {all.map((z) => (
              <button key={z} type="button" role="option" aria-selected={value.includes(z)} onClick={() => toggle(z)} className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start hover:bg-lav', value.includes(z) && 'font-semibold text-accent')}>
                <input type="checkbox" readOnly tabIndex={-1} aria-hidden checked={value.includes(z)} className="pointer-events-none" /><bdi>{label(z)}</bdi>
              </button>
            ))}
          </div>
          <div className="mt-1 flex gap-1.5 border-t border-line pt-1.5">
            <input value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} placeholder="مقاس تاني…" aria-label="مقاس تاني" className="min-w-0 flex-1" />
            <button type="button" onClick={add} aria-label="ضيف المقاس" className="rounded-lg px-2 text-accent hover:bg-lav"><Plus className="size-4" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

/** colours, one box each: «+ لون» (or Enter) opens another */
export function ColorList({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const box = useRef<HTMLDivElement>(null); const list = value.length ? value : [''];
  const add = () => { onChange([...list, '']); requestAnimationFrame(() => box.current?.querySelector<HTMLInputElement>('span:last-of-type > input')?.focus()); };
  return (
    <div ref={box} role="group" aria-label="الألوان" className="grid content-start gap-1.5 text-xs font-medium text-muted sm:col-span-2">
      الألوان
      <div className="flex flex-wrap items-center gap-2">
        {list.map((c, i) => (
          <span key={i} className="relative">
            <input value={c} onChange={(e) => onChange(list.map((x, k) => (k === i ? e.target.value : x)))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (c.trim()) add(); } }} placeholder="اسم اللون" aria-label={`اللون ${i + 1}`} className="w-36 pe-8" />
            {list.length > 1 && <button type="button" onClick={() => onChange(list.filter((_, k) => k !== i))} aria-label={`شيل ${c || 'اللون'}`} className="absolute inset-y-0 end-2 hover:text-crit"><Trash2 className="size-3.5" /></button>}
          </span>
        ))}
        <button type="button" onClick={add} className="flex items-center gap-1 rounded-lg px-2 py-2 text-sm text-accent hover:bg-lav"><Plus className="size-4" /> لون</button>
      </div>
    </div>
  );
}
