import { describe, expect, it } from 'vitest';
import { storeDaily, storeDemand, storePieces } from './shop';
import { mfgExplain } from './mfg';
import type { Doc, Move } from './types';

const mv = (doc: string, sku: string, qty: number, from = 'READY', to = 'EXT_SHOP') => ({ id: 1, ts: '', date: '', sku, qty, from, to, type: 'SHP', doc, by: '', note: '' }) as unknown as Move;
const doc = (no: string, date: string, status = 'posted') => ({ no, date, status, hdr: {} }) as unknown as Doc;

describe('the shop as a channel', () => {
  const s = { docs: [doc('SHP-1', '2026-12-01'), doc('SHP-2', '2026-12-10'), doc('SHP-3', '2026-12-11', 'reversed')], moves: [mv('SHP-1', 'A', 4), mv('SHP-2', 'A', 6), mv('SHP-2', 'B', 2), mv('SHP-3', 'A', 50), mv('SRT-1', 'A', 3, 'EXT_SHOP', 'READY')] };
  it('counts supplies on the document date, reversed ones and returns left out', () => {
    expect(storePieces(s).map((p) => `${p.date} ${p.sku} ${p.qty}`)).toEqual(['2026-12-01 A 4', '2026-12-10 A 6', '2026-12-10 B 2']);
  });
  it('pull over the window from its first supply to today', () => {
    expect(storeDemand(storePieces(s), '2026-12-12', 14)).toEqual({ taken: { A: 10, B: 2 }, span: 12 });
    expect(storeDemand(storePieces(s), '2026-12-12', 7)).toEqual({ taken: { A: 6, B: 2 }, span: 3 });
  });
  it('a document a day for the charts', () => {
    expect(storeDaily(storePieces(s), '2026-12-10', 2)).toEqual([{ day: '2026-12-10', req: 1, pcs: 8 }, { day: '2026-12-11', req: 0, pcs: 0 }]);
  });
});

describe('mfgExplain', () => {
  it('shows the sum that gave the amount', () => {
    const t = mfgExplain({ sku: 'A', qty: 54, ready: 10, open: 4, rate: 2, owed: 0 }, 14, 30).join('\n');
    expect(t).toContain('فاضل 6'); expect(t).toContain('2 × 30 يوم − الفاضل 6 = 54'); 
  });
  it('says when the minimum alert stood in', () => {
    expect(mfgExplain({ sku: 'A', qty: 5, ready: 0, open: 0, rate: 0, owed: 0 }, 14, 30).join('\n')).toContain('حد التنبيه');
  });
});
