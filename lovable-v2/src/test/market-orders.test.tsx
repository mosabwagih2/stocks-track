import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MarketOrdersCard } from '@/femini/components/MarketOrders';
import type { Derived } from '@/femini/hooks/data';

const row = { ch: 'NOON', order: 'NEG9', day: '2026-12-13', status: 'delivered', firstSeen: '2026-12-13 08:00:00', lastChange: '2026-12-14 09:00:00', events: 2, lines: [{ item: 'NEG9-1', sku: 'FC-BR1-M', qty: 1, status: 'delivered' }] };
const full = { ...row, ordered: '12/13/2026 10:00', lines: { 'NEG9-1': { sku: 'FC-BR1-M', qty: 1, status: 'delivered', raw: { item_nr: 'NEG9-1', shipment_timestamp: '12/13/2026 18:00' } } },
  events: [{ at: '2026-12-13 08:00:00', k: 'new', status: 'processing' }, { at: '2026-12-14 09:00:00', k: 'status', item: 'NEG9-1', sku: 'FC-BR1-M', from: 'processing', to: 'delivered' }] };
const d = { snap: { mkposts: [{ id: 'NOON|NEG9-1', ch: 'NOON', order: 'NEG9', item: 'NEG9-1', code: 'FC-BR1-M', date: '2026-12-13', qty: 1, pieces: [{ sku: 'BR1-RED-M', qty: 1 }], doc: 'MKS-0003', at: '2026-12-13T17:00:00Z', ret: null }], today: '2026-12-15' }, skuMap: new Map([['BR1-RED-M', { id: 'BR1-RED-M', model: 'BR1', color: 'احمر', size: 'M' }]]), modelMap: new Map() } as unknown as Derived;

describe('Amazon / noon orders with their story', () => {
  it('lists the kept orders and opens one with every step in order', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(JSON.stringify(u.includes('/orders/') ? { ok: true, order: full } : { ok: true, orders: [row] }))));
    render(<QueryClientProvider client={new QueryClient()}><MarketOrdersCard d={d} recipes={new Map([['NOON|FC-BR1', { id: 'NOON|FC-BR1', ch: 'NOON', family: 'FC-BR1', versions: [{ from: '', lines: [], by: 'مصعب', at: '2026-12-13T12:00:00Z' }] }]])} /></QueryClientProvider>);
    fireEvent.click(await screen.findByText('NEG9'));
    await waitFor(() => expect(document.body.textContent).toContain('اللي حصل'));
    const t = document.body.textContent ?? '';
    const steps = ['العميل طلب الأوردر', 'اتشحن', 'اتخصم من المخزن: قطعة واحدة · MKS-0003'];
    const story = t.slice(t.indexOf('اللي حصل')); const at = [...steps, 'اتسلّم للعميل'].map((s) => story.indexOf(s));
    expect(at.every((x) => x >= 0)).toBe(true); expect(at).toEqual([...at].sort((a, b) => a - b));   // oldest first
    expect(t).toContain('احمر'); expect(t).not.toContain('السيستم شاف'); expect(t).not.toContain('الكود FC-BR1 اتأكد');
    vi.unstubAllGlobals();
  });
  it('one order asked for by the address (from an operation or the ledger) opens at once', async () => {
    const fetch = vi.fn(async (u: string) => new Response(JSON.stringify(u.includes('/orders/') ? { ok: true, order: full } : { ok: true, orders: [] })));
    vi.stubGlobal('fetch', fetch);
    render(<QueryClientProvider client={new QueryClient()}><MarketOrdersCard d={d} recipes={new Map()} first="NOON|NEG9" /></QueryClientProvider>);
    await waitFor(() => expect(document.body.textContent).toContain('اتسلّم للعميل'));
    expect(fetch.mock.calls.some(([u]) => u.endsWith('/api/market/orders/NOON/NEG9'))).toBe(true);
    vi.unstubAllGlobals();
  });
});
