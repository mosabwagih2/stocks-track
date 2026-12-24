import type { Balances, Doc, Loc, Move, AnyLoc } from './types';
import { LOCS } from './constants';

const INTERNAL = new Set<string>(LOCS);

/** Derive balances from immutable ledger moves. Mirrors the `stock_balances` view in Postgres. */
export function balancesFromMoves(moves: Pick<Move, 'sku' | 'qty' | 'from' | 'to'>[]): Balances {
  const b: Balances = {};
  for (const m of moves) {
    if (INTERNAL.has(m.from)) { const o = (b[m.sku] ??= {}); o[m.from as Loc] = (o[m.from as Loc] ?? 0) - m.qty; }
    if (INTERNAL.has(m.to)) { const o = (b[m.sku] ??= {}); o[m.to as Loc] = (o[m.to as Loc] ?? 0) + m.qty; }
  }
  return b;
}
export const qty = (b: Balances, sku: string, loc: Loc): number => b[sku]?.[loc] ?? 0;
export const totalOwned = (b: Balances, sku: string): number => LOCS.reduce((a, l) => a + qty(b, sku, l), 0);
export const locTotal = (b: Balances, loc: Loc): number => { let t = 0; for (const k in b) t += b[k][loc] ?? 0; return t; };

export type { AnyLoc };

/**
 * How many pieces these moves of one operation are. A size swap (SWP) writes each piece twice, the old size out of «ready»
 * and the new one in, so it counts one side only; the side that is there, when a search shows just one of the two.
 */
export function movesPieces(type: string, moves: { qty: number; from?: string; to?: string }[]): number {
  const sum = (ms: typeof moves) => ms.reduce((a, m) => a + m.qty, 0);
  if (type !== 'SWP') return sum(moves);
  return Math.max(sum(moves.filter((m) => m.from === 'READY')), sum(moves.filter((m) => m.to === 'READY'))) || sum(moves) / 2;
}
/**
 * The pieces of a recorded operation, given its ledger moves. A swap is always counted from what it moved: the number kept on
 * the swaps recorded before 2026-12-24 is double (both sides), and a confirmed document is never edited.
 */
export function docPieces(doc: Pick<Doc, 'type' | 'hdr' | 'lines'>, moves: Pick<Move, 'qty' | 'from' | 'to'>[]): number {
  if (doc.type === 'SWP') return movesPieces('SWP', moves.length ? moves : (doc.hdr.moves as Move[] | undefined) ?? doc.lines);
  // a count's lines hold no quantity: what it moved is the better number
  return Number(doc.hdr.pieces ?? movesPieces(doc.type, moves.length ? moves : doc.lines));
}

/**
 * No stock place may go below zero. For a batch of new moves: every internal place the batch takes pieces OUT of (its net
 * change is negative) and that would end below zero. A place the batch only adds to is never reported, so a count or a
 * receipt can still fix a variant that is already negative from before this rule. Mirrored on the server (SyncService.php).
 */
export function shortfalls(b: Balances, moves: Pick<Move, 'sku' | 'qty' | 'from' | 'to'>[]): { sku: string; loc: Loc; have: number; after: number }[] {
  const delta: Record<string, number> = {};
  for (const m of moves) {
    if (INTERNAL.has(m.from)) delta[`${m.sku}|${m.from}`] = (delta[`${m.sku}|${m.from}`] ?? 0) - m.qty;
    if (INTERNAL.has(m.to)) delta[`${m.sku}|${m.to}`] = (delta[`${m.sku}|${m.to}`] ?? 0) + m.qty;
  }
  const out: { sku: string; loc: Loc; have: number; after: number }[] = [];
  for (const k of Object.keys(delta)) {
    if (delta[k] >= 0) continue;
    const [sku, loc] = k.split('|') as [string, Loc]; const have = qty(b, sku, loc);
    if (have + delta[k] < 0) out.push({ sku, loc, have, after: have + delta[k] });
  }
  return out;
}
