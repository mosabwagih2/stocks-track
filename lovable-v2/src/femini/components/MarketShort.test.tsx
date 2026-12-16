// «الرصيد لا يسمح» on Amazon / noon: the warehouse sees the order and the way to the size swap (a request the manager approves), not WHICH variants are short;
// the admin, the manager and «negdetail» see the details.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const derived = {
  skuMap: new Map([['BR2-BLK-L', { id: 'BR2-BLK-L', model: 'BR2', color: 'BLK', size: 'L' }]]),
  snap: {
    balances: { 'BR2-BLK-L': { READY: 1 } },
    mkposts: [{ id: 'AMAZON|1', ch: 'AMAZON', order: '403-777', item: '1', code: 'FC-BR2-L', date: '2026-12-13', qty: 1, pieces: [{ sku: 'BR2-BLK-L', qty: 3 }], doc: '', at: 'x', ret: null, wait: { at: 'x' } }],
  },
};

async function renderAs(user: { role: string; perms: string[] }) {
  vi.resetModules();
  vi.doMock('@/femini/data', () => ({ boot: { state: {}, user: { id: 'u', name: 'x', ...user } }, serverEdition: true, repo: {} }));
  vi.doMock('@/femini/router', () => ({ useNavigate: () => () => undefined }));
  vi.doMock('@/femini/hooks/data', () => ({ useAct: () => async () => undefined }));
  vi.doMock('@/femini/hooks/market', () => ({ canPostMarket: () => user.perms.includes('scan') || user.role === 'admin' }));
  const { MarketShort } = await import('./MarketShort');
  render(<MarketShort d={derived as never} />);
}
afterEach(() => { cleanup(); vi.resetModules(); });

describe('MarketShort', () => {
  it('the warehouse sees the order and «الرصيد لا يسمح», and the size-swap request, without the variants or the numbers', async () => {
    await renderAs({ role: 'pack', perms: ['scan', 'returns', 'swap', 'count'] });
    expect(screen.getByText(/403-777/)).toBeTruthy();
    expect(screen.getByText('الرصيد لا يسمح')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تبديل مقاس' })).toBeTruthy();
    expect(screen.queryByText(/الجاهز/)).toBeNull();
    expect(screen.queryByText(/FC-BR2-L/)).toBeNull();
    expect((screen.getByRole('button', { name: 'الرصيد لسه لا يسمح' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('the manager sees which variant is short and by how much', async () => {
    await renderAs({ role: 'manager', perms: ['scan', 'count'] });
    expect(screen.getByText(/الجاهز 1 والمطلوب 3/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تبديل مقاس' })).toBeTruthy();
  });
  it('«negdetail» shows the details to any role', async () => {
    await renderAs({ role: 'pack', perms: ['scan', 'negdetail'] });
    expect(screen.getByText(/الجاهز 1 والمطلوب 3/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'تبديل مقاس' })).toBeNull();   // not a manager: no swap button
  });
});
