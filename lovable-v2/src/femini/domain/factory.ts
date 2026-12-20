/**
 * المصنع (MRP): the factory's side of the system, next to the warehouse.
 *
 * - Clients (العملاء), and their account: every delivery is billed at the work order's piece price, payments come off it.
 * - Models (الموديلات): pattern and cutting marker ready or not, the materials of one piece (with waste), the sewing operations
 *   in seconds (time study), the client's price. From them: time per piece, output, cost per piece and margin.
 * - Materials (الخامات): fabric, accessories and packing, with an append-only ledger of moves (receive, issue to a work order,
 *   return from one, count). A balance is always the sum of its moves, never written.
 * - Work orders (أوامر الشغل): a model for a client, colour × size quantities, a due date, through the stages
 *   new → pattern → marker → cutting → production hall → finishing → ready → delivered.
 * - Planning: what the open orders still need of each material against the stock (MRP), and when each order will be done at
 *   the hall's capacity (orders by due date, one after another).
 *
 * Pure: no React, no storage. `applyFac` runs one command on a copy of the state and returns the new state, or throws an
 * Error with an Arabic message.
 */

export type FacStage = 'new' | 'pattern' | 'marker' | 'cut' | 'sew' | 'finish' | 'ready' | 'done';
export const FAC_STAGES: { key: FacStage; label: string; hint: string }[] = [
  { key: 'new', label: 'جديد', hint: 'الأمر اتسجّل. الخطوة الجاية: الباترون' },
  { key: 'pattern', label: 'الباترون', hint: 'تجهيز الباترون ومراجعته' },
  { key: 'marker', label: 'الماركر', hint: 'رسم ماركر القص وتحديد الطبقات' },
  { key: 'cut', label: 'القص', hint: 'قص القماش حسب الماركر' },
  { key: 'sew', label: 'صالة الإنتاج', hint: 'الخياطة على الخط' },
  { key: 'finish', label: 'التشطيب والتغليف', hint: 'كي، ليبل مقاس، كارت، تغليف' },
  { key: 'ready', label: 'جاهز للتسليم', hint: 'مستني العميل يستلم' },
  { key: 'done', label: 'اتسلّم', hint: 'اتسلّم بالكامل' },
];
export const stageIdx = (s: FacStage) => FAC_STAGES.findIndex((x) => x.key === s);
export const stageLabel = (s: FacStage) => FAC_STAGES[stageIdx(s)]?.label ?? s;

export interface FacClient { id: string; name: string; phone: string; note: string; /** the warehouse (Fémini): its deliveries go to the warehouse as factory deliveries */ own: boolean; arch: boolean }
export interface FacBom { mt: string; /** per piece, in the material's unit */ q: number; /** waste % */ w: number }
export interface FacOp { n: string; /** seconds per piece */ sec: number; /** piece rate paid for it (EGP), 0 = by the minute cost */ rate: number }
export type MatKind = 'fabric' | 'acc' | 'pack';
export const MAT_KIND_AR: Record<MatKind, string> = { fabric: 'قماش', acc: 'إكسسوار', pack: 'تغليف' };
export interface FacModel {
  id: string; code: string; name: string; cl: string;
  /** the warehouse model it makes (its sizes and colour codes), or '' */
  wh: string;
  sizes: string[]; colors: string[]; bom: FacBom[]; ops: FacOp[];
  pat: boolean; mk: boolean; mkNote: string; price: number; note: string; arch: boolean;
}
export interface FacMat { id: string; name: string; kind: MatKind; unit: string; cost: number; min: number; /** the supplier's name as typed (before suppliers were records) */ sup: string; note: string; arch: boolean; /** its usual supplier (FacSupplier.id) */ supId?: string }
export type MoveKind = 'rcv' | 'iss' | 'ret' | 'adj';
export const MOVE_KIND_AR: Record<MoveKind, string> = { rcv: 'استلام', iss: 'صرف لأمر', ret: 'مرتجع من أمر', adj: 'جرد / تسوية' };
export interface FacMove { id: string; date: string; mt: string; q: number; k: MoveKind; jb: string; note: string; by: string; t: string; cost?: number; /** a receipt against a purchase order (FacPo.id) */ po?: string }
export interface FacDelivery { id: string; date: string; q: number; grid: Record<string, number>; by: string; note: string; t: string; /** the warehouse's factory delivery made from it */ fd?: string }
export interface FacLog { t: string; by: string; m: string }
export interface FacJob {
  id: string; no: number; cl: string; md: string; kind: 'order' | 'sample'; date: string; due: string; price: number;
  /** "colour|size" → pieces */
  grid: Record<string, number>;
  st: FacStage; cut: number; sewn: number; fin: number; dlv: FacDelivery[]; log: FacLog[]; note: string;
  cx: { date: string; by: string; reason: string } | null; arch: boolean;
  /** the day's production entries, colour × size (cut, sewn, finished); `cut`/`sewn`/`fin` above are their totals */
  prod?: FacProd[];
  /** the warehouse's production order (أوردر التصنيع, MFG-<day>) this order was made from */
  mfg?: string;
}
/** one production entry: what a step turned out on a day, per colour × size (negative = a correction) */
export type ProdStep = 'cut' | 'sew' | 'fin';
export interface FacProd { id: string; date: string; s: ProdStep; grid: Record<string, number>; q: number; note: string; by: string; t: string }
export const PROD_STEPS: { key: ProdStep; label: string; field: 'cut' | 'sewn' | 'fin'; stage: FacStage }[] = [
  { key: 'cut', label: 'القص', field: 'cut', stage: 'cut' },
  { key: 'sew', label: 'الخياطة', field: 'sewn', stage: 'sew' },
  { key: 'fin', label: 'التشطيب والتغليف', field: 'fin', stage: 'finish' },
];
export type PayKind = 'pay' | 'open' | 'disc';
export const PAY_KIND_AR: Record<PayKind, string> = { pay: 'دفعة', open: 'رصيد افتتاحي', disc: 'خصم' };
export interface FacPay { id: string; cl: string; date: string; amt: number; k: PayKind; note: string; by: string; t: string; arch: boolean }
export interface FacSettings { workers: number; hours: number; eff: number; minCost: number; overhead: number; days: number }
export const FAC_ST_DEFAULT: FacSettings = { workers: 10, hours: 8, eff: 75, minCost: 1.5, overhead: 15, days: 6 };
// ---- purchasing: suppliers, purchase orders, what is paid to them
export interface FacSupplier { id: string; name: string; phone: string; note: string; arch: boolean }
export interface FacPoLine { mt: string; q: number; price: number; /** received so far */ got: number }
export type PoState = 'draft' | 'sent' | 'part' | 'done' | 'cx';
export const PO_STATE_AR: Record<PoState, string> = { draft: 'مسودة', sent: 'اتبعت للمورد', part: 'اتستلم جزء', done: 'اتستلم كله', cx: 'ملغي' };
export interface FacPo { id: string; no: number; sup: string; date: string; due: string; lines: FacPoLine[]; st: PoState; note: string; log: FacLog[]; arch: boolean }
/** a payment to a supplier, a discount from them, or what was owed to them before (written once, may be archived) */
export interface FacSupPay { id: string; sup: string; date: string; amt: number; k: PayKind; note: string; by: string; t: string; arch: boolean }

export interface FacState { clients: FacClient[]; models: FacModel[]; mats: FacMat[]; moves: FacMove[]; jobs: FacJob[]; pays: FacPay[]; sups: FacSupplier[]; pos: FacPo[]; spays: FacSupPay[]; st: Partial<FacSettings> }
export const emptyFac = (): FacState => ({ clients: [], models: [], mats: [], moves: [], jobs: [], pays: [], sups: [], pos: [], spays: [], st: {} });
/** a factory state saved before a list existed gets it empty */
export const facOf = (x: Partial<FacState> | null | undefined): FacState => ({ ...emptyFac(), ...(x ?? {}) });
export const facSettings = (f: FacState): FacSettings => ({ ...FAC_ST_DEFAULT, ...f.st });

// ------------------------------------------------------------------ small helpers

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const cellKey = (color: string, size: string) => `${color}|${size}`;
export const splitCell = (k: string): [string, string] => { const i = k.lastIndexOf('|'); return [k.slice(0, i), k.slice(i + 1)]; };
export const jobNo = (j: Pick<FacJob, 'no'>) => `ش-${String(j.no).padStart(4, '0')}`;
export const jobQty = (j: Pick<FacJob, 'grid'>) => Object.values(j.grid).reduce((a, q) => a + q, 0);
export const dlvQty = (j: Pick<FacJob, 'dlv'>) => j.dlv.reduce((a, d) => a + d.q, 0);
export const isOpen = (j: FacJob) => !j.arch && !j.cx && j.st !== 'done';
export function dlvCells(j: FacJob): Record<string, number> {
  const o: Record<string, number> = {};
  for (const d of j.dlv) for (const [k, q] of Object.entries(d.grid)) o[k] = (o[k] ?? 0) + q;
  return o;
}
/** what is still to deliver, per cell */
export function remainCells(j: FacJob): Record<string, number> {
  const d = dlvCells(j); const o: Record<string, number> = {};
  for (const [k, q] of Object.entries(j.grid)) { const r = q - (d[k] ?? 0); if (r > 0) o[k] = r; }
  return o;
}
/** the colours and sizes to draw a job's table: the model's, then any other the job has */
export function jobAxes(j: FacJob, m: FacModel | undefined): { colors: string[]; sizes: string[] } {
  const colors = [...(m?.colors ?? [])]; const sizes = [...(m?.sizes ?? [])];
  for (const k of Object.keys(j.grid)) { const [c, z] = splitCell(k); if (!colors.includes(c)) colors.push(c); if (!sizes.includes(z)) sizes.push(z); }
  return { colors, sizes };
}

// ------------------------------------------------------------------ models: time and cost

/** seconds per piece (the sum of the operations) */
export const sam = (m: Pick<FacModel, 'ops'> | undefined) => (m?.ops ?? []).reduce((a, o) => a + num(o.sec), 0);
/** minutes of work the hall has in a day */
export const dayMinutes = (s: FacSettings) => Math.max(0, s.workers * s.hours * 60 * (s.eff / 100));
export interface ModelCost { mat: number; lab: number; ovh: number; tot: number; price: number; margin: number; pct: number }
/** cost of one piece: materials (with waste) + work (the piece rate, or the operation's minutes × the minute cost) + overhead % */
export function modelCost(m: Pick<FacModel, 'bom' | 'ops' | 'price'>, mats: FacMat[], s: FacSettings): ModelCost {
  let mat = 0; let lab = 0;
  for (const b of m.bom) { const t = mats.find((x) => x.id === b.mt); if (t) mat += num(b.q) * (1 + num(b.w) / 100) * num(t.cost); }
  for (const o of m.ops) lab += num(o.rate) > 0 ? num(o.rate) : (num(o.sec) / 60) * s.minCost;
  const ovh = (mat + lab) * (s.overhead / 100); const tot = mat + lab + ovh; const price = num(m.price);
  return { mat: r2(mat), lab: r2(lab), ovh: r2(ovh), tot: r2(tot), price, margin: r2(price - tot), pct: price > 0 ? Math.round(((price - tot) / price) * 100) : 0 };
}

// ------------------------------------------------------------------ materials

export function matBalance(f: Pick<FacState, 'moves'>, mt: string): number { let b = 0; for (const v of f.moves) if (v.mt === mt) b += v.q; return r2(b); }
/** what a work order got of a material: issues minus returns */
export function issued(f: Pick<FacState, 'moves'>, jb: string, mt: string): number { let b = 0; for (const v of f.moves) if (v.jb === jb && v.mt === mt && (v.k === 'iss' || v.k === 'ret')) b -= v.q; return r2(b); }
export interface Need { mt: string; need: number; got: number; left: number }
/** what a work order needs of each material of its model, what it got, what is left */
export function jobNeeds(f: FacState, j: FacJob): Need[] {
  const m = f.models.find((x) => x.id === j.md); if (!m) return [];
  const q = jobQty(j);
  return m.bom.filter((b) => f.mats.some((t) => t.id === b.mt)).map((b) => {
    const need = r2(q * b.q * (1 + b.w / 100)); const got = issued(f, j.id, b.mt);
    return { mt: b.mt, need, got, left: r2(Math.max(0, need - got)) };
  });
}
export interface MrpRow { mat: FacMat; req: number; bal: number; short: number; low: boolean; jobs: { job: FacJob; left: number }[] }
/** MRP: per material, what the open orders still need, against the balance; what has to be bought */
export function mrp(f: FacState): MrpRow[] {
  const rows = new Map<string, MrpRow>();
  for (const t of f.mats.filter((x) => !x.arch)) rows.set(t.id, { mat: t, req: 0, bal: matBalance(f, t.id), short: 0, low: false, jobs: [] });
  for (const j of f.jobs.filter(isOpen)) for (const n of jobNeeds(f, j)) {
    const r = rows.get(n.mt); if (!r || n.left <= 0) continue;
    r.req = r2(r.req + n.left); r.jobs.push({ job: j, left: n.left });
  }
  for (const r of rows.values()) { r.short = r2(Math.max(0, r.req - r.bal)); r.low = r.mat.min > 0 && r.bal < r.mat.min; }
  return [...rows.values()];
}

// ------------------------------------------------------------------ capacity plan

const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** a working day: Friday off with 6 days a week, Friday and Saturday with 5 */
export function workDay(d: string, days: number): boolean {
  if (days >= 7) return true;
  const w = new Date(`${d}T12:00:00Z`).getUTCDay();
  return w !== 5 && (days >= 6 || w !== 6);
}
/** the working day `n` working days after `d` (0: `d` itself, or the next working day) */
export function addWorkDays(d: string, n: number, days: number): string {
  let x = d; while (!workDay(x, days)) x = addDay(x, 1);
  for (let k = 0; k < n;) { x = addDay(x, 1); if (workDay(x, days)) k++; }
  return x;
}
export interface PlanRow { job: FacJob; model: FacModel | undefined; sam: number; left: number; minutes: number; end: string; late: boolean; overdue: boolean }
/** the open orders by due date, one after another in the hall: what is left to sew, the minutes, the day it ends */
export function hallPlan(f: FacState, today: string): { rows: PlanRow[]; day: number; load: number } {
  const s = facSettings(f); const day = Math.max(1, dayMinutes(s));
  let cum = 0;
  const rows = f.jobs.filter(isOpen).slice()
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.no - b.no)
    .map((j) => {
      const model = f.models.find((m) => m.id === j.md); const t = sam(model);
      const left = stageIdx(j.st) >= stageIdx('finish') ? 0 : Math.max(0, jobQty(j) - j.sewn);
      const minutes = r2((left * t) / 60); cum += minutes;
      const end = addWorkDays(today, Math.max(0, Math.ceil(cum / day) - 1), s.days);
      return { job: j, model, sam: t, left, minutes, end, late: !!j.due && left > 0 && end > j.due, overdue: !!j.due && j.due < today };
    });
  return { rows, day: r2(day), load: r2(cum / day) };
}

// ------------------------------------------------------------------ client accounts

export interface StatementRow { date: string; t: string; desc: string; dr: number; cr: number; bal: number; job?: string; pay?: string }
/** the client's account: deliveries × the order's piece price (owed), payments and discounts (paid), the balance after each */
export function statement(f: FacState, cl: string) {
  const modelName = (id: string) => { const m = f.models.find((x) => x.id === id); return m ? `${m.code ? `${m.code} · ` : ''}${m.name}` : ''; };
  const rows: StatementRow[] = [];
  for (const j of f.jobs) if (j.cl === cl && !j.arch) for (const d of j.dlv) rows.push({ date: d.date, t: d.t, desc: `تسليم ${jobNo(j)} · ${modelName(j.md)} · ${d.q} قطعة × ${j.price}`, dr: r2(d.q * j.price), cr: 0, bal: 0, job: j.id });
  for (const p of f.pays) if (p.cl === cl && !p.arch) rows.push({ date: p.date, t: p.t, desc: PAY_KIND_AR[p.k] + (p.note ? ` · ${p.note}` : ''), dr: p.k === 'open' ? p.amt : 0, cr: p.k === 'open' ? 0 : p.amt, bal: 0, pay: p.id });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.t.localeCompare(b.t));
  let bal = 0; for (const r of rows) { bal = r2(bal + r.dr - r.cr); r.bal = bal; }
  const open = f.jobs.filter((j) => j.cl === cl && isOpen(j));
  return { rows, dr: r2(rows.reduce((a, r) => a + r.dr, 0)), cr: r2(rows.reduce((a, r) => a + r.cr, 0)), bal, open, openValue: r2(open.reduce((a, j) => a + (jobQty(j) - dlvQty(j)) * j.price, 0)) };
}

// ------------------------------------------------------------------ commands

// ---------------------------------------------------------------- production on the floor

/** a step's entries per colour × size */
export function stepCells(j: Pick<FacJob, 'prod'>, s: ProdStep): Record<string, number> {
  const o: Record<string, number> = {};
  for (const p of j.prod ?? []) if (p.s === s) for (const [k, q] of Object.entries(p.grid)) o[k] = (o[k] ?? 0) + q;
  for (const k of Object.keys(o)) if (!o[k]) delete o[k];
  return o;
}
const hasStep = (j: Pick<FacJob, 'prod'>, s: ProdStep) => (j.prod ?? []).some((p) => p.s === s);
/** the step before (sewing comes out of cutting, finishing out of sewing) */
export const prevStep = (s: ProdStep): ProdStep | null => (s === 'sew' ? 'cut' : s === 'fin' ? 'sew' : null);
/** what a step may still take per cell: what the step before turned out (when it was entered by size) minus what this step has */
export function stepRoom(j: FacJob, s: ProdStep): Record<string, number> | null {
  const p = prevStep(s); if (!p || !hasStep(j, p)) return null;
  const from = stepCells(j, p); const done = stepCells(j, s);
  return Object.fromEntries(Object.keys(j.grid).map((k) => [k, Math.max(0, (from[k] ?? 0) - (done[k] ?? 0))]));
}

export interface DayOutput { date: string; cut: number; sew: number; fin: number; /** sewing minutes earned: pieces sewn × the model's time */ earned: number }
/** production per day between two days (newest first), and the sewing minutes it earned */
export function outputByDay(f: FacState, from: string, to: string): DayOutput[] {
  const m = new Map<string, DayOutput>();
  for (const j of f.jobs) {
    if (j.arch) continue; const t = sam(f.models.find((x) => x.id === j.md));
    for (const p of j.prod ?? []) {
      if (p.date < from || p.date > to) continue;
      const r = m.get(p.date) ?? { date: p.date, cut: 0, sew: 0, fin: 0, earned: 0 }; m.set(p.date, r);
      r[p.s] += p.q; if (p.s === 'sew') r.earned = r2(r.earned + (p.q * t) / 60);
    }
  }
  return [...m.values()].sort((a, b) => b.date.localeCompare(a.date));
}
/** the line's efficiency on a day: sewing minutes earned out of the minutes the workers were there (workers × hours) */
export const lineEfficiency = (earned: number, s: FacSettings) => { const avail = s.workers * s.hours * 60; return avail > 0 ? Math.round((earned / avail) * 100) : 0; };

// ---------------------------------------------------------------- actual cost of an order

/** a material's average purchase price: its receipts at a price, weighted by quantity (else the price on the material) */
export function avgCost(f: Pick<FacState, 'moves' | 'mats'>, mt: string): number {
  let q = 0, v = 0;
  for (const x of f.moves) if (x.mt === mt && x.k === 'rcv' && x.cost && x.q > 0) { q += x.q; v += x.q * x.cost; }
  return q > 0 ? r2(v / q) : f.mats.find((t) => t.id === mt)?.cost ?? 0;
}
export interface MatUse { mt: string; /** what the pieces made should take (no waste) */ std: number; /** what the order took: issued − returned */ used: number; /** % over std, null without a std */ waste: number | null; cost: number }
export interface JobCost {
  /** the pieces it is counted on: the most a step turned out, or the order's quantity before any */
  basis: number; est: boolean;
  /** no material issued to it yet: the materials are the model's standard */
  matStd: boolean;
  mats: MatUse[]; mat: number; lab: number; ovh: number; tot: number; per: number;
  price: number; margin: number; pct: number;
  /** the standard cost of a piece (the model's), to compare */
  std: number;
  /** billed so far: pieces delivered × price */
  billed: number;
}
/** what an order really cost: the materials it took (at their average price), the labour of the pieces made, the overhead */
export function jobCost(f: FacState, j: FacJob): JobCost {
  const m = f.models.find((x) => x.id === j.md); const s = facSettings(f);
  const made = Math.max(j.cut, j.sewn, j.fin, dlvQty(j)); const est = made === 0; const basis = est ? jobQty(j) : made;
  const ids = new Set([...(m?.bom ?? []).map((b) => b.mt), ...f.moves.filter((x) => x.jb === j.id).map((x) => x.mt)]);
  const mats: MatUse[] = [...ids].map((mt) => {
    const b = m?.bom.find((x) => x.mt === mt); const std = r2((b?.q ?? 0) * basis); const used = issued(f, j.id, mt);
    return { mt, std, used, waste: std > 0 && used > 0 ? Math.round((used / std - 1) * 100) : null, cost: r2(used * avgCost(f, mt)) };
  });
  const planned = m ? modelCost(m, f.mats, s) : null;
  const matAct = mats.reduce((a, x) => a + x.cost, 0);
  const mat = r2(est || matAct === 0 ? (planned?.mat ?? 0) * basis : matAct);
  const lab = r2((planned?.lab ?? 0) * basis); const ovh = r2(((mat + lab) * s.overhead) / 100); const tot = r2(mat + lab + ovh);
  const per = basis > 0 ? r2(tot / basis) : 0; const margin = r2(j.price - per);
  return { basis, est, matStd: !est && matAct === 0, mats, mat, lab, ovh, tot, per, price: j.price, margin, pct: j.price > 0 ? Math.round((margin / j.price) * 100) : 0, std: planned?.tot ?? 0, billed: r2(dlvQty(j) * j.price) };
}

// ---------------------------------------------------------------- the warehouse's production orders

/** a warehouse item as the factory reads it: its model, colour (code and Arabic name) and size */
export interface WhSku { id: string; model: string; color: string; colorAr: string; size: string }
export interface WhPlan { md: FacModel; grid: Record<string, number>; q: number }
/**
 * What a warehouse production order asks for, as work orders: its lines grouped by the factory model made for the warehouse
 * model (FacModel.wh), each item on the model's colour (by code or Arabic name) × size. What has no model, colour or size
 * there is returned as missing.
 */
export function fromWarehouse(f: FacState, lines: { sku: string; qty: number }[], skus: WhSku[]): { plans: WhPlan[]; missing: { sku: string; qty: number; why: string }[] } {
  const by = new Map<string, WhPlan>(); const missing: { sku: string; qty: number; why: string }[] = [];
  for (const l of lines) {
    if (!(l.qty > 0)) continue;
    const k = skus.find((x) => x.id === l.sku); if (!k) { missing.push({ ...l, why: 'الصنف مش موجود' }); continue; }
    const md = f.models.find((m) => !m.arch && m.wh === k.model);
    if (!md) { missing.push({ ...l, why: `مفيش موديل في المصنع مربوط بـ ${k.model}` }); continue; }
    const color = md.colors.find((c) => c === k.colorAr || c === k.color); const size = md.sizes.find((z) => z === k.size);
    if (!color || !size) { missing.push({ ...l, why: `${md.code || md.name}: ${!color ? `اللون ${k.colorAr || k.color}` : `المقاس ${k.size}`} مش في الموديل` }); continue; }
    const p = by.get(md.id) ?? { md, grid: {}, q: 0 }; by.set(md.id, p);
    const key = cellKey(color, size); p.grid[key] = (p.grid[key] ?? 0) + Math.round(l.qty); p.q += Math.round(l.qty);
  }
  return { plans: [...by.values()].sort((a, b) => b.q - a.q), missing };
}

// ---------------------------------------------------------------- purchasing

export const poNo = (p: Pick<FacPo, 'no'>) => `أش-${String(p.no).padStart(4, '0')}`;
export const poValue = (p: Pick<FacPo, 'lines'>) => r2(p.lines.reduce((a, l) => a + l.q * l.price, 0));
/** a purchase order the supplier still owes something on */
export const poOpen = (p: FacPo) => !p.arch && (p.st === 'sent' || p.st === 'part');
/** what the open purchase orders still bring of a material */
export function onOrder(f: Pick<FacState, 'pos'>, mt: string): number {
  let q = 0; for (const p of f.pos) if (poOpen(p)) for (const l of p.lines) if (l.mt === mt) q += Math.max(0, l.q - l.got);
  return r2(q);
}
export interface BuyLine { mat: FacMat; q: number; price: number; why: string }
/**
 * The buy list: what the open work orders need beyond the stock (MRP), or what a material is under its minimum, less what is
 * already on order; whole units, at the average price; grouped by the material's usual supplier ('' = none yet).
 */
export function buyList(f: FacState): { sup: string; lines: BuyLine[] }[] {
  const by = new Map<string, BuyLine[]>();
  for (const r of mrp(f)) {
    const need = Math.max(r.short, r.mat.min > 0 ? r.mat.min - (r.bal - r.req) : 0) - onOrder(f, r.mat.id);
    if (need <= 1e-9) continue;
    const l: BuyLine = { mat: r.mat, q: Math.ceil(need - 1e-9), price: avgCost(f, r.mat.id), why: r.short > 0 ? 'ناقص للأوامر' : 'تحت الحد الأدنى' };
    const k = r.mat.supId && f.sups.some((x) => x.id === r.mat.supId && !x.arch) ? r.mat.supId : '';
    by.set(k, [...(by.get(k) ?? []), l]);
  }
  return [...by.entries()].map(([sup, lines]) => ({ sup, lines })).sort((a, b) => Number(!a.sup) - Number(!b.sup));
}
/**
 * A supplier's account: what was received from them at the purchase order's price (we owe it) and what was owed before, less
 * the payments and discounts. bal > 0: we owe the supplier.
 */
export function supStatement(f: FacState, sup: string) {
  const rows: StatementRow[] = [];
  const pos = new Map(f.pos.filter((p) => p.sup === sup).map((p) => [p.id, p]));
  for (const v of f.moves) {
    const p = v.po ? pos.get(v.po) : undefined; if (!p || v.k !== 'rcv') continue;
    const t = f.mats.find((x) => x.id === v.mt);
    rows.push({ date: v.date, t: v.t, desc: `استلام ${poNo(p)} · ${t?.name ?? ''} ${qtyN(v.q)} × ${v.cost ?? 0}`, dr: r2(v.q * (v.cost ?? 0)), cr: 0, bal: 0 });
  }
  for (const x of f.spays) if (x.sup === sup && !x.arch) rows.push({ date: x.date, t: x.t, desc: SUP_PAY_AR[x.k] + (x.note ? ` · ${x.note}` : ''), dr: x.k === 'open' ? x.amt : 0, cr: x.k === 'open' ? 0 : x.amt, bal: 0, pay: x.id });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.t.localeCompare(b.t));
  let bal = 0; for (const r of rows) { bal = r2(bal + r.dr - r.cr); r.bal = bal; }
  const open = f.pos.filter((p) => p.sup === sup && poOpen(p));
  return { rows, dr: r2(rows.reduce((a, r) => a + r.dr, 0)), cr: r2(rows.reduce((a, r) => a + r.cr, 0)), bal, open, openValue: r2(open.reduce((a, p) => a + p.lines.reduce((b, l) => b + Math.max(0, l.q - l.got) * l.price, 0), 0)) };
}
export const SUP_PAY_AR: Record<PayKind, string> = { pay: 'دفعة للمورد', open: 'رصيد افتتاحي (علينا)', disc: 'خصم من المورد' };
const qtyN = (n: number) => String(Math.round(n * 100) / 100);

export type FacCmd =
  | { k: 'client'; row: Partial<FacClient> }
  | { k: 'clientArch'; id: string }
  | { k: 'model'; row: Partial<FacModel> }
  | { k: 'modelArch'; id: string }
  | { k: 'mat'; row: Partial<FacMat>; open?: number }
  | { k: 'matArch'; id: string }
  | { k: 'move'; mt: string; kind: 'rcv' | 'ret' | 'adj'; q: number; jb?: string; note?: string; date?: string; cost?: number }
  | { k: 'issue'; jb: string; q: Record<string, number> }
  | { k: 'job'; row: Pick<FacJob, 'cl' | 'md' | 'kind' | 'due' | 'grid'> & { price?: number; note?: string; mfg?: string } }
  /** what a step turned out on a day, colour × size (a negative cell corrects an earlier entry) */
  | { k: 'output'; id: string; s: ProdStep; grid: Record<string, number>; date?: string; note?: string }
  | { k: 'jobEdit'; id: string; due?: string; price?: number; note?: string; grid?: Record<string, number> }
  | { k: 'stage'; id: string; st: FacStage }
  | { k: 'prod'; id: string; f: 'cut' | 'sewn' | 'fin'; q: number }
  | { k: 'deliver'; id: string; grid: Record<string, number>; date?: string; note?: string }
  | { k: 'dlvLink'; id: string; dlv: string; fd: string }
  | { k: 'cancel'; id: string; reason: string }
  | { k: 'pay'; cl: string; amt: number; kind: PayKind; date?: string; note?: string }
  | { k: 'settings'; st: Partial<FacSettings> }
  | { k: 'supplier'; row: Partial<FacSupplier> }
  | { k: 'supArch'; id: string }
  /** a new purchase order, or a draft / sent one with nothing received changed */
  | { k: 'po'; row: { id?: string; sup: string; due?: string; note?: string; lines: { mt: string; q: number; price: number }[] } }
  | { k: 'poState'; id: string; st: 'sent' | 'cx' | 'done' }
  /** what came of a purchase order: into the materials' stock at the order's price */
  | { k: 'poRecv'; id: string; q: Record<string, number>; date?: string; note?: string }
  | { k: 'spay'; sup: string; amt: number; kind: PayKind; date?: string; note?: string };
export interface FacCtx { actor: string; today: string; now: string; /** a fresh unique id with this prefix */ uid: (p: string) => string }
export interface FacResult { state: FacState; id?: string }

const fail = (m: string): never => { throw new Error(m); };
const text = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max);
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
const PROD_AR = { cut: 'قص', sewn: 'خياطة', fin: 'تشطيب وتغليف' } as const;
/** a production entry's cells: whole pieces, negative ones correct an earlier entry */
const signedGrid = (g: Record<string, number>) => {
  const o: Record<string, number> = {};
  for (const [k, v] of Object.entries(g ?? {})) { const q = Number(v); if (!q) continue; if (!Number.isInteger(q) || Math.abs(q) > 1e6) fail('الكميات لازم تبقى قطع صحيحة.'); if (!k.includes('|')) fail('خانة غلط.'); o[k] = q; }
  return o;
};
const cellAr = (k: string) => k.replace('|', ' · ');
const cleanGrid = (g: Record<string, number>) => {
  const o: Record<string, number> = {};
  for (const [k, v] of Object.entries(g ?? {})) { const q = Number(v); if (!q) continue; if (!Number.isInteger(q) || q < 0 || q > 1e6) fail('الكميات لازم تبقى قطع صحيحة.'); if (!k.includes('|')) fail('خانة غلط.'); o[k] = q; }
  return o;
};

export function applyFac(state: FacState, cmd: FacCmd, c: FacCtx): FacResult {
  const f: FacState = facOf(structuredClone(state));
  const log = (j: FacJob, m: string) => j.log.push({ t: c.now, by: c.actor, m });
  const job = (id: string) => f.jobs.find((x) => x.id === id) ?? fail('أمر الشغل ده مش موجود.');
  const openJob = (id: string) => { const j = job(id); if (!isOpen(j)) fail(`${jobNo(j)} مقفول.`); return j; };
  const move = (mt: string, q: number, k: MoveKind, o: { jb?: string; note?: string; date?: string; cost?: number } = {}) => {
    const v: FacMove = { id: c.uid('v'), date: o.date && isDay(o.date) ? o.date : c.today, mt, q: r2(q), k, jb: o.jb ?? '', note: text(o.note, 200), by: c.actor, t: c.now };
    if (o.cost != null && o.cost > 0) v.cost = r2(o.cost);
    f.moves.push(v); return v;
  };
  switch (cmd.k) {
    case 'client': {
      const name = text(cmd.row.name, 80); if (!name) fail('اكتب اسم العميل.');
      if (f.clients.some((x) => !x.arch && x.id !== cmd.row.id && x.name === name)) fail('فيه عميل بنفس الاسم.');
      const x = cmd.row.id ? f.clients.find((y) => y.id === cmd.row.id) ?? fail('العميل ده مش موجود.') : null;
      const row: FacClient = { id: x?.id ?? c.uid('c'), name, phone: text(cmd.row.phone, 40), note: text(cmd.row.note), own: !!cmd.row.own, arch: x?.arch ?? false };
      if (x) Object.assign(x, row); else f.clients.push(row);
      return { state: f, id: row.id };
    }
    case 'clientArch': {
      const x = f.clients.find((y) => y.id === cmd.id) ?? fail('العميل ده مش موجود.');
      if (f.jobs.some((j) => j.cl === x.id && isOpen(j))) fail('العميل عليه أوامر شغل مفتوحة.');
      x.arch = true; return { state: f };
    }
    case 'model': {
      const r = cmd.row; const name = text(r.name, 80); const code = text(r.code, 30);
      if (!name) fail('اكتب اسم الموديل.');
      if (code && f.models.some((m) => !m.arch && m.id !== r.id && m.code.toLowerCase() === code.toLowerCase())) fail('الكود ده مستخدم لموديل تاني.');
      const sizes = [...new Set((r.sizes ?? []).map((s) => text(s, 20)).filter(Boolean))]; const colors = [...new Set((r.colors ?? []).map((s) => text(s, 40)).filter(Boolean))];
      if (!sizes.length || !colors.length) fail('اكتب المقاسات والألوان.');
      const bom = (r.bom ?? []).filter((b) => b.mt && num(b.q) > 0).map((b) => ({ mt: b.mt, q: r2(num(b.q)), w: r2(Math.max(0, num(b.w))) }));
      if (bom.some((b) => !f.mats.some((t) => t.id === b.mt))) fail('في خامة مش موجودة.');
      const ops = (r.ops ?? []).filter((o) => text(o.n) || num(o.sec) > 0).map((o) => ({ n: text(o.n, 80), sec: r2(Math.max(0, num(o.sec))), rate: r2(Math.max(0, num(o.rate))) }));
      const x = r.id ? f.models.find((m) => m.id === r.id) ?? fail('الموديل ده مش موجود.') : null;
      const row: FacModel = { id: x?.id ?? c.uid('m'), code, name, cl: r.cl ?? '', wh: r.wh ?? '', sizes, colors, bom, ops, pat: !!r.pat, mk: !!r.mk, mkNote: text(r.mkNote), price: r2(Math.max(0, num(r.price))), note: text(r.note), arch: x?.arch ?? false };
      if (x) Object.assign(x, row); else f.models.push(row);
      // a pattern marked ready moves new orders of the model on
      if (row.pat) for (const j of f.jobs) if (j.md === row.id && isOpen(j) && j.st === 'new') { j.st = 'pattern'; log(j, 'الباترون جاهز'); }
      return { state: f, id: row.id };
    }
    case 'modelArch': {
      const x = f.models.find((m) => m.id === cmd.id) ?? fail('الموديل ده مش موجود.');
      if (f.jobs.some((j) => j.md === x.id && isOpen(j))) fail('الموديل عليه أوامر شغل مفتوحة.');
      x.arch = true; return { state: f };
    }
    case 'mat': {
      const r = cmd.row; const name = text(r.name, 80); const unit = text(r.unit, 20);
      if (!name) fail('اكتب اسم الخامة.'); if (!unit) fail('اكتب الوحدة.');
      if (f.mats.some((t) => !t.arch && t.id !== r.id && t.name === name)) fail('فيه خامة بنفس الاسم.');
      const x = r.id ? f.mats.find((t) => t.id === r.id) ?? fail('الخامة دي مش موجودة.') : null;
      if (r.supId && !f.sups.some((y) => y.id === r.supId)) fail('المورد ده مش موجود.');
      const row: FacMat = { id: x?.id ?? c.uid('x'), name, kind: r.kind && r.kind in MAT_KIND_AR ? r.kind : 'fabric', unit, cost: r2(Math.max(0, num(r.cost))), min: r2(Math.max(0, num(r.min))), sup: text(r.sup, 80), note: text(r.note), arch: x?.arch ?? false };
      if (r.supId) { row.supId = r.supId; row.sup = f.sups.find((y) => y.id === r.supId)!.name; }
      if (x) Object.assign(x, row); else { f.mats.push(row); if (num(cmd.open) > 0) move(row.id, num(cmd.open), 'adj', { note: 'رصيد افتتاحي' }); }
      return { state: f, id: row.id };
    }
    case 'matArch': {
      const x = f.mats.find((t) => t.id === cmd.id) ?? fail('الخامة دي مش موجودة.');
      if (Math.abs(matBalance(f, x.id)) > 1e-9) fail('الخامة لسه ليها رصيد. اعمل جرد بصفر الأول.');
      if (f.models.some((m) => !m.arch && m.bom.some((b) => b.mt === x.id))) fail('الخامة داخلة في موديل.');
      x.arch = true; return { state: f };
    }
    case 'move': {
      const t = f.mats.find((x) => x.id === cmd.mt && !x.arch) ?? fail('اختار الخامة.');
      const q = num(cmd.q);
      if (cmd.kind === 'adj') {
        if (q < 0) fail('العدد مينفعش يبقى بالسالب.');
        const d = r2(q - matBalance(f, t.id)); if (!d) fail('العدد مطابق للرصيد، مفيش تغيير.');
        return { state: f, id: move(t.id, d, 'adj', { note: cmd.note, date: cmd.date }).id };
      }
      if (!(q > 0)) fail('اكتب الكمية.');
      if (cmd.kind === 'ret') {
        const j = job(cmd.jb ?? ''); const got = issued(f, j.id, t.id);
        if (q > got + 1e-9) fail(`المرتجع أكبر من اللي اتصرف للأمر (${got}).`);
        log(j, `مرتجع خامات: ${t.name} ${q}`);
        return { state: f, id: move(t.id, q, 'ret', { jb: j.id, note: cmd.note, date: cmd.date }).id };
      }
      // a receipt at a new price makes it the material's price
      if (num(cmd.cost) > 0) t.cost = r2(num(cmd.cost));
      return { state: f, id: move(t.id, q, 'rcv', { note: cmd.note, date: cmd.date, cost: cmd.cost }).id };
    }
    case 'issue': {
      const j = openJob(cmd.jb); const out: string[] = [];
      const items = Object.entries(cmd.q).map(([mt, v]) => [mt, r2(num(v))] as const).filter(([, q]) => q > 0);
      if (!items.length) fail('اكتب كمية لخامة واحدة على الأقل.');
      for (const [mt, q] of items) {
        const t = f.mats.find((x) => x.id === mt) ?? fail('في خامة مش موجودة.');
        if (q > matBalance(f, mt) + 1e-9) fail(`رصيد ${t.name} مش مكفّي (${matBalance(f, mt)} ${t.unit}).`);
        move(mt, -q, 'iss', { jb: j.id, note: `صرف لـ ${jobNo(j)}` }); out.push(`${t.name} ${q}`);
      }
      log(j, `صرف خامات: ${out.join('، ')}`);
      return { state: f };
    }
    case 'job': {
      const r = cmd.row;
      const cl = f.clients.find((x) => x.id === r.cl && !x.arch) ?? fail('اختار العميل.');
      const m = f.models.find((x) => x.id === r.md && !x.arch) ?? fail('اختار الموديل.');
      const grid = cleanGrid(r.grid); if (!Object.keys(grid).length) fail('اكتب الكميات.');
      if (r.due && !isDay(r.due)) fail('تاريخ التسليم غلط.');
      const no = Math.max(0, ...f.jobs.map((x) => x.no)) + 1;
      for (const k of Object.keys(grid)) { const [cc, zz] = splitCell(k); if (!m.colors.includes(cc) || !m.sizes.includes(zz)) fail(`${cellAr(k)} مش في ألوان ومقاسات الموديل.`); }
      const j: FacJob = { id: c.uid('j'), no, cl: cl.id, md: m.id, kind: r.kind === 'sample' ? 'sample' : 'order', date: c.today, due: r.due ?? '', price: r2(Math.max(0, num(r.price ?? m.price))), grid, st: m.pat ? 'pattern' : 'new', cut: 0, sewn: 0, fin: 0, dlv: [], log: [], note: text(r.note), cx: null, arch: false, prod: [] };
      if (r.mfg) { if (!/^MFG-\d{4}-\d{2}-\d{2}$/.test(r.mfg)) fail('أوردر التصنيع غلط.'); if (!cl.own) fail('أوردر المخزن بيتعمل على عميل المخزن.'); j.mfg = r.mfg; }
      log(j, `اتفتح الأمر: ${jobQty(j)} قطعة${j.due ? `، التسليم ${j.due}` : ''}${j.mfg ? ` (من ${j.mfg})` : ''}`);
      f.jobs.push(j); return { state: f, id: j.id };
    }
    case 'jobEdit': {
      const j = openJob(cmd.id);
      if (cmd.due !== undefined && cmd.due !== j.due) { if (cmd.due && !isDay(cmd.due)) fail('تاريخ التسليم غلط.'); log(j, `تاريخ التسليم: ${cmd.due || '—'}`); j.due = cmd.due; }
      if (cmd.price !== undefined && r2(num(cmd.price)) !== j.price) { if (num(cmd.price) < 0) fail('السعر غلط.'); j.price = r2(num(cmd.price)); log(j, `سعر القطعة: ${j.price}`); }
      if (cmd.note !== undefined && text(cmd.note) !== j.note) { j.note = text(cmd.note); log(j, 'اتعدلت الملاحظة'); }
      if (cmd.grid) {
        if (stageIdx(j.st) >= stageIdx('cut') || j.dlv.length) fail('الكميات بتتعدّل قبل القص بس.');
        const g = cleanGrid(cmd.grid); if (!Object.keys(g).length) fail('الأمر لازم يبقى فيه قطع.');
        j.grid = g; log(j, `اتعدلت الكميات: ${jobQty(j)} قطعة`);
      }
      return { state: f };
    }
    case 'stage': {
      const j = openJob(cmd.id); if (stageIdx(cmd.st) < 0 || cmd.st === 'done') fail('مرحلة غلط.');
      if (cmd.st === j.st) return { state: f };
      log(j, `المرحلة: ${stageLabel(j.st)} ← ${stageLabel(cmd.st)}`); j.st = cmd.st; return { state: f };
    }
    case 'prod': {
      const j = openJob(cmd.id); const q = Math.round(num(cmd.q)); if (!q) fail('اكتب الكمية.');
      const next = j[cmd.f] + q; if (next < 0) fail('الكمية هتبقى بالسالب.');
      j[cmd.f] = next; log(j, `${PROD_AR[cmd.f]}: ${q > 0 ? '+' : ''}${q} (الإجمالي ${next} من ${jobQty(j)})`);
      const at = { cut: 'cut', sewn: 'sew', fin: 'finish' }[cmd.f] as FacStage;
      if (q > 0 && stageIdx(j.st) < stageIdx(at)) j.st = at;
      if (cmd.f === 'fin' && j.fin >= jobQty(j) && j.st === 'finish') { j.st = 'ready'; log(j, 'المرحلة: جاهز للتسليم'); }
      return { state: f };
    }
    case 'output': {
      const j = openJob(cmd.id); const step = PROD_STEPS.find((x) => x.key === cmd.s) ?? fail('مرحلة غلط.');
      const date = cmd.date && isDay(cmd.date) ? cmd.date : c.today; if (date > c.today) fail('التاريخ في المستقبل.');
      const g = signedGrid(cmd.grid); const q = Object.values(g).reduce((a, n) => a + n, 0);
      if (!Object.keys(g).length) fail('اكتب الكميات.');
      for (const k of Object.keys(g)) if (!(k in j.grid)) fail(`${cellAr(k)} مش في الأمر.`);
      const done = stepCells(j, cmd.s); const p0 = prevStep(cmd.s); const from = p0 && hasStep(j, p0) ? stepCells(j, p0) : null;
      const prevLabel = p0 ? PROD_STEPS.find((x) => x.key === p0)!.label : '';
      for (const [k, v] of Object.entries(g)) {
        const after = (done[k] ?? 0) + v;
        if (after < 0) fail(`${cellAr(k)}: ${step.label} هيبقى بالسالب.`);
        if (from && v > 0 && after > (from[k] ?? 0)) fail(`${cellAr(k)}: ${step.label} (${after}) أكتر من ${prevLabel} (${from[k] ?? 0}).`);
      }
      // the totals too (an order from before entries by size has totals only)
      if (p0 && q > 0) { const pf = PROD_STEPS.find((x) => x.key === p0)!.field; if (j[step.field] + q > j[pf]) fail(`${step.label} (${j[step.field] + q}) أكتر من ${prevLabel} (${j[pf]}).`); }
      const e: FacProd = { id: c.uid('o'), date, s: cmd.s, grid: g, q, note: text(cmd.note, 200), by: c.actor, t: c.now };
      (j.prod ??= []).push(e);
      j[step.field] = Math.max(0, j[step.field] + q);
      log(j, `${step.label}${date !== c.today ? ` (${date})` : ''}: ${q > 0 ? '+' : ''}${q} (الإجمالي ${j[step.field]} من ${jobQty(j)})`);
      if (q > 0 && stageIdx(j.st) < stageIdx(step.stage)) j.st = step.stage;
      if (cmd.s === 'fin' && j.fin >= jobQty(j) && j.st === 'finish') { j.st = 'ready'; log(j, 'المرحلة: جاهز للتسليم'); }
      return { state: f, id: e.id };
    }
    case 'deliver': {
      const j = job(cmd.id); if (j.arch || j.cx) fail(`${jobNo(j)} مقفول.`);
      const rem = remainCells(j); const grid = cleanGrid(cmd.grid); const q = jobQty({ grid });
      if (!q) fail('اكتب الكميات اللي اتسلّمت.');
      for (const [k, v] of Object.entries(grid)) if (v > (rem[k] ?? 0)) fail(`الكمية في ${k.replace('|', ' · ')} أكبر من الباقي (${rem[k] ?? 0}).`);
      const d: FacDelivery = { id: c.uid('d'), date: cmd.date && isDay(cmd.date) ? cmd.date : c.today, q, grid, by: c.actor, note: text(cmd.note, 200), t: c.now };
      j.dlv.push(d); log(j, `تسليم للعميل: ${q} قطعة`);
      if (dlvQty(j) >= jobQty(j)) { j.st = 'done'; log(j, 'اتسلّم الأمر بالكامل'); }
      else if (stageIdx(j.st) < stageIdx('ready') && j.fin >= jobQty(j)) j.st = 'ready';
      return { state: f, id: d.id };
    }
    case 'dlvLink': {
      const j = job(cmd.id); const d = j.dlv.find((x) => x.id === cmd.dlv) ?? fail('التسليم ده مش موجود.');
      if (d.fd) fail('التسليم ده اتبعت للمخزن قبل كده.');
      d.fd = cmd.fd; log(j, `اتبعت للمخزن كتوريد مصنع (${cmd.fd})`); return { state: f };
    }
    case 'cancel': {
      const j = openJob(cmd.id); if (j.dlv.length) fail('الأمر ده اتسلّم منه قطع، مينفعش يتلغي.');
      j.cx = { date: c.today, by: c.actor, reason: text(cmd.reason, 200) }; log(j, `اتلغى الأمر${j.cx.reason ? `: ${j.cx.reason}` : ''}`);
      return { state: f };
    }
    case 'pay': {
      const cl = f.clients.find((x) => x.id === cmd.cl) ?? fail('العميل ده مش موجود.'); const amt = r2(num(cmd.amt));
      if (!(amt > 0)) fail('اكتب المبلغ.'); if (!(cmd.kind in PAY_KIND_AR)) fail('نوع غلط.');
      const p: FacPay = { id: c.uid('p'), cl: cl.id, date: cmd.date && isDay(cmd.date) ? cmd.date : c.today, amt, k: cmd.kind, note: text(cmd.note, 200), by: c.actor, t: c.now, arch: false };
      f.pays.push(p); return { state: f, id: p.id };
    }
    case 'supplier': {
      const name = text(cmd.row.name, 80); if (!name) fail('اكتب اسم المورد.');
      if (f.sups.some((x) => !x.arch && x.id !== cmd.row.id && x.name === name)) fail('فيه مورد بنفس الاسم.');
      const x = cmd.row.id ? f.sups.find((y) => y.id === cmd.row.id) ?? fail('المورد ده مش موجود.') : null;
      const row: FacSupplier = { id: x?.id ?? c.uid('s'), name, phone: text(cmd.row.phone, 40), note: text(cmd.row.note), arch: x?.arch ?? false };
      if (x) { Object.assign(x, row); for (const t of f.mats) if (t.supId === x.id) t.sup = name; } else f.sups.push(row);
      return { state: f, id: row.id };
    }
    case 'supArch': {
      const x = f.sups.find((y) => y.id === cmd.id) ?? fail('المورد ده مش موجود.');
      if (f.pos.some((p) => p.sup === x.id && (poOpen(p) || p.st === 'draft'))) fail('المورد عليه أوامر شراء مفتوحة.');
      x.arch = true; return { state: f };
    }
    case 'po': {
      const r = cmd.row; const sup = f.sups.find((x) => x.id === r.sup && !x.arch) ?? fail('اختار المورد.');
      if (r.due && !isDay(r.due)) fail('تاريخ الاستلام غلط.');
      const lines = (r.lines ?? []).map((l) => ({ mt: l.mt, q: r2(num(l.q)), price: r2(num(l.price)) })).filter((l) => l.mt && l.q > 0);
      if (!lines.length) fail('اكتب خامة واحدة على الأقل.');
      for (const l of lines) { if (!f.mats.some((t) => t.id === l.mt && !t.arch)) fail('في خامة مش موجودة.'); if (l.price < 0) fail('السعر غلط.'); }
      if (new Set(lines.map((l) => l.mt)).size !== lines.length) fail('الخامة متكررة في الأمر.');
      if (r.id) {
        const p = f.pos.find((x) => x.id === r.id) ?? fail('أمر الشراء ده مش موجود.');
        if (!(p.st === 'draft' || p.st === 'sent') || p.lines.some((l) => l.got > 0)) fail('أمر الشراء اتستلم منه، مينفعش يتعدّل.');
        p.sup = sup.id; p.due = r.due ?? ''; p.note = text(r.note); p.lines = lines.map((l) => ({ ...l, got: 0 }));
        p.log.push({ t: c.now, by: c.actor, m: `اتعدّل: ${poValue(p)} ج` }); return { state: f, id: p.id };
      }
      const no = Math.max(0, ...f.pos.map((x) => x.no)) + 1;
      const p: FacPo = { id: c.uid('po'), no, sup: sup.id, date: c.today, due: r.due ?? '', lines: lines.map((l) => ({ ...l, got: 0 })), st: 'draft', note: text(r.note), log: [], arch: false };
      p.log.push({ t: c.now, by: c.actor, m: `اتعمل أمر الشراء: ${lines.length} خامة، ${poValue(p)} ج` });
      f.pos.push(p); return { state: f, id: p.id };
    }
    case 'poState': {
      const p = f.pos.find((x) => x.id === cmd.id) ?? fail('أمر الشراء ده مش موجود.');
      if (cmd.st === 'sent') { if (p.st !== 'draft') fail('أمر الشراء مش مسودة.'); p.st = 'sent'; p.log.push({ t: c.now, by: c.actor, m: 'اتبعت للمورد' }); }
      else if (cmd.st === 'cx') { if (p.lines.some((l) => l.got > 0)) fail('اتستلم منه حاجة، اقفله بدل ما تلغيه.'); if (p.st === 'cx') return { state: f }; p.st = 'cx'; p.log.push({ t: c.now, by: c.actor, m: 'اتلغى' }); }
      else { if (p.st !== 'part') fail('بيتقفل بس لما يكون اتستلم منه جزء.'); p.st = 'done'; p.log.push({ t: c.now, by: c.actor, m: 'اتقفل على اللي اتستلم' }); }
      return { state: f };
    }
    case 'poRecv': {
      const p = f.pos.find((x) => x.id === cmd.id) ?? fail('أمر الشراء ده مش موجود.');
      if (!(p.st === 'draft' || p.st === 'sent' || p.st === 'part')) fail(`${poNo(p)} ${PO_STATE_AR[p.st]}.`);
      const date = cmd.date && isDay(cmd.date) ? cmd.date : c.today; if (date > c.today) fail('التاريخ في المستقبل.');
      const items = Object.entries(cmd.q).map(([mt, v]) => [mt, r2(num(v))] as const).filter(([, q]) => q > 0);
      if (!items.length) fail('اكتب الكميات اللي وصلت.');
      const out: string[] = [];
      for (const [mt, q] of items) {
        const l = p.lines.find((x) => x.mt === mt) ?? fail('الخامة دي مش في أمر الشراء.'); const t = f.mats.find((x) => x.id === mt)!;
        if (l.got + q > l.q * 1.5) fail(`${t.name}: اللي وصل (${r2(l.got + q)}) أكتر من المطلوب (${l.q}) بكتير.`);
        l.got = r2(l.got + q); if (l.price > 0) t.cost = l.price;
        const v = move(mt, q, 'rcv', { date, cost: l.price, note: `استلام ${poNo(p)}${cmd.note ? ` · ${text(cmd.note, 150)}` : ''}` }); v.po = p.id;
        out.push(`${t.name} ${q}`);
      }
      p.st = p.lines.every((l) => l.got >= l.q - 1e-9) ? 'done' : 'part';
      p.log.push({ t: c.now, by: c.actor, m: `استلام${date !== c.today ? ` (${date})` : ''}: ${out.join('، ')}` });
      return { state: f };
    }
    case 'spay': {
      const sup = f.sups.find((x) => x.id === cmd.sup) ?? fail('المورد ده مش موجود.'); const amt = r2(num(cmd.amt));
      if (!(amt > 0)) fail('اكتب المبلغ.'); if (!(cmd.kind in SUP_PAY_AR)) fail('نوع غلط.');
      const x: FacSupPay = { id: c.uid('sp'), sup: sup.id, date: cmd.date && isDay(cmd.date) ? cmd.date : c.today, amt, k: cmd.kind, note: text(cmd.note, 200), by: c.actor, t: c.now, arch: false };
      f.spays.push(x); return { state: f, id: x.id };
    }
    case 'settings': {
      const s = { ...facSettings(f), ...cmd.st };
      for (const k of Object.keys(FAC_ST_DEFAULT) as (keyof FacSettings)[]) if (!(Number.isFinite(s[k]) && s[k] >= 0)) fail('الأرقام لازم تبقى صحيحة.');
      if (!(s.days >= 5 && s.days <= 7)) fail('أيام الشغل من 5 لـ 7.'); if (s.eff > 100) fail('الكفاءة 100% بالكتير.');
      f.st = Object.fromEntries((Object.keys(FAC_ST_DEFAULT) as (keyof FacSettings)[]).map((k) => [k, r2(s[k])]));
      return { state: f };
    }
  }
}
