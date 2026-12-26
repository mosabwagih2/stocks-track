import { describe, expect, it } from 'vitest';
import { returnTicket } from './returnTicket';

const name = (s: string) => s.replace(/-/g, ' · ');
const o = { ref: 'dq7160', waybill: '24876408', gov: 'الجيزة', lines: ['SH2-GRY-2XL', 'SH2-BEG-2XL', 'SH2-WHT-3XL', 'SH2-RED-3XL', 'SH2-RED-3XL'], shippedBy: 'Ali', shippedAt: '2026-12-10T10:00:00Z' };

describe('the ticket of a return order', () => {
  it('names every problem piece, the order and who counted it', () => {
    const t = returnTicket(o, { 'SH2-WHT-3XL': { as: 'SH2-ORG-3XL' }, 'SH2-RED-3XL': { l: 1, x: 1 } }, [{ sku: 'BR2-BLK-L', n: 1, d: 1 }], name, { by: 'Abdallah', when: '2026-12-14T13:12:00Z', link: 'https://x/operations?op=RTN&draft=D1', note: ' الكرتونة مفتوحة ' });
    expect(t.problem).toBe(true);
    expect(t.title).toBe('مرتجع dq7160: مفقود 1، رجع مختلف 1، قطع زيادة 1، هالك 1، نضافة 1');
    expect(t.text).toContain('أوردر dq7160 · بوليصة 24876408 · الجيزة · 5 قطعة · اتشحن 2026-12-10 مع Ali');
    expect(t.text).toContain('جرد المرتجع: Abdallah · 2026-12-14 13:12');
    expect(t.text).toContain('• رجع مختلف (1): SH2 · WHT · 3XL ← رجع SH2 · ORG · 3XL');
    expect(t.text).toContain('• مفقود 1: SH2 · RED · 3XL');
    expect(t.text).toContain('• هالك 1: SH2 · RED · 3XL');
    expect(t.text).toContain('• قطعة زيادة 1 (مش في الأوردر): BR2 · BLK · L (منها 1 نضافة)');
    expect(t.text).toContain('ملاحظة: الكرتونة مفتوحة');
    expect(t.text).toContain('المرتجع: https://x/operations?op=RTN&draft=D1');
  });
  it('a partial delivery alone is no problem; with one, the ticket says those pieces are with the customer', () => {
    expect(returnTicket(o, { 'SH2-RED-3XL': { p: 1 } }, [], name, { by: 'Abdallah' }).problem).toBe(false);
    const t = returnTicket(o, { 'SH2-RED-3XL': { p: 1 }, 'SH2-GRY-2XL': { l: 1 } }, [], name, { by: 'Abdallah' });
    expect(t.title).toBe('مرتجع dq7160: مفقود 1'); expect(t.text).toContain('• تسليم جزئي 1 (مع العميل، مش مفقود): SH2 · RED · 3XL');
  });
  it('an order that came back sound needs no ticket', () => {
    expect(returnTicket(o, {}, [], name, { by: 'Abdallah' }).problem).toBe(false);
  });
});
