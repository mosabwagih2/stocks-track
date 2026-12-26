import type { AnyLoc, Balances, Loc, Order } from './types';
import { MK_NAME, type Channel } from './market';
import { LOCS } from './constants';
import { qty } from './ledger';
import { addDays } from './dates';

/** Stock operations, as in the main Fémini app. Pure: given the inputs and current balances, compute the ledger moves and the checks. */
export type OpType = 'RCV' | 'RTN' | 'SRT' | 'SHP' | 'CLN' | 'FSD' | 'FRC' | 'CNT' | 'LOS' | 'SWP';
export type OpGroup = 'in' | 'out' | 'internal' | 'control';

export const OPS: { type: OpType; ar: string; grp: OpGroup; desc: string }[] = [
  { type: 'RCV', ar: 'توريدات المصنع', grp: 'in', desc: 'المصنع بيكتب اللي بعته، والمخزن يستلمه (كله، جزء، أو لأ)' },
  { type: 'RTN', ar: 'مرتجعات العملاء', grp: 'in', desc: 'فيندور وأمازون ونون، بالبوليصة أو رقم الأوردر: سليم، نضافة، هالك، والناقص مفقود' },
  { type: 'SRT', ar: 'مرتجع المحل', grp: 'in', desc: 'قطع راجعة من المحل بحالتها، وبتطلع إذن استلام للطباعة' },
  { type: 'SHP', ar: 'توريد للمحل', grp: 'out', desc: 'قطع للمحل، وبتطلع إذن تسليم للطباعة' },
  { type: 'CLN', ar: 'تصنيف حالة', grp: 'internal', desc: 'قطعة بقت هالك نظافة أو هالك نهائي' },
  { type: 'FSD', ar: 'إرسال للمصنع', grp: 'internal', desc: 'غسيل (هيرجع) أو هالك للتسليم' },
  { type: 'FRC', ar: 'استلام من المصنع', grp: 'internal', desc: 'المغسول اللي رجع، وفيه المرفوض' },
  { type: 'SWP', ar: 'تبديل مقاس', grp: 'internal', desc: 'قطع بتتخصم من مقاس وتتضاف لمقاس تاني' },
  { type: 'CNT', ar: 'جرد', grp: 'control', desc: 'عدّ فعلي ومقارنة بالسيستم' },
  { type: 'LOS', ar: 'معالجة المفقود', grp: 'control', desc: 'لقيناه، اتعوّض، ولا مفقود نهائي' },
];
export const GROUP_AR: Record<OpGroup, string> = { in: 'دخول', out: 'خروج', internal: 'داخلي', control: 'رقابة' };

/** one input line. Fields used depend on the type: q (qty), rej (FRC rejected), r/d/x/exp (RTN), res (LOS) */
export interface OpLine { sku: string; q: number; rej?: number; r?: number; d?: number; x?: number; exp?: number; res?: 'FOUND' | 'COMP' | 'OFF'; to?: string }
/** one Amazon / noon line in a return: its order, its code and the pieces expected back with it */
export interface MkLineRef { ch: Channel; order: string; code: string; lines: string[];
  /** recorded by hand before the sales sheet said it is coming back */ early?: true;
  /** the picture of the order as it arrived (a file on the server): a condition for an early one, except for the admin */ photo?: number;
  /** the sheet does not even say it left: what goes out of the stock (or is noted as out before the count) with the return, once */ out?: { item: string; date: string; qty: number; pieces: { sku: string; qty: number }[] } }
export interface OpHdr {
  /** a return of Amazon / noon orders, made in the same form as a customer return: `refs` are the lines that left (mkpost ids), and what each one is
   *  is kept here, so the return does not need the sheet again. Confirmed, it is an MKR document. */
  mk?: Record<string, MkLineRef>;
  ref?: string; declared?: number | null; hasPhoto?: boolean; // RCV
  shop?: string; note?: string; // SHP, SRT
  from?: Loc; to?: Loc; reason?: string; // CLN
  kind?: 'wash' | 'scrap'; // FSD
  refs?: string[]; counted?: boolean; marks?: ReturnMarks; extras?: ReturnExtras; sheets?: string[]; editOf?: string; // RTN (editOf: the confirmed return this one corrects) (sheets: the names of the returns sheets it was made from)
  sheetsFrom?: string; // RTN: orders split off a return keep its uploaded sheets, filed under that return's draft id
  tickets?: Record<string, string>; // RTN waiting for approval: the ticket opened on an order (its number), by the approver
  fromDraft?: string; sortedBy?: string; sortedOn?: string; approvedBy?: string; reviewNotes?: import('./types').ReturnReview['notes']; // RTN approved: the draft it came from, who sorted it (and when), who approved it, and the notes between them
  state?: Loc; cnt?: Record<string, number>; snap?: Record<string, number>; reveal?: boolean; ack?: boolean; // CNT
}
export interface OpMove { sku: string; qty: number; from: AnyLoc; to: AnyLoc; note: string }
export interface OpResult { moves: OpMove[]; checks: { ok: boolean; t: string }[]; warn: string[]; err: string[]; ok: boolean }

const n = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));
/** the states a piece can come back from the shop in */
const SRT_TO: Loc[] = ['READY', 'DIRTY', 'SCRAP'];
const INTERNAL = new Set<string>(LOCS);
/** operations that may take more than the system's balance: none. No stock place ever goes below zero (the shop supply
 *  included); a shortage is fixed first, with a size swap or a count. Kept as a set so the rule stays visible in one place. */
export const MAY_GO_NEGATIVE = new Set<OpType>([]);

export function buildOp(type: OpType, hdr: OpHdr, lines: OpLine[], b: Balances, date: string, today: string, name: (sku: string) => string = (s) => s): OpResult {
  const moves: OpMove[] = []; const checks: OpResult['checks'] = []; const warn: string[] = [];
  const add = (sku: string, q: number, from: AnyLoc, to: AnyLoc, note: string) => { if (q > 0) moves.push({ sku, qty: q, from, to, note }); };
  const chk = (ok: unknown, t: string) => checks.push({ ok: !!ok, t });
  const L = lines;
  if (type === 'RCV') {
    L.forEach((l) => add(l.sku, n(l.q), 'EXT_FACTORY', 'READY', 'استلام من المصنع' + (hdr.ref ? ` · إذن ${hdr.ref}` : '')));
    const tot = L.reduce((a, l) => a + n(l.q), 0);
    chk(tot > 0, 'فيه أصناف مضافة'); chk(hdr.hasPhoto, 'صورة الورقة الموقّعة مرفوعة');
    const has = hdr.declared != null && !Number.isNaN(hdr.declared);
    chk(has, 'إجمالي القطع المكتوب في الورقة متسجّل');
    if (has) chk(hdr.declared === tot, `المكتوب في الورقة (${hdr.declared}) = المضاف (${tot})`);
  } else if (type === 'SHP') {
    L.forEach((l) => add(l.sku, n(l.q), 'READY', 'EXT_SHOP', 'توريد للمحل' + (hdr.shop ? ` · ${hdr.shop}` : '') + (hdr.note ? ` · ${hdr.note}` : '')));
    chk(L.length > 0, 'فيه أصناف مضافة'); chk((hdr.shop ?? '').trim(), 'اسم المحل مكتوب');
  } else if (type === 'SRT') {
    // back from the shop, each line in the state it came back in (سليم / نضافة / هالك)
    L.forEach((l) => add(l.sku, n(l.q), 'EXT_SHOP', SRT_TO.includes(l.to as Loc) ? (l.to as Loc) : 'READY', 'مرتجع من المحل' + (hdr.shop ? ` · ${hdr.shop}` : '') + (hdr.note ? ` · ${hdr.note}` : '')));
    chk(L.some((l) => n(l.q) > 0), 'فيه أصناف مضافة'); chk((hdr.shop ?? '').trim(), 'اسم المحل مكتوب');
  } else if (type === 'CLN') {
    const from = hdr.from ?? 'READY'; const to = hdr.to ?? 'DIRTY';
    L.forEach((l) => add(l.sku, n(l.q), from, to, 'تصنيف حالة' + (hdr.reason ? ` · ${hdr.reason}` : '')));
    chk(L.length > 0, 'فيه أصناف مضافة'); chk(from !== to, 'الحالتان مختلفتان');
  } else if (type === 'FSD') {
    L.forEach((l) => (hdr.kind === 'scrap' ? add(l.sku, n(l.q), 'SCRAP', 'EXT_FACTORY', 'هالك اتسلّم للمصنع') : add(l.sku, n(l.q), 'DIRTY', 'FACTORY', 'غسيل')));
    chk(L.length > 0, 'فيه أصناف مضافة');
  } else if (type === 'FRC') {
    L.forEach((l) => { add(l.sku, n(l.q), 'FACTORY', 'READY', 'رجع مغسول'); add(l.sku, n(l.rej), 'FACTORY', 'SCRAP', 'مرفوض بعد الغسيل'); });
    chk(L.length > 0, 'فيه أصناف مضافة');
  } else if (type === 'LOS') {
    // found → back for sale · COMP → settled: paid for (counted in money at cost) · OFF → lost for good
    L.forEach((l) => (l.res === 'FOUND' ? add(l.sku, n(l.q), 'LOST', 'READY', 'لقيناه') : l.res === 'COMP' ? add(l.sku, n(l.q), 'LOST', 'EXT_COMP', 'تسوية: اتعوّض') : add(l.sku, n(l.q), 'LOST', 'EXT_OFF', 'مفقود نهائي (شطب)')));
    chk(L.length > 0, 'فيه أصناف مضافة');
  } else if (type === 'SWP') {
    L.forEach((l) => { if (!l.to || l.to === l.sku) return; add(l.sku, n(l.q), 'READY', 'EXT_ADJ', `تبديل مقاس → ${name(l.to)}`); add(l.to, n(l.q), 'EXT_ADJ', 'READY', `تبديل مقاس ← ${name(l.sku)}`); });
    chk(L.some((l) => l.to && l.to !== l.sku && n(l.q) > 0), 'فيه تبديل مضاف');
  } else if (type === 'RTN') {
    let lost = 0;
    L.forEach((l) => {
      const r = n(l.r), d = n(l.d), x = n(l.x), got = r + d + x, exp = n(l.exp);
      add(l.sku, r, 'EXT_CH', 'READY', 'مرتجع سليم'); add(l.sku, d, 'EXT_CH', 'DIRTY', 'مرتجع محتاج نظافة'); add(l.sku, x, 'EXT_CH', 'SCRAP', 'مرتجع هالك نهائي');
      if (got < exp) { add(l.sku, exp - got, 'EXT_CH', 'LOST', 'ناقص من المرتجع'); lost += exp - got; }
      if (got > exp) warn.push(`${name(l.sku)}: استلمت أكتر من المتوقع بـ ${got - exp} (هتتسجل زيادة)`);
    });
    chk(L.length > 0, 'فيه أصناف متوقعة'); chk(hdr.counted, 'خلّصت عدّ كل الأصناف');
    if (lost) warn.push(`الناقص ${lost} قطعة هيتسجل مفقود`);
  } else if (type === 'CNT') {
    const state = hdr.state ?? 'READY'; const cnt = hdr.cnt ?? {}; const snap = hdr.snap ?? {};
    const keys = Object.keys(cnt).filter((s) => cnt[s] != null && !Number.isNaN(cnt[s]));
    let conflict = 0;
    keys.forEach((s) => {
      const now = qty(b, s, state); const diff = n(cnt[s]) - now;
      if (s in snap && snap[s] !== now) conflict++;
      if (diff > 0) add(s, diff, 'EXT_ADJ', state, 'زيادة جرد'); else if (diff < 0) add(s, -diff, state, 'EXT_ADJ', 'عجز جرد');
    });
    chk(keys.length > 0, 'فيه أصناف اتعدّت'); chk(hdr.reveal, 'كشفت الفروق وراجعتها');
    if (conflict) chk(hdr.ack, `${conflict} صنف رصيده اتغيّر من وقت بداية الجرد. وافقت إن الفرق يتحسب على الرصيد الحالي`);
  }
  // any past day (a closed day is refused when posting); never the future. Shown only when it fails.
  if (date > today) chk(false, 'التاريخ في المستقبل');
  // simulate: an internal state can never go below zero because of this operation
  const err: string[] = []; const sim: Record<string, number> = {};
  for (const m of moves) {
    if (!INTERNAL.has(m.from)) continue;
    const k = `${m.sku}|${m.from}`; const cur = k in sim ? sim[k] : qty(b, m.sku, m.from as Loc);
    if (cur < m.qty) (MAY_GO_NEGATIVE.has(type) ? warn : err).push(`${name(m.sku)}: المتاح في ${LOC_SHORT[m.from]} هو ${cur} والمطلوب ${m.qty}${MAY_GO_NEGATIVE.has(type) ? ` (الرصيد هيبقى ${cur - m.qty})` : ''}`);
    sim[k] = cur - m.qty;
    if (INTERNAL.has(m.to)) { const k2 = `${m.sku}|${m.to}`; sim[k2] = (k2 in sim ? sim[k2] : qty(b, m.sku, m.to as Loc)) + m.qty; }
  }
  const ok = checks.every((c) => c.ok) && !err.length && (moves.length > 0 || (type === 'CNT' && checks.every((c) => c.ok)));
  return { moves, checks, warn, err, ok };
}
const LOC_SHORT: Record<string, string> = { READY: 'جاهز', DIRTY: 'هالك نظافة', FACTORY: 'عند المصنع', SCRAP: 'هالك نهائي', LOST: 'مفقود' };

/** per-SKU before/after for every internal state the moves touch */
export function effects(moves: OpMove[], b: Balances): { sku: string; ch: { loc: Loc; now: number; after: number }[] }[] {
  const by: Record<string, Partial<Record<Loc, number>>> = {};
  for (const m of moves) {
    const o = (by[m.sku] ??= {});
    if (INTERNAL.has(m.from)) o[m.from as Loc] = (o[m.from as Loc] ?? 0) - m.qty;
    if (INTERNAL.has(m.to)) o[m.to as Loc] = (o[m.to as Loc] ?? 0) + m.qty;
  }
  return Object.keys(by).map((sku) => ({ sku, ch: (Object.keys(by[sku]) as Loc[]).filter((l) => by[sku][l]).map((loc) => ({ loc, now: qty(b, sku, loc), after: qty(b, sku, loc) + (by[sku][loc] ?? 0) })) }));
}

/** expected return lines for shipped orders: pieces per SKU */
/** an Amazon / noon line as an order of a return */
export const mkOrder = (ref: string, m: MkLineRef): Order => ({ ref, waybill: m.order, type: 'new', gov: MK_NAME[m.ch], total: 0, lines: m.lines, unmapped: [], pickupId: '', status: 'shipped' });
/** an order of a return: an Amazon / noon line of its own, or one of the shop's */
export const returnOrder = (h: Pick<OpHdr, 'mk'>, ref: string, get: (ref: string) => Order | undefined): Order | undefined => (h.mk && Object.hasOwn(h.mk, ref) ? mkOrder(ref, h.mk[ref]) : get(ref));
/** whose orders a return holds: the shop's (Vendoor), Amazon's / noon's, or both (only while it is being written: see splitReturn) */
export const returnKind = (h: Pick<OpHdr, 'mk' | 'refs'>): 'shop' | 'mk' | 'both' => { const n = (h.refs ?? []).filter((r) => h.mk && Object.hasOwn(h.mk, r)).length; return !n ? 'shop' : n === (h.refs ?? []).length ? 'mk' : 'both'; };
/**
 * One form takes every order; what is sent or confirmed is one return per kind (RTN for the shop's orders, MKR for Amazon's and
 * noon's), each with its own orders, marks, extra pieces and tickets. One kind only: the return itself.
 */
export function splitReturn(h: OpHdr): OpHdr[] {
  const part = (refs: string[], mk: boolean): OpHdr => { const only = <T,>(m: Record<string, T> | undefined) => (m ? Object.fromEntries(Object.entries(m).filter(([k]) => refs.includes(k))) : undefined); const { mk: _m, ...rest } = h;
    return { ...rest, refs, marks: only(h.marks) ?? {}, extras: only(h.extras) ?? {}, ...(h.tickets ? { tickets: only(h.tickets) } : {}), ...(mk ? { mk: only(h.mk) } : {}) }; };
  const mine = (r: string) => !!h.mk && Object.hasOwn(h.mk, r); const all = h.refs ?? []; const kind = returnKind(h);
  if (kind === 'both') return [part(all.filter((r) => !mine(r)), false), part(all.filter(mine), true)];
  if (kind === 'shop' && h.mk) { const { mk: _m, ...rest } = h; return [rest]; }
  return [h];
}
/** the orders of a return that cannot be sent yet: recorded before the sheet, with no picture */
export const noPhoto = (h: Pick<OpHdr, 'mk' | 'refs'>): string[] => (h.refs ?? []).filter((r) => h.mk?.[r]?.early && !h.mk[r].photo);
/** a count without one item, as if it was never counted (its system figure is taken afresh if it is counted again); the differences stay in view while others are counted */
export function uncount(h: OpHdr, sku: string): OpHdr {
  const { [sku]: _c, ...cnt } = h.cnt ?? {}; const { [sku]: _s, ...snap } = h.snap ?? {};
  return { ...h, cnt, snap, reveal: !!h.reveal && Object.keys(cnt).length > 0 };
}
/** the number people know an order of a return by */
export const returnCode = (h: Pick<OpHdr, 'mk'>, ref: string): string => h.mk?.[ref]?.order ?? ref;
/**
 * RTN marks: per order, per variant, how many of its pieces came back for cleaning (d), scrap (x) or are missing (l).
 * `p`: a partial delivery (تسليم جزئي): the customer kept these pieces and paid for them. They never came back and are not
 * missing either, so they are left out of the return altogether: no stock move, still with the customer.
 * Everything not marked came back sound, so the default is "all sound" and the parts always add up to the pieces.
 * `as`: the line came back as ANOTHER variant (an exchange: the customer asked for a different size and sent that back);
 * its pieces are then counted as that variant, and none of it is missing.
 */
export interface ReturnMark { d?: number; x?: number; l?: number; p?: number; as?: string }
export type ReturnMarks = Record<string, Record<string, ReturnMark>>;
/** pieces that came back with an order and were never in it (the customer sent other pieces), per order: how many, and of them for cleaning / scrap */
export interface ReturnExtra { sku: string; n: number; d?: number; x?: number }
export type ReturnExtras = Record<string, ReturnExtra[]>;
const whole = (v: number | undefined) => Math.max(0, Math.floor(v ?? 0));
/**
 * One line's marks as they count, for its `n` pieces: never more marked than the order has (cleaning first, then scrap, then
 * missing, then kept by the customer), and nothing is missing when the line came back as another variant. Pure.
 */
export function markOf(sku: string, n: number, m: ReturnMark = {}): { d: number; x: number; l: number; p: number; as: string } {
  const as = m.as && m.as !== sku ? m.as : '';
  const d = Math.min(n, whole(m.d)); const x = Math.min(n - d, whole(m.x)); const l = as ? 0 : Math.min(n - d - x, whole(m.l));
  return { d, x, l, p: Math.min(n - d - x - l, whole(m.p)), as };
}
const countOf = (lines: string[]) => { const cnt: Record<string, number> = {}; for (const s of lines) cnt[s] = (cnt[s] ?? 0) + 1; return cnt; };
/** what one order of a return came back with: the pieces to clean, scrap, missing or kept by the customer, the exchanged lines and the extra pieces */
export function orderMarks(lines: string[], m: Record<string, ReturnMark> = {}, ex: ReturnExtra[] = []) {
  const cnt = countOf(lines); const t = { cnt, md: 0, mx: 0, ml: 0, mp: 0, swaps: 0, nEx: 0 };
  for (const [sku, n] of Object.entries(cnt)) { const k = markOf(sku, n, m[sku]); t.md += k.d; t.mx += k.x; t.ml += k.l; t.mp += k.p; if (k.as) t.swaps++; }
  for (const e of ex) { t.md += e.d ?? 0; t.mx += e.x ?? 0; t.nEx += e.n; }
  return { ...t, plain: t.md + t.mx + t.ml + t.mp + t.swaps + t.nEx === 0 };
}
/** the marks of every order that came back, by its code, from the returns that stand (a reopened or reversed one no longer does) */
export function returnMarksOf(docs: { type: string; status: string; hdr?: Record<string, unknown> }[]): Map<string, Record<string, ReturnMark>> {
  const out = new Map<string, Record<string, ReturnMark>>();
  for (const x of docs) if (x.type === 'RTN' && x.status !== 'reversed' && Array.isArray(x.hdr?.refs)) for (const ref of (x.hdr.refs as unknown[]).map(String)) if (!out.has(ref)) out.set(ref, (x.hdr.marks as ReturnMarks | undefined)?.[ref] ?? {});
  return out;
}
/** the pieces of an order the customer kept (a partial delivery), per variant */
export function keptOf(lines: string[], m?: Record<string, ReturnMark>): Record<string, number> {
  const out: Record<string, number> = {}; if (!m) return out;
  for (const [sku, n] of Object.entries(countOf(lines))) { const { p } = markOf(sku, n, m[sku]); if (p) out[sku] = p; }
  return out;
}
/** the customer kept every piece of this order and sent nothing: that is a delivered order, not a return */
export const keptWhole = (lines: string[], m?: Record<string, ReturnMark>, ex: ReturnExtra[] = []) => { const t = orderMarks(lines, m, ex); return lines.length > 0 && t.mp === lines.length && !t.nEx; };
export const KEPT_WHOLE = (refs: string[]) => `العميل أخد كل قطع ${refs.join('، ')}: ده أوردر متسلّم مش مرتجع. شيله من المرتجع أو صحّح «تسليم جزئي».`;
/**
 * The return lines (per variant, all orders added up) from the orders, their marks and their extra pieces.
 * Sound = pieces − the marked. A line that came back as another variant (`as`) and the extra pieces are counted as expected,
 * so they never show up as missing or as more than expected. Pure.
 */
export function returnLines(orders: { ref: string; lines: string[] }[], marks: ReturnMarks = {}, extras: ReturnExtras = {}): OpLine[] {
  const by = new Map<string, OpLine>();
  const put = (sku: string, n: number, d: number, x: number, l: number) => {
    const e = by.get(sku) ?? { sku, q: 0, exp: 0, r: 0, d: 0, x: 0 };
    e.exp = (e.exp ?? 0) + n; e.d = (e.d ?? 0) + d; e.x = (e.x ?? 0) + x; e.r = (e.r ?? 0) + n - d - x - l;
    by.set(sku, e);
  };
  for (const o of orders) {
    for (const [sku, n] of Object.entries(countOf(o.lines))) {
      const { d, x, l, p, as } = markOf(sku, n, marks[o.ref]?.[sku]);
      if (n > p) put(as || sku, n - p, d, x, l);   // what the customer kept was never expected back
    }
    for (const e of extras[o.ref] ?? []) {
      const n = Math.max(0, Math.floor(e.n || 0)); if (!n || !e.sku) continue;
      const d = Math.min(n, Math.max(0, Math.floor(e.d ?? 0))); const x = Math.min(n - d, Math.max(0, Math.floor(e.x ?? 0)));
      put(e.sku, n, d, x, 0);
    }
  }
  return [...by.values()];
}
export function expectedReturn(orderLines: string[][]): OpLine[] {
  const a: Record<string, number> = {};
  for (const ls of orderLines) for (const s of ls) a[s] = (a[s] ?? 0) + 1;
  return Object.keys(a).map((sku) => ({ sku, q: 0, exp: a[sku], r: a[sku], d: 0, x: 0 }));
}
