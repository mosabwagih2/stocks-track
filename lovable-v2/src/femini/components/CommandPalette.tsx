import { english, searchable, tr } from '@/femini/i18n';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CornerDownLeft, FileText, LayoutGrid, LifeBuoy, Package, Search, Shirt } from 'lucide-react';
import { useDerived } from '@/femini/hooks/data';
import { useNavigate } from '@/femini/router';
import { serverEdition } from '@/femini/data';
import { skuCode, skuLabel } from '@/femini/domain/orders';
import { cn } from '@/femini/cn';

const OPEN_EVENT = 'femini:palette';
export const openPalette = () => window.dispatchEvent(new Event(OPEN_EVENT));

interface Hit { key: string; kind: 'page' | 'order' | 'sku' | 'model' | 'ticket' | 'action'; title: string; sub?: string; to: string }
const ICON = { page: LayoutGrid, order: Package, sku: Shirt, model: Shirt, ticket: LifeBuoy, action: FileText };
const KIND_AR = { page: 'صفحة', order: 'أوردر', sku: 'صنف', model: 'موديل', ticket: 'تذكرة', action: 'إجراء' };

/** Ctrl+K (or ⌘K, or the search button): jump to any page, order / waybill, model, item, or ticket by typing. */
export function CommandPalette({ items }: { items: { to: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const nav = useNavigate();
  const { d } = useDerived();

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.code === 'KeyK')) { e.preventDefault(); setOpen((x) => !x); }
    };
    const show = () => setOpen(true);
    addEventListener('keydown', key); addEventListener(OPEN_EVENT, show);
    return () => { removeEventListener('keydown', key); removeEventListener(OPEN_EVENT, show); };
  }, []);
  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);

  const hits = useMemo<Hit[]>(() => {
    const t = dq.trim().toLowerCase();
    const pages: Hit[] = items.map((i) => ({ key: 'p' + i.to, kind: 'page', title: i.label, to: i.to }));
    const actions: Hit[] = [
      { key: 'a-scan', kind: 'action', title: 'رفع شيت إسكان', sub: 'الأوردرات', to: '/orders' },
      { key: 'a-op', kind: 'action', title: 'عملية مخزون جديدة', sub: 'استلام، مرتجع، جرد…', to: '/operations' },
      ...(serverEdition ? [{ key: 'a-tkt', kind: 'action' as const, title: 'تذكرة جديدة على أوردر', to: '/tickets?new=1' }, { key: 'a-att', kind: 'action' as const, title: 'سجّل حضور / انصراف', to: '/team' }] : []),
    ];
    if (!t) return [...pages, ...actions];
    const out: Hit[] = [...pages, ...actions].filter((h) => searchable(h.title).toLowerCase().includes(t) || searchable(h.sub ?? '').toLowerCase().includes(t));
    if (d && t.length >= 2) {
      let n = 0;
      for (const o of d.snap.orders) {
        if (n >= 8) break;
        if (o.ref.toLowerCase().includes(t) || (o.waybill ?? '').toLowerCase().includes(t)) {
          n++;
          const st = o.status === 'shipped' ? 'اتشحن' : o.status === 'cancelled' ? 'ملغي' : d.blocked.has(o.ref) ? 'متوقف' : 'منتظر';
          out.push({ key: 'o' + o.ref, kind: 'order', title: o.ref, sub: `${o.waybill ? `بوليصة ${o.waybill} · ` : ''}${o.lines.length} قطعة · ${st}`, to: `/orders?ref=${encodeURIComponent(o.ref)}` });
          if (serverEdition) out.push({ key: 't' + o.ref, kind: 'ticket', title: `تذاكر ${o.ref}`, sub: 'افتح أو تابع تذكرة على الأوردر ده', to: `/tickets?q=${encodeURIComponent(o.ref)}` });
        }
      }
      let m = 0;
      for (const [code, model] of d.modelMap) {
        if (m >= 6) break;
        if (code.toLowerCase().includes(t) || searchable(model.name ?? '').toLowerCase().includes(t)) { m++; out.push({ key: 'm' + code, kind: 'model', title: `${code} · ${model.name ?? ''}`, to: `/stock?q=${encodeURIComponent(code)}` }); }
      }
      let s = 0;
      for (const k of d.snap.skus) {
        if (s >= 8) break;
        if (k.id.toLowerCase().includes(t) || skuCode(k).toLowerCase().includes(t) || (english() && tr(skuLabel(d.skuMap, k.id)).toLowerCase().includes(t))) { s++; out.push({ key: 's' + k.id, kind: 'sku', title: skuLabel(d.skuMap, k.id), sub: skuCode(k), to: `/stock?q=${encodeURIComponent(k.model)}` }); }
      }
    }
    if (serverEdition && /^tkt-?\d+$/i.test(t)) out.unshift({ key: 'tk', kind: 'ticket', title: t.toUpperCase(), sub: 'افتح التذكرة', to: `/tickets?q=${encodeURIComponent(t.toUpperCase())}` });
    return out.slice(0, 40);
  }, [dq, d, items]);

  useEffect(() => setSel(0), [dq]);
  if (!open) return null;
  const go = (h: Hit | undefined) => { if (!h) return; setOpen(false); nav(h.to); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(hits.length - 1, x + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(hits[sel]); }
  };
  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-start justify-center bg-black/40 p-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div role="dialog" aria-label="بحث سريع" className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-surface shadow-xl" onKeyDown={onKey}>
        <label className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Search className="size-5 text-muted" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب كود أوردر، بوليصة، موديل، أو اسم صفحة…" className="w-full border-0 bg-transparent p-0 text-base shadow-none outline-none focus:ring-0" aria-label="بحث" />
          <kbd className="rounded border border-line px-1.5 font-mono text-[10px] text-muted">Esc</kbd>
        </label>
        <ul className="max-h-[55vh] overflow-y-auto p-2" role="listbox">
          {!hits.length && <li className="px-3 py-6 text-center text-sm text-muted">مفيش نتايج.</li>}
          {hits.map((h, i) => {
            const Icon = ICON[h.kind];
            return (
              <li key={h.key} role="option" aria-selected={i === sel}>
                <button type="button" onMouseEnter={() => setSel(i)} onClick={() => go(h)}
                  className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start', i === sel ? 'bg-accent-soft' : 'hover:bg-lav')}>
                  <Icon className="size-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1"><b className="block truncate text-sm font-medium">{h.title}</b>{h.sub && <span className="block truncate text-xs text-muted">{h.sub}</span>}</span>
                  <span className="text-[11px] text-muted">{KIND_AR[h.kind]}</span>
                  {i === sel && <CornerDownLeft className="size-3.5 text-muted" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
