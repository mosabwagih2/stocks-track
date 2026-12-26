import { uiDir } from '@/femini/i18n';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X, ChevronLeft, ChevronDown } from 'lucide-react';
import { cn } from '@/femini/cn';
import * as T from '@radix-ui/react-tooltip';

type Tone = 'neutral' | 'crit' | 'warn' | 'good' | 'info' | 'lost';
const toneCls: Record<Tone, string> = {
  neutral: 'bg-lav text-ink border-line', crit: 'bg-crit-bg text-crit border-crit-line', warn: 'bg-warn-bg text-warn border-warn-line',
  good: 'bg-good-bg text-good border-good-line', info: 'bg-info-bg text-info border-info-line', lost: 'bg-lost-bg text-lost border-lost-bg',
};
const dotCls: Record<Tone, string> = { neutral: 'bg-muted', crit: 'bg-crit', warn: 'bg-warn', good: 'bg-good', info: 'bg-info', lost: 'bg-lost' };

export function Pill({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', toneCls[tone])}>
      <i className={cn('size-1.5 rounded-full', dotCls[tone])} />{children}
    </span>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger'; size?: 'md' | 'sm' };
export function Button({ variant = 'default', size = 'md', className, ...p }: BtnProps) {
  return (
    <button
      type="button"
      {...p}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-[10px] border font-medium whitespace-nowrap transition-all duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] active:scale-[.95] active:duration-100 active:ease-out disabled:opacity-45 disabled:pointer-events-none',
        size === 'md' ? 'h-9 px-3.5 text-sm' : 'h-7 px-2.5 text-[13px]',
        variant === 'primary' && 'border-accent bg-accent text-on-accent shadow-card hover:brightness-110',
        variant === 'default' && 'border-line2 bg-surface text-ink hover:border-accent/60 hover:bg-lav',
        variant === 'ghost' && 'border-transparent bg-transparent text-accent hover:bg-accent-soft',
        variant === 'danger' && 'border-crit-line bg-surface text-crit hover:bg-crit-bg',
        className,
      )}
    />
  );
}

/** `fold` makes the card open and close from its title; the value is the key its state is remembered under on this device. */
export function Card({ title, hint, children, className, action, fold }: { title?: ReactNode; hint?: ReactNode; children: ReactNode; className?: string; action?: ReactNode; fold?: string }) {
  const [shut, toggle] = useFold(fold);
  return (
    <section className={cn('fade-up min-w-0 rounded-2xl border border-line bg-surface p-5 shadow-card', className)}>
      {(title || action) && (
        <div className={cn('flex flex-wrap items-center gap-2', !shut && 'mb-4')}>
          {fold ? (
            <button type="button" onClick={toggle} aria-expanded={!shut} title={shut ? 'افتح' : 'اقفل'} className="-m-1 flex items-center gap-1.5 rounded-lg p-1 text-start hover:bg-lav">
              <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', shut && 'rotate-90')} />
              <h2 className="font-display text-[15px] font-semibold tracking-tight">{title}</h2>
            </button>
          ) : <h2 className="font-display text-[15px] font-semibold tracking-tight">{title}</h2>}
          {hint && !shut && <span className="ms-auto text-xs text-muted">{hint}</span>}
          {action && <span className={hint && !shut ? '' : 'ms-auto'}>{action}</span>}
        </div>
      )}
      {!shut && children}
    </section>
  );
}

/** Open/closed state of a card, remembered on this device under `key` (no key: always open). */
function useFold(key?: string) {
  const id = key ? `femini.fold.${key}` : '';
  const [shut, setShut] = useState(() => { try { return !!id && localStorage.getItem(id) === '1'; } catch { return false; } });
  const toggle = () => setShut((s) => { try { localStorage.setItem(id, s ? '0' : '1'); } catch { /* private mode */ } return !s; });
  return [shut, toggle] as const;
}

/** A list that shows its first `show` items and half of the next one, so it is plain there is more; the rest scroll. */
export function ScrollList({ show = 3, children, className }: { show?: number; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [max, setMax] = useState<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const kids = Array.from(el.children) as HTMLElement[];
      if (kids.length <= show) { setMax(undefined); return; }
      const half = kids[show];
      setMax(Math.round(half.offsetTop + half.offsetHeight / 2));
    };
    measure();
    const ro = new ResizeObserver(measure);
    Array.from(el.children).forEach((k) => ro.observe(k));
    return () => ro.disconnect();
  });
  return (
    <div ref={ref} className={cn('relative grid gap-2', max !== undefined && 'overflow-y-auto overscroll-contain pe-1', className)} style={max !== undefined ? { maxHeight: max } : undefined}>
      {children}
    </div>
  );
}

export function Kpi({ label, value, sub, tone, onClick, children }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'crit' | 'warn' | 'good'; onClick?: () => void; children?: ReactNode }) {
  const accent = tone === 'crit' ? 'bg-crit' : tone === 'warn' ? 'bg-warn' : tone === 'good' ? 'bg-good' : 'bg-accent';
  const body = (
    <>
      <span className="flex items-center gap-2 text-[13px] font-medium text-muted">
        <i className={cn('h-3.5 w-1 rounded-full', accent)} />{label}
        {onClick && <ChevronLeft className="ms-auto size-4 opacity-0 transition group-hover:opacity-100" />}
      </span>
      <b className={cn('num mt-1 text-[28px] leading-none font-semibold tracking-tight', tone === 'crit' && 'text-crit', tone === 'warn' && 'text-warn', tone === 'good' && 'text-good')}>{value}</b>
      {sub && <em className="mt-1 text-xs text-muted not-italic">{sub}</em>}
      {children}
    </>
  );
  const cls = 'group relative grid content-start overflow-hidden rounded-2xl border border-line bg-surface px-4 py-3.5 text-start shadow-card transition';
  return onClick
    ? <button type="button" onClick={onClick} className={cn(cls, 'w-full cursor-pointer transition duration-200 ease-out hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-md')}>{body}</button>
    : <div className={cls}>{body}</div>;
}

export function Alert({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <div className={cn('fade-up rounded-xl border px-4 py-3 text-sm', toneCls[tone], className)}>{children}</div>;
}


/**
 * The selected tab's pill slides to the tab picked (300ms, a light spring) instead of jumping. The buttons stay as they were;
 * the pill is drawn under them, measured from the selected one (data-on). The first placement does not animate.
 */
function useSlidingPill(active: string) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; w: number; h: number; moved: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const place = () => {
      const b = el.querySelector<HTMLElement>('[data-on="1"]');
      setPos((p) => (b ? { x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight, moved: !!p } : null));
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place); ro.observe(el); return () => ro.disconnect();
  }, [active]);
  const pill = pos ? <span aria-hidden className={cn('pointer-events-none absolute z-0 bg-surface shadow-card motion-reduce:transition-none', pos.moved && 'transition-all duration-300 ease-[cubic-bezier(.34,1.3,.64,1)]')} style={{ left: pos.x, top: pos.y, width: pos.w, height: pos.h }} /> : null;
  return { box, pill, ready: !!pos };
}

export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label?: string }) {
  const { box, pill, ready } = useSlidingPill(value);
  return (
    <div ref={box} role="group" aria-label={label} className="relative inline-flex gap-0.5 rounded-xl border border-line bg-lav p-0.5">
      {pill && <span className="contents [&>span]:rounded-[10px]">{pill}</span>}
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} data-on={value === v ? '1' : undefined} onClick={() => onChange(v)}
          className={cn('relative z-10 rounded-[10px] px-3 py-1.5 text-[13px] font-medium transition', value === v ? cn('text-ink', !ready && 'bg-surface shadow-card') : 'text-muted hover:text-ink')}>{l}</button>
      ))}
    </div>
  );
}

export function Chip({ pressed, onClick, children }: { pressed?: boolean; onClick?: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={pressed} onClick={onClick}
    className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-medium transition', pressed ? 'border-accent bg-accent text-on-accent' : 'border-line2 bg-surface text-ink hover:border-accent/60')}>{children}</button>;
}

export function Tabs<T extends string>({ value, onChange, tabs, className }: { value: T; onChange: (v: T) => void; tabs: [T, string][]; className?: string }) {
  const { box, pill, ready } = useSlidingPill(value);
  return (
    <div ref={box} role="tablist" className={cn('relative flex w-fit max-w-full flex-wrap items-center gap-0.5 overflow-x-auto overscroll-x-none rounded-xl border border-line bg-lav p-1', className ?? 'mb-5')}>
      {pill && <span className="contents [&>span]:rounded-lg">{pill}</span>}
      {tabs.map(([v, l]) => (
        <button key={v} role="tab" aria-selected={value === v} data-on={value === v ? '1' : undefined} type="button" onClick={() => onChange(v)}
          className={cn('relative z-10 rounded-lg px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition', value === v ? cn('text-ink', !ready && 'bg-surface shadow-card') : 'text-muted hover:text-ink')}>{l}</button>
      ))}
    </div>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <label className={cn('grid gap-1.5 text-xs font-medium text-muted', className)}>{label}<span className="text-sm text-ink [&>*]:w-full">{children}</span></label>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="grid place-items-center gap-2 px-3 py-10 text-center text-sm text-muted"><span className="grid size-10 place-items-center rounded-full bg-lav text-lg">∅</span>{children}</div>;
}

export function Dot({ className }: { className?: string }) { return <i className={cn('inline-block size-2.5 rounded-full', className)} />; }

export function TableWrap({ children, className, maxHeight }: { children: ReactNode; className?: string; /** a shorter limit than the default: the rows scroll inside */ maxHeight?: string }) {
  // Two boxes, one way each: the outer one scrolls sideways only, the inner one up / down only, so a swipe always moves one
  // way (the browser gives each swipe to one box), and neither bounces past its edge. A long table (over 6 rows) shows about
  // five rows on a phone, its end in sight, and its rows scroll inside; a larger screen keeps its own height (640px).
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = inner.current; if (!el) return;
    const phone = window.matchMedia('(max-width: 767px)');
    const measure = () => {
      const rows = el.querySelectorAll<HTMLElement>(':scope > table > tbody > tr');
      if (!phone.matches || rows.length <= 6) { setFit(null); return; }
      let h = el.querySelector<HTMLElement>(':scope > table > thead')?.offsetHeight ?? 0;
      for (let i = 0; i < 5; i++) h += rows[i].offsetHeight;
      setFit(Math.ceil(h + rows[5].offsetHeight * 0.45));   // a little of the sixth row: there is more below
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure); const t = el.querySelector(':scope > table'); if (t) ro.observe(t);
    phone.addEventListener('change', measure);
    return () => { ro.disconnect(); phone.removeEventListener('change', measure); };
  }, []);
  return (
    <div className={cn('overflow-x-auto overscroll-x-none rounded-xl border border-line bg-surface', className)}>
      <div ref={inner} className="w-max min-w-full overflow-y-auto md:max-h-[var(--tw-mh)]" style={{ '--tw-mh': maxHeight ?? '640px', ...(fit ? { maxHeight: fit } : {}) } as React.CSSProperties}>{children}</div>
    </div>
  );
}
export const th = 'sticky top-0 z-[1] border-b border-line bg-lav/95 px-3 py-2.5 text-start text-xs font-semibold text-muted whitespace-nowrap backdrop-blur';
export const td = 'border-b border-grid px-3 py-2.5 align-middle';

/** Side panel. Mounted once per open, so typing, scrolling and focus are never reset by state changes. */
/**
 * Holds the page still while something lies over it (a sheet, the phone menu). Counted, so sheets opened over one another
 * and closed in any order always give the page back once the last one closes; and never left on by mistake.
 */
let locks = 0;
/** nothing lies over the page any more: whatever lock was left, the page scrolls again */
export function resetPageLock() { locks = 0; document.documentElement.style.overflow = ''; }
export function lockPage(): () => void {
  locks++; document.documentElement.style.overflow = 'hidden';
  let done = false;
  return () => { if (done) return; done = true; locks = Math.max(0, locks - 1); if (!locks) document.documentElement.style.overflow = ''; };
}

export function Sheet({ title, onClose, children, wide, card, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; /** a card in the middle of the screen instead of a drawer at its side (on a phone: the same sheet from the bottom); 'wide' for a list with details */ card?: boolean | 'wide'; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  // Callers pass a fresh onClose on every render. Keep it in a ref so the effect below runs once on open:
  // depending on onClose re-ran the autofocus on every keystroke and threw the cursor back to the first field.
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // the page under a sheet stays put: no scroll, and no pull-to-refresh when the sheet's own scroll reaches its top
    const release = lockPage();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey);
    // Focus only what a sheet marks data-autofocus; otherwise the scrolling body. Focusing the first <select> made the
    // Up/Down keys change its value (switching the model in the edit sheet) instead of scrolling the sheet.
    (ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? bodyRef.current)?.focus({ preventScroll: true });
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.({ preventScroll: true }); release(); };
  }, []);
  // pulling the handle down moves the sheet with the finger; let go far enough (or fast) and it closes, otherwise it goes back
  const pull = useRef<{ y: number; t: number; dy: number } | null>(null);
  const drag = {
    onTouchStart: (e: React.TouchEvent) => { pull.current = { y: e.touches[0].clientY, t: Date.now(), dy: 0 }; if (ref.current) ref.current.style.transition = 'none'; },
    onTouchMove: (e: React.TouchEvent) => { const p = pull.current; if (!p || !ref.current) return; p.dy = Math.max(0, e.touches[0].clientY - p.y); ref.current.style.transform = `translateY(${p.dy}px)`; },
    onTouchEnd: () => {
      const p = pull.current; pull.current = null; const el = ref.current; if (!p || !el) return;
      const fast = p.dy > 40 && p.dy / Math.max(1, Date.now() - p.t) > 0.6;
      el.style.transition = 'transform .18s ease-out';
      if (p.dy > Math.min(140, el.offsetHeight * 0.3) || fast) { el.style.transform = 'translateY(100%)'; setTimeout(() => closeRef.current(), 170); }
      else el.style.transform = '';
    },
  };
  return createPortal(
    <>
      <div className="backdrop-in fixed inset-0 z-40 touch-none bg-ink/40 backdrop-blur-[2px]" onClick={onClose} />
      <aside ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} dir="rtl"
        className={cn('sheet-in fixed inset-y-0 end-0 z-50 flex w-full flex-col border-e border-line bg-page shadow-pop max-md:top-auto max-md:max-h-[85dvh] max-md:rounded-t-3xl', card ? 'md:pop-in md:start-0 md:m-auto md:h-fit md:max-h-[92dvh] md:overflow-hidden md:rounded-3xl md:border' + (card === 'wide' ? ' md:w-[min(860px,94vw)]' : ' md:w-[min(600px,94vw)]') : wide ? 'md:w-[720px]' : 'md:w-[580px]')}>
        {/* on a phone: a handle on top; drag the sheet down by it (or by the header) to close */}
        <div className="flex shrink-0 touch-none justify-center bg-surface pt-2.5 pb-1 md:hidden max-md:rounded-t-3xl" {...drag}><span className="h-1.5 w-11 rounded-full bg-line2" /></div>
        <header className="flex shrink-0 touch-none items-center gap-2 border-b border-line bg-surface px-5 pt-1.5 pb-3.5 md:py-4" {...drag}>
          <h2 id={id} className="font-display text-lg font-semibold">{title}</h2>
          <button type="button" className="ms-auto grid size-8 place-items-center rounded-lg text-muted hover:bg-lav hover:text-ink" onClick={onClose} aria-label="إغلاق"><X className="size-4" /></button>
        </header>
        <div ref={bodyRef} tabIndex={-1} className="grid min-h-0 flex-1 auto-rows-max content-start gap-4 overflow-y-auto overscroll-contain p-5 pb-safe outline-none">{children}</div>
        {footer && <footer className="shrink-0 border-t border-line bg-surface px-5 py-4 pb-safe">{footer}</footer>}
      </aside>
    </>,
    document.body,
  );
}

/**
 * How a number is made, on hover (or keyboard focus): the text under a dotted line opens a small card with the sum
 * behind it, so anyone can check it. Without `tip` it is just the children.
 */
export function Tip({ tip, children, className }: { tip?: ReactNode; children: ReactNode; className?: string }) {
  if (!tip) return <>{children}</>;
  return (
    <T.Provider delayDuration={300} skipDelayDuration={100}>
      <T.Root>
        <T.Trigger asChild><span tabIndex={0} className={cn('cursor-help print:no-underline underline decoration-muted/50 decoration-dotted underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-accent', className)}>{children}</span></T.Trigger>
        <T.Portal>
          <T.Content side="top" sideOffset={6} collisionPadding={10} className="tip-in z-[200] max-w-[22rem] rounded-lg border border-line bg-surface px-3 py-2 text-start text-xs font-normal leading-relaxed whitespace-normal text-ink shadow-xl" dir={uiDir()}>
            <>{tip}</><T.Arrow className="fill-[var(--line,#ddd)]" />
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}

/**
 * A comment box: it grows with what is written (up to about six lines, then it scrolls), so nothing typed before slips out
 * of sight. On a computer Enter sends and Shift+Enter starts a new line; on a phone Enter is a new line and the button sends.
 */
export function NoteBox({ value, onChange, onSend, placeholder, maxLength = 500, className }: { value: string; onChange: (v: string) => void; onSend?: () => void; placeholder?: string; maxLength?: number; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = ref.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 168)}px`; }, [value]);
  return <textarea ref={ref} rows={1} value={value} maxLength={maxLength} placeholder={placeholder} dir="auto"
    onChange={(e) => onChange(e.target.value)}
    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && onSend && window.matchMedia('(hover: hover) and (pointer: fine)').matches) { e.preventDefault(); if (value.trim()) onSend(); } }}
    className={cn('min-w-0 flex-1 resize-none overflow-y-auto leading-relaxed', className)} />;
}
