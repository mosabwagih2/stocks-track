import { describe, expect, it } from 'vitest';
import { deliveryNo, problemSums, ticketFacts } from './ticketText';
import { returnTicket } from './returnTicket';

describe('a ticket read back from its text', () => {
  it('a return: the problems by kind, the order, who counted it, the note and the way to the return', () => {
    const lines = ['BR1 · اسود · XL', 'BR1 · ابيض · XL', 'BR1 · احمر · XL', 'BR1 · بيج · XL', 'BR1 · بيج · XL'];
    const t = returnTicket({ ref: 'wf9309', waybill: '25061199', gov: 'الجيزة', lines, shippedBy: 'Abdallah', shippedAt: '2026-12-16T10:00:00Z' },
      { [lines[0]]: { l: 1 }, [lines[1]]: { x: 1 }, [lines[2]]: { as: 'BR2 · احمر · M' }, [lines[3]]: { p: 1, d: 1 } }, [{ sku: 'BR2 · اسود · M', n: 2, d: 1 }], (s) => s, { by: 'Abdallah', when: '2026-12-22T15:49:00Z', note: 'الكيس مفتوح\nومفيش فاتورة', link: 'https://x.test/operations?op=RTN&draft=D1' });
    const f = ticketFacts(t.text)!;
    expect(f.order).toEqual({ code: 'wf9309', waybill: '25061199', gov: 'الجيزة', pieces: 5, shipped: '2026-12-16', by: 'Abdallah' });
    expect(f.counted).toEqual({ by: 'Abdallah', at: '2026-12-22 15:49' }); expect(f.note).toBe('الكيس مفتوح\nومفيش فاتورة'); expect(f.link).toContain('draft=D1');
    expect(problemSums(f)).toEqual([{ kind: 'lost', n: 1 }, { kind: 'swap', n: 1 }, { kind: 'extra', n: 2 }, { kind: 'scrap', n: 1 }, { kind: 'dirty', n: 1 }, { kind: 'kept', n: 1 }]);
    expect(f.problems.find((p) => p.kind === 'swap')).toMatchObject({ item: lines[2], to: 'BR2 · احمر · M' }); expect(f.problems.find((p) => p.kind === 'extra')?.more).toBe('منها 1 نضافة');
    expect(t.type).toBe('lost');
  });
  it('a delivery that arrived different, with what was written beside it', () => {
    const f = ticketFacts('BR2-BLK-L: بعت 4، جه 3 (ناقص 1)\nSH1-RED-M: بعت 1، وصل 2\nPAN3-BEG-S: ما اتبعتش، جه 2 (زيادة)\nالكرتونة التانية مفتوحة')!;
    expect(f.problems).toEqual([{ kind: 'short', n: 1, item: 'BR2-BLK-L', more: 'بعت 4، جه 3' }, { kind: 'more', n: 1, item: 'SH1-RED-M', more: 'بعت 1، وصل 2' }, { kind: 'more', n: 2, item: 'PAN3-BEG-S', more: 'ما اتبعتش' }]);
    expect(f.note).toBe('الكرتونة التانية مفتوحة'); expect(f.order).toBeUndefined();
  });
  it('a delivery is named by its number; one from before numbers, or anything else, by none', () => {
    expect(['فرق في التوريد #012', 'فرق في توريد المحل SHP-0090 (محل المعادي)', 'فرق في التوريد Dmx81a', 'مرتجع wf9309: مفقود 1'].map(deliveryNo)).toEqual(['#012', 'SHP-0090', '', '']);
  });
  it('words somebody wrote are left as they are', () => { expect(ticketFacts('القطعة مش موجودة في الكرتونة')).toBeNull(); expect(ticketFacts('')).toBeNull(); });
});
