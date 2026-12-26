import type { OpHdr, OpLine, OpType } from './ops';

/** how much an operation holds so far: counted items, orders of a return, or lines (0: nothing worth keeping) */
export function draftSize(type: string, hdr: Record<string, unknown>, lines: unknown[]): number {
  const h = hdr as OpHdr;
  return type === 'CNT' ? Object.keys(h.cnt ?? {}).length : type === 'RTN' ? (h.refs ?? []).length : lines.length;
}
/** what is compared to know whether something was written since the form opened, or since it was last saved */
export const draftSig = (x: { date: string; hdr: OpHdr; lines: OpLine[] }) => JSON.stringify([x.date, x.hdr, x.lines]);

export interface UnsavedDraft { id: string; type: OpType; date: string; hdr: Record<string, unknown>; lines: Record<string, unknown>[]; by: string; at: string }
const KEY = 'femini.unsavedDrafts'; const KEEP = 7 * 864e5;
/** Drafts that could not reach the server (no connection when the page was left): kept on this device and sent the next time the operations open. */
export function unsavedDrafts(by: string, now = Date.now()): UnsavedDraft[] { return all().filter((x) => x.by === by && now - Date.parse(x.at) < KEEP); }
export function keepUnsaved(x: UnsavedDraft): void { put([...all().filter((y) => y.id !== x.id), x]); }
export function dropUnsaved(id: string | undefined): void { const was = all(); if (id && was.some((y) => y.id === id)) put(was.filter((y) => y.id !== id)); }
function all(): UnsavedDraft[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function put(v: UnsavedDraft[]) { try { if (v.length) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* private mode or full: nothing to keep it in */ } }
