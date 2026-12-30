import seed from './seed.json';
import { usedPickupSheet } from '@/femini/domain/sheetNames';
import { actor, type Repo, type ShipResult } from './repo';
import type { OpDraft, ReturnReview, CancelInfo, Doc, Loc, Model, Move, Order, Pickup, Snapshot, Sku, Supply, SupplyEntry } from '@/femini/domain/types';
import { balancesFromMoves, movesPieces, qty, shortfalls, totalOwned } from '@/femini/domain/ledger';
import { consumption } from '@/femini/domain/supplies';
import { findByCode, skuLabel } from '@/femini/domain/orders';
import { itemMapper } from '@/femini/domain/pickup';
import { LOC_AR, skuPrefix } from '@/femini/domain/constants';
import { buildOp, keptWhole, KEPT_WHOLE, mkOrder, returnCode, returnLines, splitReturn, returnOrder, type OpHdr, type OpLine, type ReturnExtras, type ReturnMarks } from '@/femini/domain/ops';
import { buildHoldOut, buildHoldSettle, HOLD_REASON_AR, outstanding, type Hold } from '@/femini/domain/holds';
import { rowKey, supplyOnly, type Settlement } from '@/femini/domain/settle';
import { marketDrafts, MK_NAME, recipeId, stockFrom, sumPieces, type Channel, type MkPost, type PieceQty, type Recipe, withDraftCounts } from '@/femini/domain/market';
import { addDays, cairoDay, cairoToday } from '@/femini/domain/dates';
import { clearPhotos, getPhoto, putPhoto, shrinkImage } from './photos';
import { blobToDataUrl, squareImage } from './image';
import { exportMedia, replaceMedia } from './photos';
import { validateBackup } from './backup';
import type { Backend } from './cpanel/backend';
import type { OriginalFile, DayClose } from '@/femini/domain/types';
import { dayReport } from '@/femini/domain/reports';
import { COVER_DEFAULT, LEVELS_DEFAULT, levelsError, mfgId, TARGET_DEFAULT, type Levels, type MfgOrder } from '@/femini/domain/mfg';
import { deliveryDiff, fixDoc, fixedLines, fixShort, nextDeliveryNo, pcs, receivedLines, type DeliveryLine, type FactoryDelivery } from '@/femini/domain/delivery';
import { shopFixDoc, shopNotes } from '@/femini/domain/shop';
import { freeFold, isFreeSize, sizeCode, validSkuId } from '@/femini/domain/freeSize';
import { applyFac, emptyFac, facOf, type FacState } from '@/femini/domain/factory';

interface Catalog { skus: Sku[]; models: Model[]; archived: Record<string, true | { by: string; at: string }>; names: Record<string, string>; colors: { code: string; ar: string }[]; sizes: string[]; /** renamed models: first code -> present code. Everything stored goes by the first one; only `snapshot` and `allSkus` show the present one. */ ren?: Record<string, string>; hex?: Record<string, string>; /** Vendoor's names for colours: a model's first code -> { their name: ours } */ vc?: Record<string, Record<string, string>> }
export interface State {
  v: 2; mid: number; sid: number; moves: Move[]; pickups: Pickup[]; orders: Order[]; supplies: Supply[]; log: SupplyEntry[]; docs: Doc[]; seq: Record<string, number>; costs?: Record<string,{cost:number;price:number}>;
  images: Record<string, string | null>; cat: Catalog; drafts?: OpDraft[]; shops?: string[]; files?: OriginalFile[]; archivedPickups?: { pickup: Pickup; orders: Order[]; by?: string; at?: string; fresh?: string }[]; archivedDrafts?: OpDraft[]; closes?: DayClose[]; autoClose?: boolean; lastBackup?: string; holds?: Hold[]; settles?: Settlement[]; recipes?: Recipe[]; mkposts?: MkPost[];
  /** production orders (أوردرات التصنيع), one a day: domain/mfg.ts */
  mfg?: MfgOrder[];
  /** factory deliveries (توريدات المصنع): domain/delivery.ts */
  fdel?: FactoryDelivery[];
  /** the factory (المصنع / MRP): domain/factory.ts */
  fac?: FacState;
  /** shortage planning: a piece is short when it lasts fewer than `cover` days; make enough for `target` days */
  plan?: { cover: number; target: number };
  /** production by stock levels (domain/mfg.ts Levels) */
  levels?: Levels;
  /** server edition only: every day up to this date is closed (the server's single lock), and the next document id */
  lock?: string; did?: number;
}
const KEY = 'femini-web-demo-2';
const baseSkus: Sku[] = seed.skus.map((k) => ({ id: k.id, model: k.m, color: k.c, size: k.s, minAlert: k.min ?? 0 }));
const baseModels: Model[] = seed.models.map((m) => ({ code: m.code, name: m.name }));
const seedImg = (seed as unknown as { img?: Record<string, string> }).img ?? {};
const fail = (m: string): never => { throw new Error(m); };
const SERVER_BACKUP = 'النسخة الاحتياطية في نسخة السيرفر بتتاخد من cPanel (قاعدة البيانات وفولدر الملفات مع بعض).';

function fresh(): State {
  const moves: Move[] = []; let mid = 1;
  for (const k of seed.skus) if ((k.open ?? 0) > 0) moves.push({ id: mid++, ts: `${seed.asOf}T08:00:00Z`, date: seed.asOf, sku: k.id, qty: k.open!, from: 'EXT_OPEN', to: 'READY', type: 'OPN', doc: 'OPN-0001', by: 'system', note: 'رصيد افتتاحي من جرد 29-10' });
  const pickups: Pickup[] = []; const orders: Order[] = [];
  seed.pickups.forEach((p, i) => {
    const id = `P${i + 1}`; pickups.push({ id, label: p.label, date: cairoToday(), channel: 'VENDOOR', source: 'ملف فيندور 2-11-2026' }); // demo: the sample pickups are dated today
    for (const o of p.orders) orders.push({ ref: o.ref, waybill: String(o.wb), type: String(o.type).includes('استبدال') ? 'exchange' : 'new', gov: o.gov, total: o.total, lines: o.lines.slice(), unmapped: [], pickupId: id, status: 'open' });
  });
  const mk = (id: string, name: string, unit: string, pack: number, packName: string, min: number, rule: Supply['rule'], open: number) =>
    ({ s: { id, name, unit, pack, packName, minAlert: min, note: '', archived: false, rule } as Supply, open });
  const sup = [
    mk('FLY', 'فلاير الشحن', 'قطعة', 1, '', 300, { kind: 'order', qty: 1 }, 2000),
    mk('PKS', 'تغليف فيميني S', 'قطعة', 1, '', 100, { kind: 'range', qty: 1, from: 1, to: 2 }, 600),
    mk('PKM', 'تغليف فيميني M', 'قطعة', 1, '', 100, { kind: 'range', qty: 1, from: 3, to: 5 }, 600),
    mk('PKL', 'تغليف فيميني L', 'قطعة', 1, '', 100, { kind: 'range', qty: 1, from: 6, to: 0 }, 300),
    mk('CUP', 'كابات البرا', 'كاب', 24, 'كيس', 200, { kind: 'pieces', qty: 2, model: 'BR1' }, 960),
  ];
  let sid = 1; const log: SupplyEntry[] = sup.map((x) => ({ id: sid++, date: seed.asOf, item: x.s.id, qty: x.open, kind: 'open', why: 'رصيد افتتاحي تجريبي. عدّله بجرد', doc: null, by: 'system', reversed: false }));
  return { v: 2, mid, sid, moves, pickups, orders, supplies: sup.map((x) => x.s), log, docs: [], seq: { OPN: 1 }, images: {}, cat: { skus: [], models: [], archived: {}, names: {}, colors: [], sizes: [] } };
}
function load(): State {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); if (raw) { const s = JSON.parse(raw) as State; if (s && s.v === 2) return s; } } catch { /* unreadable: kept below */ }
  if (raw) {
    // Something is stored but it cannot be used (damaged, or written by another version). The next save would overwrite it with an
    // empty system, so keep the original text first. It can be recovered from the browser storage key below.
    try { const k = `${KEY}-unreadable`; localStorage.setItem(localStorage.getItem(k) === null || localStorage.getItem(k) === raw ? k : `${k}-${Date.now()}`, raw); } catch { /* no room left to keep it */ }
    console.error('[femini] saved data could not be read; a copy was kept under "' + KEY + '-unreadable"');
  }
  return fresh();
}

/** `backend`: the server edition (PHP + MySQL). Without it the state lives in this browser (localStorage + IndexedDB). */
export function createMemoryRepo(backend?: Backend): Repo {
  let S = backend ? backend.current() : load();
  let baseline = backend ? null : localStorage.getItem(KEY);
  let dirty = false;        // server edition: the action changed the state and must be sent
  let skipAuto = false;
  // The last snapshot, handed out again while nothing changed: building one copies every order and move, and the pages
  // recompute everything from a new copy, so doing it on every page change made moving between pages slow. Any action, any
  // save, anything new from the server and a new day make a fresh one.
  let stamp = 0; let cached: { stamp: number; today: string; snap: Snapshot } | null = null;
  const guard = () => { if (backend) return; if (localStorage.getItem(KEY) !== baseline) { S = load(); baseline = localStorage.getItem(KEY); throw new Error('البيانات تغيّرت في تبويب آخر. أعد تحميل الصفحة قبل التسجيل.'); } };
  const save = () => { stamp++; if (backend) { dirty = true; return; } guard(); try { const next = JSON.stringify(S); localStorage.setItem(KEY, next); baseline = next; } catch { S = load(); throw new Error('لم تُحفظ العملية؛ مساحة المتصفح غير كافية. نزّل نسخة احتياطية وفرّغ مساحة.'); } };
  const inWindow = (date: string) => { const t = cairoToday(); if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > t) fail('لا يمكن أن يكون التاريخ في المستقبل'); };   // any past day is fine (a closed day too: closing only records the report)
  // Closing a day records its report only: a closed day stays open for recording and editing (it used to refuse them)
  const unlocked = (_date = cairoToday()) => { guard(); };
  // the server edition keeps every photo and original on the server (uploaded right after the action is accepted)
  const keepPhoto = backend ? async (_path: string, _blob: Blob) => {} : putPhoto;
  // the browser edition keeps a display copy; the server edition does not (it shrinks only what it uploads)
  const keepShrunk = backend ? async (_path: string, _file: File) => {} : async (path: string, file: File) => putPhoto(path, await shrinkImage(file));
  /** photos go to the server as a 2000px JPEG: a phone picture is 3–6 MB and the upload + server thumbnail took seconds */
  const forUpload = async (file: File, kind: string): Promise<File> => {
    if (!['photo', 'cancel'].includes(kind) || !file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 700_000) return file;
    const b = await shrinkImage(file, 2000); return b === file ? file : new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  };
  const original = async (owner: string, kind: string, file?: File | null) => {
    if (!file) return;
    if (backend) {
      file = await forUpload(file, kind);
      if (kind === 'pickup') backend.queueFile({ type: 'pickup', id: owner }, 'pickup', file);
      else if (kind === 'scan') backend.queueFile({ type: 'doc', no: owner }, 'scan', file);
      else if (kind === 'cancel') backend.queueFile({ type: 'order', ref: owner }, 'cancel', file);
      else if (kind === 'settle') backend.queueFile({ type: 'settle', id: owner }, 'doc_file', file);
      else if (kind === 'sheet') backend.queueFile({ type: 'doc', no: owner }, 'doc_file', file);   // a returns sheet kept as the original
      else backend.queueFile({ type: 'doc', no: owner }, 'doc_photo', file);
      return;
    }
    const id = `${owner}-${kind}-${Date.now()}`; const path = `originals/${id}`;
    await keepPhoto(path, file); S.files ??= []; S.files.push({ id, owner, kind, path, name: file.name, mime: file.type, size: file.size, at: new Date().toISOString() });
  };
  const report = (date: string) => dayReport({ moves: S.moves, orders: S.orders, pickups: S.pickups, docs: S.docs } as Snapshot, date);
  const closeRecord = (date: string, auto: boolean): DayClose => { const r = report(date); return { date, at: new Date().toISOString(), by: auto ? 'system' : actor(), auto, status: 'closed', summary: r.summary, report: { requestedOrders: r.requestedOrders, open: r.open, blocked: r.blocked, team: r.team } }; };
  const docNo = (t: string) => { S.seq[t] = (S.seq[t] ?? 0) + 1; return `${t}-${String(S.seq[t]).padStart(4, '0')}`; };
  const bal = () => balancesFromMoves(S.moves);
  // every stock move goes through here: a batch that would leave any place below zero is refused (the action rolls back)
  const post = (rows: Omit<Move, 'id' | 'ts'>[]) => {
    const short = shortfalls(bal(), rows);
    if (short.length) { const m = new Map(allSkus().map((x) => [x.id, x])); fail(`الرصيد لا يسمح: ${short.map((x) => `${skuLabel(m, x.sku)} (${LOC_AR[x.loc] ?? x.loc} ${x.have})`).join('، ')}`); }
    for (const r of rows) S.moves.push({ ...r, id: S.mid++, ts: new Date().toISOString() });
  };
  // Amazon / noon returns: the line that left and is still open, the pieces as they came, and the MKR that moves them
  const openMarketReturn = (id: string): MkPost => {
    const p = (S.mkposts ?? []).find((x) => x.id === id); if (!p) fail('السطر ده مش متسجل خروجه');
    if (p!.wait) fail('السطر ده لسه مستني (الرصيد لا يسمح) وما اتخصمش؛ أكّد خروجه الأول.');
    if (p!.ret) fail('المرتجع ده اتسجل قبل كده');
    return p!;
  };
  const marketReturnRows = (got: (PieceQty & { to: string })[]) => {
    const TO = ['READY', 'DIRTY', 'SCRAP'];
    const rows = got.filter((x) => x.qty > 0).map((x) => ({ sku: x.sku, qty: x.qty, to: x.to }));
    if (!rows.length) fail('اكتب القطع اللي وصلت');
    if (rows.some((x) => !Number.isInteger(x.qty) || !TO.includes(x.to))) fail('كل قطعة لازم يبقى ليها عدد صحيح ومكان (جاهز، نضافة، هالك)');
    const skus = new Set(allSkus().map((k) => k.id)); const bad = rows.find((x) => !skus.has(x.sku)); if (bad) fail(`الصنف ${bad.sku} مش في الكتالوج`);
    return rows;
  };
  const postMarketReturn = (p: MkPost, rows: (PieceQty & { to: string })[], note: string, today: string, extra: Record<string, string>) => {
    const no = docNo('MKR'); const at = new Date().toISOString(); const ch = MK_NAME[p.ch];
    post(rows.map((x) => ({ date: today, sku: x.sku, qty: x.qty, from: 'EXT_CH' as const, to: x.to as 'READY' | 'DIRTY' | 'SCRAP', type: 'MKR', doc: no, by: actor(), note: `مرتجع ${ch} · ${p.order}${note ? ` · ${note}` : ''}` })));
    const total = rows.reduce((a, x) => a + x.qty, 0);
    S.docs.push({ no, type: 'MKR', date: today, by: actor(), status: 'done', hdr: { ch: p.ch, order: p.order, code: p.code, line: p.id, note, pieces: total, ...extra, ...(extra.countedBy ? { approvedBy: actor() } : {}), moves: rows.map((x) => ({ sku: x.sku, qty: x.qty, from: 'EXT_CH', to: x.to })) }, lines: rows.map((x) => ({ sku: x.sku, qty: x.qty })), attachment: null });
    p.ret = { how: 'received', doc: no, at, by: actor(), pieces: rows, note }; delete p.count;
    save(); return { doc: no, pieces: total };
  };
  /** orders of a return that the late sheet never said left: their exit is recorded first, in the same action, so the pieces are not added to a stock they never left */
  const exitsFirst = async (h: OpHdr) => {
    const out = (h.refs ?? []).flatMap((ref) => { const l = h.mk![ref]; return l?.out && !(S.mkposts ?? []).some((x) => x.id === ref) ? [{ id: ref, ch: l.ch, order: l.order, code: l.code, ...l.out }] : []; });
    for (const ch of [...new Set(out.map((x) => x.ch))]) await api.postMarketShip({ ch, items: out.filter((x) => x.ch === ch), hand: true });
    const short = out.filter((x) => (S.mkposts ?? []).find((p) => p.id === x.id)?.wait); if (short.length) fail(`الأوردر ${[...new Set(short.map((x) => x.order))].join('، ')}: الشيت لسه ما سجّلش خروجه، والرصيد لا يسمح نسجّل خروجه قبل رجوعه. ظبّط رصيد القطع الأول.`);
  };
  /** the lines of a return, made again from its orders and their marks */
  const returnPart = (h: OpHdr): OpLine[] => returnLines((h.refs ?? []).map((ref) => returnOrder(h, ref, (r) => S.orders.find((o) => o.ref === r) ?? (S.archivedPickups ?? []).flatMap((a) => a.orders).find((o) => o.ref === r)) ?? fail(`الأوردر ${ref} مش موجود`)).map((o) => ({ ref: o.ref, lines: o.lines })), h.marks, h.extras);
  /** a return recorded the way it was before 26-12-2026 (one line, no marks): the pieces it held, each marked where it went */
  const oldMarketReturn = (d: Doc, moves: Move[]): OpHdr => {
    const ref = String(d.hdr.line ?? ''); const marks: Record<string, { d?: number; x?: number }> = {}; const lines: string[] = [];
    for (const m of moves) { for (let i = 0; i < m.qty; i++) lines.push(m.sku); const k = m.to === 'DIRTY' ? 'd' : m.to === 'SCRAP' ? 'x' : null; if (k) (marks[m.sku] ??= {})[k] = (marks[m.sku]?.[k] ?? 0) + m.qty; }
    return { refs: [ref], mk: { [ref]: { ch: d.hdr.ch as MkPost['ch'], order: String(d.hdr.order ?? ''), code: String(d.hdr.code ?? ''), lines } }, marks: { [ref]: marks } };
  };
  const supPush = (item: string, q: number, kind: SupplyEntry['kind'], why: string, doc: string | null = null, date = cairoToday()): SupplyEntry => {
    const e: SupplyEntry = { id: S.sid++, date, item, qty: q, kind, why, doc, by: actor(), reversed: false }; S.log.push(e); return e;
  };
  const supBal = (id: string) => S.log.reduce((a, e) => a + (e.item === id ? e.qty : 0), 0);
  /** stock lines as whole pieces, one line per variant; a fraction or a negative quantity is refused, zero lines dropped */
  const pieces = (lines: { sku: string; qty: number }[]) => {
    const t: Record<string, number> = {};
    for (const l of lines) { if (!Number.isInteger(l.qty) || l.qty < 0) fail(`الكمية لازم تكون عدد قطع صحيح موجب (${l.sku}: ${l.qty})`); if (l.qty) t[l.sku] = (t[l.sku] ?? 0) + l.qty; }
    return Object.entries(t).map(([sku, qty]) => ({ sku, qty }));
  };
  /** an order whose every piece stayed with the customer is a delivered order: it cannot be in a return */
  const notKeptWhole = (h: OpHdr) => {
    if (!Object.values(h.marks ?? {}).some((m) => Object.values(m ?? {}).some((x) => (x.p ?? 0) > 0))) return;
    const known = new Map([...(S.archivedPickups ?? []).flatMap((a) => a.orders), ...S.orders].map((o) => [o.ref, o]));
    const all = (h.refs ?? []).filter((r) => { const o = returnOrder(h, r, (x) => known.get(x)); return !!o && keptWhole(o.lines, h.marks?.[r], h.extras?.[r]); });
    if (all.length) fail(KEPT_WHOLE(all.map((r) => returnCode(h, r))));
  };
  /** the Amazon / noon lines of a return: each one left, is not back yet, and is what the return says it is. Its lines are made again from the marks. */
  const marketLines = (h: OpHdr): OpLine[] => {
    const skus = new Set(allSkus().map((k) => k.id));
    const orders = (h.refs ?? []).map((ref) => {
      const l = h.mk?.[ref]; const p = l?.out && !(S.mkposts ?? []).some((x) => x.id === ref) ? { order: l.order } : openMarketReturn(ref); if (!l || l.order !== p.order || !l.lines.length) return fail(`المرتجع ${p.order} ناقص بياناته. افتحه تاني من صفحة أمازون ونون.`);
      const bad = [...l.lines, ...(h.extras?.[ref] ?? []).map((e) => e.sku), ...Object.values(h.marks?.[ref] ?? {}).map((m) => m.as ?? '')].find((s) => s && !skus.has(s)); if (bad) fail(`الصنف ${bad} مش في الكتالوج`);
      return { ref, lines: l.lines };
    });
    return returnLines(orders, h.marks, h.extras);
  };
  const agg = (lines: string[]) => { const a: Record<string, number> = {}; for (const s of lines) a[s] = (a[s] ?? 0) + 1; return a; };
  const shownOf = (m: string): string => (S.cat.ren && Object.hasOwn(S.cat.ren, m) ? S.cat.ren[m] : m);
  /** a model's first code (what the stored data goes by) from the code shown now */
  const firstOf = (m: string): string => Object.entries(S.cat.ren ?? {}).find(([, now]) => now === m)?.[0] ?? m;
  const allSkus = (): Sku[] => { const plain = baseSkus.concat(S.cat.skus); const vc = S.cat.vc ?? {};
    const all = Object.keys(vc).length ? plain.map((k) => { const v = Object.hasOwn(vc, k.model) ? Object.keys(vc[k.model]).filter((x) => vc[k.model][x] === k.color) : []; return v.length ? { ...k, vc: v } : k; }) : plain;
    return Object.keys(S.cat.ren ?? {}).length ? all.map((k) => { const now = shownOf(k.model); return now === k.model ? k : { ...k, model: now, was: k.model }; }) : all; };
  /** is this code any model's, now or before it was renamed? `but`: the first code of the model that may keep it */
  const codeTaken = (c: string, but?: string): boolean => baseModels.concat(S.cat.models).some((m) => m.code !== but && [m.code, shownOf(m.code)].some((x) => x.toUpperCase() === c.toUpperCase()));
  const pickHex = (hex?: Record<string, string>) => { for (const [c, h] of Object.entries(hex ?? {})) if (c.trim() && /^#[0-9a-f]{6}$/i.test(h)) (S.cat.hex ??= {})[c.trim()] = h.toLowerCase(); };
  /** a delivery's lines: whole positive numbers, one line an item, catalog items only */
  const deliveryLines = (raw: { sku: string; q: number }[]) => {
    const lines = pieces(raw.map((l) => ({ sku: l.sku, qty: l.q }))).filter((l) => l.qty > 0).map((l) => ({ sku: l.sku, q: l.qty }));
    if (!lines.length) fail('اكتب القطع اللي اتبعتت.');
    const known = new Set(allSkus().filter((k) => !S.cat.archived[k.id]).map((k) => k.id)); if (lines.some((l) => !known.has(l.sku))) fail('في صنف مش موجود.');
    return lines;
  };
  /** an objection never takes an item below zero: said by name, with the least that can stay (domain/delivery.ts fixShort) */
  const fixFits = (was: DeliveryLine[], now: DeliveryLine[]) => {
    const b = bal(); const short = fixShort(was, now, (sku) => qty(b, sku, 'READY')); if (!short.length) return;
    const m = new Map(allSkus().map((k) => [k.id, k])); fail(`التعديل هيخلي الرصيد بالسالب: ${short.map((x) => `${skuLabel(m, x.sku)} الجاهز ${x.have} والمطلوب يتشال ${x.need}`).join('، ')}`);
  };
  const newDeliveryId = (day: string) => { const n = (S.fdel ?? []).filter((x) => x.day === day).length + 1; let id = `FD-${day}-${n}`; while ((S.fdel ?? []).some((x) => x.id === id)) id = `${id}b`; return id; };
  const modelOf = (s: string) => { const k = allSkus().find((x) => x.id === s); return k?.was ?? k?.model ?? ''; };   // the first code: the supplies' rules go by it
  const colorCode = (ar: string): string => {
    const f = seed.colors.find((c) => c.ar === ar) ?? S.cat.colors.find((c) => c.ar === ar); if (f) return f.code;
    const used = new Set([...seed.colors, ...S.cat.colors].map((c) => c.code)); let n = S.cat.colors.length + 1; while (used.has(`X${n}`)) n++;
    S.cat.colors.push({ code: `X${n}`, ar }); return `X${n}`;
  };
  const demandOf = (id: string) => S.orders.reduce((a, o) => a + (o.status === 'open' ? o.lines.filter((l) => l === id).length : 0), 0);
  // Links the items of open orders that could not be matched when the pickup was imported (unknown code, or a model added to the
  // catalog later). Only open orders: a shipped one already left the stock without them.
  const relink = (): number => {
    const map = itemMapper(allSkus().filter((k) => !S.cat.archived[k.id]), seed.alias as Record<string, string>); let n = 0;
    for (const o of S.orders) {
      if (o.status !== 'open' || !o.unmapped.length) continue; const keep: unknown[] = [];
      for (const u of o.unmapped) {
        if (Array.isArray(u) && u.length === 4) { const [code, size, color, q] = u as [string, string, string, number]; const { id } = map(code, size, color); if (id && Number.isInteger(+q) && +q > 0) { for (let i = 0; i < +q; i++) o.lines.push(id); n++; continue; } }
        keep.push(u);
      }
      o.unmapped = keep;
    }
    return n;
  };
  // pieces of a variant still outside on an open hold: they come back into the warehouse later, so the variant must stay
  const heldOf = (id: string) => (S.holds ?? []).reduce((a, h) => a + (h.status === 'open' ? outstanding(h)[id] ?? 0 : 0), 0);
  const blockers = (id: string): string | null => (totalOwned(bal(), id) !== 0 ? `${id}: عليه رصيد` : demandOf(id) ? `${id}: عليه طلب مفتوح` : heldOf(id) ? `${id}: عليه ${heldOf(id)} قطعة برا في هولد مفتوح. لو رجعت سجّل رجوعها، ولو مش راجعة اخصمها نهائي من الهولد بصورة، وبعدين امسح الصنف` : null);

  const api: Repo = {
    mode: backend ? 'server' : 'memory',
    async snapshot(): Promise<Snapshot> {
      if (backend) {
        const fresh = await backend.refresh(); if (fresh) { S = fresh; stamp++; }
        // The server keeps one lock date (every day up to it is closed). At midnight the past days close by themselves, but a
        // day reopened today stays open until tomorrow.
        if (S.autoClose !== false && !skipAuto) {
          const today = cairoToday(); const y = addDays(today, -1); const lock = S.lock ?? '';
          if (lock < y) {
            let last = lock;
            for (let d = lock ? addDays(lock, 1) : addDays(today, -7); d <= y; d = addDays(d, 1)) {
              const rec = (S.closes ?? []).filter((c) => c.date === d).at(-1);
              if (rec && rec.status === 'reopened' && cairoDay(rec.reopenedAt ?? rec.at) === today) break;
              if (S.moves.some((m) => m.date === d) && !(rec && rec.status === 'closed')) { S.closes ??= []; S.closes.push(closeRecord(d, true)); }
              last = d;
            }
            if (last !== lock) { S.lock = last; save(); }
          }
        }
      } else if (S.autoClose !== false) {
        const today = cairoToday(); let changed = false; S.closes ??= [];
        // A day reopened today stays open until tomorrow (it was compared with the close time, so a day closed before today was
        // closed again right after reopening and could not be corrected).
        for (let i=1;i<=7;i++) { const date=addDays(today,-i); if (!S.moves.some((m)=>m.date===date) || S.closes.some((c)=>c.date===date&& (c.status==='closed' || cairoDay(c.reopenedAt ?? c.at)===today))) continue; S.closes.push(closeRecord(date,true)); changed=true; }
        if (changed) save();
      }
      if (cached && cached.stamp === stamp && cached.today === cairoToday()) return cached.snap;
      const at = stamp;
      const all = allSkus(); const skus = all.filter((k) => !S.cat.archived[k.id]); const archivedSkus = all.filter((k) => S.cat.archived[k.id]);
      const archivedSkuBy = Object.fromEntries(archivedSkus.map((k) => { const v = S.cat.archived[k.id]; return [k.id, typeof v === 'object' ? v.by : '']; }));
      const active = new Set(skus.map((k) => k.model));
      const modelOf = (m: Model) => ({ code: shownOf(m.code), name: S.cat.names[m.code] ?? m.name, image: m.code in S.images ? S.images[m.code] : seedImg[m.code] ?? null });
      const models = baseModels.concat(S.cat.models).filter((m) => active.has(shownOf(m.code))).map(modelOf);
      // removed models keep their name and photo for the archive list
      const gone = new Set(archivedSkus.map((k) => k.model).filter((c) => !active.has(c)));
      const archivedModels = baseModels.concat(S.cat.models).filter((m) => gone.has(shownOf(m.code))).map(modelOf);
      const sizes = [...new Set([...seed.sizes, ...S.cat.sizes])];
      const colors = [...seed.colors, ...S.cat.colors];
      // copies, so React Query's structural sharing can see in-place edits of the demo state
      const c = structuredClone({ drafts: S.drafts ?? [], shops: S.shops ?? [], pickups: S.pickups, orders: S.orders, supplies: S.supplies, supplyLog: S.log, docs: S.docs, moves: S.moves.slice().reverse() });
      for (const s of c.supplies) if (s.rule.kind === 'pieces' && s.rule.model) s.rule.model = shownOf(s.rule.model);
      const snap: Snapshot = { today: cairoToday(), hex: { ...(S.cat.hex ?? {}) }, models, archivedModels, skus, archivedSkus, archivedSkuBy, balances: bal(), ...c, colors, sizes, files: structuredClone(S.files ?? []), archivedPickups: structuredClone(S.archivedPickups ?? []), archivedDrafts: structuredClone(S.archivedDrafts ?? []), holds: structuredClone(S.holds ?? []), settles: (S.settles ?? []).map((x) => supplyOnly(structuredClone(x))), recipes: structuredClone(S.recipes ?? []), mkposts: withDraftCounts(structuredClone(S.mkposts ?? []), S.drafts ?? []), mfg: structuredClone(S.mfg ?? []), deliveries: structuredClone((S.fdel ?? []).filter((x) => x.status !== 'draft')), deliveryDrafts: structuredClone((S.fdel ?? []).filter((x) => x.status === 'draft')).sort((a, b) => b.at.localeCompare(a.at)), plan: { cover: S.plan?.cover ?? COVER_DEFAULT, target: S.plan?.target ?? TARGET_DEFAULT, lv: { ...(S.levels ?? LEVELS_DEFAULT) } }, closes: structuredClone(S.closes ?? []), autoClose: S.autoClose ?? true, lastBackup: S.lastBackup ?? null, costs: Object.fromEntries(Object.entries(structuredClone(S.costs??{})).map(([m, v]) => [shownOf(m), v])), fac: facOf(structuredClone(S.fac ?? emptyFac())), ...(backend ? { lock: S.lock ?? '' } : {}) };
      cached = { stamp: at, today: snap.today, snap }; return snap;
    },
    async importPickup(i) {
      inWindow(i.date); unlocked(i.date);
      // the same sheet never goes in twice: by its file name (live pickups AND archived ones), and by its orders (live AND archived)
      const used = usedPickupSheet(i.source, S.pickups, S.archivedPickups ?? []);
      if (used) fail(`الشيت ده اترفع قبل كده: ${used.label} بتاريخ ${used.date}${used.archived ? ' (مؤرشف)' : ''}`);
      const have = new Set([...S.orders.map((o) => o.ref), ...(S.archivedPickups ?? []).flatMap((a) => a.orders.map((o) => o.ref))]);
      const fresh: typeof i.orders = []; let d = 0;
      for (const o of i.orders) { if (have.has(o.ref)) { d++; continue; } have.add(o.ref); fresh.push(o); }
      if (!fresh.length) fail('كل الأوردرات اللي في الشيت ده موجودة قبل كده (في بيك أب حالي أو مؤرشف).');
      const id = `P${[...S.pickups, ...(S.archivedPickups ?? []).map((a) => a.pickup)].reduce((a, p) => Math.max(a, +p.id.slice(1) || 0), 0) + 1}`;
      S.pickups.push({ id, label: i.label, date: i.date, channel: i.channel, source: i.source });
      for (const o of fresh) S.orders.push({ ...o, pickupId: id, status: 'open' });
      await original(id, 'pickup', i.file); save(); return { pickup: id, imported: fresh.length, duplicates: d };
    },
    async shipOrders({ refs, employee, source, file, date: day, ...rest }): Promise<ShipResult> {
      // `as`: internal use by redateShipment only (an admin moving a sheet to its real day keeps the original scanner)
      const as = (rest as { as?: { employee: string; redateOf: string } }).as;
      const today = cairoToday(); const date = day ?? today;
      // an open order of a hidden (archived) pickup ships too, as a return finds it: it is marked in its archive, and taken out
      // of the stock only on or after the day of the «بداية جديدة» count that archived it (it was still on the shelf then)
      const live = new Set(S.orders.map((o) => o.ref));
      const archived = (S.archivedPickups ?? []).flatMap((x) => x.orders.filter((o) => refs.includes(o.ref) && o.status === 'open' && !live.has(o.ref)).map((o) => ({ o, x })));
      const counted = archived.filter(({ x }) => (/(\d{4}-\d{2}-\d{2})/.exec(x.fresh ?? '')?.[1] ?? '') > date);
      if (counted.length) fail(`أوردرات من بيك أب قديم اتأرشف مع «بداية جديدة» بعد ${date}، قطعها اتعدّت في الجرد: ${counted.map(({ o }) => o.ref).join('، ')}`);
      if (!as) inWindow(date); unlocked(date);
      const emp = employee.trim(); if (!emp) fail('أدخل اسم الموظف'); const scanner = as?.employee ?? emp;
      const os = [...S.orders.filter((o) => refs.includes(o.ref) && o.status === 'open'), ...archived.map(({ o }) => o)]; if (!os.length) fail('لا توجد أوردرات مفتوحة ضمن المحدد');
      // Pieces that are not in the catalog could never leave the stock: the order would ship with part of it uncounted.
      const bad = os.filter((o) => o.unmapped.length); if (bad.length) fail(`أوردرات فيها أصناف مش متعرّفة، صحّحها الأول: ${bad.map((o) => o.ref).join('، ')}`);
      // an order cannot leave before the day its pickup was requested
      const pickupOf = (o: Order) => S.pickups.find((p) => p.id === o.pickupId) ?? archived.find((y) => y.o === o)?.x.pickup;
      const early = os.filter((o) => (pickupOf(o)?.date ?? '') > date);
      if (early.length) fail(`أوردرات البيك أب بتاعها بتاريخ بعد ${date}: ${early.map((o) => o.ref).join('، ')}`);
      // a past day's sheet is stamped at midday Cairo of that day, so every report puts it on the right day
      const at = date === today ? new Date().toISOString() : new Date(`${date}T10:00:00Z`).toISOString();
      const doc = docNo('SCN'); const a = agg(os.flatMap((o) => o.lines));
      post(Object.keys(a).map((sku) => ({ date, sku, qty: a[sku], from: 'READY' as const, to: 'EXT_CH' as const, type: 'SCN', doc, by: emp, note: `سكان: ${emp} (${source})` })));
      const sup: Record<string, number> = {};
      for (const o of os) { o.status = 'shipped'; o.shippedBy = scanner; o.shippedAt = at; o.shipDoc = doc; for (const c of consumption(o.lines, S.supplies, modelOf)) sup[c.item] = (sup[c.item] ?? 0) + c.qty; }
      for (const item of Object.keys(sup)) supPush(item, -sup[item], 'auto', `سكان ${emp}: ${os.length} أوردر`, doc, date);
      const pieces = os.reduce((x, o) => x + o.lines.length, 0);
      S.docs.push({ no: doc, type: 'SCN', date, by: emp, status: 'done', hdr: { employee: scanner, source, orders: os.length, pieces, ...(as ? { redateOf: as.redateOf } : {}), ...(date !== today ? { recordedAt: new Date().toISOString() } : {}) }, lines: [] });
      const b = bal(); const negative = Object.keys(a).map((sku) => ({ sku, ready: qty(b, sku, 'READY') })).filter((x) => x.ready < 0);
      await original(doc, 'scan', file); save(); return { doc, shipped: os.length, pieces, negative };
    },
    async reverseShipment(doc) {
      unlocked();
      const rev = `${doc} (عكس)`; if (S.moves.some((m) => m.doc === rev) || S.docs.some((x) => x.no === doc && x.status === 'reversed')) fail('تم عكس العملية مسبقًا');
      const orig = S.moves.filter((m) => m.doc === doc && m.type === 'SCN'); if (!orig.length) fail('مستند غير معروف');
      // Put back only the pieces that are still out because of this sheet: orders still shipped from it, and orders cancelled
      // without taking their stock back (also in archived pickups). Pieces already back (a customer return, a cancellation that
      // returned the stock, an order restored to open) are never put back a second time. Cancelled orders stay cancelled.
      const linked = [...S.orders, ...(S.archivedPickups ?? []).flatMap((a) => a.orders)].filter((o) => o.shipDoc === doc);
      const stillOut = linked.filter((o) => !o.returned && (o.status === 'shipped' || (o.status === 'cancelled' && o.cancel?.was === 'shipped' && !o.cancel.returned)));
      const out: Record<string, number> = {}; for (const o of stillOut) for (const s of o.lines) out[s] = (out[s] ?? 0) + 1;
      const undo = orig.map((m) => { const t = Math.min(m.qty, out[m.sku] ?? 0); out[m.sku] = (out[m.sku] ?? 0) - t; return { m, q: t }; }).filter((x) => x.q > 0);
      post(undo.map(({ m, q }) => ({ date: cairoToday(), sku: m.sku, qty: q, from: m.to, to: m.from, type: 'SCN', doc: rev, by: actor(), note: `عكس ${doc}` })));
      // shipped orders reopen; an open order still linked (data saved before restoring cleared the link) just loses the link
      for (const o of linked) if ((o.status === 'shipped' && !o.returned) || o.status === 'open') { o.status = 'open'; o.shippedBy = null; o.shippedAt = null; o.shipDoc = null; }
      // packaging comes back for the same orders whose pieces come back
      const refund: Record<string, number> = {}; for (const o of stillOut) for (const c of consumption(o.lines, S.supplies, modelOf)) refund[c.item] = (refund[c.item] ?? 0) + c.qty;
      for (const e of S.log.filter((x) => x.doc === doc && x.kind === 'auto' && !x.reversed)) {
        const give = Math.min(-e.qty, refund[e.item] ?? 0); refund[e.item] = (refund[e.item] ?? 0) - give;
        if (give > 0) supPush(e.item, give, 'rev', `reverse ${doc}`, rev); e.reversed = true;
      }
      const d = S.docs.find((x) => x.no === doc); if (d) d.status = 'reversed';
      save();
    },
    async receiveStock({ lines: raw, date, ref, declared, photo }) {
      unlocked(date);
      const lines = pieces(raw);                     // whole pieces only; what is posted is exactly what is checked
      const total = lines.reduce((a, l) => a + l.qty, 0);
      if (total <= 0) fail('لا توجد قطع'); if (declared !== total) fail(`الإجمالي المكتوب في الورقة (${declared}) لا يساوي المضاف (${total})`);
      const today = cairoToday(); if (date > today) fail('لا يمكن أن يكون التاريخ في المستقبل');
      const no = docNo('RCV'); const path = `documents/${no}.jpg`; await keepShrunk(path, photo); await original(no, 'photo', photo);
      post(lines.filter((l) => l.qty > 0).map((l) => ({ date, sku: l.sku, qty: l.qty, from: 'EXT_FACTORY' as const, to: 'READY' as const, type: 'RCV', doc: no, by: actor(), note: `استلام ${ref}` })));
      S.docs.push({ no, type: 'RCV', date, by: actor(), status: 'done', hdr: { ref, declared }, lines, attachment: path }); save(); return { doc: no, pieces: total };
    },
    /**
     * Undoes a receipt recorded by mistake: its pieces go back out ("<no> (عكس)", on the receipt's own day, so that day nets to
     * zero and no other day changes) and the document is marked reversed; it stays in the ledger. Needs that day open, and the
     * pieces still in stock (a piece already shipped or moved on cannot be taken back).
     */
    /**
     * The factory writes what it sent (توريدات المصنع); nothing moves until the warehouse receives it. From a draft (`draft`),
     * the draft itself becomes the delivery: it gets its number, today's day and the sender's name.
     */
    async sendDelivery({ lines: raw, note, draft }) {
      guard();
      const lines = deliveryLines(raw);
      const at = new Date().toISOString(); const day = cairoToday();
      S.fdel ??= [];
      const was = draft ? S.fdel.find((x) => x.id === draft) : undefined;
      if (draft && was?.status !== 'draft') fail('المسودة دي اتبعتت أو اتمسحت؛ حدّث الصفحة.');
      const no = nextDeliveryNo(S.fdel);
      if (was) { Object.assign(was, { no, day, at, by: actor(), lines, note: (note ?? '').trim().slice(0, 500), status: 'sent', notes: [] }); save(); return was.id; }
      const id = newDeliveryId(day);
      S.fdel.push({ id, no, day, at, by: actor(), lines, note: (note ?? '').trim().slice(0, 500), status: 'sent', notes: [] });
      save(); return id;
    },
    /**
     * Saves what the factory wrote so far as a draft (no number, nothing counts, the warehouse is not told), for anyone who
     * sends deliveries to carry on later. Saving again over the same draft (`id`) replaces it.
     */
    async saveDeliveryDraft({ id, lines: raw, note }) {
      guard();
      const lines = deliveryLines(raw);
      const at = new Date().toISOString(); const day = cairoToday();
      S.fdel ??= [];
      const x = id ? S.fdel.find((d) => d.id === id) : undefined;
      if (x) {
        if (x.status !== 'draft') fail('المسودة دي اتبعتت أو اتمسحت؛ حدّث الصفحة.');
        Object.assign(x, { at, by: actor(), lines, note: (note ?? '').trim().slice(0, 500) }); save(); return x.id;
      }
      // the form names its draft when it opens, so saving twice (or saving, then closing) never makes two drafts
      const nid = id && /^FD-[\w-]{3,60}$/.test(id) ? id : newDeliveryId(day);
      S.fdel.push({ id: nid, day, at, by: actor(), lines, note: (note ?? '').trim().slice(0, 500), status: 'draft', notes: [] });
      save(); return nid;
    },
    /** The factory takes back a delivery it wrote by mistake, while the warehouse has not answered it. */
    async deleteDelivery(id) {
      guard();
      const x = (S.fdel ?? []).find((d) => d.id === id); if (!x) fail('التوريد ده مش موجود.');
      if (x!.status !== 'sent' && x!.status !== 'draft') fail('المخزن استلم التوريد ده؛ ما ينفعش يتشال.');
      S.fdel = (S.fdel ?? []).filter((d) => d.id !== id); save();
    },
    /**
     * The warehouse's answer to a delivery, once: all of it, part of it (the pieces counted, never more than sent), or none.
     * What came goes into the ready stock today as a receipt («استلام <id>»); none moves nothing. The photo of the signed
     * paper is kept when given.
     */
    async receiveDelivery({ id, kind, got, note, photo }) {
      const x = (S.fdel ?? []).find((d) => d.id === id); if (!x) fail('التوريد ده مش موجود.');
      if (x!.status !== 'sent') fail('التوريد ده اتستلم قبل كده.');
      if (backend && x!.by === actor()) fail('اللي بعت التوريد ما ينفعش يأكد استلامه؛ حد تاني من المخزن يأكده.');
      if (kind === 'none' && !(note ?? '').trim()) fail('اكتب ليه ما اتستلمش.');
      const date = cairoToday(); unlocked(date);
      const r = receivedLines(x!, kind, got); if ('err' in r) fail(r.err);
      { const known = new Set(allSkus().filter((k) => !S.cat.archived[k.id]).map((k) => k.id)); if ((r as { lines: { sku: string }[] }).lines.some((l) => !known.has(l.sku))) fail('في صنف مش موجود في الكتالوج.'); }
      const { lines, status } = r as Exclude<typeof r, { err: string }>;
      const at = new Date().toISOString(); let doc: string | null = null;
      if (lines.length) {
        doc = docNo('RCV'); let attachment: string | null = null;
        if (photo) { attachment = `documents/${doc}.jpg`; await keepShrunk(attachment, photo); await original(doc, 'photo', photo); }
        post(lines.map((l) => ({ date, sku: l.sku, qty: l.q, from: 'EXT_FACTORY' as const, to: 'READY' as const, type: 'RCV', doc: doc!, by: actor(), note: `استلام ${id}` })));
        S.docs.push({ no: doc, type: 'RCV', date, by: actor(), status: 'done', hdr: { ref: id, delivery: id, declared: pcs(x!.lines), sent: pcs(x!.lines) }, lines: lines.map((l) => ({ sku: l.sku, qty: l.q })), attachment });
      }
      x!.status = status; x!.recv = { at, by: actor(), lines, doc };
      const t = (note ?? '').trim(); if (t) x!.notes = [...x!.notes, { at, by: actor(), text: t.slice(0, 500) }];
      save(); return { status, doc, pieces: pcs(lines) };
    },
    async askDeliveryFix({ id, got, note }) {
      guard();
      const x = (S.fdel ?? []).find((d) => d.id === id); if (!x) return fail('التوريد ده مش موجود.');
      const r = fixedLines(x, got); if ('err' in r) return fail(r.err);
      const t = note.trim(); if (!t) fail('اكتب سبب الاعتراض عشان المصنع يعرف.'); if (t.length > 500) fail('الملاحظة طويلة؛ 500 حرف بالكتير.');
      const had = new Set(x.recv!.lines.map((l) => l.sku)); const known = new Set(allSkus().filter((k) => !S.cat.archived[k.id]).map((k) => k.id));
      if (r.lines.some((l) => !had.has(l.sku) && !known.has(l.sku))) fail('في صنف مش موجود في الكتالوج.');
      if (!S.docs.some((d) => d.no === x.recv!.doc && d.status === 'done')) fail('مستند الاستلام ده مش موجود أو اتعكس.');
      fixFits(x.recv!.lines, r.lines);
      x.fix = { at: new Date().toISOString(), by: actor(), lines: r.lines, note: t, state: 'pending' }; save();
    },
    async dropDeliveryFix(id) {
      guard();
      const x = (S.fdel ?? []).find((d) => d.id === id); if (!x) return fail('التوريد ده مش موجود.');
      if (!x.fix) fail('الاعتراض ده اترد عليه أو اتسحب.'); delete x.fix; save();
    },
    async answerDeliveryFix({ id, ok, note }) {
      const x = (S.fdel ?? []).find((d) => d.id === id); if (!x) return fail('التوريد ده مش موجود.');
      const f = x.fix; if (f?.state !== 'pending' || !x.recv?.doc) return fail('الاعتراض ده اترد عليه أو اتسحب.');
      if (backend && f.by === actor()) fail('اللي قدّم الاعتراض ما ينفعش يوافق عليه؛ المصنع هو اللي يرد.');
      const at = new Date().toISOString(); const t = (note ?? '').trim().slice(0, 500);
      if (!ok) { if (!t) fail('اكتب سبب الرفض عشان المخزن يعرف.'); guard(); x.fix = { ...f, state: 'rejected', reply: { at, by: actor(), text: t } }; save(); return { doc: null, pieces: 0 }; }
      const d = S.docs.find((y) => y.no === x.recv!.doc); if (!d || d.status !== 'done') return fail('مستند الاستلام ده مش موجود أو اتعكس.');
      unlocked(d.date); fixFits(x.recv.lines, f.lines);   // the pieces may have moved since the objection was written
      const diff = deliveryDiff(x.recv.lines, f.lines); const doc = fixDoc(d.no);
      post(diff.map((l) => ({ date: d.date, sku: l.sku, qty: Math.abs(l.got - l.sent), ...(l.got < l.sent ? { from: 'READY' as const, to: 'EXT_FACTORY' as const } : { from: 'EXT_FACTORY' as const, to: 'READY' as const }), type: 'RCV', doc, by: actor(), note: `تعديل ${d.no} بعد اعتراض المخزن` })));
      x.fixes = [...(x.fixes ?? []), { at: f.at, by: f.by, note: f.note, was: x.recv.lines, lines: f.lines, ok: { at, by: actor() } }];
      x.recv = { ...x.recv, lines: f.lines }; x.status = deliveryDiff(x.lines, f.lines).length ? 'partial' : 'full'; delete x.fix;
      if (t) x.notes = [...x.notes, { at, by: actor(), text: t }];
      save(); return { doc, pieces: diff.reduce((a, l) => a + Math.abs(l.got - l.sent), 0) };
    },
    /** A note under a delivery, from the factory or the warehouse. */
    async noteDelivery(id, text) {
      guard();
      const x = (S.fdel ?? []).find((d) => d.id === id); if (!x) fail('التوريد ده مش موجود.');
      const t = String(text ?? '').trim(); if (!t) fail('اكتب الملاحظة الأول.'); if (t.length > 500) fail('الملاحظة طويلة؛ 500 حرف بالكتير.');
      x!.notes = [...x!.notes, { at: new Date().toISOString(), by: actor(), text: t }]; save();
    },
    async reverseReceive(doc) {
      const d = S.docs.find((x) => x.no === doc); if (!d || d.type !== 'RCV') fail('مستند استلام غير معروف');
      if (d!.status !== 'done') fail('الاستلام ده اتعكس قبل كده');
      if ((S.fdel ?? []).some((x) => x.id === d!.hdr.delivery && x.fixes?.length)) fail('الاستلام ده اتعدّل بموافقة المصنع، فما ينفعش يتعكس. لو لسه فيه غلط قدّم اعتراض جديد.');
      unlocked(d!.date);
      const rev = `${doc} (عكس)`; if (S.moves.some((m) => m.doc === rev)) fail('تم عكس العملية مسبقًا');
      const orig = S.moves.filter((m) => m.doc === doc && m.type === 'RCV'); if (!orig.length) fail('الاستلام ده مالوش حركات');
      // taking the pieces back out must not leave READY lower than it was before the receipt (or than zero, when it was already negative)
      const b = bal(); const first = Math.min(...orig.map((m) => m.id)); const was = balancesFromMoves(S.moves.filter((m) => m.id < first)); const need = new Map<string, number>();
      for (const m of orig) need.set(`${m.sku}|${m.to}`, (need.get(`${m.sku}|${m.to}`) ?? 0) + m.qty);
      for (const [k, q] of need) {
        const [sku, loc] = k.split('|'); const have = qty(b, sku, loc as Loc); const floor = Math.min(0, qty(was, sku, loc as Loc));
        if (have - q < floor) fail(`مقدرش أعكس الاستلام: ${skuLabel(new Map(allSkus().map((x) => [x.id, x])), sku)} موجود ${have} بس في ${LOC_AR[loc as Loc] ?? loc} والمطلوب ${q} (القطع اتحركت بعد الاستلام)`);
      }
      post(orig.map((m) => ({ date: d!.date, sku: m.sku, qty: m.qty, from: m.to, to: m.from, type: 'RCV', doc: rev, by: actor(), note: `عكس ${doc}` })));
      d!.status = 'reversed';
      // a receipt of a factory delivery: the delivery waits for the warehouse again
      const del = (S.fdel ?? []).find((x) => x.id === d!.hdr.delivery); if (del) { del.status = 'sent'; delete del.recv; delete del.fix; }
      save(); return { pieces: orig.reduce((a, m) => a + m.qty, 0) };
    },
    async moveState({ lines: raw, from, to, reason }) {
      unlocked();
      if (from === to) fail('الحالتان متطابقتان'); const b = bal();
      const lines = pieces(raw); if (!lines.length) fail('لا توجد قطع');   // the same variant twice is checked as one total
      for (const l of lines) if (qty(b, l.sku, from) < l.qty) fail(`المتاح ${qty(b, l.sku, from)} فقط`);
      const no = docNo('MOV'); const pcs = lines.reduce((a, l) => a + l.qty, 0);
      post(lines.filter((l) => l.qty > 0).map((l) => ({ date: cairoToday(), sku: l.sku, qty: l.qty, from, to, type: 'MOV', doc: no, by: actor(), note: reason })));
      S.docs.push({ no, type: 'MOV', date: cairoToday(), by: actor(), status: 'done', hdr: { from, to, reason }, lines }); save(); return { doc: no, pieces: pcs };
    },
    async postOp({ type, date, hdr, lines, photo, sheets }) {
      if (type === 'RTN') {   // orders of the shop and of Amazon / noon together: a document for each kind, both or neither (one action is saved whole)
        const parts = splitReturn(hdr); hdr = parts[0];
        if (parts.length > 1) { const done: { doc: string; pieces: number }[] = []; for (const h of parts) done.push(await api.postOp({ type, date, hdr: h, lines: returnPart(h), photo, sheets })); return { doc: done.map((x) => x.doc).join(' + '), pieces: done.reduce((a, x) => a + x.pieces, 0) }; }
      }
      unlocked(date);
      const today = cairoToday(); const skuMap = new Map(allSkus().map((k) => [k.id, k]));
      const h = { ...hdr, hasPhoto: !!photo };
      const mk = type === 'RTN' && !!h.mk;   // Amazon / noon: the same return, on their lines; its document is an MKR
      if (mk) { await exitsFirst(h); lines = marketLines(h); }
      if (type === 'RTN') {
        for (const ref of mk ? [] : h.refs ?? []) {
          const o = S.orders.find((x) => x.ref === ref);
          if (!o) {
            // an order of an archived pickup: a reference only (its pieces, nothing else changes). It can come back once: the return documents are the record
            const was = (S.archivedPickups ?? []).flatMap((a) => a.orders).find((x) => x.ref === ref); if (!was) fail(`الأوردر ${ref} مش موجود`);
            if (was!.returned) fail(`الأوردر ${ref} اتسجل له مرتجع قبل كده (${was!.returned.doc})`);
            const prev = S.docs.find((x) => x.type === 'RTN' && x.status === 'done' && ((x.hdr.refs as string[] | undefined) ?? []).includes(ref)); if (prev) fail(`الأوردر ${ref} اتسجل له مرتجع قبل كده (${prev.no})`);
            continue;
          }
          if (o.status !== 'shipped') fail(`الأوردر ${ref} مش متشحن`); if (o.returned) fail(`الأوردر ${ref} اتسجل له مرتجع قبل كده (${o.returned.doc})`);
        }
        notKeptWhole(h);
      }
      const r = buildOp(type, h, lines, bal(), date, today, (s) => skuLabel(skuMap, s));
      if (!r.ok) fail(r.err[0] ?? r.checks.find((c) => !c.ok)?.t ?? 'العملية ناقصة');
      const as = mk ? 'MKR' : type; const no = docNo(as); let attachment: string | null = null;
      if (photo) { attachment = `documents/${no}.jpg`; await keepShrunk(attachment, photo); await original(no, 'photo', photo); }
      post(r.moves.map((m) => ({ date, sku: m.sku, qty: m.qty, from: m.from, to: m.to, type: as, doc: no, by: actor(), note: m.note })));
      const pieces = movesPieces(type, r.moves);
      const { hasPhoto: _p, snap: _s, ...keep } = h as typeof h & { snap?: unknown };
      if (type === 'SHP') { const shop = (h.shop ?? '').trim(); keep.shop = shop; S.shops = S.shops ?? []; if (shop && !S.shops.includes(shop)) S.shops.push(shop); (keep as Record<string, unknown>).delivered = false; (keep as Record<string, unknown>).at = new Date().toISOString(); }
      if (type === 'SRT') { const shop = (h.shop ?? '').trim(); keep.shop = shop; S.shops = S.shops ?? []; if (shop && !S.shops.includes(shop)) S.shops.push(shop); (keep as Record<string, unknown>).at = new Date().toISOString(); }
      if (type === 'RTN' && !mk) for (const ref of h.refs ?? []) { const o = S.orders.find((x) => x.ref === ref); if (o) o.returned = { doc: no, at: new Date().toISOString() }; }
      if (mk) {
        const chs = [...new Set((h.refs ?? []).map((r) => h.mk![r].ch))]; if (chs.length === 1) (keep as Record<string, unknown>).ch = chs[0];
        const at = new Date().toISOString(); const last = (h.reviewNotes ?? []).filter((x) => x.text).at(-1)?.text ?? '';
        for (const ref of h.refs ?? []) {
          const p = openMarketReturn(ref); const own = buildOp('RTN', { refs: [ref], counted: true }, returnLines([{ ref, lines: h.mk![ref].lines }], h.marks, h.extras), bal(), date, today, (s) => s);
          p.ret = { how: 'received', doc: no, at, by: actor(), pieces: own.moves.map((m) => ({ sku: m.sku, qty: m.qty, to: m.to })), note: last, ...(h.mk![ref].early ? { early: true as const } : {}) }; delete p.count;
        }
      }
      S.docs.push({ no, type: as, date, by: actor(), status: 'done', hdr: { ...keep, pieces, moves: r.moves.map((m) => ({ sku: m.sku, qty: m.qty, from: m.from, to: m.to })) }, lines: r.moves.map((m) => ({ sku: m.sku, qty: m.qty })), attachment });
      for (const f of type === 'RTN' ? sheets ?? [] : []) await original(no, 'sheet', f);
      save(); return { doc: no, pieces };
    },
    /**
     * Opens a confirmed customer return for editing: its stock moves are undone ("<no> (عكس)", on the return's own day, so
     * that day nets to zero and no other day changes), its orders can be returned again, and what it held (orders, marks,
     * exchanges, extra pieces, sheet names) comes back as a draft to correct and confirm again. Needs that day open, and the
     * pieces still where the return put them (a piece already moved on cannot be taken back).
     */
    async reopenReturn(doc) {
      const d = S.docs.find((x) => x.no === doc); if (!d || (d.type !== 'RTN' && d.type !== 'MKR')) fail('مستند مرتجع غير معروف');
      if (d!.status !== 'done') fail('المرتجع ده اتعكس قبل كده');
      unlocked(d!.date);
      const rev = `${doc} (عكس)`; if (S.moves.some((m) => m.doc === rev)) fail('تم عكس العملية مسبقًا');
      const orig = S.moves.filter((m) => m.doc === doc); if (!orig.length) fail('المرتجع ده مالوش حركات');
      // taking the pieces back out must not leave a state lower than it was before the return (or than zero, when it was already
      // negative): lower means the pieces moved on after the return (cleaned, shipped…), so the return can no longer be undone
      const b = bal(); const first = Math.min(...orig.map((m) => m.id)); const was = balancesFromMoves(S.moves.filter((m) => m.id < first)); const need = new Map<string, number>();
      for (const m of orig) need.set(`${m.sku}|${m.to}`, (need.get(`${m.sku}|${m.to}`) ?? 0) + m.qty);
      for (const [k, q] of need) {
        const [sku, loc] = k.split('|'); const have = qty(b, sku, loc as Loc); const floor = Math.min(0, qty(was, sku, loc as Loc));
        if (have - q < floor) fail(`مقدرش أفتح المرتجع: ${skuLabel(new Map(allSkus().map((x) => [x.id, x])), sku)} موجود ${have} بس في ${LOC_AR[loc as Loc] ?? loc} والمطلوب ${q} (القطع اتحركت بعد المرتجع)`);
      }
      post(orig.map((m) => ({ date: d!.date, sku: m.sku, qty: m.qty, from: m.to, to: m.from, type: d!.type, doc: rev, by: actor(), note: `عكس ${doc}` })));
      for (const o of S.orders) if (o.returned?.doc === doc) o.returned = null;
      d!.status = 'reversed';
      for (const p of S.mkposts ?? []) if (p.ret?.doc === doc) p.ret = null;
      const h = d!.type === 'MKR' && !d!.hdr.mk ? oldMarketReturn(d!, orig) : (d!.hdr as OpHdr);
      const refs = h.refs ?? []; const known = new Map([...S.orders, ...(S.archivedPickups ?? []).flatMap((a) => a.orders)].map((o) => [o.ref, o]));
      const lines = returnLines(refs.map((r) => returnOrder(h, r, (x) => known.get(x))).filter((o): o is Order => !!o), h.marks ?? {}, h.extras ?? {});
      S.drafts = S.drafts ?? []; const id = `D${Date.now().toString(36)}`;
      S.drafts.push({ id, type: 'RTN', date: d!.date, hdr: { refs, ...(h.mk ? { mk: h.mk } : {}), marks: h.marks ?? {}, extras: h.extras ?? {}, sheets: h.sheets ?? [], counted: false, editOf: doc } as Record<string, unknown>, lines: lines as unknown as Record<string, unknown>[], updatedAt: new Date().toISOString() });
      save(); return { draft: id };
    },
    async holdOut({ who, note, reason, reasonText, lines, photo }) {
      const date = cairoToday(); unlocked(date);
      const skuMap = new Map(allSkus().map((k) => [k.id, k]));
      const r = buildHoldOut({ who, reason, reasonText, lines, hasPhoto: !!photo }, bal(), (s) => skuLabel(skuMap, s));
      if (!r.ok) fail(r.err[0]);
      const no = docNo('HLD'); const path = `documents/${no}.jpg`; await keepShrunk(path, photo!); await original(no, 'photo', photo);
      post(r.moves.map((m) => ({ date, sku: m.sku, qty: m.qty, from: m.from as Move['from'], to: m.to as Move['to'], type: 'HLD', doc: no, by: actor(), note: m.note })));
      const at = new Date().toISOString(); const ls = r.moves.map((m) => ({ sku: m.sku, q: m.qty }));
      S.holds ??= []; S.holds.push({ no, who: who.trim(), note: note.trim(), reason, reasonText: reasonText.trim(), at, date, by: actor(), lines: ls, photo: path, status: 'open', events: [{ at, by: actor(), kind: 'out', lines: ls, photo: path, note: note.trim() }] });
      S.docs.push({ no, type: 'HLD', date, by: actor(), status: 'done', hdr: { who: who.trim(), reason: reason === 'other' ? reasonText.trim() : HOLD_REASON_AR[reason], moves: r.moves.map((m) => ({ sku: m.sku, qty: m.qty, from: m.from, to: m.to })) }, lines: r.moves.map((m) => ({ sku: m.sku, qty: m.qty })), attachment: path });
      save(); return no;
    },
    async holdSettle({ no, ret, off, note, photo }) {
      const date = cairoToday(); unlocked(date);
      const h = (S.holds ?? []).find((x) => x.no === no); if (!h) return fail('هولد غير معروف');
      const skuMap = new Map(allSkus().map((k) => [k.id, k]));
      const r = buildHoldSettle(h, { ret, off, hasPhoto: !!photo }, (s) => skuLabel(skuMap, s));
      if (!r.ok) fail(r.err[0]);
      const k = h.events.length; let path: string | null = null;
      if (photo) { path = `documents/${no}-${k}.jpg`; await keepShrunk(path, photo); await original(no, 'photo', photo); }
      post(r.moves.map((m) => ({ date, sku: m.sku, qty: m.qty, from: m.from as Move['from'], to: m.to as Move['to'], type: 'HLD', doc: no, by: actor(), note: m.note })));
      const at = new Date().toISOString();
      const rl = ret.filter((l) => l.q > 0), ol = off.filter((l) => l.q > 0);
      if (rl.length) h.events.push({ at, by: actor(), kind: 'return', lines: rl, photo: ol.length ? null : path, note: note.trim() });
      if (ol.length) h.events.push({ at, by: actor(), kind: 'writeoff', lines: ol, photo: path, note: note.trim() });
      if (r.closes) h.status = 'closed';
      save(); return { closed: r.closes };
    },
    // a shop supply is confirmed by somebody else than whoever recorded it (like a return's approval): no photo
    /** What reached the shop, answered once (domain/shop.ts ShopReceipt): the pieces left the stock when the supply was recorded, so only the difference moves now, on the supply's own day. */
    async receiveShopSupply({ doc, kind, got, note, photo }) {
      const d = S.docs.find((x) => x.no === doc && x.type === 'SHP'); if (!d) return fail('إذن توريد غير معروف');
      if (d.hdr.delivered || d.hdr.recv) fail('التسليم متأكد قبل كده'); if (d.status !== 'done') fail('الإذن ده اتعكس');
      if (backend && d.by === actor()) fail('اللي عمل التوريد مش بيأكّده: لازم حد تاني يأكّد التسليم للمحل.');
      const text = (note ?? '').trim().slice(0, 500); if (kind === 'none' && !text) fail('اكتب ليه ما وصلش.');
      unlocked(d.date);
      const sent = d.lines.map((l) => ({ sku: l.sku, q: l.qty }));
      const r = receivedLines({ lines: sent }, kind, got); if ('err' in r) return fail(kind === 'partial' && !Object.values(got ?? {}).some(Number) ? 'اكتب اللي وصل، أو اختار «ما وصلش».' : r.err);
      const status = r.status as 'full' | 'partial' | 'none'; const diff = deliveryDiff(sent, r.lines);
      { const known = new Set(allSkus().filter((k) => !S.cat.archived[k.id]).map((k) => k.id)); if (diff.some((f) => f.got > f.sent && !known.has(f.sku))) fail('في صنف مش موجود في الكتالوج.'); }
      const row = { date: d.date, type: 'SHP', by: actor() };
      if (status === 'none') {
        const rev = `${doc} (عكس)`; if (S.moves.some((m) => m.doc === rev)) fail('تم عكس العملية مسبقًا');
        post(S.moves.filter((m) => m.doc === doc).map((m) => ({ ...row, sku: m.sku, qty: m.qty, from: m.to, to: m.from, doc: rev, note: `ما وصلش المحل · ${doc}` })));
        d.status = 'reversed';
      } else {
        post(diff.map((f) => ({ ...row, sku: f.sku, qty: Math.abs(f.got - f.sent), ...(f.got < f.sent ? { from: 'EXT_SHOP' as const, to: 'READY' as const } : { from: 'READY' as const, to: 'EXT_SHOP' as const }), doc: shopFixDoc(doc), note: `${f.got < f.sent ? 'ما وصلش المحل' : 'وصل المحل زيادة'} · ${doc}` })));
        d.hdr.delivered = true;
      }
      d.hdr.recv = { kind: status, at: new Date().toISOString(), by: actor(), lines: r.lines, note: text };
      if (photo) { const path = `documents/${doc}.jpg`; await keepShrunk(path, photo); await original(doc, 'photo', photo); d.attachment = path; }
      save(); return { status, pieces: pcs(r.lines) };
    },
    async noteShopSupply(doc, text) {
      guard();
      const d = S.docs.find((x) => x.no === doc && x.type === 'SHP'); if (!d) return fail('إذن توريد غير معروف');
      const t = String(text ?? '').trim(); if (!t) fail('اكتب الملاحظة الأول.'); if (t.length > 500) fail('الملاحظة طويلة؛ 500 حرف بالكتير.');
      d.hdr.notes = [...shopNotes(d), { at: new Date().toISOString(), by: actor(), text: t }]; save();
    },
    async saveDraft(i) {
      unlocked(i.date);
      S.drafts = S.drafts ?? []; const id = i.id ?? `D${Date.now().toString(36)}`;
      const rec: OpDraft = { id, type: i.type, date: i.date, hdr: i.hdr, lines: i.lines, updatedAt: new Date().toISOString() };
      const k = S.drafts.findIndex((x) => x.id === id); if (k >= 0) S.drafts[k] = rec; else S.drafts.push(rec); save(); return id;
    },
    /**
     * The warehouse has sorted a customer return: it waits as a draft for someone who approves returns (no stock moves yet).
     * Checked like a confirmation (the orders exist, were shipped, not returned before; every piece has its state), so the
     * approver gets a complete return. Sent again after a rejection, it waits again.
     */
    async submitReturn({ id, date, hdr, lines, sheets, note }) {
      const parts = splitReturn(hdr); hdr = parts[0];   // both kinds together: two requests, saved whole; the shop's keeps the draft
      if (parts.length > 1) { const key = id ?? `D${Date.now().toString(36)}`; for (const h of parts) await api.submitReturn({ id: h.mk ? `${key}m` : key, date, hdr: h, lines: returnPart(h), sheets, note }); return key; }
      unlocked(date);
      const skuMap = new Map(allSkus().map((k) => [k.id, k]));
      for (const ref of hdr.mk ? [] : hdr.refs ?? []) {
        const o = S.orders.find((x) => x.ref === ref);
        if (!o) { if (!(S.archivedPickups ?? []).some((a) => a.orders.some((x) => x.ref === ref))) fail(`الأوردر ${ref} مش موجود`); continue; }
        if (o.status !== 'shipped') fail(`الأوردر ${ref} مش متشحن`); if (o.returned) fail(`الأوردر ${ref} اتسجل له مرتجع قبل كده (${o.returned.doc})`);
      }
      if (hdr.mk) {
        lines = marketLines(hdr); const other = marketDrafts((S.drafts ?? []).filter((y) => y.id !== id));
        for (const ref of hdr.refs ?? []) {
          const w = other.get(ref); if (!(S.mkposts ?? []).some((x) => x.id === ref) && hdr.mk![ref]?.out) { if (w?.state === 'pending') fail(`المرتجع ${hdr.mk![ref].order} جرده ${w.by} ومستني موافقة المدير`); continue; }
          const p = openMarketReturn(ref);
          if (p.count?.state === 'pending' || w?.state === 'pending') fail(`المرتجع ${p.order} جرده ${p.count?.by ?? w?.by ?? ''} ومستني موافقة المدير`);
        }
      }
      notKeptWhole(hdr);
      const r = buildOp('RTN', { ...hdr, hasPhoto: false }, lines, bal(), date, cairoToday(), (s) => skuLabel(skuMap, s));
      if (!r.ok) fail(r.err[0] ?? r.checks.find((c) => !c.ok)?.t ?? 'المرتجع ناقص');
      S.drafts = S.drafts ?? []; const key = id ?? `D${Date.now().toString(36)}`;
      const was = S.drafts.find((x) => x.id === key); const prev = (was?.hdr.review as ReturnReview | undefined)?.notes ?? [];
      const at = new Date().toISOString(); const text = (note ?? '').trim();
      const review: ReturnReview = { state: 'pending', by: actor(), at, notes: [...prev, { at, by: actor(), kind: 'send', text }] };
      const { snap: _s, ...keep } = hdr as typeof hdr & { snap?: unknown };
      const from = was?.hdr.sheetsFrom;   // orders split off another return keep pointing at its sheets
      const rec: OpDraft = { id: key, type: 'RTN', date, hdr: { ...(from ? { sheetsFrom: from } : {}), ...(keep as Record<string, unknown>), review }, lines: lines as unknown as Record<string, unknown>[], updatedAt: at };
      const k = S.drafts.findIndex((x) => x.id === key); if (k >= 0) S.drafts[k] = rec; else S.drafts.push(rec);
      if (hdr.mk) for (const m of S.mkposts ?? []) if (hdr.refs?.includes(m.id)) delete m.count;   // an earlier count that was sent back
      for (const f of sheets ?? []) await original(key, 'sheet', f);   // the returns sheets, kept under the draft until it is confirmed
      save(); return key;
    },
    /**
     * A size-swap request: kept as a draft for the other side to approve (the warehouse approves the manager's, the manager the
     * warehouse's). Nothing moves until then; sent again after a rejection, it keeps the notes.
     */
    async submitSwap({ id, date, hdr, lines, note, side }) {
      unlocked(date);
      const skuMap = new Map(allSkus().map((k) => [k.id, k]));
      const r = buildOp('SWP', { ...hdr, hasPhoto: false }, lines, bal(), date, cairoToday(), (s) => skuLabel(skuMap, s));
      if (!r.ok) fail(r.err[0] ?? r.checks.find((c) => !c.ok)?.t ?? 'التبديل ناقص');
      S.drafts = S.drafts ?? []; const key = id ?? `D${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const was = S.drafts.find((x) => x.id === key); const prev = (was?.hdr.review as ReturnReview | undefined)?.notes ?? [];
      const at = new Date().toISOString(); const text = (note ?? '').trim();
      const review: ReturnReview = { state: 'pending', by: actor(), side, at, notes: [...prev, { at, by: actor(), kind: 'send', text }] };
      const { snap: _s, review: _r, ...keep } = hdr as typeof hdr & { snap?: unknown; review?: unknown };
      const rec: OpDraft = { id: key, type: 'SWP', date, hdr: { ...(keep as Record<string, unknown>), review }, lines: lines as unknown as Record<string, unknown>[], updatedAt: at };
      const k = S.drafts.findIndex((x) => x.id === key); if (k >= 0) S.drafts[k] = rec; else S.drafts.push(rec);
      save(); return key;
    },
    /**
     * The other side's answer on a size-swap request: approved, it is confirmed today exactly as asked (who asked and who
     * approved are kept on it); rejected, it goes back with the reason and nothing moves.
     */
    async reviewSwap({ id, ok, note, side }) {
      const x = (S.drafts ?? []).find((d) => d.id === id && d.type === 'SWP'); if (!x) fail('طلب التبديل ده مش موجود (يمكن اتأكد أو اتشال).');
      const review = x!.hdr.review as ReturnReview | undefined; if (!review || review.state !== 'pending') return fail('الطلب ده مش مستني موافقة.');
      if (review.side === side) fail(side === 'mgr' ? 'طلب المدير بيوافق عليه المخزن، مش مدير.' : 'طلب المخزن بيوافق عليه المدير، مش المخزن.');
      const at = new Date().toISOString(); const text = (note ?? '').trim();
      if (!ok) {
        if (!text) fail('اكتب سبب الرجوع عشان صاحب الطلب يعرف يعدّل إيه.');
        x!.hdr = { ...x!.hdr, review: { ...review, state: 'rejected', notes: [...review.notes, { at, by: actor(), kind: 'reject', text }] } };
        x!.updatedAt = at; save(); return null;
      }
      const { review: _r, ...rest } = x!.hdr as Record<string, unknown> & { review?: unknown };
      const notes = [...review.notes, { at, by: actor(), kind: 'ok' as const, text }];
      const res = await api.postOp({ type: 'SWP', date: cairoToday(), hdr: { ...(rest as OpHdr), fromDraft: id, requestedBy: review.by, requestedOn: x!.date, approvedBy: actor(), reviewNotes: notes } as OpHdr, lines: x!.lines as unknown as OpLine[] });
      S.drafts = (S.drafts ?? []).filter((d) => d.id !== id); save();
      return res;
    },
    /**
     * The approver's answer on a return the warehouse sent: approved, it is confirmed today (its pieces go where the warehouse
     * sorted them) as a return document that keeps who sorted it, who approved it and the notes; rejected, it goes back to the
     * warehouse with the reason, and nothing moves.
     */
    async reviewReturn({ id, ok, note }) {
      const x = (S.drafts ?? []).find((d) => d.id === id && d.type === 'RTN'); if (!x) fail('المرتجع ده مش موجود (يمكن اتأكد أو اتشال).');
      const review = x!.hdr.review as ReturnReview | undefined; const at = new Date().toISOString(); const text = (note ?? '').trim();
      if (!ok) {
        if (!text) fail('اكتب سبب الرجوع عشان المخزن يعرف يعدّل إيه.');
        x!.hdr = { ...x!.hdr, review: { state: 'rejected', by: review?.by ?? x!.hdr.by ?? '', at, notes: [...(review?.notes ?? []), { at, by: actor(), kind: 'reject', text }] } };
        x!.updatedAt = at; save(); return null;
      }
      const { review: _r, ...rest } = x!.hdr as Record<string, unknown> & { review?: unknown };
      const notes = [...(review?.notes ?? []), { at, by: actor(), kind: 'ok' as const, text }];
      const res = await api.postOp({ type: 'RTN', date: cairoToday(), hdr: { ...(rest as OpHdr), fromDraft: (rest.sheetsFrom as string | undefined) ?? id, sortedBy: review?.by ?? '', sortedOn: x!.date, approvedBy: actor(), reviewNotes: notes }, lines: x!.lines as unknown as OpLine[] });
      S.drafts = (S.drafts ?? []).filter((d) => d.id !== id); save();
      return res;
    },
    async reviewReturnPart({ id, refs, ok, note }) {
      const x = (S.drafts ?? []).find((d) => d.id === id && d.type === 'RTN'); if (!x) fail('المرتجع ده مش موجود (يمكن اتأكد أو اتشال).');
      const review = x!.hdr.review as ReturnReview | undefined; if (!review || review.state !== 'pending') return fail('المرتجع ده مش مستني موافقة.');
      const all = (x!.hdr.refs as string[] | undefined) ?? []; const pick = all.filter((r) => refs.includes(r));
      if (!pick.length) fail('اختار الأوردرات الأول.');
      const text = (note ?? '').trim(); if (!ok && !text) fail('اكتب سبب الرجوع عشان المخزن يعرف يعدّل إيه.');
      if (pick.length === all.length) return api.reviewReturn({ id, ok, note });
      // the orders' lines are rebuilt from their marks, the same way the return screen builds them
      const mk = (x!.hdr as OpHdr).mk;
      const orderOf = (ref: string) => returnOrder({ mk }, ref, (r) => S.orders.find((o) => o.ref === r) ?? (S.archivedPickups ?? []).flatMap((a) => a.orders).find((o) => o.ref === r));
      const part = (keep: string[]) => {
        const only = <T,>(m: Record<string, T> | undefined) => Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => keep.includes(k)));
        const marks = only(x!.hdr.marks as ReturnMarks | undefined) as ReturnMarks; const extras = only(x!.hdr.extras as ReturnExtras | undefined) as ReturnExtras;
        const orders = keep.map(orderOf).filter((o): o is NonNullable<typeof o> => !!o).map((o) => ({ ref: o.ref, lines: o.lines }));
        return { hdr: { ...x!.hdr, refs: keep, ...(mk ? { mk: only(mk) } : {}), marks, extras, tickets: only(x!.hdr.tickets as Record<string, string> | undefined) }, lines: returnLines(orders, marks, extras) as unknown as Record<string, unknown>[] };
      };
      const rest = all.filter((r) => !pick.includes(r));
      const at = new Date().toISOString(); const n = pick.length;
      const mine = part(pick); const left = part(rest);
      let res: { doc: string; pieces: number } | null = null;
      if (ok) {
        const { review: _r, ...h } = mine.hdr as Record<string, unknown> & { review?: unknown };
        const notes = [...(review.notes ?? []), { at, by: actor(), kind: 'ok' as const, text }];
        res = await api.postOp({ type: 'RTN', date: cairoToday(), hdr: { ...(h as OpHdr), fromDraft: (h.sheetsFrom as string | undefined) ?? id, sortedBy: review.by ?? '', sortedOn: x!.date, approvedBy: actor(), reviewNotes: notes }, lines: mine.lines as unknown as OpLine[] });
      } else {
        // the orders sent back become their own return, «sent back» with the reason, for the warehouse to correct and send again
        const back: OpDraft = { id: `D${Date.now().toString(36)}`, type: 'RTN', date: x!.date, hdr: { ...mine.hdr, sheetsFrom: (x!.hdr.sheetsFrom as string | undefined) ?? id, counted: false, review: { state: 'rejected', by: review.by, at, notes: [...review.notes, { at, by: actor(), kind: 'reject', text }] } }, lines: mine.lines, updatedAt: at };
        S.drafts!.push(back);
      }
      // what stays keeps waiting, with a line saying what happened to the others
      const few = `${pick.slice(0, 5).map((r) => returnCode({ mk }, r)).join('، ')}${n > 5 ? ` و${n - 5} كمان` : ''}`;
      const said = ok ? `اتوافق على ${n} أوردر${res ? ` (${res.doc})` : ''}: ${few}` : `رجع ${n} أوردر للمخزن يعدّلهم في مرتجع لوحده: ${few}`;
      x!.hdr = { ...left.hdr, review: { ...review, notes: [...review.notes, { at, by: actor(), kind: 'note', text: said }] } }; x!.lines = left.lines; x!.updatedAt = at;
      save(); return res;
    },
    /** A note on a return waiting for approval (or sent back), from the warehouse or the approver. */
    async noteReturn(id, text) {
      guard();
      const x = (S.drafts ?? []).find((d) => d.id === id && d.type === 'RTN'); if (!x) fail('المرتجع ده مش موجود.');
      const t = String(text ?? '').trim(); if (!t) fail('اكتب الملاحظة الأول.'); if (t.length > 500) fail('الملاحظة طويلة؛ 500 حرف بالكتير.');
      const review = (x!.hdr.review as ReturnReview | undefined) ?? { state: 'pending' as const, by: actor(), at: new Date().toISOString(), notes: [] };
      x!.hdr = { ...x!.hdr, review: { ...review, notes: [...review.notes, { at: new Date().toISOString(), by: actor(), kind: 'note', text: t }] } }; x!.updatedAt = new Date().toISOString();
      save();
    },
    async deleteDraft(id) { guard(); const draft = (S.drafts ?? []).find((x) => x.id === id); if (draft) { unlocked(draft.date); S.archivedDrafts ??= []; S.archivedDrafts.push({ ...draft, archivedBy: actor(), archivedAt: new Date().toISOString() }); } S.drafts = (S.drafts ?? []).filter((x) => x.id !== id); save(); },
    async cancelOrder({ code, reason, returnStock, photo }) {
      unlocked();
      if (!photo) fail('صورة البوليصة المشطوبة إجبارية');
      const o = findByCode(S.orders, code); if (!o) fail('لا يوجد أوردر بهذا الكود'); const ord = o as Order;
      if (ord.status === 'cancelled') fail('الأوردر ملغى مسبقًا');
      await original(ord.ref, 'cancel', photo); const was = ord.status as 'open' | 'shipped'; const path = `documents/cancel-${ord.ref}.jpg`; await keepShrunk(path, photo);
      let doc: string | null = null;
      if (was === 'shipped' && returnStock && ord.returned) {
        doc = ord.returned.doc;   // the pieces came back with the return: nothing more to post, only the link to it
      } else if (was === 'shipped' && returnStock) {
        doc = docNo('CXL'); const a = agg(ord.lines);
        post(Object.keys(a).map((sku) => ({ date: cairoToday(), sku, qty: a[sku], from: 'EXT_CH' as const, to: 'READY' as const, type: 'CXL', doc: doc!, by: actor(), note: `إلغاء أوردر ${ord.ref}` })));
        for (const c of consumption(ord.lines, S.supplies, modelOf)) supPush(c.item, c.qty, 'rev', `إلغاء أوردر ${ord.ref}`, doc);
      }
      const cancel: CancelInfo = { at: new Date().toISOString(), by: actor(), reason, was, returned: was === 'shipped' && returnStock, doc, attachment: path };
      ord.status = 'cancelled'; ord.cancel = cancel; save(); return { ref: ord.ref, returned: cancel.returned };
    },
    async restoreOrder(ref) {
      unlocked();
      const o = S.orders.find((x) => x.ref === ref && x.status === 'cancelled'); if (!o) return fail('الأوردر غير ملغى');
      // It is still shipped only while its pieces are still out: returned by the customer (RTN), or cancelled without taking the
      // stock back from a shipment sheet that was not reversed since. Otherwise its pieces are on the shelf and it is open again,
      // with no link to the old sheet (a later reversal of that sheet must not put its pieces back a second time).
      const sheetStands = !!o.shipDoc && S.docs.some((d) => d.no === o.shipDoc && d.status === 'done');
      const stillOut = o.cancel?.was === 'shipped' && (!!o.returned || (!o.cancel.returned && sheetStands));
      if (stillOut) o.status = 'shipped';
      else { o.status = 'open'; o.shippedBy = null; o.shippedAt = null; o.shipDoc = null; }
      o.cancel = null; save();
    },
    async supplyMove({ item, kind, qty: q, why }) {
      unlocked();
      if (!S.supplies.some((s) => s.id === item)) fail('مستلزم غير معروف');
      if (!Number.isInteger(q)) fail('الكمية لازم تكون عدد صحيح');
      const bal0 = supBal(item); let delta = 0;
      if (kind === 'rcv') { if (q <= 0) fail('يجب أن تكون الكمية أكبر من صفر'); delta = q; }
      else if (kind === 'issue') { if (q <= 0) fail('يجب أن تكون الكمية أكبر من صفر'); if (q > bal0) fail(`لا يمكن صرف ${q} والرصيد ${bal0}`); delta = -q; }
      else { if (q < 0) fail('لا يمكن أن يكون العدد سالبًا'); delta = q - bal0; if (delta === 0) fail('العدد مطابق للرصيد'); }
      const e = supPush(item, delta, kind, why); save(); return { id: e.id, delta, balance: bal0 + delta };
    },
    async undoSupplyMove(id) {
      unlocked();
      const e = S.log.find((x) => x.id === id && ['rcv', 'issue', 'count', 'open'].includes(x.kind) && !x.reversed); if (!e) return fail('لا يوجد ما يمكن التراجع عنه');
      const after = supBal(e.item) - e.qty;
      if (after < 0) fail(`التراجع هيخلّي الرصيد ${after}؛ اتصرف من الكمية دي بعد ما اتسجلت. اعمل جرد بدل التراجع.`);
      supPush(e.item, -e.qty, 'rev', `تراجع عن: ${e.why}`); e.reversed = true; save();
    },
    async photoUrl(path) { if (backend) return backend.fileUrl(path); const b = await getPhoto(path); return b ? URL.createObjectURL(b) : null; },

    // ---------- product images ----------
    async setModelImage(shown, file) {
      const code = firstOf(shown); S.images[code] = file ? await blobToDataUrl(await squareImage(file)) : null; save();
    },
    // ---------- catalog ----------
    async catalogNewModel({ code, name, colors: c0, sizes: z0, minAlert, exact, hex }) {
      // typed by hand: pa-3 / pa 3 / PA3 are one code. From a pickup the code stays exactly as Vendoor writes it (FC-PAN6-Bundle).
      const c = exact ? code.trim() : code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      // a colour or size picked twice is one variant, never two with the same code
      const colors = [...new Set(c0.map((x) => x.trim()).filter(Boolean))]; const sizes = [...new Set(z0.map((x) => x.trim()).filter(Boolean))];
      if (!(exact ? /^[A-Za-z1-9][A-Za-z0-9_-]{0,23}$/ : /^[A-Z1-9][A-Z0-9]{0,9}$/).test(c)) fail(exact ? 'كود الموديل يبدأ بحرف إنجليزي أو رقم (مش صفر) وبعده حروف أو أرقام أو - أو _ ولحد 24 حرف' : 'كود الموديل حروف إنجليزية أو أرقام، لحد 10 خانات، ومش بيبدأ بصفر (مثل 1 أو A أو PAN6)');
      if (codeTaken(c)) fail('كود الموديل موجود بالفعل');   // a renamed model's first code too: its items are still coded by it
      if (!name.trim()) fail('أدخل نوع الموديل'); if (!colors.length || !sizes.length) fail('اختر لونًا ومقاسًا على الأقل');
      for (const z of sizes) if (![...seed.sizes, ...S.cat.sizes].includes(z)) S.cat.sizes.push(z);
      const ids = colors.flatMap((col) => sizes.map((z) => ({ col, z, id: `${c}-${colorCode(col)}-${sizeCode(z)}` })));   // «FREE SIZE» → FREESIZE: the server refuses spaces in item codes
      if (ids.some((x) => x.id.length > 40)) fail('الكود طويل: اسم الصنف بيعدّي 40 حرف. اختصر الكود');   // the server keeps item codes to 40 characters
      pickHex(hex); S.cat.models.push({ code: c, name: name.trim() }); let n = 0;
      for (const x of ids) { S.cat.skus.push({ id: x.id, model: c, color: x.col, size: x.z, minAlert }); n++; }
      relink(); save(); return { model: c, skus: n };
    },
    async catalogEditModel({ code: shown, newCode, name, add, remove, hex, renameColors, theirColors }) {
      const code = firstOf(shown); if (!baseModels.concat(S.cat.models).some((m) => m.code === code)) fail('موديل غير معروف');
      const to = newCode?.trim() ?? shown;
      if (to !== shown) {
        if (to !== code && !/^[A-Za-z1-9][A-Za-z0-9_-]{0,23}$/.test(to)) fail('كود الموديل يبدأ بحرف إنجليزي أو رقم (مش صفر) وبعده حروف أو أرقام أو - أو _ ولحد 24 حرف');
        if (codeTaken(to, code)) fail('كود الموديل موجود بالفعل');
      }
      // checked before anything is written, so a refused edit leaves the model as it was
      for (const id of remove) { const b = blockers(id); if (b) fail(`لا يمكن إزالته: ${b}`); }
      const theirs: Record<string, string> | undefined = theirColors && Object.fromEntries(Object.entries(theirColors).map(([v, c]) => [v.trim(), c]).filter(([v]) => v));
      const recolor = Object.fromEntries(Object.entries(renameColors ?? {}).map(([o, n]) => [o, n.trim()]).filter(([o, n]) => o !== n)); const called = (c: string) => (Object.hasOwn(recolor, c) ? recolor[c] : c);
      if (Object.keys(recolor).length) {
        const mine = allSkus().filter((k) => (k.was ?? k.model) === code); const all = [...new Set(mine.map((k) => k.color))];
        for (const [o, n] of Object.entries(recolor)) {
          if (!n) fail('اكتب اسم اللون.'); if (!all.includes(o)) fail(`«${o}» مش لون في الموديل ده`);
          if (baseSkus.some((k) => k.model === code && k.color === o)) fail(`اسم «${o}» ثابت في الموديل ده. اكتب اسم فيندور في «أسماء تانية».`);
        }
        const now = all.map(called).concat(add.map((x) => x.color)); const twice = now.find((c, i) => now.indexOf(c) !== i && !all.includes(c)) ?? all.map(called).find((c, i, l) => l.indexOf(c) !== i); if (twice) fail(`«${twice}» اسم للونين في نفس الموديل`);
      }
      if (theirs) {
        const own = new Set(allSkus().filter((k) => (k.was ?? k.model) === code && !S.cat.archived[k.id] && !remove.includes(k.id)).map((k) => called(k.color)).concat(add.map((x) => x.color)));
        for (const [v, c] of Object.entries(theirs)) { if (own.has(v)) fail(`«${v}» لون موجود في الموديل نفسه، فمينفعش يبقى اسم للون تاني`); if (!own.has(c)) fail(`«${c}» مش لون في الموديل ده`); }
      }
      if (to !== shown) { const ren = { ...(S.cat.ren ?? {}) }; if (to === code) delete ren[code]; else ren[code] = to; S.cat.ren = ren; }
      pickHex(hex);
      if (Object.keys(recolor).length) {
        S.cat.skus = S.cat.skus.map((k) => (k.model === code && Object.hasOwn(recolor, k.color) ? { ...k, color: recolor[k.color] } : k));
        // sheets that still say the old name are read too, unless another colour of the model has taken it
        const own = new Set(S.cat.skus.filter((k) => k.model === code).map((k) => k.color)); const was = theirs ?? Object.fromEntries(Object.entries(S.cat.vc?.[code] ?? {}).map(([v, c]) => [v, called(c)]));
        const names = Object.fromEntries([...Object.entries(was), ...Object.entries(recolor)].filter(([v]) => !own.has(v))); S.cat.vc = { ...(S.cat.vc ?? {}), [code]: names };
      } else if (theirs) { const vc = { ...(S.cat.vc ?? {}) }; if (Object.keys(theirs).length) vc[code] = theirs; else delete vc[code]; S.cat.vc = vc; }
      if (name.trim()) S.cat.names[code] = name.trim(); let a = 0; let r = 0;
      for (const x of add) {
        if (![...seed.sizes, ...S.cat.sizes].includes(x.size)) S.cat.sizes.push(x.size);
        const ex = allSkus().find((k) => (k.was ?? k.model) === code && k.color === x.color && k.size === x.size);
        if (ex) { if (S.cat.archived[ex.id]) { delete S.cat.archived[ex.id]; a++; } } else { const part = colorCode(x.color); const has = new Set(allSkus().map((k) => k.id)); const make = (n: number) => `${skuPrefix(code)}-${part}${n > 1 ? `V${n}` : ''}-${sizeCode(x.size)}`; let i = 1; while (has.has(make(i))) i++;   // taken when a renamed colour's items still go by this colour's code
          const id = make(i); if (id.length > 40) fail('الكود طويل: اسم الصنف بيعدّي 40 حرف'); S.cat.skus.push({ id, model: code, color: x.color, size: x.size, minAlert: 0 }); a++; }
      }
      for (const id of remove) { S.cat.archived[id] = { by: actor(), at: new Date().toISOString() }; r++; }
      relink(); save(); return { added: a, removed: r, model: to };
    },
    async catalogRemoveModel(code) {
      const ids = allSkus().filter((k) => k.model === code && !S.cat.archived[k.id]).map((k) => k.id);
      for (const id of ids) { const b = blockers(id); if (b) fail(`مينفعش يتأرشف الموديل: ${b}`); }
      for (const id of ids) S.cat.archived[id] = { by: actor(), at: new Date().toISOString() }; save(); return ids.length;
    },
    async catalogRestore({ model, sku }) {
      let n = 0; for (const k of allSkus()) if (k.model === model && (!sku || k.id === sku) && S.cat.archived[k.id]) { delete S.cat.archived[k.id]; n++; }
      relink(); save(); return n;
    },
    async remapUnmapped() { const n = relink(); save(); return n;
    },
    async fixFreeSize({ catalog, orders }) {
      guard(); let renamed = 0; let moved = 0;
      // 1. a free-size variant whose code the server cannot move («…-FREE SIZE»): a valid code, only while nothing uses it
      if (catalog) for (const k of S.cat.skus) {
        if (!isFreeSize(k.size) || validSkuId(k.id)) continue;
        const id = k.id.replace(/[^A-Za-z0-9_.-]/g, '');
        const used = S.moves.some((m) => m.sku === k.id) || S.orders.some((o) => o.lines.includes(k.id)) || (S.archivedPickups ?? []).some((a) => a.orders.some((o) => o.lines.includes(k.id)));
        if (used || !validSkuId(id) || allSkus().some((x) => x.id === id)) continue;
        if (S.cat.archived[k.id]) { S.cat.archived[id] = S.cat.archived[k.id]; delete S.cat.archived[k.id]; }
        k.id = id; renamed++;
      }
      // 2. open orders: every sized line of a free-size model + colour on its free-size variant (nothing left yet: no stock moved)
      if (orders) { const fold = freeFold(allSkus().filter((k) => !S.cat.archived[k.id])); for (const o of S.orders) {
        if (o.status !== 'open' || !o.lines.some((l) => fold.has(l))) continue;
        o.lines = o.lines.map((l) => fold.get(l) ?? l); moved++;
      } }
      if (renamed || moved) save();
      return { renamed, orders: moved };
    },
    // ---------- supplies administration ----------
    async supplySave(i) {
      if (!i.name.trim()) fail('أدخل اسم المستلزم');
      if (i.rule.kind !== 'none' && !(i.rule.qty > 0)) fail('يجب أن تكون الكمية في قاعدة الخصم أكبر من صفر');
      const ex = i.id ? S.supplies.find((s) => s.id === i.id) : undefined;
      const body = { name: i.name.trim(), unit: i.unit.trim() || 'قطعة', pack: Math.max(1, Math.floor(i.pack) || 1), packName: i.packName.trim(), minAlert: Math.max(0, Math.floor(i.minAlert) || 0), note: i.note.trim(), rule: i.rule.kind === 'pieces' && i.rule.model ? { ...i.rule, model: firstOf(i.rule.model) } : i.rule };
      if (ex) { Object.assign(ex, body); save(); return ex.id; }
      let n = S.supplies.length + 1; while (S.supplies.some((s) => s.id === `S${n}`)) n++;
      const id = `S${n}`; S.supplies.push({ id, archived: false, ...body });
      if (i.open > 0) supPush(id, Math.floor(i.open), 'open', 'رصيد افتتاحي'); save(); return id;
    },
    async supplyArchive(id, archived) { const s = S.supplies.find((x) => x.id === id); if (s) { s.archived = archived; s.archivedBy = archived ? actor() : undefined; } save(); },
    // ---------- files ----------
    async pickupUpdate({ id, label, date, channel, force }) {
      const p = S.pickups.find((x) => x.id === id); if (!p) fail('بيك أب غير معروف'); if (!label.trim()) fail('أدخل اسم البيك أب');
      // `force`: an admin correcting the date of a pickup on a closed day (a pickup moves no stock, so no ledger is touched)
      if (!force) { if (p) unlocked(p.date); unlocked(date); }
      if (date > cairoToday()) fail('لا يمكن أن يكون التاريخ في المستقبل');
      // its orders cannot have left before the day they were requested
      const early = S.orders.filter((o) => o.pickupId === id && o.shippedAt && cairoDay(o.shippedAt) < date);
      if (early.length) fail(`فيه ${early.length} أوردر من البيك أب ده اتشحن قبل ${date} (مثلًا ${early[0].ref}). اختار تاريخ قبل أول شحن، أو صحّح تاريخ ورقة الشحن الأول.`);
      Object.assign(p as Pickup, { label: label.trim(), date, channel }); save();
    },
    async redateShipment(doc, date) {
      // A scan sheet is a confirmed document: the ledger is never edited. Moving it to its real day = counter-moves under
      // "<no> (عكس)" dated on the sheet's OWN day (so that day nets to zero and no other day changes), then its orders recorded
      // again on the right day, in ONE save (one push on the server). Orders a customer returned later move too: their return
      // stays as recorded. Works again on a sheet already reversed, for orders still left on it (e.g. returned ones that an
      // older version of this tool left behind). The new sheet keeps the scanner's name and points to the old one.
      const d = S.docs.find((x) => x.no === doc && x.type === 'SCN'); if (!d) return fail('ورقة شحن غير معروفة');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > cairoToday()) fail('لا يمكن أن يكون التاريخ في المستقبل');
      if (date === d.date) fail('الورقة متسجلة على اليوم ده فعلًا');
      unlocked(date); unlocked(d.date);
      const os = S.orders.filter((o) => o.shipDoc === doc && o.status === 'shipped');
      if (!os.length) fail('مفيش أوردرات مشحونة على الورقة دي تتنقل.');
      const late = os.filter((o) => (S.pickups.find((p) => p.id === o.pickupId)?.date ?? '') > date);
      if (late.length) fail(`${late.length} أوردر البيك أب بتاعه بتاريخ بعد ${date} (مثلًا ${late[0].ref}). صحّح تاريخ البيك أب الأول.`);
      // an order of this sheet cancelled without its pieces coming back: moving would put pieces on the shelf that are not there
      const gone = S.orders.filter((o) => o.shipDoc === doc && o.status === 'cancelled' && o.cancel?.was === 'shipped' && !o.cancel.returned && !o.returned);
      if (gone.length) fail(`الورقة فيها ${gone.length} أوردر اتلغى من غير ما القطع ترجع (مثلًا ${gone[0].ref})؛ نقلها هيرجّع قطع مش موجودة. استرجع الأوردر الأول أو سيب الورقة على تاريخها.`);
      const rev = `${doc} (عكس)`;
      // what is still out under this sheet per sku: its moves minus what an earlier reversal already put back
      const left: Record<string, number> = {}; const way: Record<string, Move> = {};
      for (const m of S.moves) {
        if (m.doc === doc && m.type === 'SCN') { left[m.sku] = (left[m.sku] ?? 0) + m.qty; way[m.sku] ??= m; }
        else if (m.doc === rev) left[m.sku] = (left[m.sku] ?? 0) - m.qty;
      }
      const need = agg(os.flatMap((o) => o.lines));
      const short = Object.keys(need).find((sku) => (left[sku] ?? 0) < need[sku]);
      if (short) fail(`الورقة مش شايلة كل قطع أوردراتها (${short})؛ مينفعش تتنقل.`);
      const scanner = String(d.hdr.employee ?? d.by);
      post(Object.keys(need).map((sku) => ({ date: d.date, sku, qty: need[sku], from: way[sku].to, to: way[sku].from, type: 'SCN', doc: rev, by: actor(), note: `نقل ${doc} ليوم ${date}` })));
      // packaging of the same orders comes back (capped by what this sheet took and what was already given back)
      const refund: Record<string, number> = {}; for (const o of os) for (const c of consumption(o.lines, S.supplies, modelOf)) refund[c.item] = (refund[c.item] ?? 0) + c.qty;
      const given: Record<string, number> = {}; for (const e of S.log) if (e.doc === rev && e.kind === 'rev') given[e.item] = (given[e.item] ?? 0) + e.qty;
      for (const e of S.log.filter((x) => x.doc === doc && x.kind === 'auto')) {
        const room = -e.qty - (given[e.item] ?? 0); const give = Math.min(room, refund[e.item] ?? 0);
        refund[e.item] = (refund[e.item] ?? 0) - Math.max(give, 0); given[e.item] = (given[e.item] ?? 0) + Math.max(give, 0);
        if (give > 0) supPush(e.item, give, 'rev', `نقل ${doc} ليوم ${date}`, rev, d.date); e.reversed = true;
      }
      const wasDone = d.status === 'done'; d.status = 'reversed';
      // the orders reopen for a moment and are recorded again on the right day; a customer return stays on the order
      for (const o of os) { o.status = 'open'; o.shippedBy = null; o.shippedAt = null; o.shipDoc = null; }
      const r = await api.shipOrders({ refs: os.map((o) => o.ref), employee: actor(), source: String(d.hdr.source ?? ''), date, as: { employee: scanner, redateOf: doc } } as Parameters<Repo['shipOrders']>[0]);
      // history line on the old sheet (on the server a reversed sheet only takes history lines)
      d.hdr._note = `${wasDone ? '' : 'اتنقل الباقي: '}${os.length} أوردر اتنقلوا لـ ${r.doc} يوم ${date}`;
      save();
      return { doc: r.doc, orders: r.shipped };
    },
    async importSettlement({ settle, source, file }) {
      guard();
      if (!settle.rows.length) fail('الشيت مفيهوش أوردرات.');
      const seen = new Set((S.settles ?? []).flatMap((s) => s.rows.map(rowKey)));
      const same = (S.settles ?? []).find((s) => s.rows.length === settle.rows.length && settle.rows.every((r) => seen.has(rowKey(r))));
      if (same) fail(`الشيت ده اترفع قبل كده (${same.id} بتاريخ ${same.date}).`);
      const id = docNo('STL'); S.settles ??= [];
      // only Fémini's share is kept (التوريد); the sheet's other amounts never reach the server
      S.settles.push(supplyOnly({ ...structuredClone(settle), id, source, at: new Date().toISOString(), by: actor() }));
      await original(id, 'settle', file); save();
      return { id, collected: settle.rows.filter((r) => r.type === 'collect').length, returned: settle.rows.filter((r) => r.type === 'return').length, due: settle.totals.due };
    },
    async deleteSettlement(id) {
      guard();
      const n = (S.settles ?? []).length; S.settles = (S.settles ?? []).filter((s) => s.id !== id);
      if (S.settles.length === n) fail('التسوية دي مش موجودة.');
      save();
    },
    async saveRecipe({ ch, family, lines, againstTitle }) {
      guard();
      const clean = lines.map((l) => ({ model: firstOf(String(l.model).trim()), color: String(l.color).trim().toUpperCase(), qty: Math.floor(Number(l.qty)) }));
      if (!clean.length) fail('ضيف قطعة واحدة على الأقل.');
      if (clean.some((l) => !l.model || !l.color || !(l.qty >= 1 && l.qty <= 99))) fail('كل قطعة لازم يبقى ليها موديل ولون وعدد من 1 لـ 99.');
      const key = (l: { model: string; color: string }) => `${l.model}|${l.color}`;
      if (new Set(clean.map(key)).size !== clean.length) fail('نفس الموديل واللون متكرر؛ زوّد العدد بدل ما تكرره.');
      const id = recipeId(ch, family); S.recipes ??= [];
      const v = { from: '', lines: clean, by: actor(), at: new Date().toISOString(), ...(againstTitle ? { againstTitle: true } : {}) };
      const r = S.recipes.find((x) => x.id === id);
      if (!r) { S.recipes.push({ id, ch, family, versions: [v] }); save(); return 'new'; }
      const last = r.versions[r.versions.length - 1];
      const same = (a: Recipe['versions'][0]['lines'], b: typeof clean) => a.length === b.length && a.every((x) => b.some((y) => key(y) === key(x) && y.qty === x.qty));
      if (same(last.lines, clean)) fail('التركيبة زي ما هي؛ مفيش تغيير.');
      // a change applies to orders from today; old orders keep what they were made of
      const today = cairoToday();
      if (last.from === today) r.versions[r.versions.length - 1] = { ...v, from: today }; else r.versions.push({ ...v, from: today });
      save(); return 'changed';
    },
    async postMarketShip({ ch, items, hand }) {
      const today = cairoToday(); unlocked(today);
      S.mkposts ??= [];
      const done = new Set(S.mkposts.map((p) => p.id));
      const fresh = items.filter((x) => !done.has(x.id) && x.pieces.length && x.pieces.every((p) => Number.isInteger(p.qty) && p.qty > 0));
      if (!fresh.length) return null;
      const skus = new Set(allSkus().map((k) => k.id));
      const bad = fresh.flatMap((x) => x.pieces).find((p) => !skus.has(p.sku)); if (bad) fail(`الصنف ${bad.sku} مش في الكتالوج`);
      // orders of a day before the stock count: recorded as left (so a return of theirs can be received), the stock untouched
      const cut = stockFrom(S.archivedPickups ?? []); const at0 = new Date().toISOString();
      const old = fresh.filter((x) => cut && x.date < cut);
      for (const x of old) S.mkposts.push({ id: x.id, ch, order: x.order, item: x.item, code: x.code, date: x.date, qty: x.qty, pieces: x.pieces, doc: '', at: at0, pre: true, ret: null });
      const live = fresh.filter((x) => !(cut && x.date < cut));
      // No stock place goes below zero: a line whose pieces the shelf does not hold (in the order the sheet lists them) is
      // NOT taken out. It is recorded as waiting («الرصيد لا يسمح») and stays open in front of the employee until they fix
      // the sizes and confirm it by hand (confirmMarketWaiting). It never posts by itself, even after a receipt brings the pieces.
      const b = bal(); const left: Record<string, number> = {}; const avail = (sku: string) => (sku in left ? left[sku] : qty(b, sku, 'READY'));
      const fits: typeof live = []; const short: typeof live = [];
      for (const x of live) {
        const need = sumPieces([x.pieces]);
        if (need.every((p) => avail(p.sku) >= p.qty)) { for (const p of need) left[p.sku] = avail(p.sku) - p.qty; fits.push(x); } else short.push(x);
      }
      const at = new Date().toISOString();
      for (const x of short) S.mkposts.push({ id: x.id, ch, order: x.order, item: x.item, code: x.code, date: x.date, qty: x.qty, pieces: x.pieces, doc: '', at, ret: null, wait: { at } });
      if (!fits.length) { save(); return { doc: '', lines: old.length, pieces: 0, waiting: short.length }; }
      const lines = sumPieces(fits.map((x) => x.pieces));
      const no = docNo('MKS');
      post(lines.map((l) => ({ date: today, sku: l.sku, qty: l.qty, from: 'READY' as const, to: 'EXT_CH' as const, type: 'MKS', doc: no, by: actor(), note: hand ? `خروج ${MK_NAME[ch]} اتسجل مع مرتجعه: ${[...new Set(fits.map((x) => x.order))].join('، ')}` : `خروج ${MK_NAME[ch]} من شيت المبيعات` })));
      const total = lines.reduce((a, l) => a + l.qty, 0);
      S.docs.push({ no, type: 'MKS', date: today, by: actor(), status: 'done', hdr: { ch, auto: !hand, orders: new Set(fits.map((x) => x.order)).size, sheetLines: fits.length, pieces: total, moves: lines.map((l) => ({ sku: l.sku, qty: l.qty, from: 'READY', to: 'EXT_CH' })) }, lines, attachment: null });
      for (const x of fits) S.mkposts.push({ id: x.id, ch, order: x.order, item: x.item, code: x.code, date: x.date, qty: x.qty, pieces: x.pieces, doc: no, at, ret: null });
      save(); return { doc: no, lines: fits.length, pieces: total, waiting: short.length };
    },
    async confirmMarketWaiting({ id }) {
      // a line that waited because the stock did not allow it: the employee fixed the sizes (swap / count) and takes it out now
      const today = cairoToday(); unlocked(today);
      const p = (S.mkposts ?? []).find((x) => x.id === id); if (!p) return fail('السطر ده مش متسجل');
      if (!p.wait) fail('السطر ده مش مستني؛ اتسجل خروجه قبل كده.');
      const lines = sumPieces([p.pieces]);
      const no = docNo('MKS');
      post(lines.map((l) => ({ date: today, sku: l.sku, qty: l.qty, from: 'READY' as const, to: 'EXT_CH' as const, type: 'MKS', doc: no, by: actor(), note: `خروج ${MK_NAME[p.ch]} بعد تعديل الرصيد · ${p.order}` })));
      const total = lines.reduce((a, l) => a + l.qty, 0);
      S.docs.push({ no, type: 'MKS', date: today, by: actor(), status: 'done', hdr: { ch: p.ch, auto: false, waited: p.wait!.at, orders: 1, sheetLines: 1, pieces: total, moves: lines.map((l) => ({ sku: l.sku, qty: l.qty, from: 'READY', to: 'EXT_CH' })) }, lines, attachment: null });
      p.doc = no; p.at = new Date().toISOString(); p.waited = p.wait!.at; delete p.wait;
      save(); return { doc: no, pieces: total };
    },
    /** the answer on a return counted one by one, the way it was before 26-12-2026 (now: submitReturn / reviewReturn, like a customer return) */
    async reviewMarketReturn({ id, ok, note }) {
      const p = openMarketReturn(id); const c = p.count;
      if (c?.state !== 'pending') fail('المرتجع ده مش مستني موافقة');
      const text = (note ?? '').trim(); const at = new Date().toISOString();
      if (!ok) {
        if (!text) fail('اكتب سبب الرجوع عشان المخزن يعرف يعدّل إيه.');
        p.count = { ...c!, state: 'rejected', notes: [...c!.notes, { at, by: actor(), kind: 'reject', text }] };
        save(); return null;
      }
      const today = cairoToday(); unlocked(today);
      return postMarketReturn(p, marketReturnRows(c!.pieces), c!.note, today, { countedBy: c!.by, countedAt: c!.at, ...(text ? { approveNote: text } : {}) });
    },
    async closeMarketReturn({ id, note }) {
      guard();
      const p = (S.mkposts ?? []).find((x) => x.id === id); if (!p) fail('السطر ده مش متسجل خروجه');
      if (p!.wait) fail('السطر ده لسه مستني (الرصيد لا يسمح) وما اتخصمش؛ أكّد خروجه الأول.');
      if (p!.ret) fail('المرتجع ده اتقفل قبل كده');
      if (marketDrafts(S.drafts ?? []).get(id)) fail(`المرتجع ${p!.order} متسجل في مرتجع لسه ما اتأكدش؛ خلّصه أو أرشف المسودة الأول.`);
      if (!note.trim()) fail('اكتب السبب');
      p!.ret = { how: 'none', doc: null, at: new Date().toISOString(), by: actor(), pieces: [], note: note.trim() }; delete p!.count;
      save();
    },
    async undoRecipe(id) {
      guard();
      const r = (S.recipes ?? []).find((x) => x.id === id); if (!r) fail('التركيبة دي مش موجودة.');
      r!.versions.pop();
      if (!r!.versions.length) S.recipes = (S.recipes ?? []).filter((x) => x.id !== id);
      save();
    },
    async pickupDelete(id) {
      const existing=S.pickups.find((p)=>p.id===id);if(existing)unlocked(existing.date);
      if (S.orders.some((o) => o.pickupId === id && o.status === 'shipped')) fail('لا يمكن حذف بيك أب فيه أوردرات مشحونة');
      const p = S.pickups.find((p) => p.id === id); if (!p) fail('بيك أب غير معروف'); S.archivedPickups ??= []; S.archivedPickups.push({ by: actor(), at: new Date().toISOString(), pickup: p as Pickup, orders: S.orders.filter((o) => o.pickupId === id) }); const n = S.orders.filter((o) => o.pickupId === id).length; S.orders = S.orders.filter((o) => o.pickupId !== id); S.pickups = S.pickups.filter((p) => p.id !== id); save(); return n;
    },
    async renameShipmentEmployee(doc, name) {
      if (!name.trim()) fail('أدخل اسم الموظف'); const os = S.orders.filter((o) => o.shipDoc === doc); if (!os.length) fail('مستند شحن غير معروف');
      const sheet = S.docs.find((x) => x.no === doc); if (sheet) unlocked(sheet.date);   // a closed day keeps its team as frozen
      for (const o of os) o.shippedBy = name.trim(); const d = S.docs.find((x) => x.no === doc); if (d) { d.by = name.trim(); d.hdr.employee = name.trim(); } save(); return os.length;
    },
    async exportBackup() { if (backend) fail(SERVER_BACKUP); guard(); const media = await exportMedia(); S.lastBackup = new Date().toISOString(); save(); return { app: 'femini-stock-dashboard', version: 1, at: S.lastBackup, state: structuredClone(S) as unknown as Record<string, unknown>, media }; },
    async restoreBackup(input) {
      if (backend) fail(SERVER_BACKUP);
      guard(); const b = validateBackup(input); const previousMedia=await exportMedia(); const safe = JSON.stringify({ app: 'femini-stock-dashboard', version: 1, at: new Date().toISOString(), state: S, media: previousMedia });
      try { localStorage.setItem(`${KEY}-pre-restore`, safe); } catch { fail('لا توجد مساحة لنسخة الأمان؛ لم يبدأ الاسترجاع.'); }
      const next = structuredClone(b.state) as unknown as State; const max = Math.max(0, ...next.moves.map((m) => m.id)); next.mid = Math.max(next.mid || 0, max + 1); next.sid = Math.max(next.sid || 0, ...next.log.map((e)=>e.id+1));
      // Document counters never trail the numbers already used in the file (a hand-made or old backup may have them behind),
      // otherwise the next document would reuse an existing number.
      next.seq = { ...(next.seq ?? {}) };
      for (const no of [...next.docs.map((x) => x.no), ...next.moves.map((m) => m.doc), ...(next.holds ?? []).map((h) => h.no)]) { const m = /^([A-Z]+)-(\d+)$/.exec(no); if (m) next.seq[m[1]] = Math.max(next.seq[m[1]] ?? 0, Number(m[2])); }
      guard(); await replaceMedia(b.media); try { S = next; save(); } catch(e) { await replaceMedia(previousMedia); throw e; }
    },
    async restoreArchive(kind, id) {
      guard(); if (kind === 'draft') { const x = (S.archivedDrafts ?? []).find((d)=>d.id===id); if (!x) fail('مسودة غير معروفة'); S.drafts ??= []; S.drafts.push(x as OpDraft); S.archivedDrafts = (S.archivedDrafts ?? []).filter((d)=>d.id!==id); }
      else { const x = (S.archivedPickups ?? []).find((p)=>p.pickup.id===id); if (!x) fail('بيك أب غير معروف'); if (x?.fresh) fail('البيك أب ده اتأرشف مع «بداية جديدة»؛ بيترجع بس من نسخة الأمان بتاعتها.'); if (x) { if (S.pickups.some((p) => p.id === x.pickup.id)) fail('رقم البيك أب ده مستخدم دلوقتي؛ راجع البيك أبات قبل الاسترجاع.'); unlocked(x.pickup.date); if (x.orders.some((o)=>S.orders.some((a)=>a.ref===o.ref))) fail('يوجد أوردر بنفس الكود؛ لا يمكن الاسترجاع بدون مراجعة.'); S.pickups.push(x.pickup); S.orders.push(...x.orders); } S.archivedPickups = (S.archivedPickups ?? []).filter((p)=>p.pickup.id!==id); } save();
    },
    async closeDay(date, auto = false) {
      guard(); if (date > cairoToday()) fail('لا يمكن إغلاق يوم مستقبلي'); S.closes ??= [];
      if (backend) {   // closing a day closes every day before it too (the server's single lock)
        if (S.lock && date <= S.lock) return;
        if (!S.closes.some((c) => c.date === date && c.status === 'closed')) S.closes.push(closeRecord(date, auto));
        S.lock = date; save(); return;
      } if (S.closes.some((c)=>c.date===date && c.status==='closed')) return; S.closes.push(closeRecord(date,auto)); save(); },
    async reopenDay(date) {
      if (backend) {   // reopening a day reopens the days after it too (the server's single lock)
        if (!S.lock || date > S.lock) return; const at = new Date().toISOString();
        for (const c of S.closes ?? []) if (c.date >= date && c.date <= S.lock && c.status === 'closed') { c.status = 'reopened'; c.reopenedAt = at; }
        // The automatic close recognises "reopened today" by the day's record. A day with no moves never got one (the lock
        // simply passed it), so without this it was closed again on the very next refresh.
        S.closes ??= [];
        if (!S.closes.some((c) => c.date === date && c.status === 'reopened' && c.reopenedAt === at)) S.closes.push({ ...closeRecord(date, false), status: 'reopened', reopenedAt: at });
        S.lock = addDays(date, -1); save(); return;
      }
      guard(); const at = new Date().toISOString(); for (const c of S.closes ?? []) if (c.date === date && c.status === 'closed') { c.status = 'reopened'; c.reopenedAt = at; } save(); },
    async setLevels(lv) {
      guard();
      const x = { min: Math.floor(Number(lv.min)), max: Math.floor(Number(lv.max)), goal: Math.floor(Number(lv.goal)) };
      const e = levelsError(x); if (e) fail(e);
      S.levels = x; save();
    },
    async setPlan(cover, target) {
      guard();
      const c = Math.floor(Number(cover)); const t = Math.floor(Number(target));
      if (!(c >= 1 && c <= 180) || !(t >= 1 && t <= 365)) fail('الأيام لازم تبقى رقم صحيح: الإنذار من 1 لـ 180 يوم، والكمية من 1 لـ 365 يوم.');
      if (t < c) fail('أيام الكمية المطلوبة لازم تبقى أكتر من أو قد أيام الإنذار.');
      S.plan = { cover: c, target: t }; save();
    },
    async factory(cmd) {
      guard();
      const now = new Date().toISOString();
      const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const r = applyFac(S.fac ?? emptyFac(), cmd, { actor: actor(), today: cairoToday(), now, uid });
      S.fac = r.state; save(); return r.id;
    },
    async saveMfg(o) {
      guard();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(o.day) || o.id !== mfgId(o.day)) fail('أوردر التصنيع ليه رقم غلط.');
      if (!o.lines.length) fail('أوردر التصنيع فاضي.');
      if (o.lines.some((l) => !(Number.isInteger(l.qty) && l.qty > 0 && l.qty <= 1e5) || !allSkus().some((k) => k.id === l.sku))) fail('في سطر في أوردر التصنيع كميته أو صنفه غلط.');
      S.mfg ??= []; const i = S.mfg.findIndex((x) => x.id === o.id);
      if (i >= 0 && S.mfg[i].status !== 'new') fail('المصنع بدأ في الأوردر ده؛ ما ينفعش يتحسب تاني.');
      const row: MfgOrder = { ...structuredClone(o), at: new Date().toISOString(), by: actor(), status: 'new', notes: i >= 0 ? S.mfg[i].notes ?? [] : [] };
      if (i >= 0) S.mfg[i] = row; else S.mfg.push(row);
      save(); return i >= 0 ? 'remade' : 'new';
    },
    async setMfgStatus(id, status) {
      guard();
      const o = (S.mfg ?? []).find((x) => x.id === id); if (!o) fail('أوردر التصنيع ده مش موجود.');
      if (!['new', 'working', 'closed'].includes(status)) fail('حالة غير معروفة.');
      o!.status = status; o!.statusAt = new Date().toISOString(); o!.statusBy = actor(); save();
    },
    async addMfgNote(id, text) {
      guard();
      const t = String(text ?? '').trim(); if (!t) fail('اكتب الملاحظة الأول.'); if (t.length > 500) fail('الملاحظة طويلة؛ 500 حرف بالكتير.');
      const o = (S.mfg ?? []).find((x) => x.id === id); if (!o) fail('أوردر التصنيع ده مش موجود.');
      (o!.notes ??= []).push({ at: new Date().toISOString(), by: actor(), text: t }); save();
    },
    async setAutoClose(on) { guard(); S.autoClose = on; save(); },
    async setModelCosts(shown,cost,price) { const model=firstOf(shown);guard();if(!baseModels.concat(S.cat.models).some((m)=>m.code===model))fail('موديل غير معروف');if(!Number.isFinite(cost)||!Number.isFinite(price)||cost<0||price<0)fail('سعر التوريد لازم يكون رقم مش سالب');S.costs??={};S.costs[model]={cost,price};save(); },
    async resetDemo() { fail('استبدال البيانات التجريبية متوقف لحماية شغلك؛ استخدم النسخ الاحتياطي.'); },
  };
  // One action at a time. Actions await photo storage half way; if a second action ran meanwhile and failed, its rollback replaced
  // the whole state and the first action's later changes landed on the discarded copy (e.g. a cancellation lost while its stock
  // return was kept). The snapshot waits too, so it never reads or auto-saves a half-done action.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T,>(task: () => Promise<T>): Promise<T> => { const p = queue.then(task, task); queue = p.catch(() => undefined); return p; };
  return new Proxy(api, { get(target, key: keyof Repo) {
    const value = target[key]; if (typeof value !== 'function' || key === 'photoUrl') return value;
    const fn = value as (...a: unknown[]) => Promise<unknown>;
    if (key === 'snapshot') return () => serial(async () => {
      const r = await fn();
      if (backend && dirty) {
        dirty = false;
        try { await backend.persist(S); } catch (e) { console.error('[femini] automatic close not saved', e); S = backend.current(); stamp++; skipAuto = true; try { return await fn(); } finally { skipAuto = false; } }
      }
      return r;
    });
    return (...args: unknown[]) => serial(async () => {
      guard(); stamp++; const before = backend ? null : structuredClone(S); dirty = false;
      try {
        const r = await fn(...args);
        if (backend && dirty) { dirty = false; await backend.persist(S); }
        return r;
      } catch (e) {
        dirty = false;
        S = backend ? backend.current() : localStorage.getItem(KEY) === baseline ? before! : load(); stamp++;
        throw e;
      }
    });
  } });
}
export type { Loc };
