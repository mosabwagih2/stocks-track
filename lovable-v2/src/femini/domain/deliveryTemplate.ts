import type { Sku } from '@/femini/domain/types';
import { colorCmp } from '@/femini/domain/constants';
import { skuCode } from '@/femini/domain/orders';
import { lineOf, type Line } from '@/femini/domain/lines';
import { toLatinDigits } from '@/femini/digits';

/**
 * The factory's Excel way of sending a delivery: a template with a row for every variant of the chosen model lines (برا،
 * بانتي، …) and an empty quantity column; filled in and uploaded, it becomes the delivery's lines (rows left empty are
 * skipped). The «كود الصنف» column ties each row to the catalog. Pure.
 */
export const TEMPLATE_HEAD = ['كود الصنف', 'الموديل', 'اللون', 'المقاس', 'الكمية'] as const;

export function templateRows(skus: Sku[], lines: Line[], sizes: string[]): string[][] {
  const at = (s: string) => { const i = sizes.indexOf(s); return i < 0 ? 999 : i; };
  return skus.filter((k) => lines.includes(lineOf(k.model)))
    .sort((a, b) => a.model.localeCompare(b.model, 'en', { numeric: true }) || colorCmp(a.color, b.color) || a.color.localeCompare(b.color, 'ar') || at(a.size) - at(b.size) || a.size.localeCompare(b.size))
    .map((k) => [skuCode(k), k.model, k.color, k.size]);
}

/** the two columns a template downloaded in English has under their English names */
const HEAD_EN: Record<string, string> = { 'item code': TEMPLATE_HEAD[0], quantity: TEMPLATE_HEAD[4] };

export interface TemplateRead { lines: { sku: string; q: number }[]; unknown: string[]; bad: string[]; noHead: boolean }

/** Reads a filled template: the header row is found by its «كود الصنف» and «الكمية» columns, wherever it is. */
export function readTemplate(aoa: unknown[][], skus: Iterable<Sku>): TemplateRead {
  const known = new Map<string, string>(); for (const k of skus) { known.set(k.id, k.id); known.set(skuCode(k), k.id); }   // a template from before a model was renamed still reads
  const cell = (v: unknown) => { const t = toLatinDigits(String(v ?? '')).trim(); return HEAD_EN[t.toLowerCase()] ?? t; };
  const h = aoa.findIndex((r) => Array.isArray(r) && r.some((c) => cell(c) === TEMPLATE_HEAD[0]) && r.some((c) => cell(c) === TEMPLATE_HEAD[4]));
  if (h < 0) return { lines: [], unknown: [], bad: [], noHead: true };
  const ci = aoa[h].findIndex((c) => cell(c) === TEMPLATE_HEAD[0]); const qi = aoa[h].findIndex((c) => cell(c) === TEMPLATE_HEAD[4]);
  const sum = new Map<string, number>(); const unknown: string[] = []; const bad: string[] = [];
  for (const r of aoa.slice(h + 1)) {
    if (!Array.isArray(r)) continue;
    const code = cell(r[ci]); const raw = cell(r[qi]).replace(/,/g, '');
    if (!raw || raw === '0') continue;
    const q = Number(raw);
    if (!code) { bad.push(`سطر من غير كود: ${raw}`); continue; }
    if (!Number.isInteger(q) || q < 0) { bad.push(`${code}: «${raw}»`); continue; }
    const sku = known.get(code); if (!sku) { unknown.push(code); continue; }
    sum.set(sku, (sum.get(sku) ?? 0) + q);
  }
  return { lines: [...sum].map(([sku, q]) => ({ sku, q })), unknown, bad, noHead: false };
}
