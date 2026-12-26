import { isFixDoc } from './delivery';
import { balancesFromMoves, qty } from './ledger';
import { LOCS } from './constants';
import { allocate } from './orders';
import { cairoDay } from './dates';
import type { Snapshot, Loc } from './types';
import { supplyPrice } from './price';

export function backupDue(last: string | null, now = Date.now()): boolean {
  return !last || !Number.isFinite(Date.parse(last)) || now - Date.parse(last) > 7 * 864e5;
}

/** Valued at the سعر التوريد recorded now (one price per model), not historical prices or realized profit. */
export function financialReport(s: Snapshot) {
  const balances = balancesFromMoves(s.moves);
  const catalog = new Map([...s.skus, ...s.archivedSkus].map((k) => [k.id, k]));
  const models = new Map<string, { code: string; name: string; units: Record<Loc, number>; cost: number | null; price: number | null }>();
  const unknown: string[] = [];
  for (const id of Object.keys(balances)) {
    const sku = catalog.get(id);
    if (!sku) { unknown.push(id); continue; }
    const c = s.costs[sku.model];
    const row = models.get(sku.model) ?? { code: sku.model, name: s.models.find((m) => m.code === sku.model)?.name ?? sku.model, units: { READY: 0, DIRTY: 0, FACTORY: 0, SCRAP: 0, LOST: 0 }, cost: supplyPrice(c) || null, price: supplyPrice(c) || null };
    for (const loc of LOCS) row.units[loc] += qty(balances, id, loc);
    models.set(sku.model, row);
  }
  const rows = [...models.values()];
  const state = (loc: Loc) => ({ units: rows.reduce((a, r) => a + r.units[loc], 0), known: rows.reduce((a, r) => a + (r.cost === null ? 0 : r.units[loc] * r.cost), 0), missing: rows.filter((r) => r.units[loc] !== 0 && r.cost === null).length });
  return { rows, unknown, negative: Object.keys(balances).filter((id) => LOCS.some((l) => qty(balances, id, l) < 0)), ready: state('READY'), dirty: state('DIRTY'), factory: state('FACTORY'), scrap: state('SCRAP'), lost: state('LOST'), missing: rows.filter((r) => Object.values(r.units).some((n) => n !== 0) && r.cost === null) };
}

/** is that day closed? the server edition has one lock date (every day up to it); the browser edition closes day by day */
export const dayClosed = (s: Pick<Snapshot, 'closes' | 'lock'>, date: string): boolean => (s.lock !== undefined && s.lock !== null ? !!s.lock && date <= s.lock : s.closes.some((c) => c.date === date && c.status === 'closed'));

/** `alsoShipped`: Amazon / noon pieces that left that day, already credited to who shipped (see marketShippers), added to the team */
export function dayReport(s: Snapshot, date: string, alsoShipped: { by: string; pieces: number }[] = []) {
  const moves = s.moves.filter((m) => m.date === date);
  const balances = balancesFromMoves(s.moves.filter((m) => m.date <= date));
  const pickups = s.pickups.filter((p) => p.date <= date);
  // Only reconstruct statuses with evidence available by end of the selected day.
  const orders = s.orders.filter((o) => pickups.some((p) => p.id === o.pickupId)).map((o) => ({ ...o, status: o.cancel && cairoDay(o.cancel.at) <= date ? 'cancelled' as const : o.shippedAt && cairoDay(o.shippedAt) <= date ? 'shipped' as const : 'open' as const }));
  const requested = orders.filter((o) => s.pickups.some((p) => p.id === o.pickupId && p.date === date));
  const open = orders.filter((o) => o.status === 'open');
  const blocked = allocate(open, pickups, balances).blocked.size;
  const sum = (predicate: (m: (typeof moves)[number]) => boolean) => moves.filter(predicate).reduce((a, m) => a + m.qty, 0);
  // the shop's shipping (scan) apart from Amazon / noon (MKS, posted from the sales sheet)
  const shipped = sum((m) => m.to === 'EXT_CH' && m.type !== 'MKS') - sum((m) => m.from === 'EXT_CH' && m.type === 'SCN');
  // returned = pieces that physically came back; the missing part of a return goes to LOST and is not a return
  const summary = { requested: requested.reduce((a, o) => a + o.lines.length, 0), shipped, returned: sum((m) => m.type === 'RTN' && m.from.startsWith('EXT_') && m.to !== 'LOST'), mkShipped: sum((m) => m.type === 'MKS' && m.to === 'EXT_CH'), mkReturned: sum((m) => m.type === 'MKR' && m.from === 'EXT_CH' && m.to !== 'LOST'), received: sum((m) => m.type === 'RCV' && m.to === 'READY') - sum((m) => m.type === 'RCV' && m.from === 'READY' && isFixDoc(m.doc)), ready: Object.values(balances).reduce((a, b) => a + (b.READY ?? 0), 0), damaged: Object.values(balances).reduce((a, b) => a + (b.SCRAP ?? 0) + (b.LOST ?? 0), 0) };
  // Who scanned is read from the shipment sheet, not from the ledger: renaming the employee fixes the sheet (ledger moves are
  // never edited), and a reversal ("SCN-0001 (عكس)", posted by whoever reversed it) is taken off the employee who scanned.
  const scanner = new Map((s.docs ?? []).filter((d) => d.type === 'SCN').map((d) => [d.no, String(d.hdr?.employee ?? d.by)]));
  const who = (m: (typeof moves)[number]) => (m.type === 'SCN' ? scanner.get(m.doc.replace(/ \(عكس\)$/, '')) ?? m.by : m.by);
  const team = new Map<string, number>();
  for (const m of moves) if ((m.to === 'EXT_CH' && m.type !== 'MKS') || (m.from === 'EXT_CH' && m.type === 'SCN')) { const n = who(m); team.set(n, (team.get(n) ?? 0) + (m.to === 'EXT_CH' ? m.qty : -m.qty)); }
  for (const x of alsoShipped) team.set(x.by, (team.get(x.by) ?? 0) + x.pieces);
  return { date, summary, requestedOrders: requested.length, open: open.length, blocked, team: [...team], moves, balances };
}