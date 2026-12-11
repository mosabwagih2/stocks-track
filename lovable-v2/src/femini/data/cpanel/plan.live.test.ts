// Shortage planning days (Settings) on a copy of the LIVE data, through the copy of the server's rules: a manager saves them,
// they come back after a reload, the other settings keys stay, a packer's ordinary work never writes the settings, and a
// packer cannot change them. Needs FEMINI_LIVE_BOOT.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import { mirrorFromBoot, toLovable, type Boot } from './v3';

const bootPath = process.env.FEMINI_LIVE_BOOT;
const boot = bootPath && fs.existsSync(bootPath) ? (JSON.parse(fs.readFileSync(bootPath, 'utf8')) as Boot) : null;
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const PACK: FakeUser = { id: 'u2', name: 'Abdallah', role: 'pack', perms: ['scan', 'returns'] };
afterEach(() => setActor(null));

describe.skipIf(!boot)('shortage planning days on the live data', () => {
  it('saved by a manager, kept with the other settings, never written by a packer', async () => {
    const srv = createFakeServer(boot!, ADMIN); setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    const before = (await r.snapshot()).plan;
    expect(before).toEqual({ cover: 14, target: 30 });   // the live settings already hold 14 / 30
    await r.setPlan(21, 45);
    const st = srv.bootNow().state.st as Record<string, unknown>;
    expect(st).toMatchObject({ cover: 21, target: 45, excess: 60 });   // the other keys stay
    expect(toLovable(mirrorFromBoot(srv.bootNow())).plan).toEqual({ cover: 21, target: 45 });
    await expect(r.setPlan(30, 10)).rejects.toThrow(/أكتر من أو قد/);
    // a packer: ordinary work does not send the settings, and changing them is refused
    const ps = createFakeServer(srv.bootNow(), PACK); setActor(PACK.name);
    const pr = createMemoryRepo(createServerBackend(ps.bootNow(), ps.transport));
    await pr.saveRecipe({ ch: 'AMAZON', family: 'FC-SH1-GRY', lines: [{ model: 'SH1', color: 'GRY', qty: 1 }] });
    expect((ps.bootNow().state.st as Record<string, unknown>).cover).toBe(21);
    await expect(pr.setPlan(7, 14)).rejects.toThrow();
  }, 120_000);
});
