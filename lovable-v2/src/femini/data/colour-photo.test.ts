import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRepo } from './memory';
import { createFakeServer } from './cpanel/fake-server';
import { createServerBackend } from './cpanel/backend';
import type { Boot } from './cpanel/v3';
import { colourKey, photosByModel } from '../domain/colourPhoto';
import type { Sku } from '../domain/types';

vi.mock('./image', () => ({ squareImage: async (f: File) => f, blobToDataUrl: async (f: File) => `data:image/jpeg;base64,${f.name}` }));
const photo = (n: string) => new File([n], n, { type: 'image/jpeg' });
const edit = { add: [], remove: [] };
type Repo = ReturnType<typeof createMemoryRepo>;
const of = async (r: Repo, code: string) => (await r.snapshot()).models.find((m) => m.code === code)!;

beforeEach(() => localStorage.clear());
describe('a photo for a colour of a model', () => {
  it('is that colour alone; the model keeps its own, and taking it away leaves the others', async () => {
    const r = createMemoryRepo(); const was = (await of(r, 'BR1')).image;
    await r.setColorImage('BR1', 'رمادي', photo('g')); await r.setColorImage('BR1', 'احمر', photo('r')); await r.setColorImage('BR1', 'رمادي', photo('g2'));
    expect(await of(r, 'BR1')).toMatchObject({ image: was, photos: { 'رمادي': 'data:image/jpeg;base64,g2', 'احمر': 'data:image/jpeg;base64,r' } });
    expect((await of(r, 'BR2')).photos).toBeUndefined();
    await r.setColorImage('BR1', 'رمادي', null); expect((await of(r, 'BR1')).photos).toEqual({ 'احمر': 'data:image/jpeg;base64,r' });
    await expect(r.setColorImage('BR1', 'ذهبي', photo('x'))).rejects.toThrow(/مش لون/);
  });
  it('stays with the colour when the model or the colour is renamed', async () => {
    const r = createMemoryRepo(); await r.catalogNewModel({ code: '956', name: 'لانجري', colors: ['مينت جرين', 'احمر'], sizes: ['FREE SIZE'], minAlert: 0 });
    await r.setColorImage('956', 'مينت جرين', photo('m'));
    await r.catalogEditModel({ code: '956', newCode: 'Ling11-956', name: '', ...edit, renameColors: { 'مينت جرين': 'اخضر' } });
    expect((await of(r, 'Ling11-956')).photos).toEqual({ 'اخضر': 'data:image/jpeg;base64,m' });
    // a size added after the rename has another code: still one photo for the colour, and it is replaced, not doubled
    await r.catalogEditModel({ code: 'Ling11-956', name: '', add: [{ color: 'اخضر', size: 'M' }], remove: [] });
    await r.setColorImage('Ling11-956', 'اخضر', photo('n')); expect((await of(r, 'Ling11-956')).photos).toEqual({ 'اخضر': 'data:image/jpeg;base64,n' });
    await r.setColorImage('Ling11-956', 'اخضر', null); expect((await of(r, 'Ling11-956')).photos).toBeUndefined();
  });
  it('on the server: the file goes up on its own, the catalog keeps its number only, and everyone sees it', async () => {
    const srv = createFakeServer({ rev: 0, state: {} } as Boot, { id: 'u2', name: 'مشرف', role: 'sup', perms: ['catalog'] });
    const open = () => createMemoryRepo(createServerBackend(srv.bootNow(), srv.transport)); const r = open();
    await r.setColorImage('BR1', 'رمادي', photo('g')); await r.snapshot(); await r.setColorImage('BR1', 'احمر', photo('r'));
    const f = srv.files.filter((x) => x.kind === 'model_img'); expect(f.map((x) => [x.ownerType, x.ownerId]).sort()).toEqual([['model', 'BR1-GRY'], ['model', 'BR1-RED']]);
    const id = (k: string) => `srvfile:${f.find((x) => x.ownerId === k)!.id}`; const raw = srv.bootNow().state as unknown as { cat: { pics: unknown }; img: object };
    expect(raw.cat.pics).toEqual({ 'BR1-GRY': id('BR1-GRY'), 'BR1-RED': id('BR1-RED') }); expect(JSON.stringify(raw.img ?? {})).not.toContain('srvfile');
    expect((await of(open(), 'BR1')).photos).toEqual({ 'رمادي': id('BR1-GRY'), 'احمر': id('BR1-RED') });
  });
  it('an upload that fails says so and changes nothing', async () => {
    const srv = createFakeServer({ rev: 0, state: {} } as Boot, { id: 'u1', name: 'المدير', role: 'admin', perms: [] });
    const r = createMemoryRepo(createServerBackend(srv.bootNow(), { ...srv.transport, upload: async () => { throw new Error('مقدرتش أرفع الملف.'); } }));
    await expect(r.setColorImage('BR1', 'رمادي', photo('g'))).rejects.toThrow(/أرفع/); expect((await of(r, 'BR1')).photos).toBeUndefined();
  });
  it('the code of a colour is the item code without its size', () => {
    const k = (id: string, size: string, color = 'x') => ({ id, model: 'M', color, size, minAlert: 0 }) as Sku;
    expect([k('BR1-GRY-2XL', '2XL'), k('F956-MNT-FREESIZE', 'FREE SIZE'), k('FC-PAN6-Bundle-X3-S', 'S'), k('ODD', 'S')].map(colourKey)).toEqual(['BR1-GRY', 'F956-MNT', 'FC-PAN6-Bundle-X3', 'ODD']);
    expect(photosByModel([k('M-A-S', 'S', 'a')], { 'M-B': 'x' }).size).toBe(0);
  });
});
