import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NewDelivery } from '@/femini/pages/Deliveries';
import type { FactoryDelivery } from '@/femini/domain/delivery';
import type { Derived } from '@/femini/hooks/data';

const sku = (model: string, c: string, color: string, size: string) => ({ id: `${model}-${c}-${size}`, model, color, size, minAlert: 0 });
const skus = [sku('1328', 'X1', 'موف', 'FREE'), sku('1328', 'BLK', 'اسود', 'FREE'), sku('956', 'X2', 'مينت جرين', 'FREE'), sku('SH2', 'BLK', 'اسود', 'XL'), sku('SH2', 'BLK', 'اسود', '2XL')];
const models = ['1328', '956', 'SH2'];
const d = { today: '2026-12-26', snap: { skus, sizes: ['XL', '2XL', 'FREE'], balances: {} }, modelOrder: models, modelMap: new Map(models.map((m) => [m, { code: m, name: m }])), skuMap: new Map(skus.map((k) => [k.id, k])) } as unknown as Derived;
const draft = { id: 'FD-1', day: '2026-12-26', at: '2026-12-26T10:00:00Z', by: 'مصعب', note: '', status: 'draft', notes: [],
  lines: [{ sku: '1328-X1-FREE', q: 10 }, { sku: '1328-BLK-FREE', q: 12 }, { sku: '956-X2-FREE', q: 2 }, { sku: 'SH2-BLK-2XL', q: 5 }, { sku: 'OLD-RED-M', q: 1 }] } as FactoryDelivery;

const open = () => { const onClose = vi.fn(); render(<QueryClientProvider client={new QueryClient()}><NewDelivery d={d} draft={draft} onClose={onClose} /></QueryClientProvider>); return onClose; };
const box = () => screen.getByLabelText('ابحث في الأصناف اللي ضفتها') as HTMLInputElement;
const type = (v: string) => fireEvent.change(box(), { target: { value: v } });
const rows = () => [...document.querySelectorAll('tbody tr')].map((r) => `${r.querySelector('td')!.textContent} = ${r.querySelector('input')!.value}`);
const text = () => document.body.textContent ?? '';
afterEach(cleanup);

describe('the search in what is written in a new delivery', () => {
  it('shows the lines of a model, a colour, a size or a mix, with their pieces', () => {
    open(); expect(rows()).toHaveLength(5);
    type('1328'); expect(rows()).toEqual(['1328 · موف · FREE = 10', '1328 · اسود · FREE = 12']); expect(text()).toContain('ظاهر 2 من 5 صنف · 22 قطعة');
    type('أسود 1328'); expect(rows()).toEqual(['1328 · اسود · FREE = 12']);
    type('مينت جرين'); expect(rows()).toEqual(['956 · مينت جرين · FREE = 2']);
    type('old'); expect(rows()).toHaveLength(1);   // an item no longer in the catalog is still found by its code
  });
  it('an item that is not written says so: XL is not answered with 2XL', () => {
    open(); type('sh2 xl'); expect(rows()).toEqual([]); expect(text()).toContain('«sh2 xl» مش موجود في اللي ضفته');
  });
  it('never changes what is sent, and a line can be edited or removed while searching', () => {
    open(); type('موف'); expect(text()).toContain('ابعت التوريد (30 قطعة)');
    fireEvent.change(screen.getByLabelText('العدد'), { target: { value: '11' } }); expect(text()).toContain('ابعت التوريد (31 قطعة)');
    fireEvent.click(screen.getByLabelText('حذف')); expect(text()).toContain('ابعت التوريد (20 قطعة)');
    type(''); expect(rows()).toHaveLength(4);
  });
  it('adding an item empties the search, so the new line is seen on top', () => {
    open(); type('956');
    const count = screen.getByLabelText('الكمية'); fireEvent.change(count, { target: { value: '3' } }); fireEvent.keyDown(count, { key: 'Enter' });
    expect(box().value).toBe(''); expect(rows()).toHaveLength(5); expect(rows()[0]).toBe('1328 · اسود · FREE = 15');
  });
  it('Escape empties the search and leaves the form open', () => {
    const onClose = open(); type('1328'); fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe(''); expect(onClose).not.toHaveBeenCalled();
  });
});
