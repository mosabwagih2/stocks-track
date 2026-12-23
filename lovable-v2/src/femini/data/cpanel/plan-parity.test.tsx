// The planner's page and the server's copy of it (php-app/app/src/Plan, read by AI assistants) must give the same numbers.
// Both are run from the same raw server rows: this file runs the real app (the server's rows → the app's data → the page's hook)
// and checks the answers kept in php-app/tests/fixtures/planner.json; php-app/tests/plan.php checks the server's against the same file.
//   PARITY_WRITE=1  keeps the app's answers in the fixture (after a rule of the planner changed on purpose)
//   PARITY_BOOT=<copy of the server's state> PARITY_OUT=<file>  writes the app's answers for that copy, for php tests/plan.php <file>
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { ReactNode } from 'react';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import seed from '../seed.json';
import { compareOf, plan, projection, shifts, type Settings } from '@/femini/domain/planner';
import type { Boot } from './v3';

interface Case { settings: Settings & { skipOrders: boolean }; expect?: unknown }
interface Fixture { today: string; state: Record<string, unknown>; sheets: Record<string, unknown[][]> | null; cases: Case[] }
const PHP = path.resolve(process.cwd(), '../php-app'); const FILE = path.join(PHP, 'tests/fixtures/planner.json');

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

/** the page's own numbers for each case */
async function answers(fx: Fixture): Promise<unknown[]> {
  vi.resetModules(); vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${fx.today}T09:00:00Z`) });
  const { createMemoryRepo } = await import('../memory'); const { createServerBackend } = await import('./backend'); const { createFakeServer } = await import('./fake-server');
  const user = { id: 'u1', name: 'admin', role: 'admin', perms: ['*'] };
  const srv = createFakeServer({ rev: 1, state: structuredClone(fx.state) } as unknown as Boot, user); const repo = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
  vi.doMock('@/femini/data', () => ({ repo, serverEdition: true, boot: { user, state: {} } }));
  vi.stubGlobal('fetch', async () => (fx.sheets ? { ok: true, json: async () => ({ at: `${fx.today}T08:00:00Z`, ...fx.sheets }) } : { ok: false, json: async () => ({ error: 'market_not_configured' }) }));
  const { useDerived } = await import('@/femini/hooks/data'); const { usePlanner } = await import('@/femini/hooks/planner'); const { useMarketData } = await import('@/femini/hooks/market');
  const qc = new QueryClient(); const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const h = renderHook(({ skip }: { skip: boolean }) => { const { d } = useDerived(); const mk = useMarketData(); return { d, settled: !mk.isLoading, p: usePlanner(d, skip) }; }, { wrapper, initialProps: { skip: false } });
  await waitFor(() => expect(h.result.current.settled && !!h.result.current.p?.base).toBe(true), { timeout: 60_000 });
  const out = fx.cases.map(({ settings: s }) => {
    h.rerender({ skip: s.skipOrders }); const { d, p } = h.result.current; const b = p!.base!; const r = plan(b, s); const c = compareOf(p!.levels, r.rows); const by = (k: 'model' | 'size' | 'color') => shifts(b, (id) => d!.skuMap.get(id)![k]);
    return {
      base: { end: b.end, stale: b.stale, historyDays: b.historyDays, curve: b.curve, test: b.test, channels: b.channels, items: b.items.map(({ sku, out: o, ...x }) => ({ sku: sku.id, ...x, out: o.reduce((a, n) => a + n, 0) })) },
      orders: p!.orders, market: p!.market, levels: p!.levels, plan: r,
      compare: { total: c.total, items: c.items, slow: c.slow, slowItems: c.slowItems, under: c.under, diff: c.diff.map((x) => ({ sku: x.r.sku, levels: x.cur, planner: x.r.qty })) },
      shifts: { model: by('model'), size: by('size'), color: by('color') }, projection: Object.fromEntries(b.items.filter((x) => x.rate > 0).slice(0, 12).map((x) => [x.sku.id, projection(b, x.sku.id, s)])),
    };
  });
  return JSON.parse(JSON.stringify(out)) as unknown[];
}
/** equal, but for the last digits of a fraction */
function near(a: unknown, b: unknown, at = ''): string[] {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) ? [] : [`${at}: ${a} ≠ ${b}`];
  if (a && b && typeof a === 'object' && typeof b === 'object') return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => near((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}/${k}`));
  return a === b ? [] : [`${at}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`];
}

describe('the planner on the server', () => {
  it('knows the same built-in items', () => {
    const c = JSON.parse(fs.readFileSync(path.join(PHP, 'app/data/catalog.json'), 'utf8'));
    expect(c.skus).toEqual(seed.skus.map((k) => [k.id, k.m, k.c, k.s, k.min ?? 0])); expect(c.models).toEqual(seed.models.map((m) => ({ code: m.code, name: m.name })));
    expect(c.sizes).toEqual(seed.sizes); expect(c.colors).toEqual(seed.colors.map((x) => ({ code: x.code, ar: x.ar })));
  });
  it('the page gives the answers the server is checked against', async () => {
    const fx = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Fixture; const got = await answers(fx);
    if (process.env.PARITY_WRITE) { fx.cases.forEach((c, i) => { c.expect = got[i]; }); fs.writeFileSync(FILE, JSON.stringify(fx) + '\n'); return; }
    fx.cases.forEach((c, i) => expect(near(c.expect, got[i]).slice(0, 10)).toEqual([]));
  }, 120_000);
  it.skipIf(!process.env.PARITY_BOOT)('answers for a copy of the live data', async () => {
    const boot = JSON.parse(fs.readFileSync(process.env.PARITY_BOOT!, 'utf8')); const base = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Fixture;
    const sheets = process.env.PARITY_SHEETS ? JSON.parse(fs.readFileSync(process.env.PARITY_SHEETS, 'utf8')) : null;
    const fx: Fixture = { today: process.env.PARITY_TODAY ?? base.today, state: boot.state, sheets, cases: base.cases.map((c) => ({ settings: c.settings })) };
    const got = await answers(fx); fx.cases.forEach((c, i) => { c.expect = got[i]; }); fs.writeFileSync(process.env.PARITY_OUT!, JSON.stringify(fx));
  }, 300_000);
});
