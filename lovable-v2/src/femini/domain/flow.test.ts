import { afterEach, describe, expect, it } from 'vitest';
import seed from '@/femini/data/seed.json';
import { createMemoryRepo } from '@/femini/data/memory';
import { setActor } from '@/femini/data/repo';
import { createServerBackend } from '@/femini/data/cpanel/backend';
import { createFakeServer, type FakeUser } from '@/femini/data/cpanel/fake-server';
import type { Boot } from '@/femini/data/cpanel/v3';
import { cairoToday } from './dates';
import { NEXT, stepOp } from './flow';
import type { Loc } from './types';

const T = cairoToday(); const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] }; const [A, B, C] = seed.skus.map((k) => k.id);
afterEach(() => setActor(null));
const at = (loc: Loc): Boot => ({ rev: 1, csrf: 'x', user: ADMIN, files: [], state: { v: 3, moves: [A, B, C].map((sku, i) => ({ id: i + 1, t: Date.now(), date: T, sku, q: 3, from: 'EXT_OPEN', to: loc, type: 'OPN', doc: 'OPN-0001', by: 'x' })), mid: 4, docs: [], did: 1, seq: {} } } as unknown as Boot);

describe('one action for several items', () => {
  const steps = (['DIRTY', 'FACTORY', 'SCRAP', 'LOST'] as Loc[]).flatMap((loc) => NEXT[loc].map((step) => [loc, step.label, step] as const));
  it.each(steps)('%s: %s is one operation, accepted by the server, and moves only what was chosen', async (loc, _label, step) => {
    const srv = createFakeServer(at(loc), ADMIN); setActor(ADMIN.name); const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)); await r.snapshot();
    const op = stepOp(step, [{ sku: A, q: 3 }, { sku: B, q: 1 }, { sku: C, q: 0 }], ' بقعة ');
    const res = await r.postOp({ date: T, ...op }); expect(res.pieces).toBe(4);
    const s = await r.snapshot(); const left = (k: string) => s.balances[k]?.[loc] ?? 0;
    expect([left(A), left(B), left(C)]).toEqual([0, 2, 3]); expect(s.docs).toHaveLength(1);
    if (!step.to.startsWith('EXT_')) expect([A, B, C].map((k) => s.balances[k]?.[step.to as Loc] ?? 0)).toEqual([3, 1, 0]);
  });
  it('more than there is is refused as a whole', async () => {
    const srv = createFakeServer(at('DIRTY'), ADMIN); setActor(ADMIN.name); const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)); await r.snapshot();
    await expect(r.postOp({ date: T, ...stepOp(NEXT.DIRTY[1], [{ sku: A, q: 1 }, { sku: B, q: 9 }], '') })).rejects.toThrow(); expect((await r.snapshot()).balances[A]?.DIRTY).toBe(3);
  });
});
