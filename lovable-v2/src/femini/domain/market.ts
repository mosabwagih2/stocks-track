/**
 * Amazon and noon sales (the marketplaces) from the sales report sheet, and what each of their SKUs is made of.
 *
 * The marketplaces sell codes like "FC-BND5-PAN3-BWBRG-Large": one code is often several catalog pieces. Every code is
 * confirmed once by a person (a "recipe": which model, colour and how many of each), per channel, for all its sizes at once.
 * The system proposes a recipe from the code; codes it cannot read (named bundles like BESTSELLER1) are filled in by hand.
 *
 * This module never writes stock: the sheet only tells what was requested. Pure functions, no storage.
 */
import { cairoDay } from './dates';

export type Channel = 'AMAZON' | 'NOON';
export const MK_CHANNELS: Channel[] = ['AMAZON', 'NOON'];
export const MK_NAME: Record<Channel, string> = { AMAZON: 'أمازون', NOON: 'نون' };

/** where a marketplace order line is: cancelled, waiting to leave, left (with the courier), delivered, coming back / came back */
export type MkState = 'cancel' | 'pending' | 'out' | 'done' | 'back';
export const MK_STATE_AR: Record<MkState, string> = { cancel: 'ملغي', pending: 'لسه ماخرجش', out: 'خرج', done: 'اتسلّم', back: 'راجع / رجع' };

export interface MkLine {
  ch: Channel;
  /** the channel's order number and its line id (one order may have several lines) */
  order: string; item: string;
  /** the code as sold, its code without the size, and the size in catalog spelling ('' when it could not be read) */
  sku: string; family: string; size: string;
  qty: number; state: MkState; status: string;
  /** Cairo day of the order */
  date: string;
  /** the day it left the warehouse when the sheet says (noon); '' when it does not (Amazon: the order day stands in) */
  shipped: string;
  /** the product name on the channel (Amazon only) */
  title: string;
  /** what the line sold for, in pounds (Amazon: item-price, for its whole quantity; noon: the piece's price); 0 when the sheet has none */
  price?: number;
}

/** one piece of a recipe: a catalog model and colour code (BLK, BEG…), with how many of it per sold unit */
export interface RecipeLine { model: string; color: string; qty: number }
export interface RecipeVersion {
  /** orders on or after this day use this version ('' = from the beginning) */
  from: string;
  lines: RecipeLine[];
  by: string; at: string;
  /** confirmed although the channel's product name says other colours */
  againstTitle?: boolean;
}
/** what one marketplace code is made of, for one channel and every size */
export interface Recipe { id: string; ch: Channel; family: string; versions: RecipeVersion[] }

export const recipeId = (ch: Channel, family: string) => `${ch}|${family}`;

// ---------------------------------------------------------------- sizes and codes

const SIZE_WORDS: Record<string, string> = {
  S: 'S', SMALL: 'S', M: 'M', MEDIUM: 'M', L: 'L', LARGE: 'L', XL: 'XL', XLARGE: 'XL',
  '2XL': '2XL', XXL: '2XL', '2XLARGE': '2XL', '3XL': '3XL', XXXL: '3XL', '3XLARGE': '3XL', '4XL': '4XL', '4XLARGE': '4XL', '5XL': '5XL', '5XLARGE': '5XL',
};
/** "Large" → "L", "2XLarge" → "2XL"; null when it is not a size */
export const normSize = (s: string): string | null => SIZE_WORDS[String(s).trim().toUpperCase()] ?? null;

/** "FC-BND5-PAN3-BWBRG-Large" → { family: "FC-BND5-PAN3-BWBRG", size: "L" }. A code without a size keeps it whole. */
export function splitSku(sku: string): { family: string; size: string } {
  const s = String(sku).trim(); const i = s.lastIndexOf('-');
  const size = i > 0 ? normSize(s.slice(i + 1)) : null;
  return size ? { family: s.slice(0, i), size } : { family: s, size: '' };
}

/** the sheets' colour codes → the catalog's (the sheet writes beige BEI, the catalog BEG) */
const CODE_FIX: Record<string, string> = { BEI: 'BEG', GREY: 'GRY' };
const fixColor = (c: string) => CODE_FIX[c] ?? c;

/** Bundle colour letters: B is black the first time and beige the second (BWBRG = black, white, beige, red, gray). */
export function colorLetters(letters: string): string[] | null {
  const out: string[] = []; let b = 0;
  for (const ch of letters) {
    if (ch === 'B') out.push(b++ === 0 ? 'BLK' : 'BEG');
    else if (ch === 'W') out.push('WHT');
    else if (ch === 'G') out.push('GRY');
    else if (ch === 'R') out.push('RED');
    else if (ch === 'O') out.push('ORG');
    else return null;
  }
  return b > 2 ? null : out;
}

export interface Proposal {
  lines: RecipeLine[];
  /** things the person must look at before confirming (shown in yellow) */
  notes: string[];
}

const MODEL = '([A-Z]+\\d+)';
/**
 * What the code most likely is made of, read from the code alone. null when the code does not say (named bundles).
 * Nothing here is final: a person confirms it.
 */
export function propose(family: string): Proposal | null {
  const f = String(family).trim().toUpperCase().replace(/^FC-/, '');
  let m: RegExpExecArray | null;
  // one piece: PAN1-BLK
  if ((m = new RegExp(`^${MODEL}-([A-Z]{3})$`).exec(f))) return { lines: [{ model: m[1], color: fixColor(m[2]), qty: 1 }], notes: [] };
  // a set of two models in one colour, or in two colours: SET-BR2-PAN3-BLK, SET-BR2-PAN3-RED+BEI
  if ((m = new RegExp(`^SET-${MODEL}-${MODEL}-([A-Z]{3})(?:\\+([A-Z]{3}))?$`).exec(f))) {
    const c1 = fixColor(m[3]); const c2 = m[4] ? fixColor(m[4]) : c1;
    return { lines: [{ model: m[1], color: c1, qty: 1 }, { model: m[2], color: c2, qty: 1 }], notes: m[4] ? [`افترضت إن ${m[1]} لونه الأول و${m[2]} لونه التاني. اتأكد.`] : [] };
  }
  // N pieces of one model, one per colour letter: BND3-PAN1-BGR, BUN3-BR1-BGR, BND5-SH1-BWBRG
  if ((m = new RegExp(`^(?:BND|BUN)(\\d+)-${MODEL}-([A-Z]+)$`).exec(f))) {
    const n = +m[1]; const cs = colorLetters(m[3]);
    if (!cs || cs.length !== n) return null;
    return { lines: merge(cs.map((c) => ({ model: m![2], color: c, qty: 1 }))), notes: [] };
  }
  // N sets of two models, one set per colour letter: BUND3-BR2-PAN3-GBR, BUND5-BR2-PAN3-BWBRG
  if ((m = new RegExp(`^BUND(\\d+)-${MODEL}-${MODEL}-([A-Z]+)$`).exec(f))) {
    const n = +m[1]; const cs = colorLetters(m[4]);
    if (!cs || cs.length !== n) return null;
    const notes = n === 5 ? ['اتأكد: البوندل ده 5 سِتّات (10 قطع)، ولا 5 قطع بس؟'] : [];
    return { lines: merge(cs.flatMap((c) => [{ model: m![2], color: c, qty: 1 }, { model: m![3], color: c, qty: 1 }])), notes };
  }
  return null;
}

function merge(lines: RecipeLine[]): RecipeLine[] {
  const out: RecipeLine[] = [];
  for (const l of lines) { const x = out.find((o) => o.model === l.model && o.color === l.color); if (x) x.qty += l.qty; else out.push({ ...l }); }
  return out;
}

export const piecesOf = (lines: RecipeLine[]) => lines.reduce((a, l) => a + l.qty, 0);

// ---------------------------------------------------------------- the channel's product name

const TITLE_COLORS: [RegExp, string][] = [[/\bblack\b/i, 'BLK'], [/\bwhite\b/i, 'WHT'], [/\bbeige\b/i, 'BEG'], [/\bred\b/i, 'RED'], [/\bgr[ae]y\b/i, 'GRY'], [/\borange\b/i, 'ORG']];
/** the colours a product name mentions ("… Black Gray Red, Size 2XL" → BLK GRY RED) */
export const titleColors = (title: string): string[] => TITLE_COLORS.filter(([re]) => re.test(title)).map(([, c]) => c);
/** "17-Piece Bundle" → 17; null when the name does not say how many pieces */
export const titlePieces = (title: string): number | null => { const m = /(\d+)\s*-?\s*pieces?\b/i.exec(title); return m ? +m[1] : null; };

/** Why a recipe does not agree with the product name, or [] when it does (or the name says nothing). */
export function titleIssues(title: string, lines: RecipeLine[]): string[] {
  const out: string[] = [];
  const tc = titleColors(title);
  if (tc.length) {
    const rc = [...new Set(lines.map((l) => l.color))];
    const missing = tc.filter((c) => !rc.includes(c)); const extra = rc.filter((c) => !tc.includes(c));
    if (missing.length || extra.length) out.push('الألوان مختلفة عن اسم المنتج على المنصة');
  }
  const tp = titlePieces(title);
  if (tp !== null && tp !== piecesOf(lines)) out.push(`اسم المنتج بيقول ${tp} قطعة، والتركيبة ${piecesOf(lines)}`);
  return out;
}

// ---------------------------------------------------------------- reading the sheets

/** raw values of one sheet, header row first (what the Sheets API or an export gives) */
export type Grid = unknown[][];
export interface MarketSheets { amazon?: Grid; noon?: Grid; refund?: Grid }

const cell = (r: unknown[], i: number) => (i < 0 ? '' : String(r[i] ?? '').trim());
function header(g: Grid, need: string[], name: string) {
  const h = (g[0] ?? []).map((x) => String(x).trim());
  const ix = Object.fromEntries(need.map((k) => [k, h.indexOf(k)])) as Record<string, number>;
  const miss = need.filter((k) => ix[k] < 0);
  if (miss.length) throw new Error(`شيت ${name}: الأعمدة دي مش موجودة: ${miss.join('، ')}`);
  return ix;
}

export function amazonState(orderStatus: string): MkState {
  const s = orderStatus.toLowerCase();
  if (s.startsWith('cancel')) return 'cancel';
  if (s.startsWith('pending') || s === 'unshipped') return 'pending';
  if (/returned|returning|rejected/.test(s)) return 'back';
  if (/delivered to buyer/.test(s)) return 'done';
  return 'out';
}
export function noonState(status: string, shippedAt: string): MkState {
  const s = status.toLowerCase();
  if (s.startsWith('cancel')) return 'cancel';
  if (s === 'delivered') return 'done';
  if (s === 'cir' || /could not be delivered|return/.test(s)) return 'back';
  if (s === 'processing' || s === 'created' || s === 'confirmed') return shippedAt ? 'out' : 'pending';
  return 'out';
}
/** noon's price column: the first of these the sheet has */
export const NOON_PRICE = ['offer_price', 'invoice_price', 'unit_price', 'selling_price', 'item_price', 'price', 'gmv_lcy'];
/** a price cell as pounds ("1,750.00", "EGP 450") → number; 0 when there is none */
const money = (s: string) => { const n = Number(s.replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : 0; };
/** "10/24/2026 6:43" → "2026-10-24" */
function mdy(s: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s.trim());
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/**
 * A day as yyyy-mm-dd from what a sheet writes: already ISO, «16-Nov-26» / «16-Nov-2026» (Amazon's Refund tab) or «11/16/2026».
 * '' when it cannot be read. Sorting and showing need one form: the raw text mixed «16-Nov-26» with «2026-11-20».
 */
export function sheetDay(s: string): string {
  const t = String(s ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dm = /^(\d{1,2})[-\s/]([a-z]{3})[a-z]*[-\s/,]+(\d{2}|\d{4})$/i.exec(t);
  if (dm) { const mo = MONTHS.indexOf(dm[2].toLowerCase()); if (mo >= 0) return `${dm[3].length === 2 ? `20${dm[3]}` : dm[3]}-${String(mo + 1).padStart(2, '0')}-${dm[1].padStart(2, '0')}`; }
  return mdy(t);
}

/** Amazon order report (one row per order line). The same line twice is kept once. */
export function parseAmazon(g: Grid): MkLine[] {
  const ix = header(g, ['amazon-order-id', 'order-item-id', 'purchase-date', 'order-status', 'sku', 'quantity'], 'أمازون');
  const head = (g[0] ?? []).map((x) => String(x).trim());
  const name = head.indexOf('product-name'); const pr = head.indexOf('item-price');
  const out = new Map<string, MkLine>();
  for (const r of g.slice(1)) {
    const order = cell(r, ix['amazon-order-id']); const sku = cell(r, ix.sku);
    if (!order || !sku) continue;
    const item = cell(r, ix['order-item-id']) || `${order}:${sku}`;
    const iso = cell(r, ix['purchase-date']); const state = amazonState(cell(r, ix['order-status']));
    const { family, size } = splitSku(sku);
    // a cancelled line has quantity 0; it still counts as one line that was cancelled
    const q = Math.max(0, Math.floor(Number(cell(r, ix.quantity)) || 0));
    out.set(item, { ch: 'AMAZON', order, item, sku, family, size, qty: q || (state === 'cancel' ? 1 : 0), state, status: cell(r, ix['order-status']), date: iso ? cairoDay(iso) : '', shipped: '', title: cell(r, name), price: money(cell(r, pr)) });
  }
  return [...out.values()].filter((l) => l.qty > 0 && l.date);
}

/** noon orders (one row per piece sold). partner_sku is our code; noon's own sku column is ignored. */
export function parseNoon(g: Grid): MkLine[] {
  const ix = header(g, ['item_nr', 'partner_sku', 'status', 'order_timestamp'], 'نون');
  const head = (g[0] ?? []).map((x) => String(x).trim());
  const shipped = head.indexOf('shipment_timestamp');
  const pr = NOON_PRICE.map((k) => head.indexOf(k)).find((i) => i >= 0) ?? -1;
  const out = new Map<string, MkLine>();
  for (const r of g.slice(1)) {
    const item = cell(r, ix.item_nr); const sku = cell(r, ix.partner_sku);
    if (!item || !sku) continue;
    const order = item.replace(/-\d+$/, '');
    const { family, size } = splitSku(sku);
    const status = cell(r, ix.status);
    out.set(item, { ch: 'NOON', order, item, sku, family, size, qty: 1, state: noonState(status, cell(r, shipped)), status, date: mdy(cell(r, ix.order_timestamp)), shipped: mdy(cell(r, shipped)), title: '', price: money(cell(r, pr)) });
  }
  return [...out.values()].filter((l) => l.date);
}

export function parseMarket(s: MarketSheets): MkLine[] {
  return [...(s.amazon ? parseAmazon(s.amazon) : []), ...(s.noon ? parseNoon(s.noon) : [])];
}

// ---------------------------------------------------------------- recipes applied to the sales

/** the version of a recipe that applies to an order of that day */
export function versionFor(r: Recipe | undefined, date: string): RecipeVersion | null {
  if (!r?.versions.length) return null;
  let v: RecipeVersion | null = null;
  for (const x of r.versions) if (x.from <= date && (!v || x.from >= v.from)) v = x;
  return v ?? r.versions[0];
}

export interface Unconfirmed {
  ch: Channel; family: string;
  /** sizes seen, lines waiting (not cancelled), the latest product name and an example code */
  sizes: string[]; lines: number; title: string; example: string; last: string;
  proposal: Proposal | null;
}

/** codes sold (not only cancelled) that have no recipe yet, the busiest first */
export function unconfirmed(lines: MkLine[], recipes: Map<string, Recipe>): Unconfirmed[] {
  const m = new Map<string, Unconfirmed>();
  for (const l of lines) {
    const id = recipeId(l.ch, l.family); if (recipes.has(id)) continue;
    let u = m.get(id);
    if (!u) { u = { ch: l.ch, family: l.family, sizes: [], lines: 0, title: '', example: l.sku, last: '', proposal: propose(l.family) }; m.set(id, u); }
    if (l.size && !u.sizes.includes(l.size)) u.sizes.push(l.size);
    if (l.state !== 'cancel') u.lines++;
    if (l.date >= u.last) { u.last = l.date; if (l.title) u.title = l.title; }
  }
  return [...m.values()].sort((a, b) => b.lines - a.lines || b.last.localeCompare(a.last));
}

/** one catalog piece requested by a marketplace line */
export interface MkPiece { sku: string; ch: Channel; date: string; qty: number; state: MkState; order: string }

/**
 * Every marketplace line turned into catalog pieces with its recipe. Lines without a recipe, or whose code has no size,
 * are left out (and reported); a piece the catalog does not have is reported, not guessed.
 */
export function expand(lines: MkLine[], recipes: Map<string, Recipe>, hasSku: (id: string) => boolean) {
  const pieces: MkPiece[] = []; const waiting: MkLine[] = []; const noSize: MkLine[] = []; const missing = new Map<string, number>();
  for (const l of lines) {
    const v = versionFor(recipes.get(recipeId(l.ch, l.family)), l.date);
    if (!v) { waiting.push(l); continue; }
    if (!l.size) { noSize.push(l); continue; }
    for (const x of v.lines) {
      const id = `${x.model}-${x.color}-${l.size}`;
      if (!hasSku(id)) { missing.set(id, (missing.get(id) ?? 0) + x.qty * l.qty); continue; }
      pieces.push({ sku: id, ch: l.ch, date: l.date, qty: x.qty * l.qty, state: l.state, order: l.order });
    }
  }
  return { pieces, waiting, noSize, missing };
}

/**
 * The orders already recorded here as left (`mkpost`), as pieces: what is known of the marketplaces when the sheet is not
 * connected, and older than the sheet when it is. A line the sheet has is the sheet's to tell, so nothing counts twice.
 */
export function recordedPieces(posts: MkPost[], lines: MkLine[]): MkPiece[] {
  const inSheet = new Set(lines.map((l) => `${l.ch}|${l.item}`));
  return posts.filter((p) => !inSheet.has(`${p.ch}|${p.item}`)).flatMap((p) => p.pieces.map((x) => ({ sku: x.sku, ch: p.ch, date: p.date, qty: x.qty, state: 'out' as const, order: p.order })));
}

export interface MkDemand {
  /** pieces per sku requested in the window (not cancelled), per channel */
  byCh: Record<Channel, Record<string, number>>;
  /** pieces per day per sku over the window */
  velocity: Record<string, number>;
  /** pieces of orders that have not left yet (all dates): they are still on the shelf but already sold */
  pending: Record<string, number>;
  /** days in the window from the first marketplace order in it to today */
  span: number;
}

/** What the marketplaces ask of each catalog piece over the last `days` days up to `today`. Orders waiting to leave since before
 * `pendingFrom` are not counted as on the shelf: the sheet was not refreshed for them. */
export function marketDemand(pieces: MkPiece[], today: string, days: number, pendingFrom = ''): MkDemand {
  const from = new Date(Date.parse(today + 'T00:00:00Z') - (days - 1) * 864e5).toISOString().slice(0, 10);
  const byCh: Record<Channel, Record<string, number>> = { AMAZON: {}, NOON: {} };
  const tot: Record<string, number> = {}; const pending: Record<string, number> = {}; let first = '';
  for (const p of pieces) {
    if (p.state === 'cancel') continue;
    if (p.state === 'pending' && p.date >= pendingFrom) pending[p.sku] = (pending[p.sku] ?? 0) + p.qty;
    if (p.date < from || p.date > today) continue;
    byCh[p.ch][p.sku] = (byCh[p.ch][p.sku] ?? 0) + p.qty; tot[p.sku] = (tot[p.sku] ?? 0) + p.qty;
    if (!first || p.date < first) first = p.date;
  }
  const span = first ? Math.max(1, Math.round((Date.parse(today) - Date.parse(first)) / 864e5) + 1) : 1;
  const velocity: Record<string, number> = {}; for (const k in tot) velocity[k] = tot[k] / span;
  return { byCh, velocity, pending, span };
}

export interface ChannelCount {
  /** orders (an order may have several lines) that were not cancelled, and the catalog pieces they asked for */
  orders: number; pieces: number;
  /** what the orders that were not cancelled sold for (pounds), and whether the sheet had prices at all */
  sales: number; priced: boolean;
  /** lines (not cancelled) whose code has no confirmed recipe yet: their pieces are not in `pieces` */
  unknown: number;
  /** orders by where they are now; an order whose lines differ is counted where most of its lines are */
  byState: Record<MkState, number>;
}
/** How many orders each channel brought between from and to (by order day), each channel on its own. */
export function channelCounts(lines: MkLine[], from: string, to: string, recipes: Map<string, Recipe> = new Map()): Record<Channel, ChannelCount> {
  const out = {} as Record<Channel, ChannelCount>;
  for (const ch of MK_CHANNELS) {
    const orders = new Map<string, MkLine[]>();
    for (const l of lines) if (l.ch === ch && l.date >= from && l.date <= to) orders.set(l.order, [...(orders.get(l.order) ?? []), l]);
    const byState: Record<MkState, number> = { cancel: 0, pending: 0, out: 0, done: 0, back: 0 };
    let pieces = 0; let live = 0; let unknown = 0; let sales = 0; let priced = false;
    for (const ls of orders.values()) {
      const n: Partial<Record<MkState, number>> = {}; for (const l of ls) n[l.state] = (n[l.state] ?? 0) + 1;
      const st = (Object.entries(n) as [MkState, number][]).sort((a, b) => b[1] - a[1])[0][0];
      byState[st]++;
      const kept = ls.filter((l) => l.state !== 'cancel');
      if (kept.length) live++;
      for (const l of kept) if (l.price) { sales += l.price; priced = true; }
      for (const l of kept) { const v = versionFor(recipes.get(recipeId(l.ch, l.family)), l.date); if (v) pieces += piecesOf(v.lines) * l.qty; else unknown++; }
    }
    out[ch] = { orders: live, pieces, unknown, byState, sales: Math.round(sales), priced };
  }
  return out;
}

// ---------------------------------------------------------------- stock moves from the sheet

/** one catalog piece and how many */
export interface PieceQty { sku: string; qty: number }

/**
 * What the stock system did with one sheet line (kept on the server, one row per line, so the same line is never posted twice
 * even if two people have the page open): the pieces that left (MKS document), and later what came back (MKR) or that nothing
 * will come back.
 */
export interface MkPost {
  id: string; ch: Channel; order: string; item: string; code: string; date: string; qty: number;
  pieces: PieceQty[]; doc: string; at: string;
  /** an order of a day before the stock count («بداية جديدة»): recorded as left, without touching the stock (no document) */
  pre?: true;
  /** the sheet says it left but the shelf did not hold its pieces: NOT taken out of the stock (doc ''), open in front of the
   *  employee («الرصيد لا يسمح») until they fix the sizes and confirm it by hand. Never posts by itself. */
  wait?: { at: string };
  /** it waited before it was confirmed (when it started waiting) */
  waited?: string;
  ret?: { how: 'received' | 'none'; doc: string | null; at: string; by: string; pieces: (PieceQty & { to: string })[]; note: string;
    /** recorded by hand before the sheet said it came back; when the sheet does, nothing more is asked for it */ early?: true } | null;
  /** the warehouse counted the return that came back and it waits for someone who approves returns («retok»); nothing has
   *  moved yet. Rejected, it goes back to the warehouse with the reason. Gone once the return is received or closed. */
  count?: MkCount | null;
}
export interface MkCount {
  state: 'pending' | 'rejected'; by: string; at: string; pieces: (PieceQty & { to: string })[]; note: string;
  notes: { at: string; by: string; kind: 'send' | 'reject'; text: string }[];
  /** the return (draft) the line is in: it is answered there */ draft?: string;
}
export const postId = (ch: Channel, item: string) => `${ch}|${item}`;

/**
 * The first order day whose Amazon / noon lines move the stock: the day of the latest «بداية جديدة» (its count already holds
 * what left before). Older orders are recorded as left without a move, even when their code is confirmed later. '' = every day.
 */
export function stockFrom(archived: { fresh?: string }[]): string {
  let f = '';
  for (const a of archived) { const m = /(\d{4}-\d{2}-\d{2})/.exec(a.fresh ?? ''); if (m && m[1] > f) f = m[1]; }
  return f;
}

/** the states in which the pieces have left the warehouse (coming back still means they left first) */
const LEFT: MkState[] = ['out', 'done', 'back'];

export interface ToShip { id: string; line: MkLine; pieces: PieceQty[] }
/** Lines that left the warehouse and are not in the stock yet, turned into pieces with their recipe (the code's version of that day). */
export function toShip(lines: MkLine[], recipes: Map<string, Recipe>, posted: Set<string>, hasSku: (id: string) => boolean): { ready: ToShip[]; waiting: MkLine[]; missing: string[] } {
  const ready: ToShip[] = []; const waiting: MkLine[] = []; const missing = new Set<string>();
  for (const l of lines) {
    if (!LEFT.includes(l.state) || posted.has(postId(l.ch, l.item))) continue;
    const v = versionFor(recipes.get(recipeId(l.ch, l.family)), l.date);
    if (!v || !l.size) { waiting.push(l); continue; }
    const pieces = v.lines.map((x) => ({ sku: `${x.model}-${x.color}-${l.size}`, qty: x.qty * l.qty }));
    const bad = pieces.filter((p) => !hasSku(p.sku));
    if (bad.length) { bad.forEach((p) => missing.add(p.sku)); waiting.push(l); continue; }
    ready.push({ id: postId(l.ch, l.item), line: l, pieces });
  }
  return { ready, waiting, missing: [...missing] };
}

/**
 * A line the sheet still calls waiting (it is late), of an order that came back: what left with it, by its code's recipe.
 * null: cancelled, or the code's pieces are not known yet.
 */
export const exitOf = (l: MkLine, recipes: Map<string, Recipe>, hasSku: (id: string) => boolean): ToShip | null => (l.state === 'cancel' ? null : toShip([{ ...l, state: 'out' }], recipes, new Set(), hasSku).ready[0] ?? null);
/** the lines of the sheet a typed number means: an order's, or one line's own */
export const linesByCode = (lines: MkLine[], code: string): MkLine[] => { const k = orderKey(code); if (!k) return []; const own = lines.filter((l) => orderKey(l.order) === k); return own.length ? own : lines.filter((l) => postId(l.ch, l.item) === code || orderKey(l.item) === k); };

/** pieces of several lines added up per catalog piece */
export function sumPieces(list: PieceQty[][]): PieceQty[] {
  const m = new Map<string, number>(); for (const ps of list) for (const p of ps) m.set(p.sku, (m.get(p.sku) ?? 0) + p.qty);
  return [...m.entries()].map(([sku, qty]) => ({ sku, qty })).sort((a, b) => a.sku.localeCompare(b.sku));
}

/** one line of Amazon's returns tab (one return request) */
export interface RefundRow { order: string; sku: string; qty: number; type: string; tracking: string; requested: string; reason: string }

/** Amazon "Refund" tab. A request with neither a return label (tracking) nor a customer return type is a refund only: nothing comes back. */
export function parseRefund(g: Grid): RefundRow[] {
  const ix = header(g, ['Order ID', 'Merchant SKU', 'Return quantity', 'Return type'], 'المرتجعات');
  const h = (g[0] ?? []).map((x) => String(x).trim());
  const tr = h.indexOf('Tracking ID'); const rq = h.indexOf('Return request date'); const rs = h.indexOf('Return reason');
  const out: RefundRow[] = [];
  for (const r of g.slice(1)) {
    const order = cell(r, ix['Order ID']); const sku = cell(r, ix['Merchant SKU']);
    if (!order || !sku) continue;
    out.push({ order, sku, qty: Math.max(1, Math.floor(Number(cell(r, ix['Return quantity'])) || 1)), type: cell(r, ix['Return type']), tracking: cell(r, tr), requested: cell(r, rq), reason: cell(r, rs) });
  }
  return out;
}

export type ReturnKind = 'rto' | 'customer';
export const RETURN_KIND_AR: Record<ReturnKind, string> = { rto: 'رجع من غير ما يتسلّم', customer: 'رجع بعد ما اتسلّم' };

export interface ExpectedReturn {
  id: string; ch: Channel; order: string; code: string; kind: ReturnKind;
  /** how many of the line's sold units come back (a partial return is fewer than the line had) */
  qty: number; of: number;
  /** the pieces expected back: what left for this line, in proportion */
  pieces: PieceQty[];
  /** where the sheet says it is: still on its way, or back */
  status: string; date: string; reason: string;
  /** the warehouse's count, waiting for approval (or sent back) */
  count: MkCount | null;
}

/**
 * Returns to wait for: lines that left (posted) and that the sheet says come back, not handled yet. Every one is confirmed by
 * hand when it arrives. Amazon: "Returned / Returning / Rejected" (never delivered) and the Refund tab (after delivery, one per
 * order and code however many requests it has, only with a return label or a customer return). noon: "Could Not Be
 * Delivered" and "CIR".
 */
export function expectedReturns(lines: MkLine[], refunds: RefundRow[], posts: Map<string, MkPost>): ExpectedReturn[] {
  const out = new Map<string, ExpectedReturn>();
  const byOrderSku = new Map<string, MkLine>();
  for (const l of lines) if (l.ch === 'AMAZON') byOrderSku.set(`${l.order}|${l.sku}`, l);
  const add = (l: MkLine, kind: ReturnKind, qty: number, status: string, date: string, reason: string) => {
    const p = posts.get(postId(l.ch, l.item)); if (!p || p.ret || p.wait) return;   // a waiting line never left the stock
    const q = Math.min(Math.max(1, qty), p.qty);
    const prev = out.get(p.id); if (prev && prev.qty >= q) return;
    out.set(p.id, { id: p.id, ch: l.ch, order: l.order, code: l.sku, kind, qty: q, of: p.qty, pieces: p.pieces.map((x) => ({ sku: x.sku, qty: Math.round((x.qty * q) / p.qty) })).filter((x) => x.qty > 0), status, date, reason, count: p.count ?? null });
  };
  for (const l of lines) {
    if (l.state !== 'back') continue;
    const s = l.status.toLowerCase();
    add(l, l.ch === 'NOON' && s === 'cir' ? 'customer' : 'rto', l.qty, l.status, l.date, '');
  }
  for (const r of refunds) {
    if (!r.tracking && !/c-returns/i.test(r.type)) continue;   // a refund without a return: nothing comes back
    const l = byOrderSku.get(`${r.order}|${r.sku}`); if (!l) continue;
    add(l, 'customer', r.qty, 'Refund', sheetDay(r.requested) || r.requested, r.reason);
  }
  return [...out.values()].sort((a, b) => b.date.localeCompare(a.date));   // the newest day first
}

// ---------------------------------------------------------------- per day, for the home page

/** one order of a channel: its lines, and the state most of them are in */
interface MkOrder { ch: Channel; order: string; date: string; shipped: string; state: MkState; lines: MkLine[] }
function ordersOf(lines: MkLine[]): MkOrder[] {
  const m = new Map<string, MkLine[]>();
  for (const l of lines) { const k = `${l.ch}|${l.order}`; m.set(k, [...(m.get(k) ?? []), l]); }
  return [...m.values()].map((ls) => {
    const n: Partial<Record<MkState, number>> = {}; for (const l of ls) n[l.state] = (n[l.state] ?? 0) + 1;
    const state = (Object.entries(n) as [MkState, number][]).sort((a, b) => b[1] - a[1])[0][0];
    return { ch: ls[0].ch, order: ls[0].order, date: ls[0].date, shipped: ls.find((l) => l.shipped)?.shipped ?? '', state, lines: ls };
  });
}
/** catalog pieces of some lines by their confirmed recipe (codes not confirmed yet count nothing) */
function piecesOfLines(ls: MkLine[], recipes: Map<string, Recipe>) {
  let n = 0; for (const l of ls) { if (l.state === 'cancel') continue; const v = versionFor(recipes.get(recipeId(l.ch, l.family)), l.date); if (v) n += piecesOf(v.lines) * l.qty; }
  return n;
}

export interface MkDayRow { day: string; req: Record<Channel, number>; pcs: Record<Channel, number>; ship: Record<Channel, number>; shipPcs: Record<Channel, number> }
/**
 * Orders asked (by order day) and orders that left (noon: the day it was shipped; Amazon: its order day, the sheet has no
 * shipping day) per channel for each day from `from`, `days` days. Cancelled orders count nowhere.
 */
export function marketDaily(lines: MkLine[], recipes: Map<string, Recipe>, from: string, days: number): MkDayRow[] {
  const z = () => ({ AMAZON: 0, NOON: 0 });
  const rows = new Map<string, MkDayRow>();
  for (let i = 0; i < days; i++) { const day = new Date(Date.parse(from + 'T00:00:00Z') + i * 864e5).toISOString().slice(0, 10); rows.set(day, { day, req: z(), pcs: z(), ship: z(), shipPcs: z() }); }
  for (const o of ordersOf(lines)) {
    if (o.state === 'cancel') continue;
    const p = piecesOfLines(o.lines, recipes);
    const r = rows.get(o.date); if (r) { r.req[o.ch]++; r.pcs[o.ch] += p; }
    if (LEFT.includes(o.state)) { const s = rows.get(o.shipped || o.date); if (s) { s.ship[o.ch]++; s.shipPcs[o.ch] += p; } }
  }
  return [...rows.values()];
}

export interface MkDayFlow {
  /** orders of that day (not cancelled), how many left, how many still wait, how many were cancelled, and their pieces */
  orders: number; left: number; waiting: number; cancelled: number; pieces: number; leftPieces: number; waitPieces: number;
  /** orders of earlier days still waiting to leave (recent ones: older than 3 days are counted as a sheet not refreshed) */
  older: number; olderPieces: number; stale: number;
}
/** what each channel did on one day, for the "today" flow */
export function marketDayFlow(lines: MkLine[], recipes: Map<string, Recipe>, day: string): Record<Channel, MkDayFlow> {
  const staleFrom = new Date(Date.parse(day + 'T00:00:00Z') - 3 * 864e5).toISOString().slice(0, 10);
  const out = {} as Record<Channel, MkDayFlow>;
  for (const ch of MK_CHANNELS) out[ch] = { orders: 0, left: 0, waiting: 0, cancelled: 0, pieces: 0, leftPieces: 0, waitPieces: 0, older: 0, olderPieces: 0, stale: 0 };
  for (const o of ordersOf(lines)) {
    const f = out[o.ch]; const p = piecesOfLines(o.lines, recipes);
    if (o.date === day) {
      if (o.state === 'cancel') { f.cancelled++; continue; }
      f.orders++; f.pieces += p;
      if (o.state === 'pending') { f.waiting++; f.waitPieces += p; } else { f.left++; f.leftPieces += p; }
    } else if (o.date < day && o.state === 'pending') {
      if (o.date >= staleFrom) { f.older++; f.olderPieces += p; } else f.stale++;
    }
  }
  return out;
}

// ---------------------------------------------------------------- who shipped Amazon / noon orders

/** the warehouse supervisor: marketplace orders of a day two people shipped on (or nobody) go to them */
export const isSupervisor = (name: string) => /abdallah|عبد\s*الله/i.test(name);

/**
 * Who an Amazon / noon order that left on `day` is credited to: the person who shipped the shop's orders (scan) that day; when
 * several did, or nobody did, the supervisor. `scanners`: day → names that shipped that day.
 */
export function shipperOn(day: string, scanners: Map<string, Set<string>>, supervisor: string): string {
  const s = [...(scanners.get(day) ?? [])];
  return s.length === 1 ? s[0] : supervisor;
}

export interface MkShipped { ch: Channel; order: string; day: string; pieces: number; by: string }
/** Amazon / noon orders that left between from and to (noon: its shipping day; Amazon: its order day), each with who it is credited to. */
export function marketShippers(lines: MkLine[], recipes: Map<string, Recipe>, from: string, to: string, scanners: Map<string, Set<string>>, supervisor: string): MkShipped[] {
  const out: MkShipped[] = [];
  for (const o of ordersOf(lines)) {
    if (!LEFT.includes(o.state)) continue;
    const day = o.shipped || o.date; if (day < from || day > to) continue;
    out.push({ ch: o.ch, order: o.order, day, pieces: piecesOfLines(o.lines, recipes), by: shipperOn(day, scanners, supervisor) });
  }
  return out;
}

/** day → who shipped the shop's orders that day (the scan's employee), and the supervisor's name as the team writes it */
export function scannersOf(orders: { status: string; shippedBy?: string | null; shippedAt?: string | null }[]): { scanners: Map<string, Set<string>>; supervisor: string } {
  const scanners = new Map<string, Set<string>>(); let supervisor = '';
  for (const o of orders) {
    if (o.status !== 'shipped' || !o.shippedBy || !o.shippedAt) continue;
    const day = cairoDay(o.shippedAt); (scanners.get(day) ?? scanners.set(day, new Set()).get(day)!).add(o.shippedBy);
    if (!supervisor && isSupervisor(o.shippedBy)) supervisor = o.shippedBy;
  }
  return { scanners, supervisor: supervisor || 'Abdallah' };
}

/** Amazon / noon orders between two days by order day: asked (not cancelled), left, cancelled — for the month's numbers */
export function marketWindow(lines: MkLine[], from: string, to: string): { orders: number; shipped: number; cancelled: number } {
  let orders = 0, shipped = 0, cancelled = 0;
  for (const o of ordersOf(lines)) {
    if (o.date < from || o.date > to) continue;
    if (o.state === 'cancel') { cancelled++; continue; }
    orders++; if (LEFT.includes(o.state)) shipped++;
  }
  return { orders, shipped, cancelled };
}

/** an order number to compare: its digits and letters only (dashes and spaces ignored) */
export const orderKey = (x: string) => x.replace(/[^0-9a-z]/gi, '').toLowerCase();
/** where an expected return stands: nothing yet, a draft being filled, waiting for approval, or sent back */
export interface ReturnDraftOf { id: string; state: 'draft' | 'pending' | 'rejected'; by: string; why: string }
/** the lines with the state of the return they are in, for the order's story and the lists (nothing of it is stored on the line) */
export function withDraftCounts(posts: MkPost[], drafts: Parameters<typeof marketDrafts>[0]): MkPost[] {
  const at = new Map(drafts.map((x) => [x.id, String((x.hdr.review as { at?: string } | undefined)?.at ?? '')])); const of = marketDrafts(drafts); if (!of.size) return posts;
  return posts.map((p) => { const w = of.get(p.id); return !w || w.state === 'draft' || p.ret ? p : { ...p, count: { state: w.state, by: w.by, at: at.get(w.id) ?? '', pieces: [], note: '', notes: [], draft: w.id } }; });
}
/** the Amazon / noon lines that are in a return not confirmed yet, by their id */
export function marketDrafts(drafts: { id: string; type: string; hdr: Record<string, unknown> }[]): Map<string, ReturnDraftOf> {
  const out = new Map<string, ReturnDraftOf>();
  for (const x of drafts) {
    if (x.type !== 'RTN' || !x.hdr.mk) continue;
    const r = x.hdr.review as { state: 'pending' | 'rejected'; by: string; notes: { kind: string; text: string }[] } | undefined;
    for (const ref of ((x.hdr.refs as string[] | undefined) ?? []).filter((y) => Object.hasOwn(x.hdr.mk as object, y))) out.set(ref, { id: x.id, state: r?.state ?? 'draft', by: r?.by ?? '', why: r?.state === 'rejected' ? [...r.notes].reverse().find((n) => n.kind === 'reject')?.text ?? '' : '' });
  }
  return out;
}

/** an order that left and is not back, as a return to record before the sheet says so: all its pieces */
export const earlyReturn = (p: Pick<MkPost, 'id' | 'ch' | 'order' | 'code' | 'qty' | 'pieces' | 'count'>): ExpectedReturn => ({ id: p.id, ch: p.ch, order: p.order, code: p.code, kind: 'rto', qty: p.qty, of: p.qty, pieces: p.pieces, status: '', date: '', reason: '', count: p.count ?? null });
/** the lines a typed number means: an order's, or one line's own */
export const postsByCode = (posts: MkPost[], code: string): MkPost[] => { const k = orderKey(code); if (!k) return []; const own = posts.filter((p) => orderKey(p.order) === k); return own.length ? own : posts.filter((p) => p.id === code || orderKey(p.item) === k); };

export interface EarlyOne { post: MkPost; /** what the sheet says of it now ('' when it has no such line) */ status: string }
/** The returns recorded by hand that the sheet still does not call returned: to look at when it takes long (a wrong number, or a refund never opened). */
export function notInSheetYet(posts: MkPost[], lines: MkLine[], refunds: RefundRow[]): EarlyOne[] {
  const by = new Map(lines.map((l) => [postId(l.ch, l.item), l])); const asked = new Set(refunds.map((r) => `${r.order}|${r.sku}`));
  return posts.filter((p) => p.ret?.early && p.ret.how === 'received').flatMap((p) => { const l = by.get(p.id); return l && (l.state === 'back' || (p.ch === 'AMAZON' && asked.has(`${l.order}|${l.sku}`))) ? [] : [{ post: p, status: l?.status ?? '' }]; }).sort((a, b) => a.post.ret!.at.localeCompare(b.post.ret!.at));
}

/** Where one order stands with coming back: an answer to «did it come back?», nothing is recorded by asking. */
export type BackState = 'back' | 'part' | 'closed' | 'pending' | 'draft' | 'expected' | 'out' | 'blocked' | 'left' | 'unsent' | 'cancelled';
export interface BackAnswer { ch: Channel; order: string; state: BackState; /** its lines that left our stock */ posts: MkPost[]; /** what the sheet says of its lines now, each once */ sheet: string[]; /** the lines that can still be recorded as a return */ open: string[] }
export function didItComeBack(code: string, posts: MkPost[], lines: MkLine[], expected: ExpectedReturn[], drafts: Map<string, ReturnDraftOf>): BackAnswer | null {
  const k = orderKey(code); if (!k) return null;
  const hit = postsByCode(posts, code)[0] ?? lines.find((l) => orderKey(l.order) === k) ?? lines.find((l) => orderKey(l.item) === k); if (!hit) return null;
  const { ch, order } = hit; const own = posts.filter((p) => p.ch === ch && p.order === order); const ls = lines.filter((l) => l.ch === ch && l.order === order);
  const back = own.filter((p) => p.ret?.how === 'received'); const rest = own.filter((p) => !p.ret);
  const of = (p: MkPost) => drafts.get(p.id)?.state ?? (p.count ? p.count.state : undefined);
  const wanted = new Set(expected.map((r) => r.id)); const free = ls.filter((l) => l.state !== 'cancel').map((l) => postId(l.ch, l.item)); const held = free.map((id) => drafts.get(id)?.state).filter(Boolean);
  const state: BackState = !own.length ? (held.length ? (held.includes('pending') ? 'pending' : 'draft') : ls.every((l) => l.state === 'cancel') ? 'cancelled' : ls.some((l) => LEFT.includes(l.state)) ? 'left' : 'unsent')
    : back.length ? (back.length === own.length ? 'back' : 'part') : !rest.length ? 'closed'
    : rest.some((p) => of(p) === 'pending') ? 'pending' : rest.some((p) => of(p)) ? 'draft'
    : rest.some((p) => wanted.has(p.id)) ? 'expected' : rest.every((p) => p.wait) ? 'blocked' : 'out';
  return { ch, order, state, posts: own, sheet: [...new Set(ls.map((l) => l.status).filter(Boolean))], open: own.length ? rest.filter((p) => !p.wait && !of(p)).map((p) => p.id) : free.filter((id) => !drafts.has(id)) };
}
