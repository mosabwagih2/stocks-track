import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryRepo } from './memory';
import { createFakeServer } from './cpanel/fake-server';
import { createServerBackend } from './cpanel/backend';
import type { Boot } from './cpanel/v3';
import { theirColorsOf } from '../components/catalog-validation';
import { itemMapper, parsePickupRows } from '../domain/pickup';
import type { Order } from '../domain/types';

const order = (ref: string, bad: unknown[]): Omit<Order, 'pickupId' | 'status'> => ({ ref, waybill: '', type: 'new', gov: '', total: 0, lines: [], unmapped: bad } as unknown as Omit<Order, 'pickupId' | 'status'>);
const edit = { add: [], remove: [] };
const COLOURS = ['اسود', 'بينك', 'احمر', 'بيبي بلو', 'مينت جرين'];
const model = (r: ReturnType<typeof createMemoryRepo>, code = '956', colors = COLOURS) => r.catalogNewModel({ code, name: 'لانجري', colors, sizes: ['FREE SIZE'], minAlert: 0 });

beforeEach(() => localStorage.clear());
describe("Vendoor's own name for a colour of a model", () => {
  it('links the waiting orders and the next pickup to our colour; items and balances stay as they are', async () => {
    const r = createMemoryRepo(); await model(r); const a = await r.snapshot();
    await r.importPickup({ label: 'بيك أب 1', date: a.today, channel: 'VENDOOR', source: 'x.xlsx', orders: [order('zz1', [['Ling11 كود 956', 'One Size', 'اخضر', 2]]), order('zz2', [['Ling11 كود 956', 'One Size', 'لبني', 1]])] } as never);
    await r.catalogEditModel({ code: '956', newCode: 'Ling11-956', name: '', ...edit, theirColors: { 'اخضر': 'مينت جرين', ' لبني ': 'بيبي بلو' } });
    const s = await r.snapshot(); const id = (c: string) => s.skus.find((k) => k.model === 'Ling11-956' && k.color === c)!.id;
    expect(s.orders.filter((o) => ['zz1', 'zz2'].includes(o.ref)).map((o) => [o.lines, o.unmapped])).toEqual([[[id('مينت جرين'), id('مينت جرين')], []], [[id('بيبي بلو')], []]]);
    expect([s.skus.map((k) => k.id), s.balances, s.moves]).toEqual([a.skus.map((k) => k.id), a.balances, a.moves]);
    const p = parsePickupRows([['كود الاوردر العشوائي', 'المنتجات المطلوبة في الاوردر'], ['q1', 'Ling11 كود 956 ( مخزن Y 21 )-One Size-اخضر-1, Ling11 كود 956 ( مخزن Y 21 )-One Size-احمر-1']], s.skus, new Set());
    expect(p.orders[0]).toMatchObject({ lines: [id('مينت جرين'), id('احمر')], unmapped: [] });
  });
  it('is for that model alone, and a colour the model really has always wins', async () => {
    const r = createMemoryRepo(); await model(r); await model(r, '1007', ['مينت جرين']);
    await r.catalogEditModel({ code: '956', name: '', ...edit, theirColors: { 'اخضر': 'مينت جرين' } });
    let s = await r.snapshot(); expect(itemMapper(s.skus)('1007', 'One Size', 'اخضر').id).toBeUndefined();
    await r.catalogEditModel({ code: '956', name: '', add: [{ color: 'اخضر', size: 'FREE SIZE' }], remove: [] });
    s = await r.snapshot(); expect(itemMapper(s.skus)('956', 'One Size', 'اخضر').id).toBe(s.skus.find((k) => k.model === '956' && k.color === 'اخضر')!.id);
  });
  it('is refused when it is a colour of the model, or names one it lacks; an edit that says nothing about it keeps it; {} clears it', async () => {
    const r = createMemoryRepo(); await model(r); const go = (theirColors?: Record<string, string>) => r.catalogEditModel({ code: '956', name: 'لانجري', ...edit, theirColors });
    await expect(go({ 'احمر': 'مينت جرين' })).rejects.toThrow(/لون موجود/); await expect(go({ 'اخضر': 'ذهبي' })).rejects.toThrow(/مش لون/);
    const vc = async () => (await r.snapshot()).skus.find((k) => k.model === '956' && k.color === 'مينت جرين')!.vc;
    expect(await vc()).toBeUndefined(); await go({ 'اخضر': 'مينت جرين' }); await go(); expect(await vc()).toEqual(['اخضر']); await go({}); expect(await vc()).toBeUndefined();
  });
  it('a colour renamed to the name Vendoor uses keeps its items, stock and moves, and the old name is still read', async () => {
    const r = createMemoryRepo(); await model(r); const a = await r.snapshot(); const was = a.skus.find((k) => k.model === '956' && k.color === 'مينت جرين')!.id;
    await r.catalogEditModel({ code: '956', newCode: 'Ling11-956', name: '', ...edit, renameColors: { 'مينت جرين': 'اخضر', 'بيبي بلو': ' لبني ' } });
    let s = await r.snapshot(); expect([s.skus.map((k) => k.id), s.balances, s.moves]).toEqual([a.skus.map((k) => k.id), a.balances, a.moves]);
    expect(s.skus.filter((k) => k.model === 'Ling11-956').map((k) => k.color)).toEqual(['اسود', 'بينك', 'احمر', 'لبني', 'اخضر']);
    for (const c of ['اخضر', 'مينت جرين']) expect(itemMapper(s.skus)('Ling11 كود 956', 'One Size', c).id).toBe(was);
    // the old name added later is a colour of its own, with its own item
    await r.catalogEditModel({ code: 'Ling11-956', name: '', add: [{ color: 'مينت جرين', size: 'FREE SIZE' }], remove: [] });
    s = await r.snapshot(); const fresh = itemMapper(s.skus)('Ling11 كود 956', 'One Size', 'مينت جرين').id; expect(fresh).toBeTruthy(); expect(fresh).not.toBe(was); expect(new Set(s.skus.map((k) => k.id)).size).toBe(s.skus.length);
  });
  it('a rename to a colour the model has, to nothing, or of a built-in model is refused, and changes nothing', async () => {
    const r = createMemoryRepo(); await model(r); const a = await r.snapshot(); const go = (code: string, renameColors: Record<string, string>) => r.catalogEditModel({ code, name: '', ...edit, renameColors });
    await expect(go('956', { 'مينت جرين': 'احمر' })).rejects.toThrow(/للونين/); await expect(go('956', { 'مينت جرين': ' ' })).rejects.toThrow(/اكتب/); await expect(go('956', { 'ذهبي': 'x' })).rejects.toThrow(/مش لون/); await expect(go('BR2', { 'احمر': 'x' })).rejects.toThrow(/ثابت/);
    expect((await r.snapshot()).skus).toEqual(a.skus);
    await go('956', { 'احمر': 'بينك', 'بينك': 'احمر' }); const s = await r.snapshot();   // two colours may change places
    const id = (x: typeof s, c: string) => x.skus.find((k) => k.model === '956' && k.color === c)!.id; expect([id(s, 'احمر'), id(s, 'بينك')]).toEqual([id(a, 'بينك'), id(a, 'احمر')]);
  });
  it('is saved on the server and read back by another page', async () => {
    const srv = createFakeServer({ rev: 0, state: {} } as Boot, { id: 1, name: 'المدير', role: 'admin', perms: [] } as never);
    const open = () => createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    const r = open(); await model(r); await r.catalogEditModel({ code: '956', name: '', ...edit, theirColors: { 'اخضر': 'مينت جرين' }, renameColors: { 'بيبي بلو': 'لبني' } });
    const again = await open().snapshot(); expect(again.skus.find((k) => k.model === '956' && k.id === '956-BBL-FREESIZE' || k.color === 'لبني')).toMatchObject({ color: 'لبني', vc: ['بيبي بلو'] });
    expect((await open().snapshot()).skus.find((k) => k.model === '956' && k.color === 'مينت جرين')!.vc).toEqual(['اخضر']);
  });
  it('reads what is typed beside each colour', () => {
    expect(theirColorsOf({ 'مينت جرين': 'اخضر، فستقي', 'بيبي بلو': ' لبني,', 'احمر': 'احمر' }, COLOURS)).toEqual({ map: { 'اخضر': 'مينت جرين', 'فستقي': 'مينت جرين', 'لبني': 'بيبي بلو' }, error: '' });
    expect(theirColorsOf({ 'مينت جرين': 'احمر' }, COLOURS).error).toMatch(/لون موجود/); expect(theirColorsOf({ 'مينت جرين': 'x', 'احمر': 'x' }, COLOURS).error).toMatch(/لونين/);
  });
});
