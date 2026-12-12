import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MarketOrdersCard } from '@/femini/components/MarketOrders';
import type { Derived } from '@/femini/hooks/data';

const row = { ch: 'NOON', order: 'NEG9', day: '2026-12-13', status: 'delivered', firstSeen: '2026-12-13 08:00:00', lastChange: '2026-12-14 09:00:00', events: 2, lines: [{ item: 'NEG9-1', sku: 'FC-BR1-M', qty: 1, status: 'delivered' }] };
const full = { ...row, ordered: '12/13/2026 10:00', lines: { 'NEG9-1': { sku: 'FC-BR1-M', qty: 1, status: 'delivered', raw: { item_nr: 'NEG9-1', shipment_timestamp: '12/13/2026 18:00' } } },
  events: [{ at: '2026-12-13 08:00:00', k: 'new', status: 'processing' }, { at: '2026-12-14 09:00:00', k: 'status', item: 'NEG9-1', sku: 'FC-BR1-M', from: 'processing', to: 'delivered' }] };
const d = { snap: { mkposts: [{ id: 'NOON|NEG9-1', ch: 'NOON', order: 'NEG9', item: 'NEG9-1', code: 'FC-BR1-M', date: '2026-12-13', qty: 1, pieces: [{ sku: 'BR1-RED-M', qty: 1 }], doc: 'MKS-0003', at: '2026-12-13T17:00:00Z', ret: null }] } } as unknown as Derived;

describe('Amazon / noon orders with their story', () => {
  it('lists the kept orders and opens one with every step in order', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(JSON.stringify(u.includes('/orders/') ? { ok: true, order: full } : { ok: true, orders: [row] }))));
    render(<QueryClientProvider client={new QueryClient()}><MarketOrdersCard d={d} recipes={new Map([['NOON|FC-BR1', { id: 'NOON|FC-BR1', ch: 'NOON', family: 'FC-BR1', versions: [{ from: '', lines: [], by: 'مصعب', at: '2026-12-13T12:00:00Z' }] }]])} /></QueryClientProvider>);
    fireEvent.click(await screen.findByText('NEG9'));
    await waitFor(() => expect(document.body.textContent).toContain('الحالة اتغيرت'));
    const t = document.body.textContent ?? '';
    const steps = ['العميل طلب الأوردر', 'السيستم شاف الأوردر أول مرة', 'الكود FC-BR1 اتأكد', 'اتشحن حسب الشيت', 'اتخصم من المخزن', 'الحالة اتغيرت'];
    for (const s of steps) expect(t).toContain(s);
    expect(steps.map((s) => t.indexOf(s))).toEqual([...steps.map((s) => t.indexOf(s))].sort((a, b) => a - b));   // oldest first
    vi.unstubAllGlobals();
  });
});
