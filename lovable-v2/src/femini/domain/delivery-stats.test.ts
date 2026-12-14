import { describe, expect, it } from 'vitest';
import { deliveryPieceRows, deliveryStats, type FactoryDelivery } from './delivery';
import { piecesByModel } from '@/femini/components/ModelPieces';

const del = (id: string, status: FactoryDelivery['status'], lines: [string, number][], got?: [string, number][]): FactoryDelivery => ({
  id, day: '2026-12-10', at: '2026-12-10T08:00:00Z', by: 'محمد', note: '', status, notes: [],
  lines: lines.map(([sku, q]) => ({ sku, q })), recv: got ? { at: '', by: 'عبدالله', doc: null, lines: got.map(([sku, q]) => ({ sku, q })) } : undefined,
});
const list = [
  del('a', 'sent', [['SH1-BLK-M', 10]]),
  del('b', 'full', [['SH1-BLK-M', 4]], [['SH1-BLK-M', 4]]),
  del('c', 'partial', [['SH1-RED-S', 6], ['SH1-BLK-M', 2]], [['SH1-RED-S', 5], ['SH1-BLK-M', 2], ['SH1-BEG-S', 1]]),
  del('d', 'none', [['PAN1-GRY-L', 3]], []),
];

describe('the deliveries cards', () => {
  it('sent, waiting, received and the difference on the answered ones only', () => {
    expect(deliveryStats(list)).toEqual({ n: 4, sent: 25, waiting: 10, waitingN: 1, got: 12, answeredSent: 15, missing: 4, extra: 1, diffN: 2 });
  });
  it('per item: sent from every delivery, received and the difference only once answered', () => {
    const r = Object.fromEntries(deliveryPieceRows(list).map((x) => [x.sku, x.v]));
    expect(r).toEqual({
      'SH1-BLK-M': { sent: 16, got: 6, diff: 0 }, 'SH1-RED-S': { sent: 6, got: 5, diff: -1 },
      'SH1-BEG-S': { sent: 0, got: 1, diff: 1 }, 'PAN1-GRY-L': { sent: 3, got: 0, diff: -3 },
    });
  });
  it('grouped by model with totals, the biggest first, empty rows dropped', () => {
    const skuMap = new Map(['SH1-BLK-M', 'SH1-RED-S', 'SH1-BEG-S', 'PAN1-GRY-L'].map((id) => { const [model, color, size] = id.split('-'); return [id, { id, model, color, size }]; })) as never;
    const g = piecesByModel({ skuMap, snap: { sizes: ['S', 'M', 'L'], colors: [] } as never }, deliveryPieceRows(list), [{ key: 'diff', label: 'الفرق' }], 'diff');
    expect(g.map((x) => [x.model, x.tot.diff, x.items.map((i) => i.sku)])).toEqual([['PAN1', -3, ['PAN1-GRY-L']], ['SH1', 0, ['SH1-RED-S', 'SH1-BEG-S']]]);
  });
});
