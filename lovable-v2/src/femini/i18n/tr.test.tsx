import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useState } from 'react';
import userEventFallback from '@testing-library/react';
import en from './en.json';
import { installEnglish, tr, uninstallEnglish } from './tr';
import { DATA_EN, knownWords } from './words';
import { saveBook, trHtml, typedWord } from './index';
import { readTemplate, TEMPLATE_HEAD } from '@/femini/domain/deliveryTemplate';
import { sheetToCmd } from '@/femini/components/factory/facExcel';
import { findStock } from '@/femini/domain/stock';
import type { Sku } from '@/femini/domain/types';

void userEventFallback;
const on = () => installEnglish({ ...DATA_EN, ...en }, knownWords(en));
afterAll(uninstallEnglish);

describe('Arabic is untouched', () => {
  beforeAll(uninstallEnglish);
  it('shows and compares the same text', () => {
    expect(tr('المخزون')).toBe('المخزون'); expect(trHtml('<html lang="ar" dir="rtl">')).toBe('<html lang="ar" dir="rtl">');
    const { container } = render(<select defaultValue="احمر"><option>احمر</option></select>); expect(container.textContent).toBe('احمر');
    expect(typedWord('Restore', 'استرجاع')).toBe(false); expect(typedWord(' استرجاع ', 'استرجاع')).toBe(true);
  });
});

describe('English', () => {
  beforeAll(on);
  it('turns a sentence around its values, singular and plural', () => {
    expect(tr('تأكيد استلام')).toBeTruthy();
    expect(tr('أكّد استلام 1 قطعة')).toBe('Confirm receipt of 1 pc'); expect(tr('أكّد استلام 1,200 قطعة')).toBe('Confirm receipt of 1,200 pcs');
    expect(tr('3 أيام')).toBe('3 days'); expect(tr('· 1 موديل')).toBe('· 1 model'); expect(tr('· 21 موديل')).toBe('· 21 models'); expect(tr('جاهز · 5 قطعة')).toBe('Ready · 5 pcs');
  });
  it('translates colours, dates and codes the way they are written', () => {
    expect(tr('احمر تطعيم اسود')).toBe('Red with Black trim'); expect(tr('أحمر')).toBe('Red'); expect(tr('BR2 · احمر · L')).toBe('BR2 · Red · L'); expect(tr('ازرق غامق')).toBe('Navy');
    expect(tr('السبت، 26 ديسمبر 2026')).toBe('Saturday, 26 December 2026'); expect(tr('X1-ساده-L')).toBe('X1-ساده-L');
  });
  it('joins a sentence and what the app adds to it', () => {
    expect(tr('عكس شحن أوردرات')).toBe('Reversal of Order shipping');
    expect(tr('قطعة في 92 صنف، بـ 370,085 ج')).toBe('pcs in 92 items, worth EGP 370,085');
    expect(tr('أوردر · 56 قطعة · مفتوح 29 · رجع منه 4 بمرتجع')).toBe('orders · 56 pcs · open 29 · 4 returned');
    expect(tr('المحل بيوم مستند التوريد. من سجل الحركات')).toBe('The shop by the day of the supply document. From the ledger');
    expect(tr('تنزيل سكان الأكواد 8-12-2026 مسائي 2.xlsx')).toBe('Download سكان الأكواد 8-12-2026 مسائي 2.xlsx');
  });
  it('leaves what people wrote', () => {
    const note = 'العميلة كلمتني وقالت هتبعت القطعة من الفرع التاني بكرة'; expect(tr(note)).toBe(note); expect(tr('عبدالله محمود')).toBe('عبدالله محمود');
    const { container } = render(<p translate="no">المخزون</p>); expect(container.textContent).toBe('المخزون');
  });
  it('translates the texts of a tag as one sentence and its attributes', () => {
    const n = 4;
    const { container } = render(<p title="بحث">أكّد استلام <b>{n}</b> قطعة</p>);
    expect(container.innerHTML).toBe('<p title="Search">Confirm receipt of <b>4</b> pcs</p>');
  });
  it('keeps an option worth its Arabic value', () => {
    render(<select aria-label="c" defaultValue="احمر"><option>احمر</option><option>اسود</option></select>);
    const s = screen.getByLabelText('c') as HTMLSelectElement; expect(s.value).toBe('احمر'); expect(s.selectedOptions[0].textContent).toBe('Red');
  });
  it('keeps a field and what is typed in it while the text around it changes', async () => {
    const { fireEvent } = await import('@testing-library/react');
    function Form() { const [v, set] = useState(''); return <div>الكمية {v ? <b>!</b> : null} <input aria-label="q" value={v} onChange={(e) => set(e.target.value)} /> قطعة</div>; }
    render(<Form />); const box = screen.getByLabelText('q'); fireEvent.change(box, { target: { value: 'قماش' } });
    expect(screen.getByLabelText('q')).toBe(box); expect((box as HTMLInputElement).value).toBe('قماش');
  });
  it('gives a component its own Arabic props', () => {
    const seen: string[] = []; const Row = ({ label }: { label: string }) => { seen.push(label); return <i>{label}</i>; };
    const { container } = render(<Row label="المخزون" />); expect(seen[0]).toBe('المخزون'); expect(container.textContent).toBe('Stock');
  });
  it('turns what is drawn for right to left', () => {
    expect(tr('\u206745 د\u2069')).toBe('\u206645 min\u2069'); expect(tr('\u20678 س 15 د\u2069')).toBe('\u20668 h 15 min\u2069'); expect(tr('متأخر \u206745 د\u2069')).toMatch(/\u206645 min\u2069/);
    const { container } = render(<p>{'جاهز للبيع'}: <b>5</b> ← <b>3</b></p>); expect(container.textContent).toBe('Ready to sell: 5 → 3');
  });
  it('prints left to right', () => {
    expect(trHtml('<html lang="ar" dir="rtl"><style>td{text-align:right}</style><th>المقاس</th>')).toBe('<html lang="en" dir="ltr"><style>td{text-align:left}</style><th>Size</th>');
  });
  it('reads a template downloaded in English, and still the Arabic one', () => {
    const skus = [{ id: 'BR2-RED-L', model: 'BR2', color: 'احمر', size: 'L' }] as unknown as Sku[];
    let saved: { SheetNames: string[]; Sheets: Record<string, Record<string, { v: unknown }>> } | null = null;
    const ws: Record<string, unknown> = {}; const rows = [[...TEMPLATE_HEAD], ['BR2-RED-L', 'BR2', 'احمر', 'L', '3']];
    rows.forEach((r, i) => r.forEach((v, j) => { ws[`${'ABCDE'[j]}${i + 1}`] = { t: 's', v }; }));
    saveBook({ writeFile: ((b: never, name: string) => { saved = b; expect(name).toMatch(/^[\x20-\x7e]+$/); }) as never }, { SheetNames: ['التوريد'], Sheets: { التوريد: ws } }, 'تمبليت-توريد-الكل-2026-12-26.xlsx');
    const sheet = saved!.Sheets[saved!.SheetNames[0]]; const back = [1, 2].map((i) => [...'ABCDE'].map((c) => sheet[`${c}${i}`].v));
    expect(back[0]).toEqual(['Item code', 'Model', 'Colour', 'Size', 'Quantity']);
    for (const aoa of [back, rows]) expect(readTemplate(aoa, skus)).toEqual({ lines: [{ sku: 'BR2-RED-L', q: 3 }], unknown: [], bad: [], noHead: false });
  });
  it('imports the factory sheets the same from both templates', () => {
    const ar = sheetToCmd('mats', [['الاسم', 'النوع', 'الوحدة', 'السعر', 'الحد الأدنى', 'مهلة التوريد (يوم)', 'الرصيد الافتتاحي'], ['Derby', 'إكسسوار', 'kg', 180, 50, 10, 2]]);
    expect(sheetToCmd('mats', [['Name', 'Type', 'Unit', 'Price', 'Minimum', 'Supplier lead time (days)', 'Opening balance'], ['Derby', 'Accessory', 'kg', 180, 50, 10, 2]])).toEqual(ar);
    const head = ['الاسم', 'النوع', 'الوحدة', 'السعر', 'الحد الأدنى', 'مهلة التوريد (يوم)', 'الرصيد الافتتاحي', 'المقاسات', 'الألوان', 'الكود']; expect(sheetToCmd('mats', [head.map(tr), ['Derby', tr('إكسسوار'), 'kg', 180, 50, 10, 2]])).toEqual(ar);
  });
  it('finds an item by its colour in either language', () => {
    const skus = [{ id: 'BR2-RED-L', model: 'BR2', color: 'احمر', size: 'L' }, { id: 'BR2-BLK-L', model: 'BR2', color: 'اسود', size: 'L' }] as unknown as Sku[];
    expect(findStock(skus, 'black').map((k) => k.id)).toEqual(['BR2-BLK-L']); expect(findStock(skus, 'احمر l').map((k) => k.id)).toEqual(['BR2-RED-L']);
  });
  it('accepts the confirmation word in both languages', () => { expect(typedWord('restore', 'استرجاع')).toBe(true); expect(typedWord('استرجاع', 'استرجاع')).toBe(true); expect(typedWord('x', 'استرجاع')).toBe(false); vi.restoreAllMocks(); });
});
