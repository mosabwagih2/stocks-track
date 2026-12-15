import type { ReturnExtra, ReturnMark } from '@/femini/domain/ops';

interface TicketOrder { ref: string; waybill?: string; gov?: string; lines: string[]; shippedBy?: string | null; shippedAt?: string | null }

/**
 * The ticket of one order of a customer return that came back with a problem: what each problem piece is (the variant, and
 * what it came back as), the order's waybill / place / pieces / shipping, who counted it and when, and where the return is.
 * `problem: false` when every piece came back sound (no ticket then). Pure.
 */
export function returnTicket(o: TicketOrder, m: Record<string, ReturnMark> = {}, ex: ReturnExtra[] = [], name: (sku: string) => string, at: { by: string; when?: string; link?: string; note?: string }) {
  const cnt: Record<string, number> = {}; for (const s of o.lines) cnt[s] = (cnt[s] ?? 0) + 1;
  const rows: string[] = []; const sum = { swap: 0, d: 0, x: 0, l: 0, extra: 0 };
  for (const sku of Object.keys(cnt)) {
    const k = m[sku] ?? {};
    if (k.as && k.as !== sku) { rows.push(`• رجع مختلف (${cnt[sku]}): ${name(sku)} ← رجع ${name(k.as)}`); sum.swap += cnt[sku]; }
    else if (k.l) { rows.push(`• مفقود ${k.l}: ${name(sku)}`); sum.l += k.l; }
    if (k.d) { rows.push(`• نضافة ${k.d}: ${name(k.as && k.as !== sku ? k.as : sku)}`); sum.d += k.d; }
    if (k.x) { rows.push(`• هالك ${k.x}: ${name(k.as && k.as !== sku ? k.as : sku)}`); sum.x += k.x; }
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
    'المشاكل:', ...rows,
    at.note?.trim() && `ملاحظة: ${at.note.trim()}`,
    at.link && `المرتجع: ${at.link}`,
  ].filter(Boolean).join('\n');
  return { problem: rows.length > 0, title: `مرتجع ${o.ref}${bits ? `: ${bits}` : ''}`, text };
}
