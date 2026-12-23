// The production page on the server's rows: orders before #10 stay as they were saved, today's is made by demand and shows its numbers.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MfgOrder } from '@/femini/domain/mfg';
import type { Boot } from './v3';

const fx = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), '../php-app/tests/fixtures/planner.json'), 'utf8')) as { today: string; state: Record<string, unknown>; sheets: Record<string, unknown> };
const SKU = 'SH2-BLK-S'; const line = { sku: SKU, qty: 25, urgent: true, ready: 5, open: 0, rate: 1, owed: 0 };
const old = (day: string, o: Partial<MfgOrder> = {}): MfgOrder => ({ id: `MFG-${day}`, day, at: `${day}T10:00:00Z`, by: 'x', lines: [line], cover: 3, target: 7, lv: { min: 10, max: 25, goal: 30 }, pickups: [], status: 'closed', statusAt: `${day}T12:00:00Z`, ...o });

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });
async function open(mfg: MfgOrder[], auto = false) {
  vi.resetModules(); vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${fx.today}T09:00:00Z`) });
  const { createMemoryRepo } = await import('../memory'); const { createServerBackend } = await import('./backend'); const { createFakeServer } = await import('./fake-server');
  const user = { id: 'u1', name: 'admin', role: 'admin', perms: ['*'] };
  const srv = createFakeServer({ rev: 1, state: { ...structuredClone(fx.state), mfg } } as unknown as Boot, user); const repo = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
  vi.doMock('@/femini/data', () => ({ repo, serverEdition: true, boot: { user, state: {} } }));
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ at: `${fx.today}T08:00:00Z`, ...fx.sheets }) }));
  const { default: Mfg } = await import('@/femini/pages/Mfg'); const { useMfgAuto } = await import('@/femini/hooks/mfg'); const { useDerived } = await import('@/femini/hooks/data');
  const Auto = () => { useMfgAuto(useDerived().d); return null; };
  render(<QueryClientProvider client={new QueryClient()}><Mfg />{auto && <Auto />}</QueryClientProvider>);
  await waitFor(() => expect(screen.getByText('أرقام أوردر التصنيع')).toBeTruthy(), { timeout: 60_000 });
  return { rows: async () => (await repo.snapshot()).mfg };
}

describe('the production page by demand', () => {
  it('makes today’s order with the typed numbers, and leaves the older ones untouched', async () => {
    const before = [old('2026-12-14', { lv: undefined }), old('2026-12-15')]; const x = await open(before);
    fireEvent.change(screen.getByLabelText('أيام التصنيع'), { target: { value: '٢' } }); fireEvent.change(screen.getByLabelText('أقصى قطع المصنع يصنعها'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'اعمل أوردر النهارده' }));
    await waitFor(async () => expect(await x.rows()).toHaveLength(3)); const all = await x.rows(); const now = all.find((o) => o.day === fx.today)!;
    expect(now.dm).toMatchObject({ lead: 2, target: 7, cap: 300 }); expect(now.lv).toBeUndefined(); expect(now.lines.reduce((a, l) => a + l.qty, 0)).toBeLessThanOrEqual(300);
    expect(all.filter((o) => o.day !== fx.today)).toEqual(JSON.parse(JSON.stringify(before)));
    await waitFor(() => expect(screen.getByText(/محسوب بمعدل الطلب/)).toBeTruthy()); expect(document.body.textContent).not.toMatch(/NaN|undefined/);
    fireEvent.click(screen.getByText('أوردر #2')); expect(screen.getByText(/الطريقة القديمة: حدود ثابتة بالقطع \(10 \/ 25 \/ 30\)/)).toBeTruthy();
    fireEvent.click(screen.getByText('أوردر #1')); expect(screen.getByText(/الطريقة القديمة: بالأيام/)).toBeTruthy();
  }, 90_000);
  it('says why a number cannot be used', async () => {
    await open([]); fireEvent.change(screen.getByLabelText('أيام التصنيع'), { target: { value: '0' } });
    expect(screen.getByText(/من 1 لـ 30/)).toBeTruthy(); expect((screen.getByRole('button', { name: 'اعمل أوردر النهارده' }) as HTMLButtonElement).disabled).toBe(true);
  }, 90_000);
  it('today’s order made by the levels before the update is made again by demand, once; a started one is not', async () => {
    const x = await open([old(fx.today, { status: 'new', statusAt: undefined })], true);
    await waitFor(async () => expect((await x.rows())[0].dm).toBeTruthy(), { timeout: 15_000 }); const first = (await x.rows())[0];
    await new Promise((r) => setTimeout(r, 5_000)); expect((await x.rows())[0].at).toBe(first.at);
    cleanup(); const y = await open([old(fx.today, { status: 'working' })], true); await new Promise((r) => setTimeout(r, 5_000));
    expect((await y.rows())[0]).toMatchObject({ lines: [line], status: 'working' }); expect((screen.getByLabelText('أيام التصنيع') as HTMLInputElement).disabled).toBe(true);
  }, 120_000);
});
