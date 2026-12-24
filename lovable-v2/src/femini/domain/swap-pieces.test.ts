import { describe, expect, it } from 'vitest';
import { docEvents } from '@/femini/components/MoveRows';
import { docLog } from './docLog';
import { docPieces, movesPieces } from './ledger';
import type { Doc, Move, Snapshot } from './types';

// SWP-0001: 17 pieces changed size, 10 of them M → L and 7 L → XL
const T = '2026-12-15T10:00:00Z';
const mv = (id: number, sku: string, qty: number, from: string, to: string, type = 'SWP', doc = 'SWP-0001') => ({ id, ts: T, date: '2026-12-15', sku, qty, from, to, type, doc, by: 'Ali', note: '' }) as Move;
const swap = [mv(1, 'BR1-BLK-M', 10, 'READY', 'EXT_ADJ'), mv(2, 'BR1-BLK-L', 10, 'EXT_ADJ', 'READY'), mv(3, 'BR1-BLK-L', 7, 'READY', 'EXT_ADJ'), mv(4, 'BR1-BLK-XL', 7, 'EXT_ADJ', 'READY')];
const doc = (hdr: Record<string, unknown>, x: Partial<Doc> = {}) => ({ no: 'SWP-0001', type: 'SWP', date: '2026-12-15', by: 'Ali', status: 'done', hdr, lines: swap.map((m) => ({ sku: m.sku, qty: m.qty })), ...x }) as Doc;
const snap = (x: Partial<Snapshot>) => ({ moves: [], supplyLog: [], supplies: [], orders: [], archivedPickups: [], files: [], docs: [], ...x }) as Snapshot;

describe('the pieces of a size swap are counted once', () => {
  it('in the operation, whether it kept the old doubled number, the right one, or none', () => {
    for (const hdr of [{ pieces: 34 }, { pieces: 17 }, {}]) expect(docPieces(doc(hdr), swap)).toBe(17);
    // its ledger rows are not at hand: what it kept, else its lines
    expect(docPieces(doc({ pieces: 34, moves: swap }), [])).toBe(17);
    expect(docPieces(doc({ pieces: 34 }), [])).toBe(17);
  });
  it('in its log, and in its reversal', () => {
    const back = swap.map((m, i) => ({ ...m, id: 10 + i, from: m.to, to: m.from, doc: 'SWP-0001 (عكس)' }));
    const log = docLog(snap({ moves: [...swap, ...back] }), doc({ pieces: 34 }, { status: 'reversed' }));
    expect(log.map((e) => [e.kind, e.qty])).toEqual([['create', 17], ['reverse', 17]]);
  });
  it('in the ledger, also when a search shows one side of it only', () => {
    expect(docEvents(swap)[0].pieces).toBe(17);
    expect(docEvents(swap.filter((m) => m.sku === 'BR1-BLK-M'))[0].pieces).toBe(10);
    expect(docEvents(swap.filter((m) => m.sku === 'BR1-BLK-XL'))[0].pieces).toBe(7);
  });
});

it('every other operation counts all its moves', () => {
  // a count that found 3 more of one and 2 less of another touched 5 pieces
  expect(movesPieces('CNT', [mv(1, 'a', 3, 'EXT_ADJ', 'READY', 'CNT'), mv(2, 'b', 2, 'READY', 'EXT_ADJ', 'CNT')])).toBe(5);
  expect(movesPieces('RTN', [mv(1, 'a', 3, 'EXT_CH', 'READY', 'RTN'), mv(2, 'a', 1, 'EXT_CH', 'LOST', 'RTN')])).toBe(4);
  const rcv = doc({}, { no: 'RCV-1', type: 'RCV', lines: [{ sku: 'a', qty: 6 }] as Doc['lines'] });
  expect(docPieces(rcv, [])).toBe(6);
  expect(docPieces({ ...rcv, hdr: { pieces: 9 } }, [])).toBe(9);
});
