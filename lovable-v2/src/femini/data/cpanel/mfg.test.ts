// Production orders on the server rules (fake-server.ts mirrors Rules::checkRows 'mfg'): whoever runs the day (pickup) makes
// the day's order; the factory (mfg) only moves its state and writes notes.
import { describe, expect, it } from 'vitest';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';
import { mfgId, type MfgOrder } from '@/femini/domain/mfg';

const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const FACTORY: FakeUser = { id: 'u9', name: 'المصنع', role: 'factory', perms: ['mfg'] };
const PACK: FakeUser = { id: 'u5', name: 'Ali', role: 'pack', perms: ['scan', 'returns'] };
const day = '2026-12-12';
const order: MfgOrder = { id: mfgId(day), day, at: '', by: '', lines: [{ sku: 'D2-BLK-S', qty: 12, ready: 0, open: 2, rate: 1, owed: 0 }], cover: 7, target: 14, pickups: ['P1'], status: 'new' };
const as = (boot: Boot, u: FakeUser) => { const srv = createFakeServer(boot, u); setActor(u.name); return { srv, repo: createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)) }; };

describe('production orders on the server', () => {
  it('pickup makes it; the factory starts it and writes a note, but cannot change it or make one; others cannot touch it', async () => {
    const a = as({ rev: 0, state: {} } as Boot, ADMIN);
    expect(await a.repo.saveMfg(order)).toBe('new');
    expect(await a.repo.saveMfg({ ...order, lines: [{ ...order.lines[0], qty: 15 }] })).toBe('remade');   // still new: made again

    const f = as(a.srv.bootNow(), FACTORY);
    await f.repo.setMfgStatus(order.id, 'working');
    await f.repo.addMfgNote(order.id, 'القماش يوصل الخميس');
    const got = (await f.repo.snapshot()).mfg[0];
    expect([got.status, got.statusBy, got.notes?.[0].text, got.lines[0].qty]).toEqual(['working', 'المصنع', 'القماش يوصل الخميس', 15]);
    await expect(f.repo.saveMfg({ ...order, id: mfgId('2026-12-13'), day: '2026-12-13' })).rejects.toThrow();   // a new order needs pickup

    const a2 = as(f.srv.bootNow(), ADMIN);
    await expect(a2.repo.saveMfg(order)).rejects.toThrow(/بدأ/);   // the factory started it: it stays as it is

    const p = as(f.srv.bootNow(), PACK);
    await expect(p.repo.setMfgStatus(order.id, 'closed')).rejects.toThrow();
  });
  it('an order by demand is not made again the old way by a page left open from before the update', async () => {
    const dm = { lead: 1, target: 7, cap: 0, lasts: 7, wanted: 12, rates: { vendoor: 1 } };
    const a = as({ rev: 0, state: {} } as Boot, ADMIN); await a.repo.saveMfg(order); await a.repo.saveMfg({ ...order, dm });   // the old way first, then by demand
    await expect(a.repo.saveMfg({ ...order, lv: { min: 10, max: 25, goal: 30 }, lines: [{ ...order.lines[0], qty: 30 }] })).rejects.toThrow();
    const b = as(a.srv.bootNow(), ADMIN); expect((await b.repo.snapshot()).mfg[0]).toMatchObject({ dm, lines: [{ qty: 12 }] });
    await b.repo.setMfgStatus(order.id, 'working'); expect((await b.repo.snapshot()).mfg[0].dm).toEqual(dm);
  });
});
