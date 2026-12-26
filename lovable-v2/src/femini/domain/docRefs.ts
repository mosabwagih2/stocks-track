import type { Channel } from './market';
import { orderMarks, type OpHdr, type ReturnExtras, type ReturnMarks } from './ops';
import type { Order, Snapshot } from './types';

/** One order an operation is about: a Vendoor order (its code and waybill), or an Amazon / noon order (its number and the codes of its lines). */
export interface DocRef {
  code: string; waybill: string; ch?: Channel; items?: string[];
  /** the order is still in the system (live, not archived): it can be opened */
  live?: boolean;
  /** the pictures taken of it when it came back (files on the server) */ photos?: number[];
  /** recorded before the sales sheet said it came back */ early?: true;
  /** a customer return: what this order came back with, when it was marked */
  marks?: ReturnType<typeof orderMarks>;
}

type Snap = Pick<Snapshot, 'docs' | 'orders' | 'archivedPickups' | 'mkposts'>;

type Marks = ReturnType<typeof orderMarks>;
const addMarks = (a: Marks, b: Marks): Marks => ({ cnt: { ...a.cnt, ...b.cnt }, md: a.md + b.md, mx: a.mx + b.mx, ml: a.ml + b.ml, mp: a.mp + b.mp, swaps: a.swaps + b.swaps, nEx: a.nEx + b.nEx, plain: a.plain && b.plain });

/** «MKR-0007 (عكس)» → «MKR-0007»: a reversal is about the same orders */
export const baseDoc = (no: string) => no.replace(/ \([^)]*\)$/, '');

/**
 * The orders each operation is about, by its number: the scan's and the cancel's from the orders themselves, a customer
 * return's from its list (or its parcels, in the returns of the original app), Amazon's / noon's from the lines that left
 * with it or came back by it. An operation that is about no order is not in the map. Pure.
 */
export function docRefs(s: Snap): Map<string, DocRef[]> {
  const out = new Map<string, Map<string, DocRef>>();
  const put = (no: string | null | undefined, r: DocRef) => {
    if (!no || !(r.code || r.waybill)) return;
    const m = out.get(no) ?? out.set(no, new Map()).get(no)!; const k = `${r.ch ?? ''}|${r.code || r.waybill}`; const was = m.get(k);
    if (!was) { m.set(k, r); return; }
    if (r.items) was.items = [...new Set([...(was.items ?? []), ...r.items])];
    if (r.photos) was.photos = [...new Set([...(was.photos ?? []), ...r.photos])]; if (r.early) was.early = true;
    if (r.marks) was.marks = was.marks ? addMarks(was.marks, r.marks) : r.marks;   // two lines of one Amazon / noon order
  };
  const known = new Map<string, { o: Order; live: boolean }>();
  for (const a of s.archivedPickups ?? []) for (const o of a.orders) known.set(o.ref, { o, live: false });
  for (const o of s.orders) known.set(o.ref, { o, live: true });
  const of = (ref: string, waybill = ''): DocRef => { const k = known.get(ref); return { code: ref, waybill: k?.o.waybill || (waybill !== ref ? waybill : ''), ...(k?.live ? { live: true } : {}) }; };

  for (const d of s.docs) {
    if (d.type === 'RTN') {
      const h = d.hdr as { refs?: unknown; marks?: ReturnMarks; extras?: ReturnExtras; parcels?: { ref?: string; wb?: string }[] };
      if (Array.isArray(h.parcels)) for (const p of h.parcels) put(d.no, of(String(p.ref ?? '').replace(/^man:/, ''), String(p.wb ?? '')));
      if (Array.isArray(h.refs)) for (const raw of h.refs.map(String)) {
        const ref = raw.replace(/^man:/, ''); const o = known.get(ref)?.o;   // «man:»: a waybill typed by hand, for an order the system doesn't know
        put(d.no, { ...of(ref), ...(o && h.marks ? { marks: orderMarks(o.lines, h.marks[ref], h.extras?.[ref]) } : {}) });
      }
    } else if (d.type === 'MKR' && d.hdr.mk) {
      const h = d.hdr as OpHdr;
      for (const [ref, l] of Object.entries(h.mk!)) put(d.no, { code: l.order, waybill: '', ch: l.ch, items: l.code ? [l.code] : [], marks: orderMarks(l.lines, h.marks?.[ref], h.extras?.[ref]), ...(l.photo ? { photos: [l.photo] } : {}), ...(l.early ? { early: true as const } : {}) });
    } else if (d.type === 'MKR' && d.hdr.order) put(d.no, { code: String(d.hdr.order), waybill: '', ch: d.hdr.ch as Channel, items: d.hdr.code ? [String(d.hdr.code)] : [] });
  }
  for (const { o } of known.values()) { put(o.shipDoc, of(o.ref)); put(o.cancel?.doc, of(o.ref)); }
  for (const p of s.mkposts ?? []) { const r = (): DocRef => ({ code: p.order, waybill: '', ch: p.ch, items: p.code ? [p.code] : [] }); put(p.doc, r()); put(p.ret?.doc, r()); }
  return new Map([...out].map(([no, m]) => [no, [...m.values()]]));
}

const kept = new WeakMap<object, Map<string, DocRef[]>>();
/** The same, worked out once for each load of the data. */
export function refsOf(s: Snap, no: string): DocRef[] {
  let m = kept.get(s); if (!m) { m = docRefs(s); kept.set(s, m); }
  return m.get(baseDoc(no)) ?? [];
}
/** everything an operation's orders can be searched by */
export const refsText = (refs: DocRef[]) => refs.map((r) => `${r.code} ${r.waybill} ${(r.items ?? []).join(' ')}`).join(' ').toLowerCase();
