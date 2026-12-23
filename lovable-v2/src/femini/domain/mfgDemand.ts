/**
 * The day's production order by demand (every order made since #10, 24-12-2026; the ones before it keep the levels they were
 * made with). The amounts are the planner's own (`plan` in domain/planner.ts, the same as «التخطيط» with the same numbers):
 * what every channel takes a day (Vendoor, Amazon, noon, the shop) × the days, with the safety margin the forecast needs, less
 * what customers are expected to return, what is on the shelf and what the factory still owes on earlier open orders.
 * An item is asked for only when it runs out about when an order made today arrives. Nothing here uses the stock levels.
 * Pure: no React, no storage.
 */
import type { MfgLine, MfgOrder } from './mfg';
import { amountTerms, plan, type Base, type SaleChannel } from './planner';

/** what the person who makes the order sets */
export interface DemandSet {
  /** days from the order to the pieces being on the shelf */ lead: number;
  /** days the pieces should last once they are here */ target: number;
  /** the most pieces in one order (0 = no limit) */ cap: number;
}
/** kept on the order: what it was set to, and what came out */
export interface MfgDemand extends DemandSet {
  /** days it lasts after it arrives: `target`, or fewer when the limit cut it */ lasts: number;
  /** pieces wanted without the limit */ wanted: number;
  /** pieces a day each channel took when it was made */ rates: Partial<Record<SaleChannel, number>>;
}
export const CHANNEL_AR: Record<SaleChannel, string> = { vendoor: 'فيندور', amazon: 'أمازون', noon: 'نون', store: 'المحل' };
export const CAP_MAX = 100_000;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(n) || 0)));
export const cleanSet = (s: DemandSet): DemandSet => ({ lead: clamp(s.lead, 1, 30), target: clamp(s.target, 1, 30), cap: clamp(s.cap, 0, CAP_MAX) });

/** What the next order starts from: the last order by demand; before there is one, the planning days of the settings. The numbers
 * travel on the orders themselves, so every browser makes the same order and whoever may make an order may set them. */
export function nextSet(orders: Pick<MfgOrder, 'day' | 'dm'>[], days: { cover: number; target: number }): DemandSet {
  const last = orders.reduce<Pick<MfgOrder, 'day' | 'dm'> | null>((a, o) => (o.dm && (!a || o.day > a.day) ? o : a), null);
  return cleanSet(last?.dm ?? { lead: days.cover, target: days.target, cap: 0 });
}

export interface DemandOrder { lines: MfgLine[]; dm: MfgDemand; /** items below zero: they have to be counted first, so they are not in the order */ check: string[] }

/** What to make today: the items that run out before the order comes first, then the biggest amounts. */
export function demandOrder(b: Base, set: DemandSet): DemandOrder {
  const s = cleanSet(set); const p = plan(b, { ...s, growth: 0 }); const lines: MfgLine[] = [];
  for (const r of p.rows) {
    if (r.qty <= 0) continue;
    const t = amountTerms(b, r.sku, s.lead, p.lasts);
    // whole pieces that add up exactly: need − back − ready + open − owed = the amount before the limit cut it
    const back = Math.round(t.back); const full = Math.max(r.qty, Math.ceil(t.need - t.back - r.ready + r.open - r.owed - 1e-9));
    lines.push({ sku: r.sku, qty: r.qty, urgent: r.state === 'late', ready: r.ready, open: r.open, rate: Math.round(r.rate * 100) / 100, owed: r.owed, back, need: full + back + r.ready - r.open + r.owed });
  }
  lines.sort((a, c) => Number(!!c.urgent) - Number(!!a.urgent) || c.qty - a.qty || a.sku.localeCompare(c.sku, 'en', { numeric: true }));
  const rates = Object.fromEntries(b.channels.map((x) => [x.ch, Math.round(x.rate * 10) / 10])) as MfgDemand['rates'];
  return { lines, dm: { ...s, lasts: p.lasts, wanted: p.wanted, rates }, check: p.rows.filter((r) => r.state === 'check').map((r) => r.sku) };
}

/** The sum behind one line, from what the line kept. Lines of Arabic text, for a hover. */
export function demandExplain(l: MfgLine, dm: MfgDemand): string[] {
  const days = dm.lead + dm.lasts; const back = l.back ?? 0; const need = l.need ?? l.qty; const full = need - back - l.ready + l.open - l.owed; const plain = Math.round(l.rate * days);
  return [
    l.rate <= 0 ? 'مفيش سحب عليه في آخر 4 أسابيع، بس عليه أوردرات مفتوحة أكتر من الموجود' : `بيتسحب ${String(l.rate)} في اليوم × ${days} يوم (${dm.lead} تصنيع + ${dm.lasts} بعد الاستلام) = ${plain}${need > plain ? `، ومعاهم ${need - plain} احتياطي لو الطلب زاد = ${need}` : ''}`,
    `ناقص الجاهز ${l.ready}${l.open ? `، بعد ما نشيل منه ${l.open} على أوردرات` : ''}${l.owed ? `، وناقص ${l.owed} لسه عند المصنع` : ''}${back ? `، وناقص ${back} مرتجع متوقع` : ''}`,
    `الكمية = ${need} − ${l.ready}${l.open ? ` + ${l.open}` : ''}${l.owed ? ` − ${l.owed}` : ''}${back ? ` − ${back}` : ''} = ${full}${full > l.qty ? ` ← اتقصت لـ ${l.qty} عشان أقصى قطع المصنع يصنعها` : ''}`,
    ...(l.rate <= 0 ? [] : [l.urgent ? 'مستعجل: هيخلص قبل ما المصنع يسلّم' : 'قرّب يخلص على ميعاد التسليم']),
  ];
}
