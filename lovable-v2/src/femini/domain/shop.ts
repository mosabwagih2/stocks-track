import type { Doc, Snapshot } from './types';
import { addDays } from './dates';
import { supplyPrice } from './price';
import type { DeliveryLine, DeliveryNote } from './delivery';

/**
 * The answer to a shop supply, as the warehouse answers a factory delivery: all of it arrived, part of it / something else
 * («وصل مع تعديل»: `lines` is what actually arrived), or none. The document keeps what was sent; the stock follows what
 * arrived. The difference is moved under «<no> (استلام)» on the supply's own day (missing: back to READY, extra: out of it);
 * none arrived undoes the whole supply («<no> (عكس)»). Kept in hdr.recv; the server checks it (Rules::checkShopDelivery).
 */
export interface ShopReceipt { kind: 'full' | 'partial' | 'none'; at: string; by: string; lines: DeliveryLine[]; note: string }
export const shopReceipt = (doc: Doc) => (doc.hdr.recv && typeof doc.hdr.recv === 'object' ? doc.hdr.recv as ShopReceipt : null);
export const shopNotes = (doc: Doc) => (Array.isArray(doc.hdr.notes) ? doc.hdr.notes as DeliveryNote[] : []);
const FIX = ' (استلام)';
export const shopFixDoc = (no: string) => no + FIX;
/** the supply a move belongs to: its own document, or the difference found when it arrived */
const supplyOf = (doc: string) => (doc.endsWith(FIX) ? doc.slice(0, -FIX.length) : doc);
/** what went to the shop: what arrived once that is known, else what was sent */
export const suppliedLines = (doc: Doc): { sku: string; qty: number }[] => { const r = shopReceipt(doc); return r ? r.lines.map((l) => ({ sku: l.sku, qty: l.q })) : doc.lines; };
export type SupplyState = 'wait' | 'full' | 'partial' | 'none' | 'reversed';
export const supplyState = (doc: Doc): SupplyState => { const r = shopReceipt(doc); return r?.kind === 'none' ? 'none' : doc.status === 'reversed' ? 'reversed' : r?.kind ?? (doc.hdr.delivered ? 'full' : 'wait'); };
export const SUPPLY_AR: Record<SupplyState, string> = { wait: 'مستني التسليم', full: 'اتسلم للمحل', partial: 'اتسلم مع تعديل', none: 'ما وصلش', reversed: 'معكوسة' };
export const SUPPLY_TONE: Record<SupplyState, 'warn' | 'good' | 'info' | 'crit' | 'neutral'> = { wait: 'warn', full: 'good', partial: 'info', none: 'crit', reversed: 'neutral' };

/**
 * Money and pieces of things that left the stock in a period, valued at the سعر التوريد recorded NOW for each model (there is
 * no cost history). A model with no cost counts its pieces, not its value (`noCost` says how many such pieces). Pure.
 */
type S = Pick<Snapshot, 'skus' | 'archivedSkus' | 'costs'>;
export function costOf(s: S) {
  const model = new Map([...s.skus, ...(s.archivedSkus ?? [])].map((k) => [k.id, k.model]));
  return (sku: string) => supplyPrice(s.costs?.[model.get(sku) ?? '']);
}
export interface Valued { pieces: number; value: number; noCost: number }
const zero = (): Valued => ({ pieces: 0, value: 0, noCost: 0 });
const addTo = (v: Valued, q: number, c: number) => { v.pieces += q; v.value += q * c; if (!c) v.noCost += q; };

/**
 * Lost pieces decided in the period (by the move's date): settled (paid for, LOST → EXT_COMP, counted in money at cost)
 * and lost for good (LOST → EXT_OFF).
 */
export function lostSettlement(s: S & Pick<Snapshot, 'moves'>, from: string, to: string): { comp: Valued; off: Valued } {
  const cost = costOf(s); const comp = zero(), off = zero();
  for (const m of s.moves) {
    if (m.from !== 'LOST' || m.date < from || m.date > to) continue;
    if (m.to === 'EXT_COMP') addTo(comp, m.qty, cost(m.sku)); else if (m.to === 'EXT_OFF') addTo(off, m.qty, cost(m.sku));
  }
  return { comp, off };
}

/** One shop supply (SHP) or shop return (SRT) document, valued at cost. */
export interface ShopDoc { doc: Doc; kind: 'out' | 'back'; shop: string; pieces: number; value: number; noCost: number; /** for a return: pieces per state it came back in */ states: Record<string, number> }
export interface ShopDay { day: string; out: number; back: number; outValue: number; backValue: number }

/**
 * «توريد المحل»: what went to the shop (SHP, READY → EXT_SHOP) and what came back (SRT, EXT_SHOP → READY / DIRTY /
 * SCRAP), from the ledger. Reversed documents are left out. `atShop` is what is at the shop now (all time, out − back).
 */
export function shopFlow(s: S & Pick<Snapshot, 'moves' | 'docs'>, from: string, to: string) {
  const cost = costOf(s);
  const byDoc = new Map<string, ShopDoc>();
  const atShop = zero(); const shops: Record<string, { out: number; back: number; outValue: number; backValue: number }> = {};
  const docMap = new Map(s.docs.map((x) => [x.no, x]));
  for (const m of s.moves) {
    const no = supplyOf(m.doc); const fix = no !== m.doc;   // a difference found on arrival changes what went out; it is not a return
    const out = fix || (m.from === 'READY' && m.to === 'EXT_SHOP'); const back = !fix && m.from === 'EXT_SHOP';
    if (!out && !back) continue;
    const doc = docMap.get(no); if (!doc || doc.status === 'reversed') continue;
    const q = fix && m.from === 'EXT_SHOP' ? -m.qty : m.qty; const c = cost(m.sku); const shop = String(doc.hdr.shop ?? '') || 'بدون اسم';
    const sh = (shops[shop] ??= { out: 0, back: 0, outValue: 0, backValue: 0 });
    if (out) { sh.out += q; sh.outValue += q * c; addTo(atShop, q, c); } else { sh.back += m.qty; sh.backValue += m.qty * c; atShop.pieces -= m.qty; atShop.value -= m.qty * c; }
    if (doc.date < from || doc.date > to) continue;   // a document counts on its own date, as its card and the graph show it
    const e = byDoc.get(doc.no) ?? { doc, kind: out ? 'out' : 'back', shop, pieces: 0, value: 0, noCost: 0, states: {} };
    e.pieces += q; e.value += q * c; if (!c) e.noCost += q;
    if (back) e.states[m.to] = (e.states[m.to] ?? 0) + m.qty;
    byDoc.set(doc.no, e);
  }
  const docs = [...byDoc.values()].sort((a, b) => b.doc.date.localeCompare(a.doc.date) || b.doc.no.localeCompare(a.doc.no));
  const days: ShopDay[] = [];
  for (let k = from; k <= to; k = addDays(k, 1)) days.push({ day: k, out: 0, back: 0, outValue: 0, backValue: 0 });
  const at = new Map(days.map((x) => [x.day, x]));
  for (const x of docs) { const r = at.get(x.doc.date); if (!r) continue; if (x.kind === 'out') { r.out += x.pieces; r.outValue += x.value; } else { r.back += x.pieces; r.backValue += x.value; } }
  const sum = (k: 'out' | 'back') => docs.filter((x) => x.kind === k).reduce((a, x) => ({ n: a.n + 1, pieces: a.pieces + x.pieces, value: a.value + x.value, noCost: a.noCost + x.noCost }), { n: 0, pieces: 0, value: 0, noCost: 0 });
  return { docs, days, out: sum('out'), back: sum('back'), atShop, shops };
}

/**
 * What the shop took, item by item, in the dates (the same documents as shopFlow: by the document's date, reversed
 * ones left out): pieces out and back per variant, and the state the returns came back in.
 */
export function shopMix(s: Pick<Snapshot, 'moves' | 'docs'>, from: string, to: string) {
  const docMap = new Map(s.docs.map((x) => [x.no, x]));
  const bySku = new Map<string, { out: number; back: number }>(); const backTo: Record<string, number> = {};
  for (const m of s.moves) {
    const no = supplyOf(m.doc); const fix = no !== m.doc;
    const out = fix || (m.from === 'READY' && m.to === 'EXT_SHOP'); const back = !fix && m.from === 'EXT_SHOP';
    if (!out && !back) continue;
    const doc = docMap.get(no); if (!doc || doc.status === 'reversed' || doc.date < from || doc.date > to) continue;
    const e = bySku.get(m.sku) ?? { out: 0, back: 0 };
    if (out) e.out += fix && m.from === 'EXT_SHOP' ? -m.qty : m.qty; else { e.back += m.qty; backTo[m.to] = (backTo[m.to] ?? 0) + m.qty; }
    bySku.set(m.sku, e);
  }
  return { bySku, backTo };
}

/** One supply to the shop as demand: what a «توريد المحل» document (SHP, READY → EXT_SHOP) took of one item, on the document's date. */
export interface StorePiece { date: string; sku: string; qty: number; doc: string }
/**
 * Everything that went out to the shop, as a sales channel beside Vendoor, Amazon and noon: one row per item per supply
 * document (reversed documents left out), as it arrived. What came back from the shop is not taken off, as a Vendoor return is not
 * taken off its pickups. Pure.
 */
export function storePieces(s: Pick<Snapshot, 'moves' | 'docs'>): StorePiece[] {
  const docMap = new Map(s.docs.map((x) => [x.no, x])); const out = new Map<string, StorePiece>();
  for (const m of s.moves) {
    const no = supplyOf(m.doc); const fix = no !== m.doc;
    if (!fix && (m.from !== 'READY' || m.to !== 'EXT_SHOP')) continue;
    const doc = docMap.get(no); if (!doc || doc.status === 'reversed') continue;
    const k = `${no}|${m.sku}`; const row = out.get(k) ?? { date: doc.date, sku: m.sku, qty: 0, doc: no };
    row.qty += fix && m.from === 'EXT_SHOP' ? -m.qty : m.qty; out.set(k, row);
  }
  return [...out.values()].filter((x) => x.qty > 0);
}

/** The shop's pull over the last `days` days up to `today`: pieces per item, and the days counted (from its first supply in the window to today). */
export function storeDemand(pieces: StorePiece[], today: string, days: number): { taken: Record<string, number>; span: number } {
  const from = addDays(today, -(days - 1)); const taken: Record<string, number> = {}; let first = '';
  for (const p of pieces) { if (p.date < from || p.date > today) continue; taken[p.sku] = (taken[p.sku] ?? 0) + p.qty; if (!first || p.date < first) first = p.date; }
  const span = first ? Math.max(1, Math.round((Date.parse(today) - Date.parse(first)) / 864e5) + 1) : 1;
  return { taken, span };
}

/** Supplies (documents) and pieces that went to the shop on each day from `from`, `days` days: for the channel charts. */
export function storeDaily(pieces: StorePiece[], from: string, days: number): { day: string; req: number; pcs: number }[] {
  const rows = new Map<string, { day: string; req: number; pcs: number; docs: Set<string> }>();
  for (let i = 0; i < days; i++) { const day = addDays(from, i); rows.set(day, { day, req: 0, pcs: 0, docs: new Set() }); }
  for (const p of pieces) { const r = rows.get(p.date); if (!r) continue; r.pcs += p.qty; r.docs.add(p.doc); }
  return [...rows.values()].map((r) => ({ day: r.day, req: r.docs.size, pcs: r.pcs }));
}
