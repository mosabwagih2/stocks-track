import type { Order } from './types';
import { refuseOtherSheet } from './sheetKind';
import { toLatinDigits } from '@/femini/digits';

export interface ScanRow { code: string; time: string; name: string; /** what the sheet says beside the code («ملاحظات») */ note?: string }

/** Minimal RFC4180 CSV reader (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

/**
 * Reads a scanner export: QRbot (DATE, QUANTITY, NAME, CODECONTENT), the barcode-scanner app (date, time, time_zone, format,
 * text, …: the code is in «text», the day and the time in two columns), the typed scan sheet («شيت سكان»: م / الكود / ملاحظات,
 * under a title with its day), or any sheet with a code column. The QR holds the random order code.
 */
export function parseScan(rows: string[][]): ScanRow[] {
  refuseOtherSheet(rows, 'scan');
  const codeRe = /codecontent|^code$|content|^text$|^barcode$|الكود|^كود/;
  let hi = -1; let head: string[] = [];
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    head = Array.from(rows[i] ?? [], (x) => String(x ?? '').trim().toLowerCase());
    if (head.some((h) => codeRe.test(h))) { hi = i; break; }
  }
  if (hi < 0) throw new Error('لم يتم العثور على عمود الكود (CODECONTENT). يجب أن يكون الملف تصدير QRbot أو فيه عمود البوليصة.');
  const ic = head.findIndex((h) => codeRe.test(h));
  const it = head.findIndex((h) => /^date|time|وقت|تاريخ/.test(h));
  const clock = head.findIndex((h) => h === 'time');   // a separate time-of-day column next to a date-only one
  const inm = head.findIndex((h) => /^name$|employee|موظف|^الاسم/.test(h));
  const ino = head.findIndex((h) => /^ملاحظ|^notes?$/.test(h));
  const out: ScanRow[] = [];
  for (const r of rows.slice(hi + 1)) {
    const code = String(r[ic] ?? '').trim();
    if (!code) continue;
    let time = it >= 0 ? String(r[it] ?? '').trim() : '';
    if (clock >= 0 && clock !== it && /^\d{4}-\d{2}-\d{2}$/.test(time)) time = `${time} ${String(r[clock] ?? '').trim()}`;
    const note = ino >= 0 ? String(r[ino] ?? '').trim() : '';
    out.push({ code, time: time.slice(0, 19), name: inm >= 0 ? String(r[inm] ?? '').trim() : '', ...(note ? { note } : {}) });
  }
  return out;
}

/** «2026», «12», «23» -> 2026-12-23, or null when there is no such day */
function isoDay(y: string, m: string, d: string): string | null {
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; const at = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * The day a scan file's name says: QRbot stamps it (QRbot_202612231643455.csv: year, month, day, then the time), people write it
 * («شيت سكان 24-12-2026.xlsx»). Null when the name says none.
 */
export function fileDay(name: string): string | null {
  const t = toLatinDigits(name); let m: RegExpExecArray | null;
  if ((m = /(?<!\d)(20\d\d)([-_.])(\d{1,2})\2(\d{1,2})(?!\d)/.exec(t))) return isoDay(m[1], m[3], m[4]);
  if ((m = /(?<!\d)(\d{1,2})([-_.])(\d{1,2})\2(20\d\d)(?!\d)/.exec(t))) return isoDay(m[4], m[3], m[1]);
  if ((m = /(?<!\d)(20\d\d)(\d\d)(\d\d)(?:[-_ ]?\d{4,9})?(?!\d)/.exec(t))) return isoDay(m[1], m[2], m[3]);
  return null;
}

/** What the typed scan sheet says above its table: the day it is for («التاريخ: 24-12-2026») and how many orders it should have. */
export function scanTitle(rows: unknown[][]): { day: string | null; orders: number | null } {
  let day: string | null = null; let orders: number | null = null;
  for (const r of rows.slice(0, 10)) for (const c of r ?? []) {
    const t = toLatinDigits(String(c ?? ''));
    const m = /(?:ال)?تاريخ\s*[::]\s*(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}))/.exec(t);
    if (m && !day) day = m[1] ? isoDay(m[1], m[2], m[3]) : isoDay(m[6], m[5], m[4]);
    const n = /عدد\s*ال[أا]وردرات\s*:\s*(\d+)/.exec(t); if (n && orders === null) orders = Number(n[1]);
  }
  return { day, orders };
}

export interface ScanMatch {
  scans: number; matched: string[]; duplicates: string[]; already: { ref: string; by?: string | null }[]; unknown: string[]; unmapped: string[];
}
export function matchScans(scans: ScanRow[], orders: Order[]): ScanMatch {
  const idx = new Map<string, Order>();
  for (const o of orders) { if (o.status === 'cancelled') continue; idx.set(o.ref.toLowerCase(), o); if (o.waybill) idx.set(o.waybill.replace(/\s/g, '').toLowerCase(), o); }
  const seen = new Set<string>(); const res: ScanMatch = { scans: scans.length, matched: [], duplicates: [], already: [], unknown: [], unmapped: [] };
  for (const s of scans) {
    const k = s.code.toLowerCase();
    if (seen.has(k)) { res.duplicates.push(s.code); continue; }
    seen.add(k);
    const o = idx.get(k);
    if (!o) { res.unknown.push(s.code); continue; }
    if (o.status === 'shipped') { res.already.push({ ref: o.ref, by: o.shippedBy }); continue; }
    if (o.unmapped.length) { res.unmapped.push(o.ref); continue; }
    if (!res.matched.includes(o.ref)) res.matched.push(o.ref);
  }
  return res;
}
