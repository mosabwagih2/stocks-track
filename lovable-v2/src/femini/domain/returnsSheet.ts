import type { Order } from './types';

/**
 * A returns sheet (Excel / CSV from the shipping company or made by hand) in any layout: every cell is checked
 * against the orders' waybill (البوليصة) and order number, the same way the code box matches them (case, spaces and
 * # ignored). The orders found come back once each, in the sheet's order, so the return form can add them like
 * codes typed one by one. Cells that match nothing (titles, names, amounts…) are ignored.
 *
 * The courier's report mixes the two kinds of rows in one file: `collect` (delivered, the money came) and `return`.
 * When the sheet has a Type column («Type» / «النوع»), ONLY the return rows are read: a collect row is not a return,
 * and adding it would put a delivered order back into the stock. Without a Type column every row counts, as before.
 * Return rows that match no order come back in `missing`, so the form can say why nothing was added (typically: orders
 * from before the system started, or whose pickup was never uploaded). Each one carries the courier's serial, the
 * order's own code (the «xx0000» at the end of the customer's name, the same code the system calls البوليصة) and the
 * day it was ordered (the «Order date» column).
 * A row whose cells match no order is tried once more: a customer return the courier opened as its own shipment has a
 * new serial, so its order is found by the waybill in «استرجاع اوردر 24775344», or by the code at the end of the
 * customer's name («… - bu6238»). Pure.
 */
export interface ReturnsSheet {
  /** orders found, once each, in the sheet's order */
  refs: string[];
  /** non-empty cells read */
  cells: number;
  /** the sheet has a Type column: how many rows are returns, and how many other rows (collect…) were skipped */
  returnRows: number; skippedRows: number;
  /** return rows that match no order */
  missing: MissingReturn[];
}
export interface MissingReturn { /** the courier's serial as written */ serial: string; /** the order code from the customer's name («ol6550»), '' when there is none */ ref: string; /** yyyy-mm-dd the order was placed, '' when the sheet has no such column */ date: string }

const norm = (v: unknown) => String(v ?? '').trim().replace(/[#\s]/g, '').toLowerCase();
const key = (cell: unknown) => (typeof cell === 'number' ? String(Math.round(cell)) : norm(cell));
const TYPE_HEAD = new Set(['type', 'النوع', 'نوعالحركة']);
const SERIAL_HEAD = new Set(['serial', 'waybill', 'البوليصة', 'بوليصة', 'رقمالبوليصة']);
const DATE_HEAD = new Set(['orderdate', 'تاريخالأوردر', 'تاريخالاوردر', 'تاريخالطلب']);
const REF_IN_NAME = /-\s*([a-z]{2}\d{4})\s*$/i;
/** a customer return the courier opened as its own shipment: «استرجاع اوردر 24775344» names the original order's waybill */
const BACK_OF = /استرجاع\s*(?:ال)?(?:اوردر|أوردر|طلب|شحنة)?\s*(?:رقم)?\s*#?\s*(\d{6,})/;
const isoDay = (v: unknown): string => {
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);   // an Excel date
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? '')); return m ? m[0] : '';
};
const RETURN_VAL = new Set(['return', 'returned', 'مرتجع', 'راجع', 'مرتجعات']);

export function returnCodesFromSheet(aoa: unknown[][], orders: Order[]): ReturnsSheet {
  const by = new Map<string, string>();
  for (const o of orders) { by.set(o.ref.toLowerCase(), o.ref); const w = norm(o.waybill); if (w && !by.has(w)) by.set(w, o.ref); }
  const refs: string[] = []; const seen = new Set<string>(); const missing: MissingReturn[] = []; let cells = 0, returnRows = 0, skippedRows = 0;
  let typeCol = -1, serialCol = -1, dateCol = -1; // set by a header row; a later header (another sheet) resets them
  for (const row of aoa) {
    const r = row ?? [];
    const head = r.findIndex((c) => TYPE_HEAD.has(norm(c)));
    if (head >= 0 && r.some((c, i) => i !== head && SERIAL_HEAD.has(norm(c)))) { typeCol = head; serialCol = r.findIndex((c) => SERIAL_HEAD.has(norm(c))); dateCol = r.findIndex((c) => DATE_HEAD.has(norm(c))); continue; }
    const filtered = typeCol >= 0;
    if (filtered && !RETURN_VAL.has(norm(r[typeCol]))) { if (r.some((c) => norm(c))) skippedRows++; continue; }
    if (filtered) returnRows++;
    let hit = false;
    for (const cell of r) {
      const c = key(cell);
      if (!c) continue; cells++;
      const ref = by.get(c);
      if (ref) { hit = true; if (!seen.has(ref)) { seen.add(ref); refs.push(ref); } }
    }
    const nameRef = r.map((c) => REF_IN_NAME.exec(String(c ?? ''))?.[1]?.toLowerCase()).find(Boolean) ?? '';
    if (!hit) {
      // a customer return opened as its own shipment has a new serial: find its order by the original waybill in
      // «استرجاع اوردر …», then by the order code at the end of the customer's name
      const back = r.map((c) => BACK_OF.exec(String(c ?? ''))?.[1]).find(Boolean) ?? '';
      const ref = by.get(back) ?? (nameRef ? by.get(nameRef) : undefined);
      if (ref) { hit = true; if (!seen.has(ref)) { seen.add(ref); refs.push(ref); } }
    }
    if (filtered && !hit) {
      const serial = serialCol >= 0 && key(r[serialCol]) ? key(r[serialCol]) : r.map(key).find(Boolean) ?? '?';
      missing.push({ serial, ref: nameRef, date: dateCol >= 0 ? isoDay(r[dateCol]) : '' });
    }
  }
  return { refs, cells, returnRows, skippedRows, missing };
}
