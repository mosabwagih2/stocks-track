import { useState } from 'react';
import { cn } from '@/femini/cn';
import type { Lang } from '@/femini/i18n';
import { changeLang, readyLang, useShownLang } from '@/femini/i18n/live';

const LANGS: { id: Lang; label: string; short: string }[] = [{ id: 'ar', label: 'العربية', short: 'ع' }, { id: 'en', label: 'English', short: 'EN' }];
/** the pressed button is painted before the page is drawn again in the other language */
const painted = () => new Promise<void>((ok) => { const t = setTimeout(ok, 60); requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); ok(); })); });

/** Arabic / English, for this device: English on the left and Arabic on the right, whichever is on. Each language is written in itself, so it can be found from the other one. */
export function LangSwitch({ mini, className }: { /** the side menu shrunk to icons: one button that goes to the other language */ mini?: boolean; className?: string }) {
  const shown = useShownLang(); const [going, setGoing] = useState<Lang | null>(null);
  if (!document.documentElement.dataset.langs) return null;   // set by spa/boot.tsx
  const now = going ?? shown; const other = LANGS.find((l) => l.id !== now)!;
  const go = async (lang: Lang) => {
    if (lang === now) return;
    setGoing(lang);
    try { await painted(); await changeLang(lang); } catch { alert('اللغة ما اتغيرتش. اتأكد من النت وجرّب تاني.'); }
    setGoing(null);
  };
  const early = (lang: Lang) => ({ onPointerEnter: () => readyLang(lang), onFocus: () => readyLang(lang) });
  return (
    <>
      {mini && (
        <button type="button" translate="no" lang={other.id} {...early(other.id)} onClick={() => void go(other.id)} aria-label={other.label} title={other.label}
          className="mt-4 hidden size-10 shrink-0 place-items-center rounded-xl border border-line text-[13px] font-semibold text-rail-mute transition hover:bg-lav hover:text-on-rail md:grid">{other.short}</button>
      )}
      <div role="group" aria-label="اللغة" aria-busy={going !== null} className={cn('mt-4 flex items-center gap-1 rounded-xl border border-line bg-surface p-1', mini && 'md:hidden', className)}>
        {LANGS.map((l) => (
          <button key={l.id} type="button" translate="no" lang={l.id} aria-pressed={l.id === now} {...early(l.id)} onClick={() => void go(l.id)}
            className={cn('flex-1 rounded-lg px-2 py-1.5 text-[13px] font-semibold transition', l.id === 'ar' ? 'ltr:order-2' : 'ltr:order-1', l.id === now ? 'bg-accent text-on-accent shadow-sm' : 'text-rail-mute hover:bg-lav hover:text-on-rail')}>{l.label}</button>
        ))}
      </div>
    </>
  );
}
