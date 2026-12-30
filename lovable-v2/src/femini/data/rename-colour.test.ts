import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryRepo } from './memory';
import { createFakeServer } from './cpanel/fake-server';
import { createServerBackend } from './cpanel/backend';
import type { Boot } from './cpanel/v3';
import { itemMapper } from '../domain/pickup';
import type { Order } from '../domain/types';

const order = (ref: string, bad: unknown[]): Omit<Order, 'pickupId' | 'status'> => ({ ref, waybill: '', type: 'new', gov: '', total: 0, lines: [], unmapped: bad } as unknown as Omit<Order, 'pickupId' | 'status'>);
const edit = { add: [], remove: [] };
const model = (r: ReturnType<typeof createMemoryRepo>) => r.catalogNewModel({ code: '956', name: 'لانجري', colors: ['اسود', 'بينك', 'احمر', 'بيبي بلو', 'مينت جرين'], sizes: ['FREE SIZE'], minAlert: 0 });

beforeEach(() => localStorage.clear());
describe('a colour of a model takes the name Vendoor writes', () => {
  it('its item, stock and moves stay, waiting orders are linked, and it has that one name only', async () => {
    const r = createMemoryRepo(); await model(r); const a = await r.snapshot(); const was = a.skus.find((k) => k.model === '956' && k.color === 'مينت جرين')!.id;
    await r.importPickup({ label: 'بيك أب 1', date: a.today, channel: 'VENDOOR', source: 'x.xlsx', orders: [order('zz1', [['Ling11 كود 956', 'One Size', 'اخضر', 2]])] } as never);
    await r.catalogEditModel({ code: '956', newCode: 'Ling11-956', name: '', ...edit, renameColors: { 'مينت جرين': 'اخضر', 'بيبي بلو': ' لبني ' } });
    let s = await r.snapshot(); expect([s.skus.map((k) => k.id), s.balances, s.moves]).toEqual([a.skus.map((k) => k.id), a.balances, a.moves]);
    expect(s.skus.filter((k) => k.model === 'Ling11-956').map((k) => k.color)).toEqual(['اسود', 'بينك', 'احمر', 'لبني', 'اخضر']);
    expect(s.orders.find((o) => o.ref === 'zz1')).toMatchObject({ lines: [was, was], unmapped: [] });
    expect(itemMapper(s.skus)('Ling11 كود 956', 'One Size', 'مينت جرين').id).toBeUndefined();
    // the old name added later is a colour of its own, with its own item
    await r.catalogEditModel({ code: 'Ling11-956', name: '', add: [{ color: 'مينت جرين', size: 'FREE SIZE' }], remove: [] });
    s = await r.snapshot(); const fresh = itemMapper(s.skus)('Ling11 كود 956', 'One Size', 'مينت جرين').id; expect(fresh).toBeTruthy(); expect(fresh).not.toBe(was); expect(new Set(s.skus.map((k) => k.id)).size).toBe(s.skus.length);
  });
  it('a name the model has, no name, an unknown colour or a built-in model is refused, and changes nothing', async () => {
    const r = createMemoryRepo(); await model(r); const a = await r.snapshot(); const go = (code: string, renameColors: Record<string, string>) => r.catalogEditModel({ code, name: '', ...edit, renameColors });
    await expect(go('956', { 'مينت جرين': 'احمر' })).rejects.toThrow(/للونين/); await expect(go('956', { 'مينت جرين': ' ' })).rejects.toThrow(/اكتب/); await expect(go('956', { 'ذهبي': 'x' })).rejects.toThrow(/مش لون/); await expect(go('BR2', { 'احمر': 'x' })).rejects.toThrow(/ثابت/);
    expect((await r.snapshot()).skus).toEqual(a.skus);
    await go('956', { 'احمر': 'بينك', 'بينك': 'احمر' }); const s = await r.snapshot();   // two colours may change places
    const id = (x: typeof s, c: string) => x.skus.find((k) => k.model === '956' && k.color === c)!.id; expect([id(s, 'احمر'), id(s, 'بينك')]).toEqual([id(a, 'بينك'), id(a, 'احمر')]);
  });
  it('is saved on the server and read back; other names kept there before are dropped by the next catalog edit alone', async () => {
    const boot = { rev: 0, state: {} } as Boot; const srv = createFakeServer(boot, { id: 'u1', name: 'المدير', role: 'admin', perms: [] });
    const open = () => createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport));
    const cat = () => (srv.bootNow().state as unknown as { cat: Record<string, unknown> }).cat;
    await model(open()); const at = srv.rev; srv.push({ since: at, meta: { cat: { ...cat(), vc: { 956: { 'فستقي': 'مينت جرين' } } } } }); expect(cat().vc).toBeTruthy();
    const r = open(); await r.setModelCosts('BR1', 60, 60); expect(cat().vc).toBeTruthy();   // a save that is not about the catalog leaves it alone
    await r.catalogEditModel({ code: '956', name: '', ...edit, renameColors: { 'مينت جرين': 'اخضر' } }); expect(cat().vc).toBeUndefined();
    expect((await open().snapshot()).skus.find((k) => k.id === '956-MNT-FREESIZE')?.color ?? (await open().snapshot()).skus.find((k) => k.model === '956' && k.color === 'اخضر')?.color).toBe('اخضر');
  });
});
