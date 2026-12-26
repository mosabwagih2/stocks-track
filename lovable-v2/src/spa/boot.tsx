/**
 * The first script of the page: sets the language, then starts the app (main.tsx). The English dictionary is downloaded only
 * in the English version, before anything is drawn, so no Arabic ever shows first.
 */
import { chosenLang } from '@/femini/i18n';
import { installEnglish, missedTexts, tr } from '@/femini/i18n/tr';

async function start() {
  const en = chosenLang() === 'en'; const html = document.documentElement;
  html.dataset.langs = 'ar en';   // LangSwitch: this edition has both (the Lovable one is Arabic only)
  html.lang = en ? 'en' : 'ar'; html.dir = en ? 'ltr' : 'rtl';
  if (en) {
    const [{ default: dict }, { DATA_EN, knownWords }, { translateInside }, { Link }] = await Promise.all([import('@/femini/i18n/en.json'), import('@/femini/i18n/words'), import('@/femini/i18n/jsx-runtime'), import('@tanstack/react-router')]);
    installEnglish({ ...DATA_EN, ...dict }, knownWords(dict)); translateInside(Link);
    if (import.meta.env.DEV) Object.assign(window, { missedTexts });   // what was shown without an English, for a check in the browser
    document.title = tr(document.title);
    const { alert, confirm, prompt } = window;   // the browser's own dialogs
    window.alert = (m?: unknown) => alert(tr(String(m ?? '')));
    window.confirm = (m?: string) => confirm(tr(m ?? ''));
    window.prompt = (m?: string, d?: string) => prompt(tr(m ?? ''), d);
  }
  (await import('./main')).start();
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
