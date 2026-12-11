// The five-piece bundle on the live data: the unused «FREE SIZE» variant gets a code the server can move, open orders move onto
// it, and a scan of one of them is accepted by the server rules.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import type { Boot } from './v3';

const bootPath = process.env.FEMINI_LIVE_BOOT;
const boot = bootPath && fs.existsSync(bootPath) ? (JSON.parse(fs.readFileSync(bootPath, 'utf8')) as Boot) : null;
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };

describe.skipIf(!boot)('free-size bundle on the live data', () => {
  it('renames the unused variant, moves the open orders, once', async () => {
    const srv = createFakeServer(boot!, ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    const before = await r.snapshot();
    const openBundle = before.orders.filter((o) => o.status === 'open' && o.lines.some((l) => l.startsWith('FC-PAN6-Bundle')));
    const res = await r.fixFreeSize({ catalog: true, orders: true });
    expect(res.renamed).toBe(1);
    const res2 = await r.fixFreeSize({ catalog: true, orders: true });
    expect(res.orders).toBe(openBundle.length);
    expect(res2).toEqual({ renamed: 0, orders: 0 });
    const after = await r.snapshot();
    expect(after.skus.some((k) => k.id === 'FC-PAN6-Bundle-X3-FREESIZE')).toBe(true);
    for (const o of after.orders.filter((x) => openBundle.some((b) => b.ref === x.ref))) {
      expect(o.lines.filter((l) => l.startsWith('FC-PAN6-Bundle')).every((l) => l === 'FC-PAN6-Bundle-X3-FREESIZE')).toBe(true);
      expect(o.lines.length).toBe(openBundle.find((b) => b.ref === o.ref)!.lines.length);
    }
    // the server (and a fresh page) sees the same
    const again = await createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)).snapshot();
    expect(again.skus.some((k) => k.id === 'FC-PAN6-Bundle-X3-FREESIZE')).toBe(true);
  });
});
