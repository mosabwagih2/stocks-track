/**
 * TEST ONLY. An in-memory copy of the PHP server's sync rules (php-app/app/src/Sync/SyncService.php, Rules.php,
 * Collections.php, Auth/Permissions.php), line by line, INCLUDING the small additions this edition needs
 * (holds: EXT_HOLD / HLD, state change: MOV, and hold moves filed under the hold's number).
 * It lets every action of the app be pushed against the real rules with the live data, before anything reaches the server.
 */
import { balancesFromMoves, shortfalls } from '@/femini/domain/ledger';
import { COLLS, type Boot, type Coll, type ServerFile } from './v3';
import type { PullResult, PushReply, Transport } from './backend';
import { cairoToday } from '@/femini/domain/dates';
import { fixDoc, isFixDoc } from '@/femini/domain/delivery';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const LOCATIONS = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST', 'EXT_CH', 'EXT_SHOP', 'EXT_FACTORY', 'EXT_OPEN', 'EXT_ADJ', 'EXT_OFF', 'EXT_HOLD', 'EXT_COMP'];
const MOVE_TYPES = ['RCV', 'RTN', 'SRT', 'SCN', 'SHP', 'CLN', 'FSD', 'FRC', 'CNT', 'LOS', 'CXL', 'OPN', 'SWP', 'HLD', 'MOV', 'MKS', 'MKR'];
export const DOC_PERM: Record<string, string> = { SCN: 'scan', RTN: 'returns', RCV: 'receive', FRC: 'internal', FSD: 'internal', CLN: 'internal', LOS: 'internal', SHP: 'ship', SRT: 'ship', CNT: 'count', CXL: 'cancel', SWP: 'swap', HLD: 'internal', MOV: 'internal', MKS: 'scan', MKR: 'returns' };
const META_PERM: Record<string, string | null> = { mid: null, did: null, seq: null, sup_eid: null, bk: null, st: 'settings', costs: 'settings', alias: 'catalog', img: 'catalog', cat: 'catalog', lock: 'close', f_st: 'mrp' };
const COUNTERS = ['mid', 'did', 'sup_eid'];
const MAX_COUNTER_JUMP = 100000;
/** Rules::placesFit on the live server: the pairs of places each move type uses, in either direction */
function placesFit(type: string, a: string, b: string): boolean {
  const inside = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST'];
  const pair = (x: string, y: string) => (a === x && b === y) || (a === y && b === x);
  const outIn = (out: string, inn: string[]) => (a === out && inn.includes(b)) || (b === out && inn.includes(a));
  switch (type) {
    case 'RCV': return pair('EXT_FACTORY', 'READY');
    case 'SHP': return pair('READY', 'EXT_SHOP');
    case 'SRT': return outIn('EXT_SHOP', ['READY', 'DIRTY', 'SCRAP']);
    case 'SCN': case 'CXL': case 'MKS': return pair('READY', 'EXT_CH');
    case 'MKR': return outIn('EXT_CH', ['READY', 'DIRTY', 'SCRAP', 'LOST']);
    case 'FSD': return pair('DIRTY', 'FACTORY') || pair('SCRAP', 'EXT_FACTORY');
    case 'FRC': return pair('FACTORY', 'READY') || pair('FACTORY', 'SCRAP');
    case 'LOS': return pair('LOST', 'READY') || pair('LOST', 'EXT_COMP') || pair('LOST', 'EXT_OFF');
    case 'SWP': return pair('READY', 'EXT_ADJ');
    case 'CLN': case 'MOV': return a !== b && inside.includes(a) && inside.includes(b);
    case 'RTN': { const r = ['READY', 'DIRTY', 'SCRAP', 'LOST']; return outIn('EXT_CH', r) || (a !== b && r.includes(a) && r.includes(b)); }
    case 'CNT': return outIn('EXT_ADJ', inside);
    case 'OPN': return outIn('EXT_OPEN', inside);
    case 'HLD': return outIn('EXT_HOLD', inside) || pair('EXT_HOLD', 'EXT_OFF');
    default: return false;
  }
}
const DOC_MUTABLE_HDR = ['delivered', 'file', 'shpRecv', 'emp', 'recv', 'notes'];
const DOC_MUTABLE_TOP = ['log', 'photo'];

class HttpError extends Error { constructor(public status: number, public code: string, msg: string) { super(msg); } }
const encode = (v: unknown) => JSON.stringify(v);
const sortKeys = (v: unknown): unknown => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as Row).sort().map((k) => [k, sortKeys((v as Row)[k])])) : v);
const core = (d: Row) => { const hdr = { ...(d.hdr ?? {}) }; for (const k of DOC_MUTABLE_HDR) delete hdr[k]; const c = { ...d }; for (const k of DOC_MUTABLE_TOP) delete c[k]; c.hdr = hdr; return encode(sortKeys(c)); };

interface Stored { payload: string; gone: boolean; rev: number; ord: number }
export interface FakeUser { id: string; name: string; role: string; perms: string[] }

export function createFakeServer(boot: Boot, user: FakeUser) {
  let rev = boot.rev || 1;
  let moves: Row[] = []; let rows = {} as Record<Coll, Map<string, Stored>>; let meta = new Map<string, { v: string; rev: number }>();
  /** Restore.php: the tables hold exactly this state, stamped with revision r */
  function load(s: Row, r: number) {
    moves = (s.moves ?? []).map((m: Row) => ({ ...m, rev: r }));
    rows = Object.fromEntries(Object.keys(COLLS).map((c) => [c, new Map()])) as Record<Coll, Map<string, Stored>>;
    meta = new Map();
    const lists: Record<Coll, unknown[]> = { docs: s.docs ?? [], orders: s.orders ?? [], pickups: s.pickups ?? [], sup_items: s.sup?.items ?? [], sup_log: s.sup?.log ?? [], closes: s.closes ?? [], shops: s.shops ?? [], emps: s.emps ?? [], archPk: s.archPk ?? [], archDocs: s.archDocs ?? [], oldOrd: s.oldOrd ?? [], holds: s.holds ?? [], settles: s.settles ?? [], mkrec: s.mkrec ?? [], mkpost: s.mkpost ?? [], mfg: s.mfg ?? [], fdel: s.fdel ?? [], f_clients: s.fcl ?? [], f_models: s.fmd ?? [], f_mats: s.fmt ?? [], f_mmoves: s.fmv ?? [], f_jobs: s.fjb ?? [], f_pay: s.fpy ?? [], f_sup: s.fsu ?? [], f_po: s.fpo ?? [], f_spay: s.fsp ?? [], f_qt: s.fqt ?? [], f_act: s.fat ?? [], f_wk: s.fwk ?? [], f_wt: s.fwt ?? [], f_wpay: s.fwp ?? [] };
    for (const c of Object.keys(COLLS) as Coll[]) lists[c].forEach((x, i) => rows[c].set(COLLS[c](x as Row), { payload: encode(x), gone: false, rev: r, ord: i + 1 }));
    for (const [k, v] of Object.entries({ mid: s.mid, did: s.did, seq: s.seq, sup_eid: s.sup?.eid, bk: s.bk, st: s.st, costs: s.costs, alias: s.alias, img: s.img, cat: s.cat, lock: s.lock, f_st: s.fst })) if (v !== undefined) meta.set(k, { v: encode(v), rev: r });
  }
  load(boot.state, 1);
  let epoch = boot.epoch ?? '';
  const files: ServerFile[] = [...(boot.files ?? [])];

  // Permissions::can: a stocktake can always fix sizes too («count» includes the size swap)
  const can = (p: string) => user.role === 'admin' || user.perms.includes(p) || (p === 'swap' && user.perms.includes('count'));
  const need = (p: string) => { if (!can(p)) throw new HttpError(403, 'forbidden', `دورك مش بيسمح بالإجراء ده (${p}).`); };

  function push(body: Row): PushReply {
    // transaction: work on copies, keep them only if everything passes
    const M = moves.map((m) => ({ ...m })); const R = Object.fromEntries(Object.entries(rows).map(([c, m]) => [c, new Map(m)])) as typeof rows; const ME = new Map(meta);
    try {
      // SyncService::push: after a restore, a page opened before it must reload first
      if (epoch && body.epoch !== epoch) throw new HttpError(409, 'restored', 'البيانات اترجعت من نسخة احتياطية. الصفحة هتتحدّث؛ أعد العملية بعدها.');
      const since = Math.max(0, Number(body.since) || 0); const prev = rev; const nrev = prev + 1; const today = cairoToday();
      const conflicts: unknown[] = []; let changed = 0; const newMoves: Row[] = []; const pushedOrders: Row[] = []; const pushedHolds = new Set<string>(); const shopAnswers = new Map<string, Row>(); const fixAnswers = new Map<string, Row>();
      const openDay = (_date: string) => {};   // closing a day records its report only: it refuses nothing (Rules.php)
      const actorField = (by: unknown, old: unknown) => { if (by == null || by === old) return; if (by !== user.name && !['النظام', 'تلقائي'].includes(String(by))) throw new HttpError(403, 'forged_actor', 'اسم المنفّذ لازم يكون اسمك.'); };
      // moves
      for (const m of (body.moves ?? []) as Row[]) {
        const type = String(m.type ?? '');
        if (!MOVE_TYPES.includes(type)) throw new HttpError(422, 'bad_move', `نوع حركة غير معروف: ${type}`);
        if (type === 'OPN') { if (user.role !== 'admin' && user.role !== 'manager') throw new HttpError(403, 'forbidden', 'OPN admin'); }
        else if (type === 'SWP') { if (user.role !== 'admin' && user.role !== 'manager' && !can('swap')) throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بتبديل المقاس.'); }   // Rules::checkMove: either side, approval in checkSwapDoc 
        else if (type === 'RCV' && isFixDoc(String(m.doc)) && can('fdsend')) { /* the factory agrees to an objection: checked with the delivery below */ }
        else need(type === 'RTN' || type === 'MKR' ? 'retok' : DOC_PERM[type]);   // Rules::checkMove: a return (shop or Amazon / noon) moves stock once approved
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(m.date))) throw new HttpError(422, 'bad_move', 'تاريخ الحركة غلط.');
        if (type !== 'OPN') openDay(m.date);
        for (const f of ['from', 'to']) if (!LOCATIONS.includes(m[f])) throw new HttpError(422, 'bad_move', `مكان الحركة غلط: ${m[f]}`);
        if (!Number.isInteger(m.id) || m.id < 1 || !Number.isInteger(m.q) || m.q === 0 || Math.abs(m.q) > 1e6 || typeof m.sku !== 'string' || !/^[A-Za-z0-9_.-]{1,40}$/.test(m.sku) || typeof m.doc !== 'string' || m.doc.length > 40) throw new HttpError(422, 'bad_move', `بيانات الحركة ناقصة أو غلط: ${encode(m)}`);
        if (!placesFit(type, m.from, m.to)) throw new HttpError(422, 'bad_move', `العملية دي ما بتنقلش القطع بين المكانين دول (${type} ${m.from}→${m.to}).`);
        const dup = M.find((x) => x.id === m.id);
        if (dup) { if (!(dup.sku === m.sku && dup.q === m.q && dup.from === m.from && dup.to === m.to && dup.doc === m.doc)) conflicts.push({ coll: 'moves', k: m.id }); continue; }
        M.push({ ...m, by: type === 'OPN' ? m.by : user.name, rev: nrev }); changed++;
        if (type !== 'OPN') newMoves.push({ doc: m.doc, type, date: m.date });
      }
      // SyncService::checkNoNegative: no stock place may end below zero because of this push (places it only adds to are fine)
      {
        const fresh = M.filter((x) => x.rev === nrev).map((x) => ({ sku: String(x.sku), qty: Number(x.q), from: x.from, to: x.to }));
        const short = shortfalls(balancesFromMoves(M.filter((x) => x.rev !== nrev).map((x) => ({ sku: String(x.sku), qty: Number(x.q), from: x.from, to: x.to }))), fresh);
        if (short.length) throw new HttpError(422, 'negative_stock', `الرصيد لا يسمح: ${short.map((x) => `${x.sku} ${x.loc} ${x.have}→${x.after}`).join('، ')}`);
      }
      // collections
      for (const [name, ops] of Object.entries((body.coll ?? {}) as Record<string, { up?: Row[]; gone?: string[] }>)) {
        if (!(name in COLLS)) throw new HttpError(422, 'bad_collection', 'Unknown collection.');
        const map = R[name as Coll]; let nextOrd = Math.max(0, ...[...map.values()].map((x) => x.ord)) + 1;
        for (const row of ops.up ?? []) {
          const key = COLLS[name as Coll](row); if (!key || key === 'undefined' || key.length > 80) throw new HttpError(422, 'bad_row', `Row in ${name} has no valid key.`);
          const payload = encode(row); const ex = map.get(key);
          if (ex && ex.rev > since) { if (ex.payload !== payload || ex.gone) conflicts.push({ coll: name, k: key }); continue; }
          if (ex && ex.payload === payload && !ex.gone) continue;
          const old = ex ? JSON.parse(ex.payload) : null;
          if (name === 'docs') checkDoc(row, old, { need, can, actorField, openDay, user, shopAnswered: (r) => shopAnswers.set(String(r.no), r), docs: () => [...R.docs.values()].map((e) => ({ ...JSON.parse(e.payload), _gone: e.gone })), back: (ref) => { const p = R.mkpost.get(ref); const r = p && !p.gone ? JSON.parse(p.payload).ret : null; return r ? String(r.doc ?? '') : null; }, hasDelivery: (k) => (body.coll?.fdel?.up ?? []).some((r: Row) => String(r.id) === k) || (R.fdel.has(k) && !R.fdel.get(k)!.gone && JSON.parse(R.fdel.get(k)!.payload).status !== 'draft') });
          else if (name === 'orders') { if (!['scan', 'cancel', 'returns', 'pickup', 'receive'].some(can)) throw new HttpError(403, 'forbidden', 'orders'); pushedOrders.push(JSON.parse(payload)); }
          else if (name === 'pickups') need('pickup');
          else checkRows(name, row, old, { need, can, actorField, today, user, fixed: (r) => fixAnswers.set(String(r.recv.doc), r) });
          if (name === 'holds') pushedHolds.add(key);
          map.set(key, { payload, gone: false, rev: nrev, ord: ex ? ex.ord : nextOrd++ }); changed++;
        }
        for (const key of ops.gone ?? []) {
          const ex = map.get(key); if (!ex || ex.gone) continue;
          if (ex.rev > since) { conflicts.push({ coll: name, k: key }); continue; }
          const old = JSON.parse(ex.payload);
          if (name === 'docs') { if (['done', 'reversed'].includes(old.status)) throw new HttpError(409, 'immutable', 'المستند المؤكد مش بيتأرشف.'); }
          else if (name === 'orders') { if (!['scan', 'cancel', 'returns', 'pickup', 'receive'].some(can)) throw new HttpError(403, 'forbidden', 'orders'); }
          else if (name === 'pickups') need('pickup');
          else if (name.startsWith('f_')) { if (!can('mrp')) throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.'); throw new HttpError(409, 'immutable', 'بيانات المصنع مبتتمسحش، بتتأرشف.'); }   // SyncService::applyColl
          else checkRows(name, old, old, { need, can, actorField, today, user, fixed: () => {} });
          map.set(key, { ...ex, gone: true, rev: nrev }); changed++;
        }
      }
      // meta
      for (const [key, v] of Object.entries((body.meta ?? {}) as Row)) {
        if (!(key in META_PERM)) throw new HttpError(422, 'bad_meta', `Unknown setting: ${key}`);
        const json = encode(v); const ex = ME.get(key);
        if (ex && ex.rev > since) { if (ex.v !== json) conflicts.push({ coll: 'meta', k: key }); continue; }
        if (ex && ex.v === json) continue;
        const old = ex ? JSON.parse(ex.v) : null;
        if (key === 'lock') { const isAuto = typeof v === 'string' && v < today && String(old ?? '') <= v; if (!isAuto) need('close'); }
        else {
          if (META_PERM[key]) need(META_PERM[key]!);
          if (key === 'costs') need('money');   // supply prices: who changes them must see them (Rules::checkMeta)
          if (COUNTERS.includes(key) && (!Number.isInteger(v) || (old !== null && (v as number) < old))) throw new HttpError(409, 'counter_back', `العداد ${key} ما ينفعش يرجع لورا.`);
          if (COUNTERS.includes(key) && (v as number) > (Number(old) || 0) + MAX_COUNTER_JUMP) throw new HttpError(422, 'counter_jump', `العداد ${key} قفز قفزة غير طبيعية.`);
          if (key === 'seq') for (const [p, n] of Object.entries((old ?? {}) as Row)) if (((v as Row)?.[p] ?? 0) < n) throw new HttpError(409, 'counter_back', 'ترقيم المستندات ما ينفعش يرجع لورا.');
        }
        ME.set(key, { v: json, rev: nrev }); changed++;
      }
      // every new move belongs to a document confirmed in this same push
      const groups: Record<string, Record<string, string[]>> = {};
      for (const m of newMoves) ((groups[m.doc] ??= {})[m.type] ??= []).push(m.date);
      for (const [doc, types] of Object.entries(groups)) {
        const failM = (why: string) => new HttpError(409, 'orphan_moves', `الحركات لازم تكون تابعة لمستند مؤكّد (${doc}): ${why}`);
        if (Object.keys(types).length !== 1) throw failM('رقم المستند مستخدم لنوعين');
        const type = Object.keys(types)[0]; const dates = types[type];
        if (type === 'CXL') { if (pushedOrders.some((o) => o.st === 'cx' && o.cx?.doc === doc)) continue; throw failM('مفيش أوردر ملغي بالرقم ده'); }
        if (type === 'HLD' && pushedHolds.has(doc)) continue;   // a hold's return / write-off: its hold record is updated in this push
        if (isFixDoc(doc)) {   // the difference of an objection the factory agreed to: on the receipt's own day, its quantities below
          const no = doc.slice(0, -fixDoc('').length); const r = [...R.docs.values()].filter((x) => !x.gone).map((x) => JSON.parse(x.payload)).find((x) => x.no === no);
          if (type !== 'RCV' || !fixAnswers.has(no) || r?.type !== 'RCV' || r.status !== 'done') throw failM('تعديل الاستلام بيتسجل مع موافقة المصنع بس');
          if (dates.some((dt) => dt !== r.date)) throw failM('تاريخ الحركة مش تاريخ المستند');
          continue;
        }
        const isRev = doc.endsWith(' (عكس)'); const isFix = doc.endsWith(' (استلام)'); const no = isRev ? doc.slice(0, -' (عكس)'.length) : isFix ? doc.slice(0, -' (استلام)'.length) : doc;
        if (isFix && (type !== 'SHP' || !shopAnswers.has(no))) throw failM('فرق الاستلام بيتسجل مع الرد على التوريد بس');
        const ent = [...R.docs.values()].find((x) => !x.gone && JSON.parse(x.payload).no === no);
        const d = ent ? JSON.parse(ent.payload) : null;
        if (!d || d.type !== type || d.status !== (isRev ? 'reversed' : 'done') || ent!.rev !== nrev) throw failM('مفيش مستند مؤكّد بالرقم ده في نفس الحفظ');
        for (const dt of dates) if (!isRev && dt !== d.date) throw failM('تاريخ الحركة مش تاريخ المستند');
        if (isFix) continue;   // its quantities: the receipts below
        // a reversal may come in parts (e.g. orders moved later): count its distinct lines, each must mirror one of the original
        const total = isRev ? new Set(M.filter((x) => x.doc === doc).map((x) => `${x.sku}|${x.from}|${x.to}`)).size : M.filter((x) => x.doc === doc).length;
        if (Number.isInteger(d.nMoves) && (isRev ? total > d.nMoves : d.nMoves !== total)) throw failM(`عدد الحركات (${total}) مش زي اللي المستند معلنه (${d.nMoves})`);
        if (!isRev && type === 'SWP') {   // SyncService::checkSwapMatchesRequest: exactly what the approved request asked
          const req = R.docs.get(String(d.hdr?.fromDraft ?? '')); const rq0 = req ? JSON.parse(req.payload) : null; const rq = rq0?.type === 'SWP' && rq0.status === 'draft' ? rq0 : null; const want: Record<string, number> = {}; const got: Record<string, number> = {};
          for (const l of (rq?.lines ?? []) as Row[]) { want[l.sku] = (want[l.sku] ?? 0) - Number(l.q); want[l.to] = (want[l.to] ?? 0) + Number(l.q); }
          for (const x of M) if (x.doc === doc) got[x.sku] = (got[x.sku] ?? 0) + (x.to === 'READY' ? x.q : 0) - (x.from === 'READY' ? x.q : 0);
          const clean = (o: Record<string, number>) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== 0).sort(([a], [b]) => (a < b ? -1 : 1)));
          if (!rq || clean(want) !== clean(got)) throw failM('التبديل لازم يكون زي الطلب اللي اتوافق عليه بالظبط');
        }
        if (isRev) {   // SyncService::checkReversalMirrorsOriginal: a reversal only undoes what the document moved, at most as much
          const sum = (docNo: string) => { const g: Record<string, number> = {}; for (const x of M) if (x.doc === docNo) g[`${x.sku}|${x.from}|${x.to}`] = (g[`${x.sku}|${x.from}|${x.to}`] ?? 0) + x.q; return g; };
          const orig = sum(no);
          for (const [k, q] of Object.entries(sum(doc))) { const [sku, f, t] = k.split('|'); const mir = `${sku}|${t}|${f}`; if (q <= 0 || !(mir in orig) || q > orig[mir]) throw failM('حركة العكس لازم تكون عكس حركة من المستند الأصلي ومش أكتر منها'); }
        }
      }
      for (const [no, x] of fixAnswers) {   // SyncService::checkFixedReceipts: what entered the stock is what was agreed
        const net: Record<string, number> = {};
        for (const m of M) if (m.doc === no || m.doc === fixDoc(no)) net[m.sku] = (net[m.sku] ?? 0) + (m.to === 'READY' ? m.q : -m.q);
        for (const l of x.recv.lines as Row[]) net[l.sku] = (net[l.sku] ?? 0) - l.q;
        if (Object.values(net).some((v) => v !== 0)) throw new HttpError(409, 'bad_receipt', `حركات التعديل ${no} مش زي اللي المصنع وافق عليه.`);
      }
      for (const [no, d] of shopAnswers) {   // SyncService::checkShopReceipts: the stock out equals what arrived
        const net: Record<string, number> = {};
        for (const x of M) if ([no, `${no} (استلام)`, `${no} (عكس)`].includes(x.doc)) net[x.sku] = (net[x.sku] ?? 0) + (x.to === 'EXT_SHOP' ? x.q : -x.q);
        for (const l of d.hdr.recv.lines as Row[]) net[l.sku] = (net[l.sku] ?? 0) - l.q;
        if (Object.values(net).some((v) => v !== 0)) throw new HttpError(409, 'bad_receipt', `حركات التوريد ${no} مش زي اللي اتكتب إنه وصل.`);
      }
      if (conflicts.length) throw Object.assign(new HttpError(409, 'stale', 'حد تاني عدّل نفس البيانات. اتحدّث البيانات.'), { conflicts });
      if (!changed) return { ok: true, rev: prev, prev };
      moves = M; rows = R; meta = ME; rev = nrev;
      return { ok: true, rev: nrev, prev };
    } catch (e) {
      if (e instanceof HttpError) return { ok: false, status: e.status, error: e.code, message: e.message };
      throw e;
    }
  }

  function pull(since: number): PullResult {
    const coll: PullResult['coll'] = {};
    const factory = user.role === 'admin' || user.perms.includes('*') || user.perms.includes('mrp');   // «صفحة التصنيع»
    for (const [c, map] of Object.entries(rows)) if (!c.startsWith('f_') || factory) coll[c] = c === 'settles' && !(user.role === 'admin' || user.perms.includes('*')) ? []   /* collections and the day close: the admin's alone */ : [...map.entries()].filter(([, x]) => x.rev > since).sort((a, b) => a[1].ord - b[1].ord).map(([k, x]) => ({ k, row: JSON.parse(x.payload), gone: x.gone }));
    // costs are only sent to roles that may see money (the settings alone never show it), as SyncService::pull
    const seeMoney = user.role === 'admin' || user.perms.includes('money');
    const metaOut: PullResult['meta'] = {}; for (const [k, x] of meta) if (x.rev > since && (k !== 'costs' || seeMoney) && (!k.startsWith('f_') || factory)) metaOut[k] = { v: JSON.parse(x.v) };
    return { rev, moves: moves.filter((m) => m.rev > since).map(({ rev: _r, ...m }) => m), coll, meta: metaOut };
  }

  const transport: Transport = {
    pull: async (since) => structuredClone(pull(since)),
    push: async (body) => push(structuredClone(body)),
    upload: async (file, name, kind, ownerType, ownerId) => { const f: ServerFile = { id: files.length + 1000, kind, ownerType, ownerId, name, mime: file.type || 'image/jpeg', size: file.size, hasThumb: kind === 'doc_photo', uploadedAt: '2026-11-08 10:00:00' }; files.push(f); return f; },
  };
  /** Restore.php: everything replaced by the backup's state, a new epoch */
  function restore(state: Row) {
    rev += 2; load(structuredClone(state), rev - 1);
    epoch = `e${rev}`; meta.set('epoch', { v: encode({ id: epoch }), rev });
  }
  return { transport, pull, push, restore, files, get rev() { return rev; }, user, bootNow: (): Boot => ({ rev, csrf: 'x', user, files: [...files], epoch, state: { ...stateFromRows(), ...(user.role === 'admin' || user.perms.includes('*') ? {} : { settles: [] }), ...(user.role === 'admin' || user.perms.includes('money') ? {} : { costs: {} }), ...(user.role === 'admin' || user.perms.includes('*') || user.perms.includes('mrp') ? {} : { fcl: undefined, fmd: undefined, fmt: undefined, fmv: undefined, fjb: undefined, fpy: undefined, fsu: undefined, fpo: undefined, fsp: undefined, fqt: undefined, fat: undefined, fwk: undefined, fwt: undefined, fwp: undefined, fst: undefined }) } }) };   // as Snapshot.php: the sheets are the admin's alone, prices only with «money»

  /** the page boot as Snapshot.php builds it from the tables */
  function stateFromRows(): Row {
    const live = (c: Coll) => [...rows[c].values()].filter((x) => !x.gone).sort((a, b) => a.ord - b.ord).map((x) => JSON.parse(x.payload));
    const mv = (k: string) => (meta.has(k) ? JSON.parse(meta.get(k)!.v) : undefined);
    return { v: 3, moves: moves.map(({ rev: _r, ...m }) => m).sort((a, b) => a.id - b.id), mid: mv('mid'), docs: live('docs'), did: mv('did'), seq: mv('seq') ?? {}, pickups: live('pickups'), orders: live('orders'), emps: live('emps'), sup: { log: live('sup_log'), items: live('sup_items'), eid: mv('sup_eid') }, st: mv('st') ?? {}, costs: mv('costs') ?? {}, alias: mv('alias') ?? {}, img: mv('img') ?? {}, cat: mv('cat'), lock: mv('lock') ?? '', bk: mv('bk'), shops: live('shops'), closes: live('closes'), archPk: live('archPk'), archDocs: live('archDocs'), oldOrd: live('oldOrd'), holds: live('holds'), settles: live('settles'), mkrec: live('mkrec'), mkpost: live('mkpost'), mfg: live('mfg'), fdel: live('fdel'), fcl: live('f_clients'), fmd: live('f_models'), fmt: live('f_mats'), fmv: live('f_mmoves'), fjb: live('f_jobs'), fpy: live('f_pay'), fsu: live('f_sup'), fpo: live('f_po'), fsp: live('f_spay'), fqt: live('f_qt'), fat: live('f_act'), fwk: live('f_wk'), fwt: live('f_wt'), fwp: live('f_wpay'), fst: mv('f_st') ?? {} };
  }
}

/** Rules::checkSwapDoc. */
function checkSwapDoc(doc: Row, existing: Row | null, x: { can: (p: string) => boolean; user: FakeUser; docs: () => Row[] }) {
  const mgr = x.user.role === 'admin' || x.user.role === 'manager'; const mine = mgr ? 'mgr' : 'wh';
  if (!mgr && !x.can('swap')) throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بتبديل المقاس.');
  const status = String(doc.status ?? ''); const sideOf = (d: Row | null) => (d?.hdr?.review?.side as string | undefined) || null;
  if (status === 'reversed' && existing?.status !== 'reversed' && !mgr) throw new HttpError(403, 'forbidden', 'عكس تبديل المقاس للمدير بس.');
  if (status === 'draft') {
    const changed = !existing || encode(doc.lines ?? []) !== encode(existing.lines ?? []);
    if (changed || sideOf(doc) !== sideOf(existing)) {
      if (sideOf(doc) !== null && sideOf(doc) !== mine) throw new HttpError(403, 'forbidden', 'طلب التبديل بيتبعت من جهة اللي كتبه: اللي بيعدّل الأصناف هو صاحب الطلب.');
      if (doc.by !== x.user.name) throw new HttpError(403, 'forged_actor', 'طلب التبديل لازم يكون باسمك. حدّث الصفحة.');
    }
    return;
  }
  if (status !== 'done') return;
  if (existing) { if (existing.status === 'draft') throw new HttpError(422, 'swap_unapproved', 'تبديل المقاس بيتسجل لما الطرف التاني يوافق على الطلب.'); return; }
  const id = String(doc.hdr?.fromDraft ?? ''); const all = x.docs();
  const req = all.find((d) => d.id === id && d.type === 'SWP' && d.status === 'draft' && !d._gone); const review = req?.hdr?.review;
  if (!review || review.state !== 'pending' || !['mgr', 'wh'].includes(review.side)) throw new HttpError(422, 'swap_unapproved', 'تبديل المقاس بيتسجل لما الطرف التاني يوافق على الطلب: المخزن يوافق على طلب المدير، والمدير يوافق على طلب المخزن.');
  if (review.side === mine) throw new HttpError(403, 'forbidden', review.side === 'mgr' ? 'طلب المدير بيوافق عليه المخزن، مش مدير.' : 'طلب المخزن بيوافق عليه المدير، مش المخزن.');
  if (all.some((d) => d.type === 'SWP' && d.status !== 'draft' && d.hdr?.fromDraft === id)) throw new HttpError(409, 'swap_done', 'طلب التبديل ده اتوافق عليه قبل كده.');
}

/** Rules::checkMarketReturn (the picture is only looked at for being there: files are not kept here) */
function checkMarketReturn(doc: Row, existing: Row | null, x: { user: FakeUser; docs: () => Row[]; back: (ref: string) => string | null }) {
  const sent = doc.status === 'draft' && doc.hdr.review?.state === 'pending'; const direct = doc.type === 'MKR' && !existing && !doc.hdr.fromDraft; if (!sent && !direct) return;
  const mk = doc.hdr.mk as Row; const refs = ((doc.hdr.refs ?? []) as unknown[]).map(String); const asked = (existing?.hdr?.review ? existing.hdr.mk ?? {} : {}) as Row;
  for (const r of refs) if (mk[r]?.early && x.user.role !== 'admin' && !mk[r].photo && !(asked[r] && !asked[r].photo)) throw new HttpError(422, 'photo_needed', `الأوردر ${mk[r].order} لسه مش مرتجع في الشيت: لازم ترفع صورته الأول.`);
  if (!sent) return;
  for (const r of refs) { const was = x.back(r); if (was !== null) throw new HttpError(409, 'returned_before', `الأوردر ${mk[r]?.order} اتسجل له مرتجع قبل كده (${was}).`); }
  for (const d of x.docs()) if (!d._gone && d.id !== doc.id && d.type === 'RTN' && d.status === 'draft' && d.hdr?.review?.state === 'pending') { const both = refs.find((r) => ((d.hdr.refs ?? []) as unknown[]).map(String).includes(r)); if (both) throw new HttpError(409, 'return_waiting', `الأوردر ${mk[both]?.order} في مرتجع تاني مستني موافقة.`); }
}

function checkDoc(doc: Row, existing: Row | null, x: { need: (p: string) => void; can: (p: string) => boolean; actorField: (b: unknown, o: unknown) => void; openDay: (d: string) => void; user: FakeUser; hasDelivery: (k: string) => boolean; shopAnswered: (d: Row) => void; docs: () => Row[]; back: (ref: string) => string | null }) {
  const type = String(doc.type ?? ''); let perm = DOC_PERM[type];
  if (!perm) throw new HttpError(422, 'bad_doc', `نوع مستند غير معروف: ${type}`);
  if (type === 'SWP') checkSwapDoc(doc, existing, x);   // Rules::checkSwapDoc: a request of one side, approved by the other
  if ((type === 'RTN' || type === 'MKR') && doc.hdr?.mk) checkMarketReturn(doc, existing, x);
  if (type === 'MKR') perm = 'retok';   // Rules::checkDoc: an Amazon / noon return is stored when the approver confirms it
  if (type === 'RTN') {   // Rules::checkDoc: the warehouse drafts a return, the approver confirms (and undoes) it
    if (String(doc.status ?? '') === 'draft') { if (!['returns', 'retok'].some(x.can)) throw new HttpError(403, 'forbidden', 'returns'); perm = x.can('returns') ? 'returns' : 'retok'; } else perm = 'retok';
  }
  const oldLog = new Set(((existing?.log ?? []) as unknown[]).map(encode));
  for (const e of (doc.log ?? []) as Row[]) if (!oldLog.has(encode(e))) x.actorField(e.by, null);
  const status = String(doc.status ?? ''); const isAdmin = x.user.role === 'admin' || x.user.role === 'manager';   // Permissions::isManager
  const allowed = isAdmin || (existing?.status === 'done' && x.can(perm)) ? ['draft', 'done', 'reversed'] : ['draft', 'done'];
  if (type === 'SHP' && status === 'reversed' && existing?.status === 'reversed') allowed.push('reversed');   // a supply that never arrived still takes a note
  if (!allowed.includes(status)) throw new HttpError(422, 'bad_doc', 'حالة المستند غير مسموحة.');
  // Rules::checkDoc: a receipt only answers a delivery the factory sent
  if (!existing && type === 'RCV' && String(doc.status ?? '') === 'done' && !x.hasDelivery(String(doc.hdr?.delivery ?? ''))) throw new HttpError(422, 'no_delivery', 'الاستلام لازم يكون على توريد المصنع بعته.');
  if (type === 'SHP') {   // Rules::checkShopDelivery: somebody else than whoever recorded the supply confirms it, once
    const h = (doc.hdr ?? {}) as Row; const oh = (existing?.hdr ?? {}) as Row;
    if (encode(h.notes ?? []) !== encode(oh.notes ?? [])) {
      const was = (oh.notes ?? []) as Row[]; const now = (h.notes ?? []) as Row[];
      if (!isAdmin) x.need('ship');
      if (now.length <= was.length || encode(now.slice(0, was.length)) !== encode(was)) throw new HttpError(409, 'immutable', 'الملاحظات بتتزوّد بس.');
      for (const n of now.slice(was.length)) { x.actorField(n.by, null); if (typeof n.text !== 'string' || !n.text.trim() || n.text.length > 500) throw new HttpError(422, 'bad_doc', 'الملاحظة فاضية أو طويلة.'); }
    }
    if (oh.recv && status !== existing!.status) throw new HttpError(409, 'immutable', 'التوريد اترد عليه؛ ما يتعكسش.');
    if (encode(h.recv ?? null) !== encode(oh.recv ?? null)) {
      const r = (h.recv ?? {}) as Row;
      if (!existing || existing.by === x.user.name) throw new HttpError(409, 'same_person', 'اللي عمل التوريد مش بيأكّده: لازم حد تاني يأكّد التسليم للمحل.');
      if (oh.recv || oh.delivered || existing.status !== 'done') throw new HttpError(409, 'immutable', 'التسليم متأكد قبل كده.');
      if (!isAdmin) x.need('ship');
      if (r.by !== x.user.name) throw new HttpError(403, 'forged_actor', 'اسم المنفّذ لازم يكون اسمك. حدّث الصفحة.');
      const lines = Array.isArray(r.lines) ? r.lines as Row[] : null; const none = r.kind === 'none';
      if (!lines || !['full', 'partial', 'none'].includes(r.kind) || none !== !lines.length || none !== (status === 'reversed') || none === !!h.delivered || (none && !String(r.note ?? '').trim())
        || lines.some((l) => typeof l.sku !== 'string' || !Number.isInteger(l.q) || l.q < 1)) throw new HttpError(422, 'bad_doc', 'الرد على التوريد ناقص أو غلط.');
      x.shopAnswered(doc);
    }
    const was = existing ? (existing.hdr as Row | undefined)?.delivered : null; const now = (doc.hdr as Row | undefined)?.delivered;
    if (now || was) {
      const same = new HttpError(409, 'same_person', 'اللي عمل التوريد مش بيأكّده: لازم حد تاني يأكّد التسليم للمحل.');
      if (!existing) throw same;
      if (encode(was ?? null) !== encode(now ?? null)) {
        if (was) throw new HttpError(409, 'immutable', 'التسليم متأكد قبل كده.');
        if (existing.status !== 'done') throw new HttpError(409, 'immutable', 'الإذن ده اتعكس.');
        if (!isAdmin) x.need('ship');
        const by = now && typeof now === 'object' ? (now as Row).by : null;
        if (typeof by !== 'string' || !by) throw new HttpError(422, 'bad_doc', 'تأكيد التسليم لازم يكون باسم اللي أكّده.');
        x.actorField(by, null);
        if (existing.by === x.user.name) throw same;
      }
    }
  }
  if (!existing) { if (type !== 'SWP') x.need(perm); if (doc.by !== x.user.name) throw new HttpError(403, 'forged_actor', 'اسم منفّذ المستند لازم يكون اسمك.'); if (status === 'done') x.openDay(String(doc.date ?? '')); return; }
  if (existing.status === 'done' && status === 'reversed' && (isAdmin || x.can(perm))) { if (core({ ...existing, status: 'reversed' }) === core(doc)) return; }
  if (['done', 'reversed'].includes(existing.status)) { if (status !== existing.status || core(existing) !== core(doc)) throw new HttpError(409, 'immutable', `المستند اتأكد ومش بيتعدّل (${doc.no}).`); return; }
  if (type !== 'SWP') x.need(perm); if (status === 'done') x.openDay(String(doc.date ?? ''));   // a size swap: checkSwapDoc
}

/** without «pickup», an archived pickup changes only by shipping an order of it (open <-> shipped), by «scan» */
function archivedShipping(row: Row, old: Row | null, x: { need: (p: string) => void; can: (p: string) => boolean }) {
  if (!old || !x.can('scan')) x.need('pickup');
  const orders = (r: Row): Row[] => (Array.isArray(r.orders) ? r.orders : []);
  const rest = (r: Row) => JSON.stringify({ ...r, orders: orders(r).map(({ st: _s, sc: _c, ...o }: Row) => o) });
  const now = orders(row), was = orders(old!);
  const both = (a: unknown, b: unknown) => ['open', 'done'].includes(String(a ?? 'open')) && ['open', 'done'].includes(String(b ?? 'open'));
  const ok = now.length === was.length && rest(row) === rest(old!) && now.every((o, i) => (String(o.st ?? 'open') === String(was[i].st ?? 'open') && JSON.stringify(o.sc ?? null) === JSON.stringify(was[i].sc ?? null)) || both(was[i].st, o.st));
  if (!ok) throw new HttpError(403, 'forbidden', 'دورك بيسمح بشحن أوردرات البيك أب القديم بس، مش بتعديله.');
}

type RowRules = { need: (p: string) => void; can: (p: string) => boolean; actorField: (b: unknown, o: unknown) => void; today: string; user: FakeUser; fixed: (r: Row) => void };
/** Rules::checkDeliveryFix. True: the factory agreed, and what stands as received changed with it. */
function deliveryFix(row: Row, old: Row, x: RowRules): boolean {
  const was = old.fix ?? null, now = row.fix ?? null; const before = (old.fixes ?? []) as Row[], after = (row.fixes ?? []) as Row[];
  if (encode(was) === encode(now) && encode(before) === encode(after)) return false;
  const bad = (m: string) => new HttpError(422, 'bad_delivery', m); const frozen = (m: string) => new HttpError(409, 'immutable', m);
  const text = (t: unknown) => typeof t === 'string' && !!t.trim() && t.length <= 500;
  const other = () => { x.need('fdsend'); if (was?.by === x.user.name) throw new HttpError(403, 'same_person', 'اللي قدّم الاعتراض ما ينفعش يوافق عليه؛ المصنع هو اللي يرد.'); };
  if (encode(before) !== encode(after)) {
    if (after.length !== before.length + 1 || encode(after.slice(0, -1)) !== encode(before) || now || was?.state !== 'pending') throw frozen('الاعتراض ده اترد عليه أو اتسحب.');
    other(); const f = after[after.length - 1]; x.actorField(f.ok?.by, null);
    const same = f.by === was.by && f.at === was.at && f.note === was.note && encode(f.lines) === encode(was.lines) && encode(f.was) === encode(old.recv?.lines) && !!f.ok?.by;
    const sum = (ls: Row[]) => { const m: Record<string, number> = {}; for (const l of ls) m[l.sku] = (m[l.sku] ?? 0) + l.q; return encode(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : 1))); };
    if (!same || encode(row.recv) !== encode({ ...old.recv, lines: was.lines }) || row.status !== (sum(row.lines) === sum(was.lines) ? 'full' : 'partial')) throw bad('الموافقة لازم تكون على اللي المخزن كتبه بالظبط.');
    x.fixed(row); return true;
  }
  if (row.status === 'sent' && !now) return false;   // the receipt is undone: its open objection goes with it
  if (old.status !== row.status || encode(old.recv ?? null) !== encode(row.recv ?? null)) throw frozen('التوريد اتستلم قبل كده.');
  if (!now) { x.need('receive'); return false; }   // taken back
  if (now.state === 'pending') {
    x.need('receive'); if (now.by !== x.user.name) throw new HttpError(403, 'forged_actor', 'اسم المنفّذ لازم يكون اسمك.');
    if (!['full', 'partial'].includes(old.status) || !old.recv?.doc) throw bad('الاعتراض بيبقى على توريد المخزن استلمه.');
    if (!text(now.note) || now.reply || !Array.isArray(now.lines) || !now.lines.length || now.lines.some((l: Row) => typeof l?.sku !== 'string' || !Number.isInteger(l.q) || l.q < 1)) throw bad('الاعتراض ناقص أو غلط.');
    return false;
  }
  if (now.state === 'rejected' && was?.state === 'pending') {
    other(); x.actorField(now.reply?.by, null);
    if (!text(now.reply?.text) || !now.reply?.by || encode({ ...now, state: 'pending', reply: undefined }) !== encode(was)) throw bad('الاعتراض ناقص أو غلط.');
    return false;
  }
  throw bad('الاعتراض ناقص أو غلط.');
}

function checkRows(coll: string, row: Row, old: Row | null, x: RowRules) {
  if (['sup_log', 'closes', 'f_mmoves', 'f_pay', 'f_spay', 'f_wt', 'f_wpay'].includes(coll)) x.actorField(row.by, old?.by);
  // the factory (المصنع / MRP), Rules::checkRows: needs «mrp» (صفحة التصنيع); material moves and payments are written once (a
  // payment may only be archived)
  if (coll.startsWith('f_')) {
    if (!x.can('mrp')) throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.');
    if (old && (coll === 'f_mmoves' || coll === 'f_pay' || coll === 'f_spay' || coll === 'f_wt' || coll === 'f_wpay')) {
      const strip = (r: Row) => { const { arch: _a, ...rest } = r; return encode(sortKeys(coll === 'f_mmoves' ? r : rest)); };
      if (strip(row) !== strip(old)) throw new HttpError(409, 'immutable', 'الحركة دي اتسجلت ومينفعش تتعدّل. سجّل حركة تصحيح.');
    }
    return;
  }
  if (coll === 'sup_items') x.need('supplies');
  else if (coll === 'sup_log') { if (!['supplies', 'scan'].some(x.can)) throw new HttpError(403, 'forbidden', 'sup_log'); }
  else if (coll === 'closes') { if (!row.auto) x.need('close'); else if (String(row.date ?? '') >= x.today) throw new HttpError(422, 'bad_close', 'القفل التلقائي لأيام فاتت بس.'); }
  else if (coll === 'shops') x.need('ship');
  else if (coll === 'archPk') { if (!x.can('pickup')) archivedShipping(row, old, x); }   // Rules::checkArchivedShipping
  else if (coll === 'holds') x.need('internal');
  else if (coll === 'settles') { if (!x.can('*')) throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.'); }   // the admin's alone (Rules.php)
  // production orders: the system makes them from the browser of whoever runs the day (pickup); the factory (mfg) only moves the
  // state and adds notes. A new order, or new lines, needs pickup (Rules::checkMfg)
  // Rules::checkDelivery: the factory writes what it sent, the warehouse answers once, both add notes under their own name
  // checkDeliveryFix: the warehouse objects to what it received, somebody else at the factory agrees or refuses
  else if (coll === 'mkpost') { const was = old?.ret; if (was?.how === 'received' && row.ret && (row.ret.doc ?? null) !== (was.doc ?? null)) throw new HttpError(409, 'returned_before', `الأوردر ${row.order} اتسجل له مرتجع قبل كده (${was.doc}).`); }
  else if (coll === 'fdel') {
    if (!['sent', 'full', 'partial', 'none', 'draft'].includes(String(row.status))) throw new HttpError(422, 'bad_delivery', 'status');
    if (!Array.isArray(row.lines) || !row.lines.length) throw new HttpError(422, 'bad_delivery', 'empty');
    const oldNotes = new Set(((old?.notes ?? []) as unknown[]).map(encode)); const fresh = ((row.notes ?? []) as Row[]).filter((n) => !oldNotes.has(encode(n)));
    for (const n of fresh) x.actorField(n.by, null);
    if (old && encode(row) === encode(old)) { x.need('fdsend'); if (row.status !== 'sent' && row.status !== 'draft') throw new HttpError(409, 'immutable', 'received'); return; }
    // a draft: written by whoever sends deliveries, no number, no answer, until it is sent (Rules::checkDelivery)
    if (!old || old.status === 'draft') {
      x.need('fdsend'); x.actorField(row.by, old?.by ?? null);
      if (row.status !== 'sent' && row.status !== 'draft') throw new HttpError(422, 'bad_delivery', 'new');
      if (row.recv) throw new HttpError(422, 'bad_delivery', 'recv');
      if (row.status === 'draft' && row.no != null) throw new HttpError(422, 'bad_delivery', 'draft no');
      return;
    }
    if (row.status === 'draft') throw new HttpError(409, 'immutable', 'back to draft');
    const core = (r: Row) => encode([r.id, r.no ?? null, r.by, r.day, r.lines, r.note]);
    if (core(old) !== core(row)) { x.need('fdsend'); if (old.status !== 'sent' || row.status !== 'sent') throw new HttpError(409, 'immutable', 'received'); }
    if (!deliveryFix(row, old, x) && (old.status !== row.status || encode(old.recv ?? null) !== encode(row.recv ?? null))) {
      if (row.status === 'sent' && (old.fixes?.length || row.fix)) throw new HttpError(409, 'immutable', 'fixed');
      x.need('receive'); if (!(old.status === 'sent' || row.status === 'sent')) throw new HttpError(409, 'immutable', 'twice');
      if (row.status !== 'sent') { x.actorField(row.recv?.by, old.recv?.by); if (row.recv?.by === row.by) throw new HttpError(403, 'forbidden', 'اللي بعت التوريد ما ينفعش يأكد استلامه؛ حد تاني من المخزن يأكده.'); }
    }
    if (fresh.length && !['fdsend', 'receive'].some(x.can)) throw new HttpError(403, 'forbidden', 'notes');
  }
  else if (coll === 'mfg') {
    const same = old && JSON.stringify(old.lines) === JSON.stringify(row.lines) && old.day === row.day;
    if (!same) x.need('pickup'); else if (!['mfg', 'pickup'].some(x.can)) throw new HttpError(403, 'forbidden', 'mfg');
    if (old?.dm && !row.dm) throw new HttpError(409, 'old_page', 'الصفحة عندك قديمة');   // a page from before the update never puts the levels back
  }
}
