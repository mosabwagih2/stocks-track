import { describe, expect, it } from 'vitest';
import { deliveryRows } from './deliveriesExcel';
import type { FactoryDelivery } from '@/femini/domain/delivery';

const skuMap = new Map([['SH1-BLK-M', { id: 'SH1-BLK-M', model: 'SH1', color: 'اسود', size: 'M' }], ['SH1-RED-M', { id: 'SH1-RED-M', model: 'SH1', color: 'احمر', size: 'M' }]]) as never;
const del = (id: string, at: string, status: FactoryDelivery['status'], recv?: FactoryDelivery['recv']): FactoryDelivery =>
  ({ id, day: at.slice(0, 10), at, by: 'محمد', lines: [{ sku: 'SH1-BLK-M', q: 3 }], note: '', status, notes: [], recv });

describe('deliveryRows (the deliveries Excel)', () => {
  it('a row an item, newest first; received and the difference only once answered; an item that came unsent shows sent 0', () => {
    const rows = deliveryRows({ skuMap }, [
      del('a', '2026-12-10T08:00:00Z', 'sent'),
      del('b', '2026-12-11T08:00:00Z', 'partial', { at: '2026-12-11T09:00:00Z', by: 'عبدالله', doc: 'RCV-1', lines: [{ sku: 'SH1-BLK-M', q: 2 }, { sku: 'SH1-RED-M', q: 1 }] }),
    ]);
    expect(rows.map((r) => [r.status, r.sku, r.sent, r.got, r.diff, r.recvBy])).toEqual([
      ['partial', 'SH1-BLK-M', 3, 2, -1, 'عبدالله'],
      ['partial', 'SH1-RED-M', 0, 1, 1, 'عبدالله'],
      ['sent', 'SH1-BLK-M', 3, null, null, ''],
    ]);
    expect(rows[0]).toMatchObject({ no: '#002', model: 'SH1', color: 'اسود', size: 'M' });
  });
});
