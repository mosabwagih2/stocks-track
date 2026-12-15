/**
 * Digits are shown in English (0-9) everywhere, and typed in either: Arabic-Indic (٠-٩) and Persian (۰-۹) digits, and the
 * Arabic decimal / thousands marks, become English as they are typed or pasted, in every field of the app.
 */
export const toLatinDigits = (s: string): string =>
  s.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 0xf)).replace(/٫/g, '.').replace(/٬/g, ',');

const HAS = /[٠-٩۰-۹٫٬]/;

/**
 * For the whole page: number fields draw their digits in English (an Arabic browser draws them in Arabic otherwise: the
 * page is lang="ar"), and digits typed or pasted in Arabic go in as English, number fields included (which refuse others).
 * An on-screen keyboard that types without «beforeinput» is caught on «input» (text fields).
 */
export function installLatinDigits(doc: Document = document): void {
  const field = (t: EventTarget | null): t is HTMLInputElement | HTMLTextAreaElement =>
    (t instanceof HTMLInputElement && t.type !== 'password') || t instanceof HTMLTextAreaElement;
  doc.addEventListener('beforeinput', (e) => {
    const t = e.target; if (!field(t) || !e.inputType.startsWith('insert')) return;
    const raw = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
    if (!raw || !HAS.test(raw)) return;
    e.preventDefault();
    doc.execCommand('insertText', false, toLatinDigits(raw));
  }, true);
  doc.addEventListener('input', (e) => {
    const t = e.target; if (!field(t) || (t instanceof HTMLInputElement && t.type === 'number') || !HAS.test(t.value)) return;
    const at = t.selectionStart; const v = toLatinDigits(t.value);
    // the element's own value setter is skipped so React still sees the change (its onChange then reads the English digits)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t), 'value')?.set?.call(t, v);
    if (at !== null) try { t.setSelectionRange(at, at); } catch { /* not every field has a caret */ }
  }, true);
  const mark = () => doc.querySelectorAll('input[type="number"]:not([lang])').forEach((el) => el.setAttribute('lang', 'en'));
  let queued = false;
  mark();
  new MutationObserver(() => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; mark(); }); })
    .observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'] });
}
