import { useQuery } from '@tanstack/react-query';
import { FileDrop } from './FileDrop';
import { repo } from '@/femini/data';
import { cn } from '@/femini/cn';
import { Button, Sheet } from './ui';
import { useAct } from '@/femini/hooks/data';
import { useRef, useState } from 'react';
import { Camera, Plus, Trash2 } from 'lucide-react';
import { ColorDot } from './ColorDot';
import type { Model } from '@/femini/domain/types';

const direct = (v: string) => /^(data:|blob:|https?:)/.test(v);
/** a file of the server by its number: its address is known at once, so changing the colour never shows an empty box in between */
const served = (v: string) => { const n = /^srvfile:(\d+)$/.exec(v)?.[1]; return n ? `/api/files/${n}` : null; };
/** data URLs show as they are; storage paths are turned into signed URLs once and cached. */
function useImageUrl(value?: string | null): string | null {
  const now = !value ? null : direct(value) ? value : served(value);
  const { data } = useQuery({ queryKey: ['img', value], enabled: !!value && !now, staleTime: 50 * 60_000, queryFn: () => repo.photoUrl(value!) });
  if (!value) return null;
  return now ?? data ?? null;
}

/**
 * Square product photo, or a tile with the model code while there is none. With `color`: that colour's own photo, or the
 * model's when it has none. A model with colour photos only shows the first of them.
 */
export function Thumb({ model, color, size = 32, className }: { model?: Pick<Model, 'code' | 'image' | 'photos'>; color?: string; size?: number; className?: string }) {
  const own = color !== undefined && model?.photos && Object.hasOwn(model.photos, color) ? model.photos[color] : null;
  const url = useImageUrl(own ?? model?.image ?? Object.values(model?.photos ?? {})[0]);
  const st = { width: size, height: size, fontSize: Math.max(9, Math.round(size / 4)) };
  return url
    ? <img src={url} alt={own ? `${model?.code ?? ''} ${color}` : model?.code ?? ''} style={st} className={cn('inline-block shrink-0 rounded-lg border border-line bg-surface object-contain align-middle', className)} />
    : <span style={st} className={cn('inline-grid shrink-0 place-items-center rounded-lg border border-line bg-lav align-middle font-mono font-semibold text-accent', className)}>{model?.code ?? '—'}</span>;
}

/** The model's photo and, when it has more than one colour, a photo for each of them: a tap on a colour without one asks for it. */
export function ModelImageSheet({ model, colors = [], onClose }: { model: Model; colors?: string[]; onClose: () => void }) {
  const act = useAct(); const ref = useRef<HTMLInputElement>(null); const many = colors.length > 1;
  const [sel, setSel] = useState(''); const [busy, setBusy] = useState(false); const forColor = useRef('');   // '' = the model itself
  const shown = sel ? model.photos?.[sel] ?? null : model.image; const url = useImageUrl(shown);
  const choose = (c: string) => { forColor.current = c; ref.current?.click(); };
  const put = async (c: string, f: File | null) => {
    if (busy) return; setBusy(true);
    try {
      const ok = await act(async () => { await (c ? repo.setColorImage(model.code, c, f) : repo.setModelImage(model.code, f)); return true; }, c ? (f ? `تم حفظ صورة ${c}` : `تمت إزالة صورة ${c}`) : f ? 'تم حفظ الصورة' : 'تمت إزالة الصورة');
      if (ok && !many) onClose();
    } finally { setBusy(false); }
  };
  const tile = (c: string) => {
    const has = c ? !!model.photos?.[c] : !!model.image; const on = sel === c;
    return (
      <button key={c || '*'} type="button" disabled={busy} aria-pressed={on} aria-label={c ? (has ? `صورة ${c}` : `ارفع صورة ${c}`) : 'صورة الموديل'} onClick={() => { setSel(c); if (!has) choose(c); }}
        className={cn('grid w-20 justify-items-center gap-1 rounded-xl border p-1.5 text-xs transition disabled:opacity-60', on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-lav')}>
        {has ? <Thumb model={c ? model : { code: model.code, image: model.image }} color={c || undefined} size={60} /> : <span className="grid size-[60px] place-items-center rounded-lg border-2 border-dashed border-line2 text-muted"><Plus className="size-5" /></span>}
        <span className="inline-flex max-w-full items-center gap-1">{c && <ColorDot c={c} />}<span className="truncate">{c || 'الموديل'}</span></span>
      </button>
    );
  };
  return (
    <Sheet title={`صورة ${model.code} · ${model.name}`} onClose={onClose}>
      {url ? <img src={url} alt={sel ? `${model.code} ${sel}` : model.code} className={cn('mx-auto block aspect-square w-full rounded-xl border border-line bg-surface object-contain', many ? 'max-w-[340px]' : 'max-w-[520px]')} />
        : <FileDrop accept="image/*" disabled={busy} title={<>{sel ? `لا توجد صورة للون ${sel}` : 'لا توجد صورة لهذا الموديل'}<span className="block">اسحب الصورة هنا أو اضغط للاختيار</span></>} onFile={(f) => void put(sel, f)} />}
      <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void put(forColor.current, f); }} />
      <div className="flex gap-2">
        <Button variant="primary" disabled={busy} onClick={() => choose(sel)}><Camera className="size-4" /> {busy ? 'جارٍ الحفظ…' : url ? 'تغيير الصورة' : 'رفع صورة'}</Button>
        {url && <Button variant="danger" disabled={busy} onClick={() => void put(sel, null)}><Trash2 className="size-4" /> إزالة</Button>}
      </div>
      {many && <div><div className="mb-1.5 text-xs font-medium text-muted">صورة لكل لون (اختياري). اللون اللي مالوش صورة بيظهر بصورة الموديل.</div><div className="flex flex-wrap gap-2">{['', ...colors].map(tile)}</div></div>}
      <p className="text-xs text-muted">تتحوّل أي صورة تلقائيًا إلى مربع 1:1 (600×600) دون قص، ويأخذ الهامش لون ركن الصورة. الأفضل رفعها مربعة من البداية (مثل 1000×1000).</p>
    </Sheet>
  );
}
