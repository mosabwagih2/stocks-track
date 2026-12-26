/**
 * Which kind of sheet a file is, read from its header row, so a sheet put in the wrong upload slot is refused with a
 * message that says where it belongs instead of being read as something else. The pickup sheet's «كود الاوردر العشوائي»
 * looks like a scan's code column, so without this a pickup dropped in the scan slot would ship every order on it.
 */
export type SheetKind = 'pickup' | 'scan' | 'returns' | 'settle' | null;

/** A header cell without spaces, tatweel or the hamza forms that sheets mix up, lower-cased. */
const norm = (x: unknown) => String(x ?? '').replace(/[\sـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase();

export function sheetKind(rows: unknown[][]): SheetKind {
  // the courier's settlement (تسوية): the courier's columns plus Fémini's share per order, under a «تسوية …» title.
  // Checked first: it carries Serial and Order delivery status like the returns report.
  const top = rows.slice(0, 10);
  if (top.some((r) => (r ?? []).some((c) => norm(c).includes(norm('إجمالي التوريد')))) && top.some((r) => (r ?? []).some((c) => norm(c) === 'code'))) return 'settle';
  for (const r of top) {
    const h = new Set((r ?? []).map(norm));
    // Vendoor's pickup: the order code and the items ordered
    if (h.has(norm('كود الاوردر العشوائي')) || h.has(norm('المنتجات المطلوبة في الاوردر'))) return 'pickup';
    // the courier's returns / revenue report
    if (h.has('serial') && (h.has('orderdeliverystatus') || h.has('returndate'))) return 'returns';
    // QRbot's export
    if (h.has('codecontent')) return 'scan';
  }
  // the typed scan sheet («شيت سكان — …»: م / الكود / ملاحظات): the title says it, and a column holds the codes. The title is
  // needed too, as «الكود» alone could be any sheet's column.
  if (top.some((r) => (r ?? []).some((c) => /شيت(ال)?(ا)?سكان/.test(norm(c)))) && top.some((r) => (r ?? []).some((c) => /^(ال)?كود$/.test(norm(c))))) return 'scan';
  return null;
}

const SLOT = { pickup: '«بيك أب (المطلوب)»', scan: '«سكان (الخارج فعلًا)»' } as const;

/** Throws when `rows` is a known kind of sheet other than the one this slot takes. */
export function refuseOtherSheet(rows: unknown[][], slot: 'pickup' | 'scan'): void {
  const k = sheetKind(rows);
  if (!k || k === slot) return;
  if (k === 'pickup') throw new Error(`ده شيت بيك أب من فيندور، مش ملف إسكان. ارفعه في خانة ${SLOT.pickup}.`);
  if (k === 'scan') throw new Error(`ده ملف إسكان، مش شيت بيك أب. ارفعه في خانة ${SLOT.scan}.`);
  if (k === 'settle') throw new Error('ده شيت تسوية (تحصيل)، مش ' + (slot === 'scan' ? 'ملف إسكان' : 'شيت بيك أب') + '. ارفعه من صفحة التحصيل.');
  throw new Error('ده شيت مرتجعات، مش ' + (slot === 'scan' ? 'ملف إسكان' : 'شيت بيك أب') + '. ارفعه من صفحة المرتجعات.');
}
