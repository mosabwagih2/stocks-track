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
 * What the warehouse received. «full» is exactly what was sent; «none» is nothing; «partial» («استلمت مع تعديل») is what
 * actually came, written like a delivery: any item, any count — fewer, more, another colour or model. Whole pieces only.
 * If it matches what was sent it is «full» after all. Pure.
 */
export function receivedLines(d: FactoryDelivery, kind: 'full' | 'partial' | 'none', got?: Record<string, number>): { lines: DeliveryLine[]; status: DeliveryStatus } | { err: string } {
  if (kind === 'none') return { lines: [], status: 'none' };
  if (kind === 'full') return { lines: d.lines.map((l) => ({ ...l })), status: 'full' };
  const lines: DeliveryLine[] = [];
  for (const [sku, v] of Object.entries(got ?? {})) {
    const q = Number(v); if (!q) continue;
    if (!Number.isInteger(q) || q < 0) return { err: 'العدد لازم يبقى قطع صحيحة.' };
    lines.push({ sku, q });
  }
  if (!lines.length) return { err: 'اكتب اللي استلمته، أو اختار «ما استلمتش».' };
  return { lines, status: deliveryDiff(d.lines, lines).length ? 'partial' : 'full' };
}

/** What came against what was sent, per item: missing (came fewer, or none), extra (more, or not sent at all). */
export function deliveryDiff(sent: DeliveryLine[], got: DeliveryLine[]): { sku: string; sent: number; got: number }[] {
  const m = new Map<string, { sent: number; got: number }>();
  for (const l of sent) m.set(l.sku, { sent: (m.get(l.sku)?.sent ?? 0) + l.q, got: m.get(l.sku)?.got ?? 0 });
  for (const l of got) m.set(l.sku, { sent: m.get(l.sku)?.sent ?? 0, got: (m.get(l.sku)?.got ?? 0) + l.q });
  return [...m].filter(([, v]) => v.sent !== v.got).map(([sku, v]) => ({ sku, ...v }));
}

/** Every delivery's number: its own, or for those written before numbers, their place by the time they were written. */
export function deliveryNumbers(all: FactoryDelivery[]): Map<string, number> {
  const old = all.filter((d) => !d.no).sort((a, b) => a.at.localeCompare(b.at));
  return new Map([...old.map((d, i) => [d.id, i + 1] as const), ...all.filter((d) => d.no).map((d) => [d.id, d.no!] as const)]);
}
/** the number of the next delivery: after every number in use (and after the old ones without one) */
export const nextDeliveryNo = (all: FactoryDelivery[]) => Math.max(0, ...deliveryNumbers(all).values()) + 1;
export const deliveryLabel = (n: number | undefined) => (n ? `#${String(n).padStart(3, '0')}` : '');

/**
 * What a set of deliveries adds up to (the cards of the deliveries page): pieces sent, of them still waiting to be
 * received, received into the stock, and the difference on the answered ones (missing: came fewer or not at all; extra).
 */
export function deliveryStats(list: FactoryDelivery[]) {
  let sent = 0, waiting = 0, waitingN = 0, got = 0, answeredSent = 0, missing = 0, extra = 0, diffN = 0;
  for (const x of list) {
    sent += pcs(x.lines);
    if (x.status === 'sent') { waiting += pcs(x.lines); waitingN++; continue; }
    got += pcs(x.recv?.lines ?? []); answeredSent += pcs(x.lines);
    const diff = deliveryDiff(x.lines, x.recv?.lines ?? []);
    if (diff.length) diffN++;
    for (const f of diff) { if (f.got < f.sent) missing += f.sent - f.got; else extra += f.got - f.sent; }
  }
  return { n: list.length, sent, waiting, waitingN, got, answeredSent, missing, extra, diffN };
}

/** every item of a set of deliveries: sent, received (answered only) and the difference (got − sent, answered only) */
export function deliveryPieceRows(list: FactoryDelivery[]): { sku: string; v: { sent: number; got: number; diff: number } }[] {
  const m = new Map<string, { sent: number; got: number; diff: number }>();
  const at = (sku: string) => m.get(sku) ?? m.set(sku, { sent: 0, got: 0, diff: 0 }).get(sku)!;
  for (const x of list) {
    for (const l of x.lines) at(l.sku).sent += l.q;
    if (x.status === 'sent') continue;
    for (const l of x.recv?.lines ?? []) at(l.sku).got += l.q;
    for (const f of deliveryDiff(x.lines, x.recv?.lines ?? [])) at(f.sku).diff += f.got - f.sent;
  }
  return [...m].map(([sku, v]) => ({ sku, v }));
}
