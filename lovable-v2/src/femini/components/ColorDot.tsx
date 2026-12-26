import { english, tr } from '@/femini/i18n';
import { useId, useState } from 'react';
import { cn } from '@/femini/cn';
import { COLOR_NAMES, colorsOf, dotBackground, knownSpelling, UNKNOWN_DOT } from '@/femini/domain/colors';
import { swatchOf } from './swatch';
import { Button } from './ui';

const ring = 'inline-block shrink-0 rounded-full border border-line2';
/** The dot of a colour, from its name; `hex`: one just picked and not saved yet. */
export const ColorDot = ({ c, hex, className }: { c: string; hex?: string; className?: string }) => <i aria-hidden className={cn(ring, 'size-3.5 align-[-2px]', className)} style={{ background: hex ?? swatchOf(c) }} />;

/** A dot that opens the colour picker. */
export function PickDot({ background, start, label, onPick, className }: { background: string; start: string; label: string; onPick: (hex: string) => void; className?: string }) {
  return (
    <label title={label} className={cn('relative inline-grid shrink-0 cursor-pointer place-items-center rounded-full focus-within:ring-2 focus-within:ring-accent', className)}>
      <i aria-hidden className={cn(ring, 'size-full')} style={{ background }} />
      <input type="color" aria-label={label} value={start} onChange={(e) => onPick(e.target.value)} className="absolute inset-0 !size-full cursor-pointer !p-0 opacity-0" />
    </label>
  );
}

/** «Black» typed in the English version is the colour the catalog already calls «اسود»: one colour, one name for everyone. */
const ownName = (typed: string, known: string[]) => { const t = typed.trim().toLowerCase(); return (english() && t && [...known, ...COLOR_NAMES].find((c) => tr(c).toLowerCase() === t)) || typed; };

/** Adds a colour by its name: the dot fills by itself as the name is typed (Arabic or English); a click on it picks another. */
export function AddColor({ known, onAdd }: { known: string[]; onAdd: (name: string, hex?: string) => void }) {
  const [name, setName] = useState(''); const [pick, setPick] = useState<string | null>(null); const list = useId(); const hint = useId();
  const v = knownSpelling(ownName(name, known), known); const said = colorsOf(v); const listed = known.includes(v);
  const background = pick ?? (listed ? swatchOf(v) : said.length ? dotBackground(said) : UNKNOWN_DOT);
  const add = () => { if (!v) return; onAdd(v, pick ?? undefined); setName(''); setPick(null); };
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <input className="min-w-0 flex-1" list={list} aria-label="لون جديد" aria-describedby={hint} value={name} onChange={(e) => { setName(e.target.value); setPick(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} placeholder="اكتب اسم اللون" />
        <datalist id={list}>{[...new Set([...known, ...COLOR_NAMES])].map((c) => <option key={c} value={tr(c)} />)}</datalist>
        <PickDot className="size-9" background={background} start={pick ?? said[0] ?? UNKNOWN_DOT} label="غيّر لون الدايرة" onPick={setPick} />
        <Button size="sm" disabled={!v} onClick={add}>+ لون</Button>
      </div>
      <small id={hint} className="text-xs text-muted" aria-live="polite">{v && !pick && !listed && !said.length ? 'اللون ده مش معروف. دوس على الدايرة واختاره مرة واحدة، وهيتحفظ للكل.' : 'الدايرة بتتلوّن لوحدها من الاسم، عربي أو إنجليزي.'}</small>
    </div>
  );
}
