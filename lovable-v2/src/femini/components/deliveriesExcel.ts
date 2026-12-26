import { saveBook } from '@/femini/i18n';
import type { Derived } from '@/femini/hooks/data';
import { shownId } from '@/femini/domain/orders';
import { DELIVERY_AR, deliveryLabel, deliveryNumbers, type DeliveryStatus, type FactoryDelivery } from '@/femini/domain/delivery';
import { timeCairo } from '@/femini/domain/dates';

/** 2026-12-14 → 14-12-2026, plain text (no direction marks: they would stay inside the Excel cell) */
const day = (iso: string) => iso.split('-').reverse().join('-');

export interface DeliveryRow {
  id: string; no: string; day: string; time: string; by: string; status: DeliveryStatus; model: string; color: string; size: string; sku: string;
  sent: number; got: number | null; diff: number | null; recvBy: string; note: string;
}

/**
 * Every factory delivery as lines: one row an item, newest delivery first. What the warehouse received (and the difference)
 * only once it answered; an item that came without being sent shows sent 0. Pure.
 */
export function deliveryRows(d: Pick<Derived, 'skuMap'>, all: FactoryDelivery[]): DeliveryRow[] {
  const nos = deliveryNumbers(all);
  const out: DeliveryRow[] = [];
  for (const x of [...all].sort((a, b) => b.at.localeCompare(a.at))) {
    const got = new Map<string, number>(); for (const l of x.recv?.lines ?? []) got.set(l.sku, (got.get(l.sku) ?? 0) + l.q);
    const sent = new Map<string, number>(); for (const l of x.lines) sent.set(l.sku, (sent.get(l.sku) ?? 0) + l.q);
    const skus = [...sent.keys(), ...[...got.keys()].filter((s) => !sent.has(s))];
    for (const sku of skus) {
      const k = d.skuMap.get(sku); const s = sent.get(sku) ?? 0; const g = x.recv ? got.get(sku) ?? 0 : null;
      out.push({ id: x.id, no: deliveryLabel(nos.get(x.id)), day: day(x.day), time: timeCairo(x.at), by: x.by, status: x.status, model: k?.model ?? '', color: k?.color ?? '', size: k?.size ?? '', sku: shownId(d.skuMap, sku),
        sent: s, got: g, diff: g === null ? null : g - s, recvBy: x.recv?.by ?? '', note: x.note });
    }
  }
  return out;
}

const SHEETS: [DeliveryStatus | 'all', string][] = [['all', 'الكل'], ['sent', DELIVERY_AR.sent], ['full', DELIVERY_AR.full], ['partial', DELIVERY_AR.partial], ['none', DELIVERY_AR.none]];

/** The factory deliveries as an Excel workbook (right to left): five sheets, all of them and one for each state, always all five. */
export async function deliveriesExcel(d: Derived, all: FactoryDelivery[], at: string) {
  const X = await import('xlsx');
  const rows = deliveryRows(d, all);
  const head = ['رقم التوريد', 'اليوم', 'الساعة', 'بعته', 'الحالة', 'الموديل', 'اللون', 'المقاس', 'كود الصنف', 'المصنع بعت', 'المخزن استلم', 'الفرق', 'استلمه', 'ملاحظة التوريد'];
  const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
  for (const [key, name] of SHEETS) {
    const xs = key === 'all' ? rows : rows.filter((r) => r.status === key);
    const count = new Set(xs.map((r) => r.id)).size; const answered = xs.some((r) => r.got !== null);
    const sum = (f: (r: DeliveryRow) => number | null) => xs.reduce((a, r) => a + (f(r) ?? 0), 0);
    const body = xs.map((r) => [r.no, r.day, r.time, r.by, DELIVERY_AR[r.status], r.model, r.color, r.size, r.sku, r.sent, r.got, r.diff || null, r.recvBy, r.note]);
    const total = ['الإجمالي', `${count} توريد`, '', '', '', '', '', `${xs.length} سطر`, '', sum((r) => r.sent), answered ? sum((r) => r.got) : null, answered ? sum((r) => r.diff) : null, '', ''];
    const ws = X.utils.aoa_to_sheet([[`توريدات المصنع · ${name}`], [`اتعمل ${at}`], [], head, ...body, total]);
    ws['!cols'] = [10, 11, 8, 14, 16, 10, 12, 8, 22, 11, 12, 8, 14, 30].map((wch) => ({ wch }));
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: head.length - 1 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: head.length - 1 } }];
    ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 3, c: 0 }, e: { r: 3 + body.length, c: head.length - 1 } }) };
    X.utils.book_append_sheet(wb, ws, name);
  }
  saveBook(X, wb, `توريدات-المصنع-${at.slice(0, 10)}.xlsx`);
}
