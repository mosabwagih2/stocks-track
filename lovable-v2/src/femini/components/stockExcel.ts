import { saveBook } from '@/femini/i18n';
import { colorCmp, sortColors } from '@/femini/domain/constants';
import type { Derived } from '@/femini/hooks/data';
import type { Sku } from '@/femini/domain/types';
import { qty } from '@/femini/domain/ledger';
import { skuCode } from '@/femini/domain/orders';

/** S, M, L … 5XL in their natural order; anything else (FREE SIZE, numbers) after them, by name. */
const SIZE_RANK = ['XS', 'S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', 'XXXL', '4XL', '5XL', '6XL'];
export const sizeCmp = (a: string, b: string) => {
  const ra = SIZE_RANK.indexOf(a.toUpperCase()), rb = SIZE_RANK.indexOf(b.toUpperCase());
  return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb) || a.localeCompare(b, 'en', { numeric: true });
};

export interface StockRow { model: string; name: string; color: string; size: string; sku: string; ready: number; lost: number; open: number }

/** Every item and what is in the warehouse now (ready), lost, and wanted by open orders; archived items only while they still hold stock. */
export function stockRows(d: Derived): StockRow[] {
  const b = d.snap.balances;
  const row = (s: Sku): StockRow => ({ model: s.model, name: d.modelMap.get(s.model)?.name ?? '', color: s.color, size: s.size, sku: skuCode(s),
    ready: qty(b, s.id, 'READY'), lost: qty(b, s.id, 'LOST'), open: d.openAll[s.id] ?? 0 });
  const rows = [...d.snap.skus.map(row), ...d.snap.archivedSkus.map(row).filter((r) => r.ready || r.lost)];
  const rank = new Map(d.modelOrder.map((m, i) => [m, i]));
  return rows.sort((a, b) => (rank.get(a.model) ?? 1e9) - (rank.get(b.model) ?? 1e9) || a.model.localeCompare(b.model) || (colorCmp(a.color, b.color) || a.color.localeCompare(b.color, 'ar')) || sizeCmp(a.size, b.size));
}

/**
 * The stocktake as an Excel workbook (right to left): every item; models and colours with the sizes across; one line a model.
 * The «in stock» figure is the ready pieces in the warehouse, as on the stock page.
 */
export async function stockExcel(d: Derived, at: string) {
  const X = await import('xlsx');
  const rows = stockRows(d);
  const sub = `المخزون الفعلي في المخزن (جاهز) · ${at}`;
  const sum = (xs: StockRow[], f: (r: StockRow) => number) => xs.reduce((a, r) => a + f(r), 0);
  const sheet = (title: string, head: string[], body: (string | number | null)[][], total: (string | number | null)[], widths: number[]) => {
    const ws = X.utils.aoa_to_sheet([[title], [sub], [], head, ...body, total]);
    ws['!cols'] = widths.map((wch) => ({ wch }));
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: head.length - 1 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: head.length - 1 } }];
    ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 3, c: 0 }, e: { r: 3 + body.length, c: head.length - 1 } }) };
    return ws;
  };
  const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };

  // 1) item by item
  X.utils.book_append_sheet(wb, sheet('الجرد الفعلي · كل صنف',
    ['الموديل', 'اسم الموديل', 'اللون', 'المقاس', 'في المخزن', 'على أوردرات مفتوحة', 'مفقود', 'كود الصنف'],
    rows.map((r) => [r.model, r.name, r.color, r.size, r.ready, r.open || null, r.lost || null, r.sku]),
    ['الإجمالي', '', '', `${rows.length} صنف`, sum(rows, (r) => r.ready), sum(rows, (r) => r.open), sum(rows, (r) => r.lost), ''],
    [14, 18, 14, 10, 11, 16, 8, 26]), 'كل صنف');

  // 2) a line per model and colour, the sizes across
  const sizes = [...new Set(rows.map((r) => r.size))].sort(sizeCmp);
  const groups = new Map<string, StockRow[]>();
  for (const r of rows) { const k = `${r.model}\u0000${r.color}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const grid = [...groups.values()].map((g) => [g[0].model, g[0].name, g[0].color, ...sizes.map((z) => g.find((r) => r.size === z)?.ready ?? null), sum(g, (r) => r.ready)]);
  X.utils.book_append_sheet(wb, sheet('الجرد الفعلي · المقاسات جنب بعض', ['الموديل', 'اسم الموديل', 'اللون', ...sizes, 'الإجمالي'], grid,
    ['الإجمالي', '', '', ...sizes.map((z) => sum(rows.filter((r) => r.size === z), (r) => r.ready)), sum(rows, (r) => r.ready)],
    [14, 18, 14, ...sizes.map(() => 8), 11]), 'موديل ولون × مقاس');

  // 3) a line per model
  const models = [...new Set(rows.map((r) => r.model))].map((m) => rows.filter((r) => r.model === m));
  X.utils.book_append_sheet(wb, sheet('الجرد الفعلي · كل موديل', ['الموديل', 'اسم الموديل', 'الألوان', 'المقاسات', 'في المخزن', 'على أوردرات مفتوحة'],
    models.map((g) => [g[0].model, g[0].name, sortColors([...new Set(g.map((r) => r.color))]).join('، '), [...new Set(g.map((r) => r.size))].sort(sizeCmp).join(' · '), sum(g, (r) => r.ready), sum(g, (r) => r.open)]),
    ['الإجمالي', '', '', `${models.length} موديل`, sum(rows, (r) => r.ready), sum(rows, (r) => r.open)],
    [14, 18, 30, 30, 11, 16]), 'ملخص الموديلات');

  saveBook(X, wb, `جرد-المخزن-${at.slice(0, 10)}.xlsx`);
}
