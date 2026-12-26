import { deliveryDiff, type FactoryDelivery } from '@/femini/domain/delivery';
import type { Doc, OpDraft, ReturnReview } from '@/femini/domain/types';
import type { MkPost } from '@/femini/domain/market';
import { MK_NAME } from '@/femini/domain/market';

/**
 * What waits for someone's approval, for the home page: customer returns and Amazon / noon returns the warehouse counted (for
 * whoever approves returns), and size-swap requests of the other side (the warehouse approves the manager's, the manager the
 * warehouse's). `mine` lists what the user sent: waiting on the other side, or sent back to fix (`back`). Pure.
 */
export interface Waiting { key: string; kind: 'RTN' | 'SWP' | 'MKR' | 'FDF'; title: string; by: string; at: string; size: string; link: string; back?: boolean }

export function waitingItems(drafts: OpDraft[], posts: MkPost[], who: { approvesReturns: boolean; swaps: boolean; side: 'mgr' | 'wh'; name: string; sendsDeliveries?: boolean; receives?: boolean }, deliveries: FactoryDelivery[] = []) {
  const todo: Waiting[] = []; const mine: Waiting[] = [];
  for (const x of drafts) {
    const r = x.hdr.review as ReturnReview | undefined; if (r?.state !== 'pending' && r?.state !== 'rejected') continue;
    const back = r.state === 'rejected';
    if (x.type === 'RTN') {
      const n = ((x.hdr.refs as string[] | undefined) ?? []).length;
      const it: Waiting = { key: x.id, kind: 'RTN', title: x.hdr.mk ? 'مرتجع أمازون ونون' : 'مرتجع عملاء', by: r.by, at: r.at, size: `${n} أوردر`, link: `/operations?op=RTN&draft=${encodeURIComponent(x.id)}`, back };
      if (!back && who.approvesReturns) todo.push(it); else if (r.by === who.name) mine.push(it);
    } else if (x.type === 'SWP' && who.swaps && r.side) {
      const n = (x.lines as { q?: number }[]).reduce((a, l) => a + (Number(l.q) || 0), 0);
      const it: Waiting = { key: x.id, kind: 'SWP', title: 'تبديل مقاس', by: r.by, at: r.at, size: `${n} قطعة`, link: `/operations?op=SWP&draft=${encodeURIComponent(x.id)}`, back };
      if (r.side !== who.side) { if (!back) todo.push(it); } else mine.push(it);
    }
  }
  // the warehouse's objections to deliveries it received: answered by the factory's side, never by whoever wrote them
  for (const x of deliveries) {
    const f = x.fix; if (!f || !x.recv) continue; const back = f.state === 'rejected';
    const it: Waiting = { key: x.id, kind: 'FDF', title: 'اعتراض على توريد المصنع', by: f.by, at: f.at, size: `${deliveryDiff(x.recv.lines, f.lines).length} صنف`, link: '/deliveries', back };
    if (!back && who.sendsDeliveries && f.by !== who.name) todo.push(it); else if (who.receives && f.by === who.name) mine.push(it);
  }
  for (const p of posts) {   // counted one by one, the way it was before 26-12-2026: answered as they were sent
    if (p.ret || p.count?.state !== 'pending' || p.count.draft) continue;
    const n = p.count.pieces.reduce((a, x) => a + x.qty, 0);
    const it: Waiting = { key: p.id, kind: 'MKR', title: `مرتجع ${MK_NAME[p.ch]} ${p.order}`, by: p.count.by, at: p.count.at, size: `${n} قطعة`, link: '/market' };
    if (who.approvesReturns) todo.push(it); else if (p.count.by === who.name) mine.push(it);
  }
  const old = (a: Waiting, b: Waiting) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);   // the oldest first: it has waited longest
  return { todo: todo.sort(old), mine: mine.sort(old) };
}

/** Shop supplies nobody confirmed the delivery of yet, the oldest first: `todo` this user can confirm, `mine` wait for somebody else. */
export function shopWaiting(docs: Doc[], who: { name: string; confirms: (by: string) => boolean }) {
  const open = docs.filter((x) => x.type === 'SHP' && x.status === 'done' && !x.hdr.delivered).sort((a, b) => (a.date + a.no).localeCompare(b.date + b.no));
  return { todo: open.filter((x) => who.confirms(x.by)), mine: open.filter((x) => !who.confirms(x.by) && x.by === who.name) };
}
