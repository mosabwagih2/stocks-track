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
  /** the product name on the channel (Amazon only) */
  title: string;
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
export interface MarketSheets { amazon?: Grid; noon?: Grid }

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
/** "10/24/2026 6:43" → "2026-10-24" */
function mdy(s: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s.trim());
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
}

/** Amazon order report (one row per order line). The same line twice is kept once. */
export function parseAmazon(g: Grid): MkLine[] {
  const ix = header(g, ['amazon-order-id', 'order-item-id', 'purchase-date', 'order-status', 'sku', 'quantity'], 'أمازون');
  const name = (g[0] ?? []).map((x) => String(x).trim()).indexOf('product-name');
  const out = new Map<string, MkLine>();
  for (const r of g.slice(1)) {
    const order = cell(r, ix['amazon-order-id']); const sku = cell(r, ix.sku);
    if (!order || !sku) continue;
    const item = cell(r, ix['order-item-id']) || `${order}:${sku}`;
    const iso = cell(r, ix['purchase-date']); const state = amazonState(cell(r, ix['order-status']));
    const { family, size } = splitSku(sku);
    // a cancelled line has quantity 0; it still counts as one line that was cancelled
    const q = Math.max(0, Math.floor(Number(cell(r, ix.quantity)) || 0));
    out.set(item, { ch: 'AMAZON', order, item, sku, family, size, qty: q || (state === 'cancel' ? 1 : 0), state, status: cell(r, ix['order-status']), date: iso ? cairoDay(iso) : '', title: cell(r, name) });
  }
  return [...out.values()].filter((l) => l.qty > 0 && l.date);
}

/** noon orders (one row per piece sold). partner_sku is our code; noon's own sku column is ignored. */
export function parseNoon(g: Grid): MkLine[] {
  const ix = header(g, ['item_nr', 'partner_sku', 'status', 'order_timestamp'], 'نون');
  const shipped = (g[0] ?? []).map((x) => String(x).trim()).indexOf('shipment_timestamp');
  const out = new Map<string, MkLine>();
  for (const r of g.slice(1)) {
    const item = cell(r, ix.item_nr); const sku = cell(r, ix.partner_sku);
    if (!item || !sku) continue;
    const order = item.replace(/-\d+$/, '');
    const { family, size } = splitSku(sku);
    const status = cell(r, ix.status);
    out.set(item, { ch: 'NOON', order, item, sku, family, size, qty: 1, state: noonState(status, cell(r, shipped)), status, date: mdy(cell(r, ix.order_timestamp)), title: '' });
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

/** What the marketplaces ask of each catalog piece over the last `days` days up to `today`. */
export function marketDemand(pieces: MkPiece[], today: string, days: number): MkDemand {
  const from = new Date(Date.parse(today + 'T00:00:00Z') - (days - 1) * 864e5).toISOString().slice(0, 10);
  const byCh: Record<Channel, Record<string, number>> = { AMAZON: {}, NOON: {} };
  const tot: Record<string, number> = {}; const pending: Record<string, number> = {}; let first = '';
  for (const p of pieces) {
    if (p.state === 'cancel') continue;
    if (p.state === 'pending') pending[p.sku] = (pending[p.sku] ?? 0) + p.qty;
    if (p.date < from || p.date > today) continue;
    byCh[p.ch][p.sku] = (byCh[p.ch][p.sku] ?? 0) + p.qty; tot[p.sku] = (tot[p.sku] ?? 0) + p.qty;
    if (!first || p.date < first) first = p.date;
  }
  const span = first ? Math.max(1, Math.round((Date.parse(today) - Date.parse(first)) / 864e5) + 1) : 1;
  const velocity: Record<string, number> = {}; for (const k in tot) velocity[k] = tot[k] / span;
  return { byCh, velocity, pending, span };
}

export interface ChannelCount {
  /** orders (an order may have several lines) that were not cancelled, and the units they asked for */
  orders: number; units: number;
  /** orders by where they are now; an order whose lines differ is counted where most of its lines are */
  byState: Record<MkState, number>;
}
/** How many orders each channel brought between from and to (by order day), each channel on its own. */
export function channelCounts(lines: MkLine[], from: string, to: string): Record<Channel, ChannelCount> {
  const out = {} as Record<Channel, ChannelCount>;
  for (const ch of MK_CHANNELS) {
    const orders = new Map<string, MkLine[]>();
    for (const l of lines) if (l.ch === ch && l.date >= from && l.date <= to) orders.set(l.order, [...(orders.get(l.order) ?? []), l]);
    const byState: Record<MkState, number> = { cancel: 0, pending: 0, out: 0, done: 0, back: 0 };
    let units = 0; let live = 0;
    for (const ls of orders.values()) {
      const n: Partial<Record<MkState, number>> = {}; for (const l of ls) n[l.state] = (n[l.state] ?? 0) + 1;
      const st = (Object.entries(n) as [MkState, number][]).sort((a, b) => b[1] - a[1])[0][0];
      byState[st]++;
      const kept = ls.filter((l) => l.state !== 'cancel');
      if (kept.length) { live++; units += kept.reduce((a, l) => a + l.qty, 0); }
    }
    out[ch] = { orders: live, units, byState };
  }
  return out;
}
