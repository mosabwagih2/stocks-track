// The language switch changes the page in place: no reload, nothing left of the old language, and no change at all when the dictionary cannot come.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Fragment, useState } from 'react';
import { LangSwitch } from '@/femini/components/LangSwitch';
import { changeLang, provideLang, shownLang, useShownLang } from '@/femini/i18n/live';
import { installEnglish, uninstallEnglish } from '@/femini/i18n/tr';

const EN = () => installEnglish({ 'المخزون': 'Stock', 'اللغة': 'Language' });
const get = vi.fn(async (l: 'ar' | 'en') => () => { if (l === 'en') EN(); else uninstallEnglish(); document.documentElement.dir = l === 'en' ? 'ltr' : 'rtl'; });
const Page = () => { const [made] = useState(() => <b>المخزون</b>); return <h1>{made}</h1>; };   // an element made once and kept
const App = () => <Fragment key={useShownLang()}><Page /><LangSwitch /></Fragment>;
const button = (n: string) => screen.getByRole('button', { name: n });

beforeEach(() => { uninstallEnglish(); document.cookie = 'femini_lang=ar; path=/'; document.documentElement.dataset.langs = 'ar en'; get.mockClear(); provideLang(get, 'ar'); });
afterEach(cleanup);
afterAll(() => { uninstallEnglish(); delete document.documentElement.dataset.langs; document.cookie = 'femini_lang=; path=/; max-age=0'; });

describe('the language switch', () => {
  it('two buttons and no icon, English first on the left', () => {
    const { container } = render(<App />);
    expect(container.querySelector('svg')).toBeNull();
    expect(button('العربية').getAttribute('aria-pressed')).toBe('true'); expect(button('English').className).toContain('ltr:order-1');
  });
  it('changes the whole page in place, there and back, and keeps the choice', async () => {
    render(<App />); fireEvent.click(button('English'));
    expect(button('English').getAttribute('aria-pressed')).toBe('true');   // at once, before the page is drawn again
    await waitFor(() => expect(screen.getByRole('heading').textContent).toBe('Stock'));
    expect(document.cookie).toContain('femini_lang=en'); expect(document.documentElement.dir).toBe('ltr');
    fireEvent.click(button('العربية')); await waitFor(() => expect(screen.getByRole('heading').textContent).toBe('المخزون'));
    expect(document.cookie).toContain('femini_lang=ar'); expect(document.documentElement.dir).toBe('rtl');
  });
  it('no connection: says so and stays as it was', async () => {
    const said = vi.spyOn(window, 'alert').mockImplementation(() => {}); get.mockRejectedValue(new Error('offline'));
    render(<App />); fireEvent.click(button('English')); await waitFor(() => expect(said).toHaveBeenCalledOnce());
    expect(screen.getByRole('heading').textContent).toBe('المخزون'); expect(document.cookie).toContain('femini_lang=ar');
    await waitFor(() => expect(button('العربية').getAttribute('aria-pressed')).toBe('true')); said.mockRestore();
    get.mockReset(); get.mockImplementation(async (l) => () => { if (l === 'en') EN(); else uninstallEnglish(); });
  });
  it('the last choice wins when they are pressed one after the other', async () => {
    let free = () => {}; get.mockImplementationOnce(() => new Promise((ok) => { free = () => ok(EN); }));
    const slow = changeLang('en'); await changeLang('ar'); free(); await slow;
    expect(shownLang()).toBe('ar'); expect(document.cookie).toContain('femini_lang=ar');
  });
});
