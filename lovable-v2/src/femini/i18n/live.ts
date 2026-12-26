/**
 * The language on the screen, and changing it in place: no reload, so it takes a moment and not the seconds the page needs to
 * come down again with all its data. spa/boot.tsx says how a language is put on; the app is then drawn again from the start
 * (its root is keyed by the language, spa/main.tsx), so nothing made in the old language stays.
 * Do not keep a translated text, an <element> with text or a date format in a module constant: it would stay in the old one.
 */
import { useSyncExternalStore } from 'react';
import { chosenLang, keepLang, type Lang } from './index';

let shown: Lang | null = null; let put: ((lang: Lang) => Promise<() => void>) | null = null; let asked = 0;
const subs = new Set<() => void>();
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const shownLang = (): Lang => shown ?? chosenLang();
export const useShownLang = (): Lang => useSyncExternalStore(sub, shownLang, shownLang);

/** `get` brings what a language needs (the English dictionary) and returns what puts it on: nothing changes before it is all here */
export const provideLang = (get: (lang: Lang) => Promise<() => void>, now: Lang) => { put = get; shown = now; };
/** brings the other language before it is asked for (the pointer is on the switch, or the page is idle) */
export const readyLang = (lang: Lang) => { put?.(lang).catch(() => {}); };

/** Changes the language and keeps the choice. Throws when it could not be brought (no connection): the page stays as it was. */
export async function changeLang(lang: Lang): Promise<void> {
  const mine = ++asked;
  if (!put) { keepLang(lang); location.reload(); return; }
  const on = await put(lang);
  if (mine !== asked) return;   // another choice was made meanwhile
  keepLang(lang); on(); shown = lang; subs.forEach((f) => f());
}
