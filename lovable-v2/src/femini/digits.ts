/**
 * Digits are shown in English (0-9) everywhere, and typed in either: Arabic-Indic (٠-٩) and Persian (۰-۹) digits, and the
 * Arabic decimal / thousands marks, become English as they are typed or pasted, in every field of the app.
 */
export const toLatinDigits = (s: string): string =>
  s.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 0xf)).replace(/٫/g, '.').replace(/٬/g, ',');

const HAS = /[٠-٩۰-۹٫٬]/;

/**
 * For the whole page: digits typed or pasted in Arabic go in as English, number fields included (which refuse others; the
 * Shell already draws number fields in English with lang="en-GB"). A typed or pasted insert is swapped before it lands;
 * a phone keyboard's composition (which cannot be cancelled) is fixed right after, on «input», in text fields.
 */
export function installLatinDigits(doc: Document = document): void {
  const field = (t: EventTarget | null): t is HTMLInputElement | HTMLTextAreaElement =>
    (t instanceof HTMLInputElement && t.type !== 'password') || t instanceof HTMLTextAreaElement;
  const INSERTS = new Set(['insertText', 'insertFromPaste', 'insertFromDrop', 'insertReplacementText']);
  doc.addEventListener('beforeinput', (e) => {
    const t = e.target; if (!field(t) || !e.cancelable || e.isComposing || !INSERTS.has(e.inputType)) return;
    const raw = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
    if (!raw || !HAS.test(raw)) return;
    e.preventDefault();
    doc.execCommand('insertText', false, toLatinDigits(raw));
  }, true);
  doc.addEventListener('input', (e) => {
    const t = e.target; if (!field(t) || (e as InputEvent).isComposing || (t instanceof HTMLInputElement && t.type === 'number') || !HAS.test(t.value)) return;
    const at = t.selectionStart; const v = toLatinDigits(t.value);
    // the element's own value setter is skipped so React still sees the change (its onChange then reads the English digits)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t), 'value')?.set?.call(t, v);
    t.dispatchEvent(new Event('input', { bubbles: true }));
    if (at !== null) try { t.setSelectionRange(at, at); } catch { /* not every field has a caret */ }
  }, true);
  doc.addEventListener('compositionend', (e) => {   // a phone keyboard finished a word: its digits become English now
    const t = e.target; if (!field(t) || (t instanceof HTMLInputElement && t.type === 'number') || !HAS.test(t.value)) return;
    const at = t.selectionStart;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t), 'value')?.set?.call(t, toLatinDigits(t.value));
    t.dispatchEvent(new Event('input', { bubbles: true }));
    if (at !== null) try { t.setSelectionRange(at, at); } catch { /* not every field has a caret */ }
  }, true);
}
