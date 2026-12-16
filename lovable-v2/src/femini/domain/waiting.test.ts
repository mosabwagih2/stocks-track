import { describe, expect, it } from 'vitest';
import { waitingItems } from './waiting';
import type { OpDraft } from './types';
import type { MkPost } from './market';

const rv = (by: string, at: string, side?: 'mgr' | 'wh', state = 'pending') => ({ review: { state, by, at, side, notes: [] } });
const drafts: OpDraft[] = [
  { id: 'r1', type: 'RTN', date: '2026-12-14', hdr: { refs: ['a', 'b'], ...rv('عبدالله', '2026-12-14T09:00:00Z') }, lines: [], updatedAt: '' },
  { id: 's1', type: 'SWP', date: '2026-12-14', hdr: rv('المدير', '2026-12-14T08:00:00Z', 'mgr'), lines: [{ sku: 'A', to: 'B', q: 3 }], updatedAt: '' },
  { id: 's2', type: 'SWP', date: '2026-12-14', hdr: rv('عبدالله', '2026-12-14T10:00:00Z', 'wh'), lines: [{ sku: 'A', to: 'B', q: 1 }], updatedAt: '' },
  { id: 's3', type: 'SWP', date: '2026-12-14', hdr: rv('عبدالله', '2026-12-14T10:00:00Z', 'wh', 'rejected'), lines: [], updatedAt: '' },
  { id: 'c1', type: 'CNT', date: '2026-12-14', hdr: {}, lines: [], updatedAt: '' },
];
const posts = [{ id: 'AMAZON|1', ch: 'AMAZON', order: '403-1', ret: null, count: { state: 'pending', by: 'عبدالله', at: '2026-12-14T07:00:00Z', pieces: [{ sku: 'A', qty: 2, to: 'READY' }], note: '', notes: [] } }] as unknown as MkPost[];

describe('what waits for approval on the home page', () => {
  it('the manager: returns, Amazon / noon returns and the warehouse\'s swap requests; the manager\'s own request waits on the warehouse', () => {
    const { todo, mine } = waitingItems(drafts, posts, { approvesReturns: true, swaps: true, side: 'mgr', name: 'المدير' });
    expect(todo.map((x) => x.key)).toEqual(['AMAZON|1', 'r1', 's2']);
    expect(mine.map((x) => x.key)).toEqual(['s1']);
    expect(todo.find((x) => x.key === 's2')).toMatchObject({ size: '1 قطعة', link: '/operations?op=SWP&draft=s2' });
  });
  it('the warehouse: the manager\'s swap requests; its own returns and requests wait', () => {
    const { todo, mine } = waitingItems(drafts, posts, { approvesReturns: false, swaps: true, side: 'wh', name: 'عبدالله' });
    expect(todo.map((x) => x.key)).toEqual(['s1']);
    expect(mine.map((x) => x.key)).toEqual(['AMAZON|1', 'r1', 's2', 's3']);
    expect(mine.find((x) => x.key === 's3')?.back).toBe(true);   // sent back to fix
  });
});
