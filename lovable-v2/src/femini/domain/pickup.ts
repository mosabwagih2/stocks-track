import type { Sku } from './types';
import { freeTargets } from './freeSize';
import { refuseOtherSheet } from './sheetKind';

export interface ParsedOrder {
  ref: string; waybill: string; type: 'new' | 'exchange'; gov: string; total: number; lines: string[]; unmapped: unknown[];
}
const COLS = { ref: 'كود الاوردر العشوائي', wb: 'بوليصة الشحن', ty: 'حالة الاوردر الجزئية', gov: 'المحافظة', total: 'المبلغ توتال بالشحن للاوردر', items: 'المنتجات المطلوبة في الاوردر' };
// code ( name )-size-colour-qty. The size never has a hyphen, the colour may ("اوف-وايت"), so the size is the first part only.
// Spaces around the brackets and the dashes are optional: the sheet is not always written the same way.
const LINE_RE = /^(.*?)\s*\(\s*(.*?)\s*\)\s*-\s*([^-]*?)\s*-\s*(.*?)\s*-\s*(\d+)$/;
/** Items are separated by ", " (as always), a new line, an Arabic comma, or a bare comma right after a quantity ("…-2,…"). */
const ITEM_SPLIT = /(?<=-\s*\d+)\s*[,،]\s*|\s*\n\s*|,\s+|،\s*/;
/** A header cell, compared without spaces, tatweel, or the hamza forms of alef / taa marbuta / yaa that sheets mix up. */
const norm = (x: unknown) => String(x ?? '').replace(/[\s\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const toNum = (x: unknown) => Number(String(x ?? '').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[^\d.-]/g, '')) || 0;

/** Vendoor product code -> catalog variant. Vendoor writes the model as "BR2", "FC-BR2" or "Women A6"; the prefix is dropped
 * only when what is left is a model of the catalog, so nothing is ever guessed. */
const alnum = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The catalog model a pickup code stands for, or null. The code as written, without its prefix, upper-cased, or reduced to
 * letters and digits; and last the same code written with other dashes, spaces or case ("FC-PAN6-Bundle" for a model coded
 * "PAN6 Bundle"), but only when exactly ONE model fits: two that fit are never guessed between. A model may be coded with a
 * number alone ("1"), so a code that only leaves digits behind ("باندل 1", "1-2") is never reduced to it: it must be that number.
 * `old`: a renamed model's first code -> its present one. Vendoor may go on writing either, so both are read as the model. */
export function resolveModel(models: Iterable<string>, code: string, alias: Record<string, string> = {}, old: Record<string, string> = {}): string | null {
  const set = new Set([...models, ...Object.keys(old)]); const now = (m: string) => (Object.hasOwn(old, m) ? old[m] : m);
  const c = String(code).trim(); if (alias[c]) return now(alias[c]);
  const bare = c.replace(/^(FC-|Women\s+)/i, '');
  const left = alnum(bare); const key = /[A-Z]/.test(left) || left === bare.trim() ? left : '';
  const exact = [c, bare, bare.toUpperCase(), key].find((m) => set.has(m));
  if (exact) return now(exact);
  if (!key) return null;
  const hits = [...new Set([...set].filter((m) => alnum(m) === key).map(now))];
  return hits.length === 1 ? hits[0] : null;
}
/** the renamed models of a catalog: first code -> present code */
export const renamedOf = (skus: Iterable<Sku>): Record<string, string> => { const r: Record<string, string> = {}; for (const k of skus) if (k.was) r[k.was] = k.model; return r; };

export function itemMapper(skus: Sku[], alias: Record<string, string> = {}) {
  const models = new Set(skus.map((s) => s.model)); const old = renamedOf(skus);
  const idx = new Map(skus.map((s) => [`${s.model}|${s.color}|${s.size}`, s.id]));
  const seen = new Map<string, string | null>();   // a sheet repeats the same few codes thousands of times
  const toModel = (code: string): string | null => {
    const k = String(code); if (!seen.has(k)) seen.set(k, resolveModel(models, k, alias, old)); return seen.get(k) ?? null;
  };
  // Vendoor's own name for a colour of a model (Sku.vc); a colour the model has under that very name always comes first
  const has = new Set(skus.map((s) => `${s.model}|${s.color}`)); const theirs = new Map(skus.flatMap((s) => (s.vc ?? []).map((v) => [`${s.model}|${v}`, s.color] as const)));
  const free = freeTargets(skus);   // a free-size model + colour: every size is its one variant (the five-piece bundle)
  return (code: string, size: string, color: string) => {
    const model = toModel(code); if (!model) return { model, id: undefined };
    const said = String(color).trim(); const c = has.has(`${model}|${said}`) ? said : theirs.get(`${model}|${said}`) ?? said;
    return { model, id: free.get(`${model}|${c}`) ?? idx.get(`${model}|${c}|${String(size).trim()}`) };
  };
}

/** Vendoor pickup sheet -> orders. Item format: "FC-BR2 ( name )-L-احمر-2". Customer data is never read. */
export function parsePickupRows(rows: unknown[][], skus: Sku[], existing: Set<string>, alias: Record<string, string> = {}): { orders: ParsedOrder[]; duplicates: string[]; unknownModels: string[] } {
  refuseOtherSheet(rows, 'pickup');
  // the header row is the first of the first rows that has the order code and the items (a title row above it is skipped)
  const at = (h: string[], c: string) => h.indexOf(norm(c));
  const hr = rows.slice(0, 10).findIndex((r) => { const h = (r ?? []).map(norm); return at(h, COLS.ref) >= 0 && at(h, COLS.items) >= 0; });
  const head = (rows[Math.max(hr, 0)] ?? []).map(norm);
  const ix = { ref: at(head, COLS.ref), wb: at(head, COLS.wb), ty: at(head, COLS.ty), gov: at(head, COLS.gov), total: at(head, COLS.total), items: at(head, COLS.items) };
  if (hr < 0 || ix.ref < 0 || ix.items < 0) throw new Error('الأعمدة المطلوبة غير موجودة (كود الاوردر / المنتجات). يجب أن يكون الملف بتنسيق فيندور.');
  const map = itemMapper(skus, alias);
  const orders: ParsedOrder[] = []; const duplicates: string[] = []; const unknown = new Set<string>(); const seen = new Set(existing);
  for (const r of rows.slice(hr + 1)) {
    const ref = String(r[ix.ref] ?? '').trim();
    if (!ref) continue;
    if (seen.has(ref)) { duplicates.push(ref); continue; }
    seen.add(ref);
    const o: ParsedOrder = { ref, waybill: ix.wb < 0 ? '' : String(r[ix.wb] ?? '').trim(), type: ix.ty >= 0 && String(r[ix.ty] ?? '').includes('استبدال') ? 'exchange' : 'new', gov: ix.gov < 0 ? '' : String(r[ix.gov] ?? '').trim(), total: ix.total < 0 ? 0 : toNum(r[ix.total]), lines: [], unmapped: [] };
    for (const it of String(r[ix.items] ?? '').trim().split(ITEM_SPLIT)) {
      if (!it.trim()) continue;
      const m = LINE_RE.exec(it.trim());
      if (!m) { o.unmapped.push([it.trim()]); continue; }
      const [, code, , size, color, q] = m;
      const { model, id } = map(code, size, color);
      if (id) for (let i = 0; i < +q; i++) o.lines.push(id); else { o.unmapped.push([code, size.trim(), color.trim(), +q]); if (!model) unknown.add(code); }
    }
    orders.push(o);
  }
  return { orders, duplicates, unknownModels: [...unknown] };
}
