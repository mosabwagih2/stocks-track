import { describe, expect, it } from 'vitest';
import { readSettleSheet, settleVerdict } from './inbox';
import { sheetKind } from './sheetKind';
import { parseCsv } from './scan';
import type { Settlement } from './settle';
import type { Order } from './types';

const H = ['', '', '', '', '', '', 'Company name', 'Serial', 'Order delivery status', 'Statusnote', 'Notes', 'Order date', 'Fullname', 'Code', 'Total amount', 'Phone', 'Address', 'Type', 'Total fees', 'Cod', 'Collect date', 'Return date', '', 'عدد القطع في الاوردر', 'إجمالي التوريد في الأوردر'];
const row = (left: unknown[], code: string, cdate = '16/12/2026', sup = 300) =>
  [...left, ...Array(6 - left.length).fill(''), 'V', '9' + code, 3, '', '', '', 'x', code, 1000, 0, '', 'collect', 65, 935, cdate, '\u00a0', '', 2, sup];
const sheet = (codes: string[], title = 'تسوية Femini-G-_Main 16-12-2026', extra: unknown[][] = []) =>
  [[title, '', '', '', 'Femini-G-_Main'], H, ...codes.map((c, i) => row(i === 0 ? [codes.length * 300, '', '', 'المبلغ المستحق Femini-G-_Main'] : [], c)), ...extra];
const order = (ref: string, status: Order['status'] = 'shipped'): Order => ({ ref, waybill: '9' + ref, type: 'new', gov: '', total: 0, lines: ['X'], unmapped: [], pickupId: 'P1', status });
const FILE = 'Femini-G-_Main qp 16-12-2026 تسوية Total ( 900 ).xlsx';

describe('a settlement from WhatsApp', () => {
  it('is told apart from the returns report, the pickup and the scan', () => {
    expect(sheetKind(sheet(['aa1']))).toBe('settle');
    expect(sheetKind(parseCsv('DATE,QUANTITY,NAME,CODECONTENT,CODETYPE\n2026-12-19,1,,mo2671,6\n'))).toBe('scan');
    expect(() => readSettleSheet(parseCsv('DATE,QUANTITY,NAME,CODECONTENT,CODETYPE\n2026-12-19,1,,mo2671,6\n'), 'x.csv')).toThrow(/مش شيت تسوية \(إسكان\)/);
  });
  it('is recorded by itself when every order is ours, shipped, and the day is clear', () => {
    const p = readSettleSheet(sheet(['aa1', 'bb2', 'cc3']), FILE);
    expect(p.date).toBe('2026-12-16'); expect(p.totals.due).toBe(900);
    expect(settleVerdict(p, [order('aa1'), order('bb2'), order('cc3')], [])).toEqual({ kind: 'auto' });
    // an order or two from before the system started does not stop it
    expect(settleVerdict(p, [order('aa1'), order('bb2')], [])).toEqual({ kind: 'auto' });
  });
  it('waits for the admin when a collected order never shipped', () => {
    const p = readSettleSheet(sheet(['aa1', 'bb2']), FILE);
    const v = settleVerdict(p, [order('aa1'), order('bb2', 'open')], []);
    expect(v.kind).toBe('hold'); expect(v.kind === 'hold' && v.why).toMatch(/bb2/);
  });
  it('waits when most orders are not ours (another merchant\'s sheet)', () => {
    const p = readSettleSheet(sheet(['aa1', 'zz8', 'zz9']), FILE);
    expect(settleVerdict(p, [order('aa1')], []).kind).toBe('hold');
  });
  it('waits when the day in the name and the sheet disagree', () => {
    const p = readSettleSheet(sheet(['aa1'], 'تسوية Femini-G-_Main 31-11-2026', [['', '', '', 'توريد يوم 31 أكتوبر']]), 'x 31-11-2026 تسوية.xlsx');
    expect(p.dateNote).not.toBe('');
    expect(settleVerdict(p, [order('aa1')], []).kind).toBe('hold');
  });
  it('is put aside when the very same sheet is recorded already; waits when only part of it is', () => {
    const p = readSettleSheet(sheet(['aa1', 'bb2']), FILE);
    const had: Settlement = { ...p, id: 'STL-0009', source: FILE, at: '', by: 'M' };
    expect(settleVerdict(p, [order('aa1'), order('bb2')], [had])).toEqual({ kind: 'dup', why: 'الشيت ده اترفع قبل كده.' });
    const part: Settlement = { ...had, rows: had.rows.slice(0, 1) };
    expect(settleVerdict(p, [order('aa1'), order('bb2')], [part]).kind).toBe('hold');
  });
});
