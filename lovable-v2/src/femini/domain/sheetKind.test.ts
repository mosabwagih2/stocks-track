import { describe, expect, it } from 'vitest';
import { sheetKind } from './sheetKind';
import { parseCsv, parseScan } from './scan';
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

describe('sheet kind', () => {
  it('tells the three sheets apart', () => {
    expect(sheetKind(PICKUP)).toBe('pickup');
    expect(sheetKind(SCAN)).toBe('scan');
    expect(sheetKind(RETURNS)).toBe('returns');
    expect(sheetKind([['code'], ['ab1234']])).toBe(null);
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
