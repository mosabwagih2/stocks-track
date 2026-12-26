import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryRepo } from './memory';
import { createFakeServer } from './cpanel/fake-server';
import { createServerBackend } from './cpanel/backend';
import type { Boot } from './cpanel/v3';
import { itemMapper } from '../domain/pickup';
import { modelOfItem, shownId, skuCode, skuLabel } from '../domain/orders';
import { readTemplate, templateRows } from '../domain/deliveryTemplate';
import { renameError } from '../components/catalog-validation';
import type { Order } from '../domain/types';

const edit = { add: [], remove: [] };
const order = (ref: string, bad: unknown[]): Omit<Order, 'pickupId' | 'status'> => ({ ref, waybill: '', type: 'new', gov: '', total: 0, lines: [], unmapped: bad } as unknown as Omit<Order, 'pickupId' | 'status'>);

beforeEach(() => localStorage.clear());   // the browser edition keeps its state there
describe('a model renamed is renamed everywhere, and nothing it was written by changes', () => {
  it('every view shows the new code; items, balances and moves stay', async () => {
    const r = createMemoryRepo(); const a = await r.snapshot(); const old = a.skus.filter((k) => k.model === 'BR1'); const ids = old.map((k) => k.id);
    await r.setModelCosts('BR1', 70, 70);
    await r.saveRecipe({ ch: 'AMAZON', family: 'FC-BR1-BLK', lines: [{ model: 'BR1', color: 'BLK', qty: 1 }] });
    expect(await r.catalogEditModel({ code: 'BR1', newCode: 'BRA-One', name: 'برا', ...edit })).toEqual({ added: 0, removed: 0, model: 'BRA-One' });
    const s = await r.snapshot(); const now = s.skus.filter((k) => k.model === 'BRA-One');
    expect(now.map((k) => k.id)).toEqual(ids); expect(now.every((k) => k.was === 'BR1')).toBe(true);
    expect(s.skus.some((k) => k.model === 'BR1') || s.models.some((m) => m.code === 'BR1')).toBe(false);
    expect(s.models.find((m) => m.code === 'BRA-One')?.name).toBe('برا'); expect(s.models.find((m) => m.code === 'BRA-One')?.image).toBe(a.models.find((m) => m.code === 'BR1')?.image);
    expect([s.balances, s.moves, s.orders.map((o) => o.lines)]).toEqual([a.balances, a.moves, a.orders.map((o) => o.lines)]);
    expect([s.costs['BRA-One'], s.costs.BR1]).toEqual([{ cost: 70, price: 70 }, undefined]);
    expect(s.supplies.filter((x) => x.rule.kind === 'pieces').map((x) => (x.rule as { model?: string }).model)).toEqual(a.supplies.filter((x) => x.rule.kind === 'pieces').map((x) => { const m = (x.rule as { model?: string }).model; return m === 'BR1' ? 'BRA-One' : m; }));
    expect(skuLabel(new Map(s.skus.map((k) => [k.id, k])), ids[0])).toMatch(/^BRA-One · /); expect(skuCode(now[0])).toBe(ids[0].replace(/^BR1-/, 'BRA-One-'));
    expect(s.recipes[0].versions[0].lines[0].model).toBe('BR1');   // a recipe makes item codes, so it is kept by the first code
  });
  it('what is written after the rename still goes to the model', async () => {
    const r = createMemoryRepo(); await r.catalogEditModel({ code: 'BR1', newCode: '7', name: 'برا', ...edit });
    await r.setModelCosts('7', 55, 55); await r.saveRecipe({ ch: 'NOON', family: 'X', lines: [{ model: '7', color: 'BLK', qty: 1 }] });
    await r.setModelImage('7', null);
    const x = await r.catalogEditModel({ code: '7', name: 'برا سادة', add: [{ color: 'نبيتي', size: 'M' }], remove: [] }); expect(x).toEqual({ added: 1, removed: 0, model: '7' });
    let s = await r.snapshot();
    expect([s.costs['7'], s.recipes[0].versions[0].lines[0].model, s.models.find((m) => m.code === '7')]).toEqual([{ cost: 55, price: 55 }, 'BR1', { code: '7', name: 'برا سادة', image: null }]);
    expect(s.skus.find((k) => k.model === '7' && k.color === 'نبيتي')?.id).toMatch(/^BR1-X\d+-M$/);
    await expect(r.catalogEditModel({ code: '7', name: '', add: [{ color: 'نبيتي', size: 'M' }], remove: [] })).resolves.toMatchObject({ added: 0 });
    // renamed twice, then back to its first code: nothing is left behind
    await r.catalogEditModel({ code: '7', newCode: '8', name: '', ...edit }); expect(await r.catalogEditModel({ code: '8', newCode: 'BR1', name: '', ...edit })).toMatchObject({ model: 'BR1' });
    s = await r.snapshot(); expect(s.skus.some((k) => k.was) || s.skus.some((k) => ['7', '8'].includes(k.model))).toBe(false); expect(s.costs.BR1).toEqual({ cost: 55, price: 55 });
  });
  it('a pickup that says the old code or the new one is the same model', async () => {
    const r = createMemoryRepo(); const id = (await r.snapshot()).skus.find((k) => k.model === 'BR1' && k.size === 'M')!;
    await r.catalogEditModel({ code: 'BR1', newCode: 'NEW9', name: '', ...edit }); const s = await r.snapshot(); const map = itemMapper(s.skus);
    for (const c of ['FC-BR1', 'BR1', 'br1', 'FC-NEW9', 'new-9']) expect(map(c, 'M', id.color), c).toEqual({ model: 'NEW9', id: id.id });
    await r.importPickup({ label: 'x', date: s.today, channel: 'VENDOOR', source: 'x.xlsx', orders: [order('zz0001', [['FC-NEW9', 'M', id.color, 2]]), order('zz0002', [['FC-BR1', 'M', id.color, 1]])] as never });
    expect(await r.remapUnmapped()).toBeGreaterThan(0); const o = (await r.snapshot()).orders;
    expect([o.find((x) => x.ref === 'zz0001')?.lines, o.find((x) => x.ref === 'zz0002')?.lines]).toEqual([[id.id, id.id], [id.id]]);
  });
  it('refuses a code another model has or had, and leaves the model as it was', async () => {
    const r = createMemoryRepo(); await r.catalogEditModel({ code: 'BR1', newCode: 'NEW9', name: '', ...edit });
    for (const c of ['BR2', 'br2', 'BR1']) await expect(r.catalogEditModel({ code: 'BR3', newCode: c, name: 'غلط', ...edit })).rejects.toThrow(/موجود/);
    for (const c of ['', 'A B', '01', 'موديل']) await expect(r.catalogEditModel({ code: 'BR3', newCode: c, name: 'غلط', ...edit })).rejects.toThrow();
    await expect(r.catalogNewModel({ code: 'BR1', name: 'x', colors: ['احمر'], sizes: ['M'], minAlert: 0 })).rejects.toThrow(/موجود/);
    const m = (await r.snapshot()).models.find((x) => x.code === 'BR3'); expect(m?.name).not.toBe('غلط');
    const others = ['BR2', 'NEW9', 'BR1']; expect([renameError('BR1', others), renameError('br2', others), renameError('A B', others), renameError('01', others)].every(Boolean)).toBe(true);
    expect([renameError('BR4', others), renameError('1', others), renameError('PAN6 Bundle', others, 'PAN6 Bundle')]).toEqual(['', '', '']);
  });
  it('the factory template reads by either code', async () => {
    const r = createMemoryRepo(); const before = await r.snapshot(); const rows = (s: typeof before) => templateRows(s.skus, ['برا'], s.sizes); const was = rows(before).find((x) => x[1] === 'BR1')!;
    await r.catalogEditModel({ code: 'BR1', newCode: 'BR99', name: '', ...edit }); const s = await r.snapshot(); const now = rows(s).find((x) => x[1] === 'BR99')!; expect(now[0]).toMatch(/^BR99-/);
    const head = ['كود الصنف', 'الموديل', 'اللون', 'المقاس', 'الكمية']; const read = readTemplate([head, [...was, 3], [...now, 4]], s.skus);
    expect(read.unknown).toEqual([]); expect(read.lines.reduce((a, l) => a + l.q, 0)).toBe(7); expect(read.lines.every((l) => l.sku.startsWith('BR1-'))).toBe(true);
  });
  it('an archived item of a renamed model shows the new code too', async () => {
    const r = createMemoryRepo(); const x = await r.catalogNewModel({ code: 'F1354', name: 'لانجري', colors: ['اسود', 'ازرق'], sizes: ['FREE SIZE'], minAlert: 0 }); expect(x.skus).toBe(2);
    const gone = (await r.snapshot()).skus.find((k) => k.model === 'F1354' && k.color === 'ازرق')!.id;
    await r.catalogEditModel({ code: 'F1354', newCode: '1354', name: '', add: [], remove: [gone] }); const map = new Map((await r.snapshot()).skus.map((k) => [k.id, k]));
    expect([map.has(gone), shownId(map, gone), skuLabel(map, gone), modelOfItem(map, gone), modelOfItem(map, 'ZZ-BLK-M'), shownId(map, 'ZZ-BLK-M')]).toEqual([false, gone.replace('F1354', '1354'), gone.replace('F1354', '1354'), '1354', 'ZZ', 'ZZ-BLK-M']);
  });
  it('on the server: kept, seen by everyone, and allowed to whoever may edit the catalog', async () => {
    const sup = { id: 'u2', name: 'مشرف', role: 'sup', perms: ['catalog'] };
    const srv = createFakeServer({ rev: 0, state: {} } as Boot, sup); const r = createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    await r.catalogEditModel({ code: 'BR1', newCode: '1', name: 'برا', ...edit, hex: { 'لون المصنع': '#AABBCC' } });
    const raw = (srv.bootNow().state as { cat: { ren: unknown; hex: unknown } }).cat; expect([raw.ren, raw.hex]).toEqual([{ BR1: '1' }, { 'لون المصنع': '#aabbcc' }]);
    const s = await createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)).snapshot();
    expect(s.models.find((m) => m.code === '1')?.name).toBe('برا'); expect(s.skus.filter((k) => k.model === '1').every((k) => k.id.startsWith('BR1-'))).toBe(true); expect(s.hex).toEqual({ 'لون المصنع': '#aabbcc' });
  });
});
