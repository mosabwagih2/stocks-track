import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { repo, serverEdition } from '@/femini/data';
import { actInbox, claimInbox, inboxFile, INBOX_KEY, listInbox, readRows, type InboxItem } from '@/femini/data/cpanel/inbox';
import { can as canPerm, isAdminUser } from '@/femini/data/cpanel/ops';
import { readSettleSheet, settleVerdict } from '@/femini/domain/inbox';
import { SNAP_KEY, type Derived } from '@/femini/hooks/data';
import { useToast } from '@/femini/components/toast';
import { logActivity } from '@/femini/components/ActivityReport';

/** May this account see the inbox at all (the server checks each slot again)? */
export const inboxVisible = () => serverEdition && (isAdminUser() || canPerm('pickup') || canPerm('scan') || canPerm('returns') || canPerm('cancel'));

/** The sheets from WhatsApp, shared by the Today card and the settlement recorder (one request a minute). */
export function useInbox(on = inboxVisible()) {
  return useQuery({ queryKey: INBOX_KEY, queryFn: listInbox, enabled: on, refetchInterval: 60_000, refetchIntervalInBackground: false, staleTime: 20_000 });
}

// why a settlement was left for the admin (or the error that stopped it), per inbox item, for this page, with the data it was
// judged on: once the orders or settlements change (its scan uploaded, say) it is checked again
const held = new Map<number, string>();
const heldOn = new Map<number, string>();
const subs = new Set<() => void>();
const setHeld = (id: number, why: string, on = '') => { held.set(id, why); heldOn.set(id, on); subs.forEach((f) => f()); };
const dataSig = (d: Derived) => `${d.snap.orders.length}:${d.snap.orders.filter((o) => o.status === 'shipped').length}:${(d.snap.settles ?? []).length}`;
let ver = 0; subs.add(() => { ver++; });
export function useHeld(): Map<number, string> {
  useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => ver);
  return held;
}

/**
 * The admin's open page records, by itself, each settlement sheet that came in the accounts group, as if it was uploaded by
 * hand (repo.importSettlement: the same rules, the original file kept). Only when nothing in it needs a person
 * (domain/inbox settleVerdict); otherwise it stays in the inbox with the reason, for the admin to open. The very same sheet
 * uploaded already is put aside. One page at a time takes an item (claim), so two open pages never record it twice.
 */
export function useInboxAutoSettle(d: Derived | null) {
  const on = serverEdition && isAdminUser() && !!d;
  const q = useInbox(on);
  const qc = useQueryClient(); const toast = useToast();
  const busy = useRef(false);
  const dRef = useRef(d); dRef.current = d;
  const sig = d ? dataSig(d) : '';
  const todo = (q.data ?? []).filter((x) => x.slot === 'settle' && x.status === 'new' && (!held.has(x.id) || heldOn.get(x.id) !== sig));
  const key = `${todo.map((x) => x.id).join(',')}|${sig}`;
  useEffect(() => {
    if (!on || !todo.length || busy.current) return;
    busy.current = true;
    void (async () => {
      for (const it of todo) {
        const cur = dRef.current; if (!cur) break;
        try {
          const f = await inboxFile(it);
          const p = readSettleSheet(await readRows(f, true), f.name);
          const v = settleVerdict(p, cur.snap.orders, cur.snap.settles ?? []);
          if (v.kind === 'hold') { setHeld(it.id, v.why, dataSig(cur)); continue; }
          if (!(await claimInbox(it.id))) continue;   // another open page has it
          if (v.kind === 'dup') { await actInbox(it.id, 'dismiss', v.why); continue; }
          try {
            const r = await repo.importSettlement({ settle: p, source: f.name, file: f });
            const msg = `اتسجلت ${r.id} لوحدها من الواتساب: ${r.collected} أوردر اتحصّل`;
            await actInbox(it.id, 'done', `${r.id} · ${r.collected} أوردر اتحصّل (لوحدها)`);
            logActivity('save', msg); toast(msg);
          } catch (e) {
            await actInbox(it.id, 'reopen').catch(() => undefined);   // back to waiting, with the reason on this page
            throw e;
          }
        } catch (e) {
          setHeld(it.id, String((e as Error).message ?? e), dataSig(cur));
        }
      }
    })().finally(async () => {
      busy.current = false;
      await Promise.all([qc.invalidateQueries({ queryKey: INBOX_KEY }), qc.invalidateQueries({ queryKey: SNAP_KEY })]);
    });
  }, [key, on]);   // eslint-disable-line react-hooks/exhaustive-deps
}

export type { InboxItem };
