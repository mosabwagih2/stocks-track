/**
 * Factory deliveries (توريدات المصنع). The factory writes what it sent; the warehouse cannot add one of its own, it only
 * answers one: received all of it, part of it (the pieces counted), or none. Only a received one moves stock (an RCV
 * document, «استلام <id>»). Both sides write notes under each delivery, and its colour says where it stands.
 */
export type DeliveryStatus = 'sent' | 'full' | 'partial' | 'none';
export interface DeliveryLine { sku: string; q: number }
export interface DeliveryNote { at: string; by: string; text: string }
export interface FactoryDelivery {
  id: string; day: string; at: string; by: string; lines: DeliveryLine[]; note: string; status: DeliveryStatus;
  /** its number (#001, #002 …), given when it is written; deliveries written before numbers have none */
  no?: number;
  /** the warehouse's answer: who, when, what came (none: nothing), and the receipt it made */
  recv?: { at: string; by: string; lines: DeliveryLine[]; doc: string | null };
  notes: DeliveryNote[];
}

export const DELIVERY_AR: Record<DeliveryStatus, string> = { sent: 'مستني الاستلام', full: 'اتستلم كله', partial: 'اتستلم مع تعديل', none: 'ما اتستلمش' };
export const DELIVERY_TONE: Record<DeliveryStatus, 'info' | 'good' | 'warn' | 'crit'> = { sent: 'info', full: 'good', partial: 'warn', none: 'crit' };

export const pcs = (ls: DeliveryLine[]) => ls.reduce((a, l) => a + l.q, 0);

/**
 * What the warehouse received, checked against what was sent: whole pieces, no item that was not sent, never more than
 * sent. «full» is exactly what was sent; anything less (but something) is «partial». Pure.
 */
export function receivedLines(d: FactoryDelivery, kind: 'full' | 'partial' | 'none', got?: Record<string, number>): { lines: DeliveryLine[]; status: DeliveryStatus } | { err: string } {
  if (kind === 'none') return { lines: [], status: 'none' };
  if (kind === 'full') return { lines: d.lines.map((l) => ({ ...l })), status: 'full' };
  const sent = new Map(d.lines.map((l) => [l.sku, l.q]));
  const lines: DeliveryLine[] = [];
  for (const [sku, v] of Object.entries(got ?? {})) {
    const q = Number(v); if (!q) continue;
    if (!sent.has(sku)) return { err: 'في صنف مش في التوريد.' };
    if (!Number.isInteger(q) || q < 0) return { err: 'العدد لازم يبقى قطع صحيحة.' };
    if (q > sent.get(sku)!) return { err: 'اللي اتستلم أكتر من اللي المصنع كاتبه في صنف. لو جه زيادة اكتبها في ملاحظة.' };
    lines.push({ sku, q });
  }
  if (!lines.length) return { err: 'اكتب عدد اللي اتستلم، أو اختار «ما اتستلمش».' };
  const status: DeliveryStatus = pcs(lines) === pcs(d.lines) ? 'full' : 'partial';
  return { lines, status };
}

/** Every delivery's number: its own, or for those written before numbers, their place by the time they were written. */
export function deliveryNumbers(all: FactoryDelivery[]): Map<string, number> {
  const old = all.filter((d) => !d.no).sort((a, b) => a.at.localeCompare(b.at));
  return new Map([...old.map((d, i) => [d.id, i + 1] as const), ...all.filter((d) => d.no).map((d) => [d.id, d.no!] as const)]);
}
/** the number of the next delivery: after every number in use (and after the old ones without one) */
export const nextDeliveryNo = (all: FactoryDelivery[]) => Math.max(0, ...deliveryNumbers(all).values()) + 1;
export const deliveryLabel = (n: number | undefined) => (n ? `#${String(n).padStart(3, '0')}` : '');
