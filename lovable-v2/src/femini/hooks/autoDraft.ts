import { useEffect, useRef, type MutableRefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { repo } from '@/femini/data';
import { actor } from '@/femini/data/repo';
import { useToast } from '@/femini/components/toast';
import { SNAP_KEY } from '@/femini/hooks/data';
import { draftSig, draftSize, dropUnsaved, keepUnsaved, unsavedDrafts } from '@/femini/domain/autoDraft';
import type { OpHdr, OpLine, OpType } from '@/femini/domain/ops';

export const newDraftId = () => `D${Date.now().toString(36)}`;
interface Now { type: OpType; date: string; hdr: OpHdr; lines: OpLine[] }

/**
 * An operation left before it was confirmed is kept as a draft by itself: going to another page, back to the operations, or the
 * page being hidden or closed. Only when something was written since it opened (or since the last save). `id` is the draft's
 * from its first save on, so confirming or sending afterwards replaces it. `opened`: what the form fills by itself (a chosen
 * order, a WhatsApp sheet) is not something written: opening it again brings the same.
 */
export function useAutoDraft({ on, busy, now, id, onSaved, opened }: { on: boolean; busy: boolean; now: Now; id: MutableRefObject<string | undefined>; onSaved: (id: string) => void; opened: boolean }) {
  const qc = useQueryClient(); const toast = useToast();
  const live = useRef({ on, busy, now }); live.current = { on, busy, now };
  const base = useRef(draftSig(now)); const done = useRef(false); const filled = useRef(!opened);
  useEffect(() => { if (!filled.current && draftSize(now.type, now.hdr as Record<string, unknown>, now.lines) > 0) { filled.current = true; base.current = draftSig(now); } });
  const keep = useRef<(quiet: boolean) => void>(() => undefined);
  keep.current = (quiet) => {
    const x = live.current; if (!x.on || x.busy || done.current) return;
    const sig = draftSig(x.now); if (sig === base.current) return;
    const fresh = !id.current; if (fresh && !draftSize(x.now.type, x.now.hdr as Record<string, unknown>, x.now.lines)) return;
    base.current = sig; const key = (id.current ??= newDraftId());
    const rec = { id: key, type: x.now.type, date: x.now.date, hdr: x.now.hdr as unknown as Record<string, unknown>, lines: x.now.lines as unknown as Record<string, unknown>[] };
    onSaved(key);
    void repo.saveDraft(rec).then(async () => {
      dropUnsaved(key); await qc.invalidateQueries({ queryKey: SNAP_KEY });
      if (!quiet) toast('اتحفظت مسودة. هتلاقيها في العمليات تكمّلها أو تمسحها', fresh ? { undo: () => void repo.deleteDraft(key).then(() => qc.invalidateQueries({ queryKey: SNAP_KEY })) } : undefined);
    }, (e) => { if (done.current) return; keepUnsaved({ ...rec, by: actor(), at: new Date().toISOString() }); if (!quiet) toast(`المسودة ما وصلتش للسيرفر (${(e as Error).message}). محفوظة على الجهاز ده، وهتتبعت لما تفتح العمليات تاني`, { tone: 'err' }); });
  };
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') keep.current(true); };
    document.addEventListener('visibilitychange', hidden);
    return () => { document.removeEventListener('visibilitychange', hidden); keep.current(false); };
  }, []);
  return {
    /** confirmed, sent or answered: nothing is left to keep */ finish: () => { done.current = true; dropUnsaved(id.current); },
    /** saved by the person */ saved: () => { base.current = draftSig(live.current.now); dropUnsaved(id.current); },
  };
}

/** The drafts this device could not send before: sent once, when the operations open. */
export function useUnsavedDrafts(ready: boolean) {
  const qc = useQueryClient(); const toast = useToast(); const ran = useRef(false);
  useEffect(() => {
    if (!ready || ran.current) return; ran.current = true;
    void (async () => {
      let n = 0;
      for (const { by: _b, at: _a, ...x } of unsavedDrafts(actor())) { try { await repo.saveDraft(x); dropUnsaved(x.id); n++; } catch { /* still no way to save it: kept for the next time */ } }
      if (n) { await qc.invalidateQueries({ queryKey: SNAP_KEY }); toast(`اتبعت ${n} مسودة كانت محفوظة على الجهاز`); }
    })();
  }, [ready, qc, toast]);
}
