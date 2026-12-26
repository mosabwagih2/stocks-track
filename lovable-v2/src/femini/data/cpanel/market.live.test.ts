// Amazon / noon stock moves on a copy of the LIVE data, through the copy of the server's rules: a confirmed code, its lines
// posted out of READY once (a second page posting the same lines changes nothing), a return received by hand into READY and
// DIRTY, another closed without stock, and who may do what. Needs FEMINI_LIVE_BOOT.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createMemoryRepo } from '../memory';
import { setActor } from '../repo';
import { createServerBackend } from './backend';
import { createFakeServer, type FakeUser } from './fake-server';
import { mirrorFromBoot, toLovable, type Boot } from './v3';
import { balancesFromMoves, qty } from '@/femini/domain/ledger';
import { propose } from '@/femini/domain/market';
import { cairoToday } from '@/femini/domain/dates';

const bootPath = process.env.FEMINI_LIVE_BOOT;
const boot = bootPath && fs.existsSync(bootPath) ? (JSON.parse(fs.readFileSync(bootPath, 'utf8')) as Boot) : null;
const ADMIN: FakeUser = { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
const PACK: FakeUser = { id: 'u2', name: 'Abdallah', role: 'pack', perms: ['scan', 'returns'] };
const VIEW: FakeUser = { id: 'u3', name: 'Viewer', role: 'view', perms: ['money'] };
afterEach(() => setActor(null));

describe.skipIf(!boot)('Amazon / noon stock moves on the live data', () => {
  it('posts once, receives a return, closes another, respects permissions', async () => {
    const srv = createFakeServer(boot!, ADMIN);
    setActor(ADMIN.name);
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    await r.saveRecipe({ ch: 'AMAZON', family: 'FC-BND3-SH1-BGR', lines: propose('FC-BND3-SH1-BGR')!.lines });
    const ready0 = (sku: string) => qty(balancesFromMoves(toLovable(mirrorFromBoot(srv.bootNow())).moves as never), sku, 'READY');
    const before = { blk: ready0('SH1-BLK-L'), gry: ready0('SH1-GRY-L'), red: ready0('SH1-RED-L') };
    const pieces = [{ sku: 'SH1-BLK-L', qty: 1 }, { sku: 'SH1-GRY-L', qty: 1 }, { sku: 'SH1-RED-L', qty: 1 }];
    const items = [
      { id: 'AMAZON|i1', order: 'A1', item: 'i1', code: 'FC-BND3-SH1-BGR-L', date: '2026-12-01', qty: 1, pieces },
      { id: 'AMAZON|i2', order: 'A2', item: 'i2', code: 'FC-BND3-SH1-BGR-L', date: '2026-12-02', qty: 2, pieces: pieces.map((p) => ({ ...p, qty: 2 })) },
    ];
    // a packer's page posts the lines that left
    const packSrv = createFakeServer(srv.bootNow(), PACK); setActor(PACK.name);
    const pr = createMemoryRepo(createServerBackend(packSrv.bootNow(), packSrv.transport));
    const res = await pr.postMarketShip({ ch: 'AMAZON', items });
    expect(res).toMatchObject({ doc: 'MKS-0001', lines: 2, pieces: 9 });
    const s1 = toLovable(mirrorFromBoot(packSrv.bootNow()));
    const b1 = balancesFromMoves(s1.moves as never);
    expect(qty(b1, 'SH1-BLK-L', 'READY')).toBe(before.blk - 3);
    expect(qty(b1, 'SH1-RED-L', 'READY')).toBe(before.red - 3);
    expect(s1.mkposts).toHaveLength(2);
    // the same lines again (another page): nothing new
    expect(await pr.postMarketShip({ ch: 'AMAZON', items })).toBeNull();
    // a second page that did not see the first post: its push is refused, nothing is written twice
    const stale = createMemoryRepo(createServerBackend(srv.bootNow(), packSrv.transport));
    await expect(stale.postMarketShip({ ch: 'AMAZON', items })).rejects.toThrow();
    expect(toLovable(mirrorFromBoot(packSrv.bootNow())).docs.filter((d) => d.type === 'MKS')).toHaveLength(1);
    // the return of the 2-unit line: 1 unit came back, black sound, gray to clean, red missing. The packer counts it (nothing
    // moves, and the packer cannot move it), the admin approves it
    const back = { date: cairoToday(), hdr: { refs: ['AMAZON|i2'], counted: true, mk: { 'AMAZON|i2': { ch: 'AMAZON' as const, order: 'A2', code: 'FC-BND3-SH1-BGR-L', lines: pieces.map((x) => x.sku) } }, marks: { 'AMAZON|i2': { 'SH1-GRY-L': { d: 1 }, 'SH1-RED-L': { l: 1 } } } }, lines: [] };
    await expect(pr.postOp({ type: 'RTN', ...back })).rejects.toThrow();
    const pr2 = createMemoryRepo(createServerBackend(packSrv.bootNow(), packSrv.transport));
    const draft = await pr2.submitReturn({ ...back, note: 'الأحمر ما رجعش' });
    expect(qty(balancesFromMoves(toLovable(mirrorFromBoot(packSrv.bootNow())).moves as never), 'SH1-BLK-L', 'READY')).toBe(before.blk - 3);
    const adSrv = createFakeServer(packSrv.bootNow(), ADMIN); setActor(ADMIN.name);
    const ar = createMemoryRepo(createServerBackend(adSrv.bootNow(), adSrv.transport));
    const rr = await ar.reviewReturn({ id: draft, ok: true });
    expect(rr).toEqual({ doc: 'MKR-0001', pieces: 3 });
    const s2 = toLovable(mirrorFromBoot(adSrv.bootNow())); const b2 = balancesFromMoves(s2.moves as never);
    expect(qty(b2, 'SH1-BLK-L', 'READY')).toBe(before.blk - 2);
    expect(qty(b2, 'SH1-GRY-L', 'DIRTY')).toBe(qty(b1, 'SH1-GRY-L', 'DIRTY') + 1);
    expect(s2.docs.find((d) => d.no === 'MKR-0001')?.hdr).toMatchObject({ sortedBy: PACK.name, approvedBy: ADMIN.name });
    await expect(ar.postOp({ type: 'RTN', ...back })).rejects.toThrow(/قبل كده/);
    // the other one will not come back: closed with a reason, no stock moves
    const n = s2.moves.length;
    await ar.closeMarketReturn({ id: 'AMAZON|i1', note: 'استرداد فلوس بس' });
    const s3 = toLovable(mirrorFromBoot(adSrv.bootNow()));
    expect(s3.moves.length).toBe(n);
    expect(s3.mkposts?.find((p) => p.id === 'AMAZON|i1')?.ret).toMatchObject({ how: 'none', note: 'استرداد فلوس بس' });
    // read-only users can post nothing
    const viewSrv = createFakeServer(adSrv.bootNow(), VIEW); setActor(VIEW.name);
    const vr = createMemoryRepo(createServerBackend(viewSrv.bootNow(), viewSrv.transport));
    await expect(vr.postMarketShip({ ch: 'NOON', items: [{ ...items[0], id: 'NOON|n1', item: 'n1' }] })).rejects.toThrow();
  }, 120_000);
});
