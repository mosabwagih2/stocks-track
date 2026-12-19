/**
 * Server edition only: sheets that arrived from WhatsApp (php-app/app/src/Ops/Inbox.php). The server keeps the file and
 * lists it; the app reads it here and either opens it in its usual upload screen (a pickup or a scan, confirmed by a person)
 * or, for a settlement, records it by itself from the admin's page (useInboxAutoSettle) when the sheet passes every check.
 */
import { opsApi } from './ops';

export type InboxSlot = 'ops' | 'returns' | 'settle' | 'cancel';
export interface InboxItem {
  id: number; slot: InboxSlot; status: 'new' | 'busy' | 'done' | 'dismissed'; group: string; sender: string; caption: string;
  /** a cancel request: the order code asked to be cancelled (its photo, when one came with it, is the file) */
  ref?: string;
  sentAt: string | null; at: string; fileId: number; fileName: string; result: string; doneBy: string | null; doneByName: string; doneAt: string | null;
}

export const INBOX_KEY = ['inbox'] as const;

export async function listInbox(): Promise<InboxItem[]> {
  return (await opsApi<{ list: InboxItem[] }>('GET', '/api/inbox')).list;
}

export async function actInbox(id: number, action: 'done' | 'dismiss' | 'reopen', result = ''): Promise<InboxItem> {
  return (await opsApi<{ item: InboxItem }>('POST', '/api/inbox', { id, action, result })).item;
}

/** Takes the item for this page before recording it; false when another page has it. */
export async function claimInbox(id: number): Promise<boolean> {
  return !!(await opsApi<{ item: InboxItem & { claimed: boolean } }>('POST', '/api/inbox', { id, action: 'claim' })).item.claimed;
}

/** The item's file, with the name it had in WhatsApp (a settlement's day may only be in it). */
export async function inboxFile(it: Pick<InboxItem, 'fileId' | 'fileName'>): Promise<File> {
  if (!it.fileId) throw new Error('مفيش ملف مع ده.');
  const r = await fetch(`/api/files/${it.fileId}`, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('مقدرتش أنزّل الملف من السيرفر.');
  const b = await r.blob();
  return new File([b], it.fileName || 'sheet', { type: b.type });
}

/** First sheet of a workbook (or a CSV) as rows of cells, as the upload screens read them. */
export async function readRows(f: File, raw = false): Promise<unknown[][]> {
  const X = await import('xlsx');
  const wb = /\.csv$/i.test(f.name) ? X.read(await f.text(), { type: 'string' }) : X.read(await f.arrayBuffer(), { type: 'array', cellDates: false });
  return X.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', ...(raw ? { raw: true } : {}) });
}
