import { describe, expect, it } from 'vitest';
import { sheetKind } from './sheetKind';
import { parseCsv, fileDay, parseScan, scanTitle } from './scan';
import { parsePickupRows } from './pickup';

// header rows as the real files carry them (Femini G, 13–15 Dec 2026)
const PICKUP = [
  ['كود الاوردر العشوائي', 'بوليصة الشحن', 'حالة الاوردر الجزئية', 'العميل هيدفع مصاريف الشحن للاستبدال', 'ملاحظات العميل على الاوردر', 'اسم العميل', 'رقم موبايل', 'رقم موبايل ٢', 'المحافظة', 'المدينة', 'العنوان بالتفصيل', 'المبلغ توتال بالشحن للاوردر', 'عدد القطع اللي في الاوردر', 'المنتجات المطلوبة في الاوردر', 'اسم التاجر'],
  ['te6665', '25018120', 'اوردر جديد', 'لا', '', 'x', '', '', 'الأسكندرية', '', '', '1750', '1', 'FC-BR2 ( مخزن Y 21 )-3XL-ابيض-1', 'Femini G'],
];
const SCAN = parseCsv('DATE,QUANTITY,NAME,CODECONTENT,CODETYPE\n2026-12-13 17:56:35 +0200,1,"","cj3325",6\n');
const RETURNS = [
  ['Company name', 'Serial', 'Order delivery status', 'Statusnote', 'Order date', 'Full name', 'Phone', 'Address', 'Governorate', 'Shipment contents', 'Type', 'Collect date', 'Return date'],
  ['Femini G Vendoor', '24905243', 'Delivered', '', '2026-12-12', 'x - nj3315', '', '', '', 'FC-PAN2 ( مخزن Y 21 )-M-احمر-1', 'collect', '2026-12-14', ''],
];

// the typed scan sheet: a title, its day and its count over the table, a total and notes under it
const TYPED = [
  ['شيت سكان — شركة (Femini G)', '', '', ''], ['التاريخ: 24-12-2026', '', '', ''], ['عدد الأوردرات: 2   |   عدد القطع: 7', '', '', ''], ['', '', '', ''],
  ['م', 'الكود', 'ملاحظات', '✓'], [1, 'qi3968', '', ''], [2, 'ny1409', 'خانة الاسم مكتوب فيها ay1409', ''], ['الإجمالي', '', '2 أوردر', ''], ['', '', '', ''], ['ملاحظات: كلام', '', '', ''],
] as string[][];

describe('sheet kind', () => {
  it('the typed scan sheet is a scan: its codes, notes, day and count', () => {
    expect(sheetKind(TYPED)).toBe('scan');
    expect(parseScan(TYPED)).toEqual([{ code: 'qi3968', time: '', name: '' }, { code: 'ny1409', time: '', name: '', note: 'خانة الاسم مكتوب فيها ay1409' }]);
    expect(scanTitle(TYPED)).toEqual({ day: '2026-12-24', orders: 2 });
    expect([scanTitle([['التاريخ: ٢٤/١٢/٢٠٢٦']]).day, scanTitle([['التاريخ: 2026-12-24']]).day, scanTitle([['التاريخ: 31-02-2026']]).day, scanTitle(SCAN)]).toEqual(['2026-12-24', '2026-12-24', null, { day: null, orders: null }]);
    expect(() => parsePickupRows(TYPED, [], new Set())).toThrow(/ملف إسكان/);
    expect(sheetKind([['م', 'الكود', 'ملاحظات']])).toBe(null);   // a code column alone says nothing
  });
  it('tells the three sheets apart', () => {
    expect(sheetKind(PICKUP)).toBe('pickup');
    expect(sheetKind(SCAN)).toBe('scan');
    expect(sheetKind(RETURNS)).toBe('returns');
    expect(sheetKind([['code'], ['ab1234']])).toBe(null);
  });
  it('the day in a scan file\'s name', () => {
    expect(['QRbot_202612231643455.csv', 'شيت سكان 24-12-2026.xlsx', 'شيت سكان ٢٤-١٢-٢٠٢٦.xlsx', 'scan_2026-12-24 (1).csv', '4.1.2026.csv', 'QRbot_20261223.csv', 'scan 20261223_164345.csv'].map(fileDay))
      .toEqual(['2026-12-23', '2026-12-24', '2026-12-24', '2026-12-24', '2026-01-04', '2026-12-23', '2026-12-23']);
    expect(['QRbot.csv', 'سكان 61.xlsx', 'QRbot_202613451643455.csv', '31-02-2026.csv', '12345678.csv', '01012345678.csv'].map(fileDay)).toEqual([null, null, null, null, null, null]);
  });
  it('the scan slot refuses a pickup sheet and a returns sheet', () => {
    expect(() => parseScan(PICKUP)).toThrow(/شيت بيك أب/);
    expect(() => parseScan(RETURNS)).toThrow(/مرتجعات/);
    expect(parseScan(SCAN)).toHaveLength(1);
  });
  it('the pickup slot refuses a scan file and a returns sheet', () => {
    expect(() => parsePickupRows(SCAN, [], new Set())).toThrow(/ملف إسكان/);
    expect(() => parsePickupRows(RETURNS, [], new Set())).toThrow(/مرتجعات/);
    expect(parsePickupRows(PICKUP, [], new Set()).orders).toHaveLength(1);
  });
  it('other scanner exports still go in the scan slot', () => {
    expect(parseScan([['date', 'time', 'format', 'text'], ['2026-11-05', '17:25:00', 'QR', 'iy1648']])).toHaveLength(1);
  });
});
