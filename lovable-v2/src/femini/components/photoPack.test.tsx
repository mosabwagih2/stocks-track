import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { loadPack, photoIds } from './photoPack';
import { Thumb } from './Thumb';

let ok = true; const calls: string[] = [];
beforeEach(() => { ok = true; calls.length = 0; vi.stubGlobal('fetch', async (u: string) => { calls.push(u); const ids = new URL(u, 'http://x').searchParams.get('ids')!.split(','); return { ok, status: 500, json: async () => ({ pics: Object.fromEntries(ids.map((i) => [i, `data:image/jpeg;base64,${i}`])) }) }; }); });
afterEach(() => vi.unstubAllGlobals());
const show = (color: string, size = 52) => <QueryClientProvider client={new QueryClient()}><Thumb model={{ code: 'BR1', image: 'data:own', photos: { 'احمر': 'srvfile:12', 'رمادي': 'srvfile:7' } }} color={color} size={size} /></QueryClientProvider>;

it('all the photos come in one request, each asked for once, and show without another request', async () => {
  const r = render(show('احمر')); const src = () => r.container.querySelector('img')!.getAttribute('src'); expect(src()).toBe('/api/files/12');   // not here yet: the photo itself
  await act(() => loadPack(['12', '7', '12'])); expect(calls).toEqual(['/api/files/pack?ids=7,12']); expect(src()).toBe('data:image/jpeg;base64,12');
  r.rerender(show('رمادي')); expect(src()).toBe('data:image/jpeg;base64,7'); r.rerender(show('بيج')); expect(src()).toBe('data:own');
  r.rerender(show('رمادي', 104)); expect(src()).toBe('/api/files/7');   // shown big: the photo itself
  await act(() => loadPack(['7', '12', '30'])); expect(calls.at(-1)).toBe('/api/files/pack?ids=30');
});
it('a request that failed is made again', async () => {
  ok = false; await act(() => loadPack(['50'])); ok = true; await act(() => loadPack(['50'])); expect(calls).toHaveLength(2);
});
it('only photos kept as files are asked for', () => {
  expect(photoIds({ modelOrder: ['A', 'B', 'C'], modelMap: new Map([['A', { image: 'data:x', photos: { 'احمر': 'srvfile:7' } }], ['B', { image: 'srvfile:9' }]]) })).toEqual(['7', '9']);
});
