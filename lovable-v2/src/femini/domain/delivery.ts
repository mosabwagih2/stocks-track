/**
 * Factory deliveries (توريدات المصنع). The factory writes what it sent; the warehouse cannot add one of its own, it only
 * answers one: received all of it, part of it (the pieces counted), or none. Only a received one moves stock (an RCV
 * document, «استلام <id>»). Both sides write notes under each delivery, and its colour says where it stands.
 */
/** «draft»: being written by the factory, not sent yet (no number, the warehouse does not see it as waiting, nothing counts) */
export type DeliveryStatus = 'sent' | 'full' | 'partial' | 'none' | 'draft';
export interface DeliveryLine { sku: string; q: number }
export interface DeliveryNote { at: string; by: string; text: string }
export interface FactoryDelivery {
  id: string; day: string; at: string; by: string; lines: DeliveryLine[]; note: string; status: DeliveryStatus;
  /** its number (#001, #002 …), given when it is written; deliveries written before numbers have none */
  no?: number;
  /** the warehouse's answer: who, when, what came (none: nothing), and the receipt it made */
  recv?: { at: string; by: string; lines: DeliveryLine[]; doc: string | null };
  notes: DeliveryNote[];
  /** the warehouse's objection to what it had received, until the factory answers it */
  fix?: DeliveryFix;
  /** the objections the factory agreed to, oldest first: `recv` always holds what stands now */
  fixes?: DeliveryFixed[];
}

/**
 * The objection (الاعتراض): after a delivery was received, the warehouse finds a mistake (a wrong model) and writes what really
 * came, with the reason. No stock moves until somebody else, at the factory («fdsend»), agrees; then only the difference moves,
 * under «<receipt> (تعديل)» on the receipt's own day, so the day's receipts and the production orders read right. A piece that
 * is no longer in READY cannot be taken out: an item may go down to zero, never below. Rules.php checkDeliveryFix.
 */
export interface DeliveryFix { at: string; by: string; lines: DeliveryLine[]; note: string; state: 'pending' | 'rejected'; reply?: DeliveryNote }
export interface DeliveryFixed { at: string; by: string; note: string; was: DeliveryLine[]; lines: DeliveryLine[]; ok: { at: string; by: string } }

const FIX = ' (تعديل)';
export const fixDoc = (receipt: string) => receipt + FIX;
export const isFixDoc = (doc: string) => doc.endsWith(FIX);

/** What the warehouse says really came, against what stands as received now. Pure. */
export function fixedLines(x: Pick<FactoryDelivery, 'status' | 'recv'>, got: Record<string, number>): { lines: DeliveryLine[] } | { err: string } {
  if ((x.status !== 'full' && x.status !== 'partial') || !x.recv?.doc) return { err: 'الاعتراض بيبقى على توريد المخزن استلمه.' };
  const lines: DeliveryLine[] = [];
  for (const [sku, v] of Object.entries(got)) {
    const q = Number(v); if (!q) continue;
    if (!Number.isInteger(q) || q < 0) return { err: 'العدد لازم يبقى قطع صحيحة.' };
    lines.push({ sku, q });
  }
  if (!lines.length) return { err: 'لازم يفضل صنف واحد على الأقل. لو التوريد كله ما وصلش، اعكس الاستلام من العمليات.' };
  if (!deliveryDiff(x.recv.lines, lines).length) return { err: 'اللي كتبته زي اللي متسجل بالظبط؛ مفيش تعديل.' };
  return { lines };
}

/** The items an objection would take below zero: `have` is ready now, `min` the least that can stand as received. */
export function fixShort(was: DeliveryLine[], now: DeliveryLine[], ready: (sku: string) => number): { sku: string; have: number; need: number; min: number }[] {
  return deliveryDiff(was, now).filter((f) => f.got < f.sent && ready(f.sku) - (f.sent - f.got) < 0)
    .map((f) => ({ sku: f.sku, have: ready(f.sku), need: f.sent - f.got, min: f.sent - Math.max(0, ready(f.sku)) }));
}

export const DELIVERY_AR: Record<DeliveryStatus, string> = { sent: 'مستني الاستلام', full: 'اتستلم كله', partial: 'اتستلم مع تعديل', none: 'ما اتستلمش', draft: 'مسودة' };
export const DELIVERY_TONE: Record<DeliveryStatus, 'info' | 'good' | 'warn' | 'crit'> = { sent: 'info', full: 'good', partial: 'warn', none: 'crit', draft: 'info' };

export const pcs = (ls: DeliveryLine[]) => ls.reduce((a, l) => a + l.q, 0);

/**
 * What the warehouse received. «full» is exactly what was sent; «none» is nothing; «partial» («استلمت مع تعديل») is what
 * actually came, written like a delivery: any item, any count — fewer, more, another colour or model. Whole pieces only.
 * If it matches what was sent it is «full» after all. Pure.
 */
export function receivedLines(d: Pick<FactoryDelivery, 'lines'>, kind: 'full' | 'partial' | 'none', got?: Record<string, number>): { lines: DeliveryLine[]; status: DeliveryStatus } | { err: string } {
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
export function deliveryNumbers(every: FactoryDelivery[]): Map<string, number> {
  const all = every.filter((d) => d.status !== 'draft');   // a draft has no number until it is sent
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
export function deliveryPieceRows(list: FactoryDelivery[]): { sku: string; v: { sent: number; got: number; diff: number }; ids: { sent: string[]; got: string[]; diff: string[] } }[] {
  type Row = { v: { sent: number; got: number; diff: number }; ids: { sent: string[]; got: string[]; diff: string[] } };
  const m = new Map<string, Row>();
  const at = (sku: string) => m.get(sku) ?? m.set(sku, { v: { sent: 0, got: 0, diff: 0 }, ids: { sent: [], got: [], diff: [] } }).get(sku)!;
  const tag = (r: Row, k: keyof Row['ids'], id: string) => { if (!r.ids[k].includes(id)) r.ids[k].push(id); };
  for (const x of list) {
    for (const l of x.lines) { const r = at(l.sku); r.v.sent += l.q; tag(r, 'sent', x.id); }
    if (x.status === 'sent') continue;
    for (const l of x.recv?.lines ?? []) { const r = at(l.sku); r.v.got += l.q; tag(r, 'got', x.id); }
    for (const f of deliveryDiff(x.lines, x.recv?.lines ?? [])) { const r = at(f.sku); r.v.diff += f.got - f.sent; tag(r, 'diff', x.id); }
  }
  return [...m].map(([sku, r]) => ({ sku, ...r }));
}
