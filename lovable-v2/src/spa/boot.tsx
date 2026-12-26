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
void start();
