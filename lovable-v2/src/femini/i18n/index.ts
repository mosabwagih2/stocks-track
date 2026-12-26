import { english, tr, trHead, type Lang } from './tr';

export { english, say, tr, searchable, type Lang } from './tr';

/** «ar» or «en», kept for a year. A cookie, not localStorage: the server makes the sign-in page and the page's direction from it. */
const COOKIE = 'femini_lang';
export const chosenLang = (): Lang => (/(?:^|;\s*)femini_lang=en(?:;|$)/.test(document.cookie) ? 'en' : 'ar');
/** Changes the language and opens the same page in it (a fresh load, so nothing made in the old language stays on screen). */
export function setLang(lang: Lang) {
  document.cookie = `${COOKIE}=${lang}; path=/; max-age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  location.reload();
}

/** the locale dates and numbers are written in: Latin digits in both languages */
export const uiLocale = () => (english() ? 'en-GB' : 'ar-EG-u-nu-latn');
/** the direction of the page */
export const uiDir = (): 'rtl' | 'ltr' => (english() ? 'ltr' : 'rtl');
/** A word that has to be typed to confirm: the Arabic one always works, the English one in the English version. */
export const typedWord = (typed: string, word: string) => typed.trim() === word || (english() && typed.trim().toLowerCase() === tr(word).toLowerCase());

/** A print page, written in Arabic: its texts, language, direction and text alignment in the shown language. */
export function trHtml(html: string): string {
  if (!english()) return html;
  let style = false;
  return html.split(/(<[^>]*>)/).map((x, i) => {
    if (i % 2) { if (/^<style/i.test(x)) style = true; else if (/^<\/style/i.test(x)) style = false; return x.replace('lang="ar"', 'lang="en"').replace('dir="rtl"', 'dir="ltr"'); }
    return style ? x.replace(/text-align:(left|right)/g, (_, s: string) => `text-align:${s === 'left' ? 'right' : 'left'}`) : tr(x);
  }).join('');
}

type Cell = { t?: string; v?: unknown; w?: string };
type Book = { SheetNames: string[]; Sheets: Record<string, Record<string, unknown>>; Workbook?: { Views?: { RTL?: boolean }[] } };
/** Saves an Excel file in the shown language: cells, sheet names, file name and the sheets' direction. */
export function saveBook(X: { writeFile: (wb: never, name: string) => unknown }, wb: Book, name: string) {
  if (english()) {
    const sheets: Book['Sheets'] = {}; const names: string[] = [];
    for (const old of wb.SheetNames) {
      const ws = wb.Sheets[old];
      for (const k of Object.keys(ws)) { if (k[0] === '!') continue; const c = ws[k] as Cell; if (c.t === 's' && typeof c.v === 'string') { c.v = trHead(c.v); delete c.w; } }
      const base = tr(old).replace(/[[\]:*?/\\]/g, '-').slice(0, 31); let n = base; for (let i = 2; names.includes(n); i++) n = `${base.slice(0, 28)} ${i}`;
      names.push(n); sheets[n] = ws;
    }
    wb.SheetNames = names; wb.Sheets = sheets; wb.Workbook = { ...wb.Workbook, Views: [{ RTL: false }] };
  }
  X.writeFile(wb as never, tr(name));
}
/** The Arabic header a template's column has, whichever language the template was downloaded in. */
export const headerIn = (cell: string, names: Record<string, string>) => names[cell.trim().toLowerCase()] ?? cell;
