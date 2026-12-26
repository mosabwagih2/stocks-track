import { Languages } from 'lucide-react';
import { cn } from '@/femini/cn';
import { chosenLang, setLang, type Lang } from '@/femini/i18n';

const LANGS: { id: Lang; label: string; short: string }[] = [{ id: 'ar', label: 'العربية', short: 'ع' }, { id: 'en', label: 'English', short: 'EN' }];

/** Arabic / English, for this device: English on the left and Arabic on the right, whichever is on. Each language is written in itself, so it can be found from the other one. */
export function LangSwitch({ mini, className }: { /** the side menu shrunk to icons: one button that goes to the other language */ mini?: boolean; className?: string }) {
  if (!document.documentElement.dataset.langs) return null;   // set by spa/boot.tsx
  const now = chosenLang(); const other = LANGS.find((l) => l.id !== now)!;
  return (
    <>
      {mini && (
        <button type="button" translate="no" lang={other.id} onClick={() => setLang(other.id)} aria-label={other.label} title={other.label}
          className="mt-4 hidden h-10 place-items-center rounded-xl border border-line text-[13px] font-semibold text-rail-mute transition hover:bg-lav hover:text-on-rail md:grid">{other.short}</button>
      )}
      <div role="group" aria-label="اللغة" className={cn('mt-4 flex items-center gap-1 rounded-xl border border-line bg-surface p-1', mini && 'md:hidden', className)}>
        <Languages aria-hidden className="mx-1.5 size-4 shrink-0 text-rail-mute" strokeWidth={1.8} />
        {LANGS.map((l) => (
          <button key={l.id} type="button" translate="no" lang={l.id} aria-pressed={l.id === now} onClick={() => { if (l.id !== now) setLang(l.id); }}
            className={cn('flex-1 rounded-lg px-2 py-1.5 text-[13px] font-semibold transition', l.id === 'ar' ? 'ltr:order-2' : 'ltr:order-1', l.id === now ? 'bg-accent text-on-accent shadow-sm' : 'text-rail-mute hover:bg-lav hover:text-on-rail')}>{l.label}</button>
        ))}
      </div>
    </>
  );
}
