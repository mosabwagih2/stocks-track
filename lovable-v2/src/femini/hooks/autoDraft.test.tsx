import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const saveDraft = vi.fn(async (x: { id?: string }) => x.id!);
vi.mock('@/femini/data', () => ({ repo: { saveDraft: (x: { id?: string }) => saveDraft(x), deleteDraft: vi.fn(async () => undefined) }, serverEdition: false }));
vi.mock('@/femini/data/repo', () => ({ actor: () => 'Mosab' }));
vi.mock('@/femini/hooks/data', () => ({ SNAP_KEY: ['snap'] }));
import { useAutoDraft, useUnsavedDrafts } from './autoDraft';
import { unsavedDrafts } from '@/femini/domain/autoDraft';
import type { OpHdr } from '@/femini/domain/ops';

type P = { hdr: OpHdr; id?: string; on?: boolean; busy?: boolean; opened?: boolean };
let api: ReturnType<typeof useAutoDraft>;
function Form({ hdr, id, on = true, busy = false, opened = false }: P) { const key = useRef(id); api = useAutoDraft({ on, busy, now: { type: hdr.refs ? 'RTN' : 'CNT', date: '2026-12-27', hdr, lines: [] }, id: key, onSaved: () => undefined, opened }); return null; }
const wrap = (p: P) => <QueryClientProvider client={qc}><Form {...p} /></QueryClientProvider>; const qc = new QueryClient();
const open = (p: P) => { const r = render(wrap(p)); return { to: (q: P) => r.rerender(wrap(q)), leave: async () => { r.unmount(); await act(async () => { await Promise.resolve(); }); } }; };
const hide = async (v: 'hidden' | 'visible') => { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); }); };
beforeEach(() => { saveDraft.mockClear(); localStorage.clear(); }); afterEach(async () => { cleanup(); await hide('visible'); });

describe('an operation left before it is confirmed', () => {
  it('is kept as a draft, with what was written', async () => {
    const f = open({ hdr: {} }); f.to({ hdr: { cnt: { A: 8 } } }); await f.leave();
    expect(saveDraft).toHaveBeenCalledTimes(1); expect(saveDraft.mock.calls[0][0]).toMatchObject({ type: 'CNT', hdr: { cnt: { A: 8 } }, id: expect.stringMatching(/^D/) });
  });
  it('not when nothing was written, nor when it was confirmed, nor while it is being confirmed, nor for a request waiting for its answer', async () => {
    await open({ hdr: {} }).leave(); let f = open({ hdr: { cnt: { A: 8 } }, id: 'D1' }); await f.leave();
    f = open({ hdr: {} }); f.to({ hdr: { cnt: { A: 1 } } }); f.to({ hdr: { cnt: {} } }); await f.leave();
    f = open({ hdr: {} }); f.to({ hdr: { cnt: { A: 8 } } }); api.finish(); await f.leave();
    f = open({ hdr: {} }); f.to({ hdr: { cnt: { A: 8 } }, busy: true }); await f.leave();
    f = open({ hdr: {}, on: false }); f.to({ hdr: { cnt: { A: 8 } }, on: false }); await f.leave();
    expect(saveDraft).not.toHaveBeenCalled();
  });
  it('a draft opened and changed is saved over itself, once', async () => {
    const f = open({ hdr: { cnt: { A: 8 } }, id: 'D1' }); f.to({ hdr: { cnt: { A: 8, B: 2 } }, id: 'D1' }); await hide('hidden'); await hide('visible'); await f.leave();
    expect(saveDraft.mock.calls.map((c) => c[0])).toMatchObject([{ id: 'D1', hdr: { cnt: { A: 8, B: 2 } } }]);
  });
  it('hidden, then written on, then left: the same draft both times', async () => {
    const f = open({ hdr: {} }); f.to({ hdr: { cnt: { A: 8 } } }); await hide('hidden'); await hide('visible'); f.to({ hdr: { cnt: { A: 8, B: 1 } } }); await f.leave();
    expect(saveDraft).toHaveBeenCalledTimes(2); expect(saveDraft.mock.calls[0][0].id).toBe(saveDraft.mock.calls[1][0].id);
  });
  it('an order the form was opened with is not something written; a mark on it is', async () => {
    let f = open({ hdr: {}, opened: true }); f.to({ hdr: { refs: ['a'] }, opened: true }); await f.leave(); expect(saveDraft).not.toHaveBeenCalled();
    f = open({ hdr: {}, opened: true }); f.to({ hdr: { refs: ['a'] }, opened: true }); f.to({ hdr: { refs: ['a'], counted: true }, opened: true }); await f.leave(); expect(saveDraft).toHaveBeenCalledTimes(1);
  });
  it('with no connection it waits on the device, and is sent when the operations open', async () => {
    saveDraft.mockRejectedValueOnce(new Error('مفيش اتصال')); const f = open({ hdr: {} }); f.to({ hdr: { cnt: { A: 8 } } }); await f.leave(); await vi.waitFor(() => expect(unsavedDrafts('Mosab')).toHaveLength(1)); expect(unsavedDrafts('x')).toEqual([]);
    const Page = () => { useUnsavedDrafts(true); return null; }; render(<QueryClientProvider client={qc}><Page /></QueryClientProvider>);
    await vi.waitFor(() => expect(unsavedDrafts('Mosab')).toEqual([])); expect(saveDraft).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'CNT', hdr: { cnt: { A: 8 } } }));
  });
});
