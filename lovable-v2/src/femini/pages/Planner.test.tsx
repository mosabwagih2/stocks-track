// The planner's page on the data that breaks pages: nothing recorded, one day only, missing dates, a balance below zero, no money permission.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { addDays } from '@/femini/domain/dates';

const TODAY = '2026-12-23';
const SKUS = ['L', 'M'].map((size) => ({ id: `BR2-BLK-${size}`, model: 'BR2', color: 'اسود', size }));
type Any = Record<string, unknown>;
const orders = (days: number, perDay: number): { orders: Any[]; pickups: Any[] } => {
  const o: Any[] = []; const p: Any[] = [];
  for (let i = 1; i <= days; i++) { const day = addDays(TODAY, -i); p.push({ id: `P${i}`, date: day }); for (let k = 0; k < perDay; k++) o.push({ ref: `R${i}-${k}`, pickupId: `P${i}`, status: 'shipped', shippedAt: `${day}T10:00:00.000Z`, returned: null, lines: ['BR2-BLK-L'] }); }
  return { orders: o, pickups: p };
};
const snap = (over: Any = {}): Any => ({ skus: SKUS, balances: {}, orders: [], pickups: [], archivedPickups: [], docs: [], moves: [], mfg: [], deliveries: [], recipes: [], mkposts: [], costs: {}, plan: { cover: 3, target: 7, lv: { min: 10, max: 25, goal: 30 } }, ...over });

async function page(s: Any, user: { role: string; perms: string[] } = { role: 'admin', perms: ['*'] }) {
  vi.resetModules();
  vi.doMock('@/femini/data', () => ({ boot: { state: {}, user: { id: 'u', name: 'x', ...user } }, serverEdition: true, repo: {} }));
  const d = { today: TODAY, snap: s, skuMap: new Map(SKUS.map((k) => [k.id, k])), modelMap: new Map(), modelOrder: ['BR2'], openAll: {} };
  vi.doMock('@/femini/hooks/data', () => ({ useDerived: () => ({ d, isLoading: false, error: null }) }));
  vi.doMock('@/femini/hooks/market', () => ({ useMarketData: () => ({ data: undefined }) }));
  vi.doMock('@/femini/hooks/mfg', () => ({ buildMfg: () => ({ lines: [] }) }));
  vi.doMock('@/femini/components/charts', () => ({ C: {}, TrendArea: () => null }));
  vi.doMock('@/femini/components/Thumb', () => ({ Thumb: () => null }));
  Element.prototype.scrollIntoView = () => undefined; localStorage.clear();
  const { default: Planner } = await import('./Planner'); return render(<Planner />);
}
/** opens every tab, and the first item: none may throw or show a broken number */
function walk(root: HTMLElement) {
  for (const t of screen.getAllByRole('tab')) { fireEvent.click(t); expect(root.textContent).not.toMatch(/NaN|Infinity|undefined|null/); }
  fireEvent.click(screen.getAllByRole('tab')[0]);
}
afterEach(() => { cleanup(); vi.resetModules(); });

describe('Planner page', () => {
  it('nothing recorded yet: says so, does not break', async () => { await page(snap()); expect(screen.getByText(/مفيش طلب متسجل لسه/)).toBeTruthy(); });
  it('collections an older server does not send are not needed', async () => {
    const { container } = await page(snap({ ...orders(40, 3), recipes: undefined, mkposts: undefined, archivedPickups: undefined })); walk(container);
  });
  it('one day of history', async () => { const { container } = await page(snap(orders(1, 2))); walk(container); });
  it('orders with no date, or of an unknown item, are left out', async () => {
    const o = orders(40, 3); o.orders.push({ ref: 'X1', pickupId: 'gone', status: 'open', lines: ['BR2-BLK-L'] }, { ref: 'X2', pickupId: 'P1', status: 'shipped', shippedAt: null, lines: ['NOT-HERE'] });
    const { container } = await page(snap(o)); walk(container); expect(container.textContent).toContain('فيندور 3');
  });
  it('a balance below zero is counted first, never ordered', async () => {
    const { container } = await page(snap({ ...orders(40, 3), balances: { 'BR2-BLK-L': { READY: -4 } } })); walk(container);
    expect(screen.getByText(/اجردهم الأول/)).toBeTruthy(); expect(container.textContent).toContain('اطلب (0)');
  });
  it('money is only for who has the permission', async () => {
    const s = snap({ ...orders(40, 3), balances: { 'BR2-BLK-M': { READY: 500 } }, costs: { BR2: { cost: 65 } } });
    const a = await page(s); walk(a.container); expect(a.container.textContent).toMatch(/ ج/); cleanup();
    const m = await page(s, { role: 'manager', perms: ['scan'] }); for (const t of screen.getAllByRole('tab')) { fireEvent.click(t); expect(m.container.textContent).not.toMatch(/\d ج/); }
  });
  it('the page is the admin’s and the managers’', async () => {
    for (const [role, sees] of [['admin', true], ['manager', true], ['pack', false], ['factory', false]] as const) {
      vi.resetModules(); vi.doMock('@/femini/data', () => ({ boot: { state: {}, user: { id: 'u', name: 'x', role, perms: ['scan', 'returns', 'count'] } }, serverEdition: true, repo: {} }));
      expect((await import('@/femini/access')).seesPlanner(), role).toBe(sees);
    }
  });
});
