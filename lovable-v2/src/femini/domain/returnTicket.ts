import { markOf, type ReturnExtra, type ReturnMark } from '@/femini/domain/ops';

interface TicketOrder { ref: string; waybill?: string; gov?: string; lines: string[]; shippedBy?: string | null; shippedAt?: string | null }

/**
 * The ticket of one order of a customer return that came back with a problem: what each problem piece is (the variant, and
 * what it came back as), the order's waybill / place / pieces / shipping, who counted it and when, and where the return is.
 * `problem: false` when every piece came back sound (no ticket then). Pieces the customer kept (a partial delivery) are not a
 * problem: they are only named, so nobody looks for them. Pure.
 */
export function returnTicket(o: TicketOrder, m: Record<string, ReturnMark> = {}, ex: ReturnExtra[] = [], name: (sku: string) => string, at: { by: string; when?: string; link?: string; note?: string }) {
  const cnt: Record<string, number> = {}; for (const s of o.lines) cnt[s] = (cnt[s] ?? 0) + 1;
  const rows: string[] = []; const kept: string[] = []; const sum = { swap: 0, d: 0, x: 0, l: 0, extra: 0 };
  for (const sku of Object.keys(cnt)) {
    const k = markOf(sku, cnt[sku], m[sku]); const came = cnt[sku] - k.p;
    if (k.p) kept.push(`• تسليم جزئي ${k.p} (مع العميل، مش مفقود): ${name(sku)}`);
    if (k.as && came) { rows.push(`• رجع مختلف (${came}): ${name(sku)} ← رجع ${name(k.as)}`); sum.swap += came; }
    else if (k.l) { rows.push(`• مفقود ${k.l}: ${name(sku)}`); sum.l += k.l; }
    if (k.d) { rows.push(`• نضافة ${k.d}: ${name(k.as || sku)}`); sum.d += k.d; }
    if (k.x) { rows.push(`• هالك ${k.x}: ${name(k.as || sku)}`); sum.x += k.x; }
  }
  for (const e of ex) {
    const of = [e.d && `${e.d} نضافة`, e.x && `${e.x} هالك`].filter(Boolean).join('، ');
    rows.push(`• قطعة زيادة ${e.n} (مش في الأوردر): ${name(e.sku)}${of ? ` (منها ${of})` : ''}`); sum.extra += e.n; sum.d += e.d ?? 0; sum.x += e.x ?? 0;
  }
  const bits = [sum.l && `مفقود ${sum.l}`, sum.swap && `رجع مختلف ${sum.swap}`, sum.extra && `قطع زيادة ${sum.extra}`, sum.x && `هالك ${sum.x}`, sum.d && `نضافة ${sum.d}`].filter(Boolean).join('، ');
  const order = [o.waybill && `بوليصة ${o.waybill}`, o.gov, `${o.lines.length} قطعة`, o.shippedAt && `اتشحن ${o.shippedAt.slice(0, 10)}${o.shippedBy ? ` مع ${o.shippedBy}` : ''}`].filter(Boolean).join(' · ');
  const text = [
    `أوردر ${o.ref} · ${order}`,
    `جرد المرتجع: ${at.by}${at.when ? ` · ${at.when.slice(0, 16).replace('T', ' ')}` : ''}`,
    'المشاكل:', ...rows, ...kept,
    at.note?.trim() && `ملاحظة: ${at.note.trim()}`,
    at.link && `المرتجع: ${at.link}`,
  ].filter(Boolean).join('\n');
  // what the ticket is about, by its worst problem: a piece that is not there, another one in its place, or a damaged one
  const type = sum.l ? 'lost' : sum.swap || sum.extra ? 'wrong' : 'damaged';
  return { problem: rows.length > 0, type, title: `مرتجع ${o.ref}${bits ? `: ${bits}` : ''}`, text };
}
