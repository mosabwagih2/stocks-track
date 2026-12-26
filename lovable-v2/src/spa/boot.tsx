/**
 * The first script of the page: sets the language, then starts the app (main.tsx). The English dictionary is downloaded
 * before anything is drawn in the English version, so no Arabic ever shows first; in the Arabic one it comes down later,
 * when the page is idle, so the switch (LangSwitch) changes the language at once.
 */
import { chosenLang, type Lang } from '@/femini/i18n';
import { provideLang, readyLang } from '@/femini/i18n/live';
import { installEnglish, missedTexts, tr, uninstallEnglish } from '@/femini/i18n/tr';

type Dict = () => void;
let english: Promise<Dict> | null = null;
/** the English dictionary, brought once; a failed try is not kept */
const getEnglish = () => (english ??= Promise.all([import('@/femini/i18n/en.json'), import('@/femini/i18n/words'), import('@/femini/i18n/jsx-runtime'), import('@tanstack/react-router')])
  .then(([{ default: dict }, { DATA_EN, knownWords }, { translateInside }, { Link }]) => { translateInside(Link); const all = { ...DATA_EN, ...dict }; return () => installEnglish(all, knownWords(dict)); })
  .catch((e) => { english = null; throw e; }));

/** brings a language and returns what puts it on the page */
async function language(lang: Lang): Promise<() => void> {
  const en = lang === 'en'; const install = en ? await getEnglish() : uninstallEnglish;
  return () => {
    const html = document.documentElement; html.lang = lang; html.dir = en ? 'ltr' : 'rtl'; install();
    document.querySelector('link[rel=manifest]')?.setAttribute('href', `/app/manifest${en ? '.en' : ''}.webmanifest`);
  };
}

async function start() {
  const now = chosenLang();
  document.documentElement.dataset.langs = 'ar en';   // LangSwitch: this edition has both (the Lovable one is Arabic only)
  (await language(now))(); provideLang(language, now);
  document.title = tr(document.title);
  if (import.meta.env.DEV) Object.assign(window, { missedTexts });   // what was shown without an English, for a check in the browser
  const { alert, confirm, prompt } = window;   // the browser's own dialogs, in the shown language
  window.alert = (m?: unknown) => alert(tr(String(m ?? '')));
  window.confirm = (m?: string) => confirm(tr(m ?? ''));
  window.prompt = (m?: string, d?: string) => prompt(tr(m ?? ''), d);
  (await import('./main')).start();
  if (now === 'ar') setTimeout(() => (window.requestIdleCallback ?? setTimeout)(() => readyLang('en')), 4000);
}
/** the connection dropped while the app was loading: say so instead of a white page */
function failed(e: unknown) {
  console.error(e); const en = chosenLang() === 'en'; const root = document.getElementById('root')!; if (root.childElementCount) return;
  const box = document.createElement('div'); box.setAttribute('role', 'alert'); box.style.cssText = 'min-height:100vh;display:grid;place-content:center;justify-items:center;gap:14px;font:15px system-ui,sans-serif;text-align:center;padding:24px';
  const p = document.createElement('p'); p.textContent = en ? 'The page did not finish loading. Check your internet and try again.' : 'الصفحة ما كمّلتش تحميل. اتأكد من النت وجرّب تاني.';
  const b = document.createElement('button'); b.textContent = en ? 'Reload' : 'حمّل الصفحة تاني'; b.style.cssText = 'padding:10px 20px;border:0;border-radius:12px;background:#42306e;color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer'; b.onclick = () => location.reload();
  box.append(p, b); root.replaceChildren(box);
}
start().catch(failed);
