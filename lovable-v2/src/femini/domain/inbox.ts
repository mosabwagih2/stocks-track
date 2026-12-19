import type { Order } from './types';
import { parseSettlement, previewSettlement, type Settlement } from './settle';
import { sheetKind } from './sheetKind';

type Parsed = ReturnType<typeof parseSettlement>;

/**
 * May a settlement sheet that came from WhatsApp be recorded with nobody looking at it? Only when nothing in it needs a
 * person: its day is clear (no `dateNote`), none of its rows is recorded already, every collected order that is in the
 * system has left (a collected order that never shipped means a scan is missing), and most of its orders are ours
 * (a sheet of another merchant would be all unknown). Anything else waits in the inbox for the admin to open it.
 *   dup: the very same sheet is already recorded: nothing to do, it is put aside.
 */
export type SettleVerdict = { kind: 'auto' } | { kind: 'dup'; why: string } | { kind: 'hold'; why: string };

export function settleVerdict(p: Parsed, orders: Order[], existing: Settlement[]): SettleVerdict {
  const pv = previewSettlement(p, orders, new Set<string>(), existing);
  if (pv.allDup) return { kind: 'dup', why: 'الشيت ده اترفع قبل كده.' };
  if (p.dateNote) return { kind: 'hold', why: p.dateNote };
  if (pv.dup > 0) return { kind: 'hold', why: `${pv.dup} سطر متسجّل قبل كده في شيت تاني.` };
  if (pv.notShipped.length) return { kind: 'hold', why: `${pv.notShipped.length} أوردر اتحصّل ومش متسجّل شحنه: ${pv.notShipped.slice(0, 8).map((r) => r.ref).join('، ')}${pv.notShipped.length > 8 ? '…' : ''}` };
  if (pv.inSystem * 2 < pv.rows) return { kind: 'hold', why: `${pv.unknown.length} من ${pv.rows} أوردر مش في السيستم: اتأكد إن الشيت ده بتاعنا.` };
  return { kind: 'auto' };
}

/** Reads a sheet that came in the settlement group: refuses anything that is not a settlement. */
export function readSettleSheet(rows: unknown[][], fileName: string): Parsed {
  const k = sheetKind(rows);
  if (k !== 'settle') throw new Error(k ? `الملف ده مش شيت تسوية (${KIND_AR[k]}).` : 'الملف ده مش شيت تسوية.');
  return parseSettlement(rows, fileName);
}

export const KIND_AR = { pickup: 'بيك أب', scan: 'إسكان', returns: 'مرتجعات', settle: 'تسوية' } as const;
