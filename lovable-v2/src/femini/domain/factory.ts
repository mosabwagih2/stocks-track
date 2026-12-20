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

export interface FacClient {
  id: string; name: string; phone: string; note: string; /** the warehouse (Fémini): its deliveries go to the warehouse as factory deliveries */ own: boolean; arch: boolean;
  /** days it has to pay a delivery (0 = on delivery) */ terms?: number;
  /** the most it may owe, counting the orders not delivered yet (0 = no limit) */ limit?: number;
}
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
  /** what was changed in it, when and by whom */
  log?: FacLog[];
}
export interface FacMat { id: string; name: string; kind: MatKind; unit: string; cost: number; min: number; /** the supplier's name as typed (before suppliers were records) */ sup: string; note: string; arch: boolean; /** its usual supplier (FacSupplier.id) */ supId?: string; /** days from ordering it to having it (0 = the supplier's) */ lead?: number }
export type MoveKind = 'rcv' | 'iss' | 'ret' | 'adj';
export const MOVE_KIND_AR: Record<MoveKind, string> = { rcv: 'استلام', iss: 'صرف لأمر', ret: 'مرتجع من أمر', adj: 'جرد / تسوية' };
export interface FacMove { id: string; date: string; mt: string; q: number; k: MoveKind; jb: string; note: string; by: string; t: string; cost?: number; /** a receipt against a purchase order (FacPo.id) */ po?: string; /** the fabric's lot (dye lot) it came in or was issued from */ lot?: string; /** a receipt: the freight paid on it (all of it, not a unit) */ fr?: number }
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
  /** the quotation (FacQuote.id) this order was won from */
  qt?: string;
  /** the sample (a FacJob.id of kind sample) this order was made from */
  from?: string;
  /** a sample: what the client said of it */
  appr?: { ok: boolean; date: string; by: string; note: string };
  /** quality checks on it */
  qc?: FacQc[];
  /** what was spent on it beyond materials and labour: transport to the client, and the like */
  exp?: FacJobExp[];
}
export type JobExpKind = 'ship' | 'other';
export const JOB_EXP_AR: Record<JobExpKind, string> = { ship: 'نقل وشحن', other: 'مصاريف تانية' };
export interface FacJobExp { id: string; date: string; k: JobExpKind; amt: number; note: string; by: string; t: string }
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
export interface FacSupplier { id: string; name: string; phone: string; note: string; arch: boolean; /** usual days from ordering to delivery */ lead?: number }
export interface FacPoLine { mt: string; q: number; price: number; /** received so far */ got: number }
export type PoState = 'draft' | 'sent' | 'part' | 'done' | 'cx';
export const PO_STATE_AR: Record<PoState, string> = { draft: 'مسودة', sent: 'اتبعت للمورد', part: 'اتستلم جزء', done: 'اتستلم كله', cx: 'ملغي' };
export interface FacPo { id: string; no: number; sup: string; date: string; due: string; lines: FacPoLine[]; st: PoState; note: string; log: FacLog[]; arch: boolean; /** the day it was sent to the supplier */ sent?: string }
/** a payment to a supplier, a discount from them, or what was owed to them before (written once, may be archived) */
export interface FacSupPay { id: string; sup: string; date: string; amt: number; k: PayKind; note: string; by: string; t: string; arch: boolean }

// ---- sales (CRM): quotations to clients, follow-ups with them
export interface FacQtLine { md: string; q: number; price: number; note: string }
export type QtState = 'draft' | 'sent' | 'won' | 'lost';
export const QT_STATE_AR: Record<QtState, string> = { draft: 'مسودة', sent: 'اتبعت للعميل', won: 'اتقبل', lost: 'اترفض' };
export interface FacQuote { id: string; no: number; cl: string; date: string; /** valid until */ valid: string; lines: FacQtLine[]; st: QtState; /** why it was lost */ why: string; note: string; log: FacLog[]; /** the work orders it became */ jobs: string[]; arch: boolean }
export type ActKind = 'call' | 'visit' | 'msg' | 'note';
export const ACT_KIND_AR: Record<ActKind, string> = { call: 'مكالمة', visit: 'زيارة', msg: 'رسالة', note: 'ملاحظة' };
/** something done with a client, and the day to follow it up ('' = none); done once followed up */
export interface FacAct { id: string; cl: string; date: string; k: ActKind; note: string; next: string; done: boolean; by: string; t: string }

// ---- workers and quality
export type WkSec = 'cut' | 'sew' | 'fin' | 'qc' | 'other';
export const WK_SEC_AR: Record<WkSec, string> = { cut: 'القص', sew: 'الخياطة', fin: 'التشطيب والتغليف', qc: 'الجودة', other: 'تاني' };
export type WkPayBy = 'piece' | 'day';
export const WK_PAYBY_AR: Record<WkPayBy, string> = { piece: 'بالقطعة', day: 'باليومية' };
export interface FacWorker { id: string; name: string; phone: string; sec: WkSec; pay: WkPayBy; /** a day's wage */ day: number; note: string; arch: boolean }
/** a worker's work (written once, may be archived): pieces of an operation on an order at its piece rate, or a day present at the day's wage */
export interface FacTicket { id: string; date: string; wk: string; k: 'piece' | 'day'; jb: string; op: string; q: number; rate: number; amt: number; /** minutes earned: pieces × the operation's seconds ÷ 60 */ min: number; note: string; by: string; t: string; arch: boolean }
export type WkPayKind = 'pay' | 'adv' | 'ded' | 'bonus';
export const WK_PAY_AR: Record<WkPayKind, string> = { pay: 'قبض', adv: 'سلفة', ded: 'خصم', bonus: 'مكافأة' };
/** money to or from a worker (written once, may be archived) */
export interface FacWkPay { id: string; wk: string; date: string; amt: number; k: WkPayKind; note: string; by: string; t: string; arch: boolean }
export const DEFECTS = ['خياطة مفتوحة أو مايلة', 'بقعة أو وساخة', 'مقاس غلط', 'قص غلط', 'عيب قماش', 'لون مختلف', 'كي أو تغليف', 'إكسسوار ناقص', 'تاني'] as const;
/** a quality check on an order: pieces checked, sent back to fix (rew), thrown out (rej), by defect, and who made them */
export interface FacQc { id: string; date: string; chk: number; rew: number; rej: number; defects: Record<string, number>; wk: string; note: string; by: string; t: string; /** of rew, fixed since */ fixed: number }

export interface FacState { clients: FacClient[]; models: FacModel[]; mats: FacMat[]; moves: FacMove[]; jobs: FacJob[]; pays: FacPay[]; sups: FacSupplier[]; pos: FacPo[]; spays: FacSupPay[]; qts: FacQuote[]; acts: FacAct[]; wks: FacWorker[]; tks: FacTicket[]; wpays: FacWkPay[]; st: Partial<FacSettings> }
export const emptyFac = (): FacState => ({ clients: [], models: [], mats: [], moves: [], jobs: [], pays: [], sups: [], pos: [], spays: [], qts: [], acts: [], wks: [], tks: [], wpays: [], st: {} });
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
/** an open order that still takes materials: not yet finished (one ready to deliver has had all it will take) */
export const needsMats = (j: FacJob) => isOpen(j) && stageIdx(j.st) < stageIdx('ready');
export interface MrpRow { mat: FacMat; req: number; bal: number; short: number; low: boolean; jobs: { job: FacJob; left: number }[] }
/** MRP: per material, what the open orders still need, against the balance; what has to be bought */
export function mrp(f: FacState): MrpRow[] {
  const rows = new Map<string, MrpRow>();
  for (const t of f.mats.filter((x) => !x.arch)) rows.set(t.id, { mat: t, req: 0, bal: matBalance(f, t.id), short: 0, low: false, jobs: [] });
  for (const j of f.jobs.filter(needsMats)) for (const n of jobNeeds(f, j)) {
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
export interface PlanRow { job: FacJob; model: FacModel | undefined; sam: number; left: number; minutes: number; /** the day the hall gets to it */ start: string; end: string; late: boolean; overdue: boolean }
/** the open orders by due date, one after another in the hall: what is left to sew, the minutes, the day it ends */
export function hallPlan(f: FacState, today: string): { rows: PlanRow[]; day: number; load: number } {
  const s = facSettings(f); const day = Math.max(1, dayMinutes(s));
  let cum = 0;
  const rows = f.jobs.filter(isOpen).slice()
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.no - b.no)
    .map((j) => {
      const model = f.models.find((m) => m.id === j.md); const t = sam(model);
      const left = stageIdx(j.st) >= stageIdx('finish') ? 0 : Math.max(0, jobQty(j) - j.sewn);
      const minutes = r2((left * t) / 60); const start = addWorkDays(today, Math.floor(cum / day), s.days); cum += minutes;
      const end = addWorkDays(today, Math.max(0, Math.ceil(cum / day) - 1), s.days);
      return { job: j, model, sam: t, left, minutes, start, end, late: !!j.due && left > 0 && end > j.due, overdue: !!j.due && j.due < today };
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

/** a material's average cost as it arrived (landed): its receipts at their price plus the freight on them, weighted by quantity (else the price on the material) */
export function avgCost(f: Pick<FacState, 'moves' | 'mats'>, mt: string): number {
  let q = 0, v = 0;
  for (const x of f.moves) if (x.mt === mt && x.k === 'rcv' && (x.cost || x.fr) && x.q > 0) { q += x.q; v += x.q * (x.cost ?? 0) + (x.fr ?? 0); }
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
  /** piece work booked on it by the workers' tickets */
  labPaid: number;
  /** spent on it beyond materials and labour (transport…) */
  exp: number;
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
  const lab = r2((planned?.lab ?? 0) * basis); const ovh = r2(((mat + lab) * s.overhead) / 100); const exp = r2((j.exp ?? []).reduce((a, x) => a + x.amt, 0)); const tot = r2(mat + lab + ovh + exp);
  const per = basis > 0 ? r2(tot / basis) : 0; const margin = r2(j.price - per);
  return { basis, est, matStd: !est && matAct === 0, mats, mat, lab, ovh, tot, per, price: j.price, margin, pct: j.price > 0 ? Math.round((margin / j.price) * 100) : 0, std: planned?.tot ?? 0, billed: r2(dlvQty(j) * j.price), labPaid: r2(f.tks.filter((t) => t.jb === j.id && !t.arch).reduce((a, t) => a + t.amt, 0)), exp };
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
// ------------------------------------------------------------------ lead times, readiness, lots, where-used, suppliers

/** days from ordering a material to having it: its own, else its supplier's */
export function leadOf(f: Pick<FacState, 'sups'>, t: Pick<FacMat, 'lead' | 'supId'>): number {
  if (num(t.lead) > 0) return Math.round(num(t.lead));
  return Math.round(num(f.sups.find((x) => x.id === t.supId)?.lead));
}
/** the day the hall gets to each open order (now, for one already cut) */
export function needDays(f: FacState, today: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of hallPlan(f, today).rows) m.set(r.job.id, stageIdx(r.job.st) >= stageIdx('cut') ? today : r.start);
  return m;
}
export interface AllocLine { mt: string; left: number; alloc: number; short: number; /** coming on open purchase orders */ coming: number }
export interface JobReady { st: 'ready' | 'part' | 'blocked' | 'none'; need: string; lines: AllocLine[] }
/**
 * Which orders can start: the stock is given to the open orders in the order the hall takes them (by due date), each material
 * as far as it goes. ready: all its materials are there; part: some short; blocked: a material with nothing for it.
 * none: the model has no materials.
 */
export function readiness(f: FacState, today: string): Map<string, JobReady> {
  const avail = new Map(f.mats.map((t) => [t.id, Math.max(0, matBalance(f, t.id))]));
  const coming = new Map(f.mats.map((t) => [t.id, onOrder(f, t.id)]));
  const days = needDays(f, today); const out = new Map<string, JobReady>();
  for (const r of hallPlan(f, today).rows) {
    if (!needsMats(r.job)) continue;
    const lines: AllocLine[] = [];
    for (const n of jobNeeds(f, r.job)) {
      if (n.left <= 0) continue;
      const a = Math.min(n.left, avail.get(n.mt) ?? 0); avail.set(n.mt, r2((avail.get(n.mt) ?? 0) - a));
      const short = r2(n.left - a); const c = Math.min(short, coming.get(n.mt) ?? 0); coming.set(n.mt, r2((coming.get(n.mt) ?? 0) - c));
      lines.push({ mt: n.mt, left: n.left, alloc: r2(a), short, coming: r2(c) });
    }
    const noBom = !jobNeeds(f, r.job).length;
    const st: JobReady['st'] = noBom ? 'none' : lines.every((l) => l.short <= 1e-9) ? 'ready' : lines.some((l) => l.alloc <= 1e-9 && l.short > 0) ? 'blocked' : 'part';
    out.set(r.job.id, { st, need: days.get(r.job.id) ?? today, lines });
  }
  return out;
}
export const READY_AR: Record<JobReady['st'], string> = { ready: 'الخامات جاهزة', part: 'ناقصه خامات', blocked: 'واقف على خامة', none: 'مفيش خامات للموديل' };
export interface BuyPlanLine extends BuyLine { lead: number; /** the day the first order short of it gets to the hall */ needBy: string; /** order it by this day to have it in time */ orderBy: string; late: boolean; job?: FacJob }
/**
 * The buy list in time (MRP with lead times): for each material to buy, the first order it runs short for, the day the hall
 * gets to it, and the day it has to be ordered by (that day less the lead time); late when that day has passed.
 */
export function buyPlan(f: FacState, today: string): { sup: string; lines: BuyPlanLine[] }[] {
  const ready = readiness(f, today); const days = needDays(f, today);
  const order = hallPlan(f, today).rows.map((r) => r.job);
  return buyList(f).map((g) => ({ sup: g.sup, lines: g.lines.map((l) => {
    const lead = leadOf(f, l.mat);
    const job = order.find((j) => (ready.get(j.id)?.lines ?? []).some((x) => x.mt === l.mat.id && x.short - x.coming > 1e-9));
    const needBy = job ? days.get(job.id) ?? today : today;
    const orderBy = addDay(needBy, -lead);
    return { ...l, lead, needBy, orderBy, late: orderBy < today, job };
  }).sort((a, b) => a.orderBy.localeCompare(b.orderBy)) }));
}
/** a material's balance by lot ('' = came without a lot) */
export function lotBalances(f: Pick<FacState, 'moves'>, mt: string): { lot: string; q: number }[] {
  const m = new Map<string, number>();
  for (const v of f.moves) if (v.mt === mt) { const k = v.lot ?? ''; m.set(k, r2((m.get(k) ?? 0) + v.q)); }
  return [...m.entries()].map(([lot, q]) => ({ lot, q })).filter((x) => Math.abs(x.q) > 1e-9).sort((a, b) => a.lot.localeCompare(b.lot));
}
/** the lots an order got of each material (issued less returned), and the fabrics it got from more than one lot */
export function jobLots(f: FacState, jb: string) {
  const by = new Map<string, Map<string, number>>();
  for (const v of f.moves) if (v.jb === jb && (v.k === 'iss' || v.k === 'ret') && v.lot) { const m = by.get(v.mt) ?? new Map<string, number>(); m.set(v.lot, r2((m.get(v.lot) ?? 0) - v.q)); by.set(v.mt, m); }
  const rows = [...by.entries()].map(([mt, m]) => ({ mt, lots: [...m.entries()].filter(([, q]) => q > 1e-9).map(([lot, q]) => ({ lot, q })) })).filter((r) => r.lots.length);
  return { rows, mixed: rows.filter((r) => r.lots.length > 1 && f.mats.find((t) => t.id === r.mt)?.kind === 'fabric') };
}
/** where a material goes: the models that take it (per piece) and the open orders that still need it */
export function whereUsed(f: FacState, mt: string) {
  return {
    models: f.models.filter((m) => !m.arch && m.bom.some((b) => b.mt === mt)).map((m) => ({ model: m, q: m.bom.find((b) => b.mt === mt)!.q })),
    jobs: f.jobs.filter(needsMats).map((j) => ({ job: j, left: jobNeeds(f, j).find((n) => n.mt === mt)?.left ?? 0 })).filter((x) => x.left > 0),
  };
}
/** a supplier's record: orders on time, the days from sending to the first delivery, the price of each material over time */
export function supPerf(f: FacState, sup: string, today: string) {
  const pos = f.pos.filter((p) => p.sup === sup && !p.arch && p.st !== 'draft' && p.st !== 'cx');
  const rcv = (p: FacPo) => f.moves.filter((v) => v.po === p.id && v.k === 'rcv').map((v) => v.date).sort();
  let onTime = 0, judged = 0; const leads: number[] = [];
  for (const p of pos) {
    const ds = rcv(p); const sent = p.sent ?? p.date;
    if (ds.length) leads.push(Math.max(0, daysBetween(sent, ds[0])));
    if (!p.due) continue;
    if (p.st === 'done') { judged++; if ((ds.at(-1) ?? today) <= p.due) onTime++; } else if (p.due < today) judged++;
  }
  const prices = new Map<string, { date: string; price: number; q: number }[]>();
  for (const v of f.moves) { const p = v.po ? f.pos.find((x) => x.id === v.po) : undefined; if (!p || p.sup !== sup || v.k !== 'rcv') continue; prices.set(v.mt, [...(prices.get(v.mt) ?? []), { date: v.date, price: v.cost ?? 0, q: v.q }]); }
  return {
    orders: pos.length, judged, onTime, pct: judged ? Math.round((onTime / judged) * 100) : null,
    lead: leads.length ? Math.round(leads.reduce((a, n) => a + n, 0) / leads.length) : null,
    prices: [...prices.entries()].map(([mt, xs]) => ({ mat: f.mats.find((t) => t.id === mt), xs: xs.sort((a, b) => a.date.localeCompare(b.date)) })),
  };
}
/** what a model's change was, in words ('' = nothing that matters) */
function modelDiff(f: FacState, a: FacModel, b: FacModel): string {
  const out: string[] = []; const mt = (id: string) => f.mats.find((t) => t.id === id)?.name ?? id;
  if (a.name !== b.name || a.code !== b.code) out.push(`الاسم/الكود: ${b.code} ${b.name}`);
  if (a.price !== b.price) out.push(`السعر ${a.price} ← ${b.price}`);
  if (a.sizes.join() !== b.sizes.join()) out.push(`المقاسات: ${b.sizes.join('، ')}`);
  if (a.colors.join() !== b.colors.join()) out.push(`الألوان: ${b.colors.join('، ')}`);
  for (const x of b.bom) { const o = a.bom.find((y) => y.mt === x.mt); if (!o) out.push(`+ ${mt(x.mt)} ${x.q}`); else if (o.q !== x.q || o.w !== x.w) out.push(`${mt(x.mt)} ${o.q}${o.w ? ` (+${o.w}%)` : ''} ← ${x.q}${x.w ? ` (+${x.w}%)` : ''}`); }
  for (const o of a.bom) if (!b.bom.some((y) => y.mt === o.mt)) out.push(`− ${mt(o.mt)}`);
  if (JSON.stringify(a.ops) !== JSON.stringify(b.ops)) out.push(`العمليات: ${b.ops.length} عملية، ${sam(b)} ث`);
  if (a.pat !== b.pat) out.push(b.pat ? 'الباترون جاهز' : 'الباترون مش جاهز');
  if (a.mk !== b.mk) out.push(b.mk ? 'الماركر جاهز' : 'الماركر مش جاهز');
  return out.join(' · ');
}

// ------------------------------------------------------------------ accounts: statements for a period, the ledger

/** an account between two days: the balance brought forward, the rows in the period, what was added and taken, the balance at the end */
export function forPeriod(rows: StatementRow[], from: string, to: string) {
  const before = rows.filter((r) => from && r.date < from); const ins = rows.filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
  const open = before.length ? before[before.length - 1].bal : 0;
  const dr = r2(ins.reduce((a, r) => a + r.dr, 0)), cr = r2(ins.reduce((a, r) => a + r.cr, 0));
  return { open, rows: ins, dr, cr, close: r2(open + dr - cr) };
}
export type LedgerKind = 'sale' | 'collect' | 'cdisc' | 'copen' | 'buy' | 'supPay' | 'sdisc' | 'sopen' | 'matShip' | 'jobExp' | 'wage' | 'wkPay' | 'wkAdv' | 'wkDed' | 'wkBonus';
/** each kind: its name, and whether it is money that came in, went out, or neither (owed, a discount) */
export const LEDGER_KIND: Record<LedgerKind, { ar: string; cash: 'in' | 'out' | null }> = {
  sale: { ar: 'مبيعات (تسليم لعميل)', cash: null }, collect: { ar: 'تحصيل من عميل', cash: 'in' }, cdisc: { ar: 'خصم لعميل', cash: null }, copen: { ar: 'رصيد افتتاحي عميل', cash: null },
  buy: { ar: 'مشتريات خامات', cash: null }, supPay: { ar: 'دفعة لمورد', cash: 'out' }, sdisc: { ar: 'خصم من مورد', cash: null }, sopen: { ar: 'رصيد افتتاحي مورد', cash: null },
  matShip: { ar: 'نقل خامات', cash: 'out' }, jobExp: { ar: 'مصاريف أوامر (نقل…)', cash: 'out' },
  wage: { ar: 'أجور مستحقة للعمال', cash: null }, wkPay: { ar: 'قبض عامل', cash: 'out' }, wkAdv: { ar: 'سلفة عامل', cash: 'out' }, wkDed: { ar: 'خصم على عامل', cash: null }, wkBonus: { ar: 'مكافأة عامل', cash: null },
};
export interface LedgerRow { date: string; t: string; k: LedgerKind; party: string; desc: string; ref: string; amt: number }
/**
 * The factory's money between two days, a line a movement: what was delivered to clients at its price and collected from them,
 * materials received at their price and paid to suppliers, freight and the orders' expenses, the workers' pay earned and paid.
 * Each line says if it is cash in, cash out, or neither (owed, a discount), so it can go into an accounts sheet as it is.
 */
export function ledger(f: FacState, from = '', to = '') {
  const rows: LedgerRow[] = []; const ok = (d: string) => (!from || d >= from) && (!to || d <= to);
  const cl = (id: string) => f.clients.find((x) => x.id === id)?.name ?? '—'; const sp = (id: string) => f.sups.find((x) => x.id === id)?.name ?? '—';
  const wk = (id: string) => f.wks.find((x) => x.id === id)?.name ?? '—'; const mt = (id: string) => f.mats.find((x) => x.id === id);
  const md = (id: string) => { const m = f.models.find((x) => x.id === id); return m ? `${m.code ? `${m.code} ` : ''}${m.name}` : ''; };
  for (const j of f.jobs) {
    if (j.arch) continue;
    for (const d of j.dlv) if (ok(d.date)) rows.push({ date: d.date, t: d.t, k: 'sale', party: cl(j.cl), desc: `${md(j.md)} · ${d.q} قطعة × ${j.price}`, ref: jobNo(j), amt: r2(d.q * j.price) });
    for (const x of j.exp ?? []) if (ok(x.date)) rows.push({ date: x.date, t: x.t, k: 'jobExp', party: cl(j.cl), desc: `${JOB_EXP_AR[x.k]}${x.note ? ` · ${x.note}` : ''}`, ref: jobNo(j), amt: x.amt });
  }
  for (const p of f.pays) if (!p.arch && ok(p.date)) rows.push({ date: p.date, t: p.t, k: p.k === 'pay' ? 'collect' : p.k === 'disc' ? 'cdisc' : 'copen', party: cl(p.cl), desc: p.note, ref: '', amt: p.amt });
  for (const v of f.moves) {
    if (v.k !== 'rcv' || !ok(v.date)) continue;
    const p = v.po ? f.pos.find((x) => x.id === v.po) : undefined; const t = mt(v.mt);
    if (v.cost) rows.push({ date: v.date, t: v.t, k: 'buy', party: p ? sp(p.sup) : 'من غير أمر شراء', desc: `${t?.name ?? ''} ${qtyN(v.q)} ${t?.unit ?? ''} × ${v.cost}`, ref: p ? poNo(p) : '', amt: r2(v.q * v.cost) });
    if (v.fr) rows.push({ date: v.date, t: v.t, k: 'matShip', party: p ? sp(p.sup) : '', desc: `نقل ${t?.name ?? ''} ${qtyN(v.q)} ${t?.unit ?? ''}`, ref: p ? poNo(p) : '', amt: v.fr });
  }
  for (const x of f.spays) if (!x.arch && ok(x.date)) rows.push({ date: x.date, t: x.t, k: x.k === 'pay' ? 'supPay' : x.k === 'disc' ? 'sdisc' : 'sopen', party: sp(x.sup), desc: x.note, ref: '', amt: x.amt });
  const wages = new Map<string, LedgerRow>();
  for (const t of f.tks) {
    if (t.arch || !ok(t.date) || !t.amt) continue;
    const key = `${t.wk}|${t.date}`; const r = wages.get(key) ?? { date: t.date, t: t.t, k: 'wage' as const, party: wk(t.wk), desc: '', ref: '', amt: 0 };
    r.amt = r2(r.amt + t.amt); r.desc = t.k === 'day' ? 'يومية' : 'شغل بالقطعة'; wages.set(key, r);
  }
  rows.push(...wages.values());
  const WK: Record<WkPayKind, LedgerKind> = { pay: 'wkPay', adv: 'wkAdv', ded: 'wkDed', bonus: 'wkBonus' };
  for (const p of f.wpays) if (!p.arch && ok(p.date)) rows.push({ date: p.date, t: p.t, k: WK[p.k], party: wk(p.wk), desc: p.note, ref: '', amt: p.amt });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.t.localeCompare(b.t));
  const byKind = Object.fromEntries((Object.keys(LEDGER_KIND) as LedgerKind[]).map((k) => [k, r2(rows.filter((r) => r.k === k).reduce((a, r) => a + r.amt, 0))])) as Record<LedgerKind, number>;
  const cashIn = r2(rows.filter((r) => LEDGER_KIND[r.k].cash === 'in').reduce((a, r) => a + r.amt, 0));
  const cashOut = r2(rows.filter((r) => LEDGER_KIND[r.k].cash === 'out').reduce((a, r) => a + r.amt, 0));
  // what the period earned and cost, whether paid or not
  const sales = r2(byKind.sale - byKind.cdisc), costs = r2(byKind.buy - byKind.sdisc + byKind.matShip + byKind.jobExp + byKind.wage + byKind.wkBonus - byKind.wkDed);
  return { rows, byKind, cashIn, cashOut, net: r2(cashIn - cashOut), sales, costs, result: r2(sales - costs) };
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

// ------------------------------------------------------------------ workers and quality

/** an operation's piece rate: its own, or its minutes × the minute cost */
export function opRate(f: FacState, m: Pick<FacModel, 'ops'> | undefined, op: string): number {
  const o = m?.ops.find((x) => x.n === op); if (!o) return 0;
  return num(o.rate) > 0 ? r2(num(o.rate)) : r2((num(o.sec) / 60) * facSettings(f).minCost);
}
/** pieces of an operation done on an order (by the tickets) */
export const opDone = (f: Pick<FacState, 'tks'>, jb: string, op: string) => f.tks.reduce((a, t) => a + (!t.arch && t.k === 'piece' && t.jb === jb && t.op === op ? t.q : 0), 0);
/** a worker's account: what was earned (piece work, days, bonuses) and what was paid, advanced or deducted. bal > 0: we owe them */
export function workerStatement(f: FacState, wk: string) {
  const rows: StatementRow[] = [];
  const byDay = new Map<string, { amt: number; q: number; days: number; t: string }>();
  for (const t of f.tks) if (t.wk === wk && !t.arch) { const x = byDay.get(t.date) ?? { amt: 0, q: 0, days: 0, t: t.t }; x.amt += t.amt; if (t.k === 'piece') x.q += t.q; else x.days += t.q; byDay.set(t.date, x); }
  for (const [date, x] of byDay) rows.push({ date, t: x.t, desc: [x.q ? `${x.q} قطعة` : '', x.days ? `${x.days} يوم` : ''].filter(Boolean).join(' · '), dr: r2(x.amt), cr: 0, bal: 0 });
  for (const p of f.wpays) if (p.wk === wk && !p.arch) rows.push({ date: p.date, t: p.t, desc: WK_PAY_AR[p.k] + (p.note ? ` · ${p.note}` : ''), dr: p.k === 'bonus' ? p.amt : 0, cr: p.k === 'bonus' ? 0 : p.amt, bal: 0, pay: p.id });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.t.localeCompare(b.t));
  let bal = 0; for (const r of rows) { bal = r2(bal + r.dr - r.cr); r.bal = bal; }
  return { rows, dr: r2(rows.reduce((a, r) => a + r.dr, 0)), cr: r2(rows.reduce((a, r) => a + r.cr, 0)), bal };
}
export interface WorkerStat { wk: FacWorker; pieces: number; min: number; days: number; amt: number; /** minutes earned ÷ the minutes of the days worked, % (null: no days) */ eff: number | null; rew: number; rej: number }
/** each worker between two days: pieces, minutes earned, days worked, pay earned, efficiency, the defects put on them */
export function workerStats(f: FacState, from: string, to: string): WorkerStat[] {
  const s = facSettings(f);
  return f.wks.filter((w) => !w.arch).map((wk) => {
    const ts = f.tks.filter((t) => t.wk === wk.id && !t.arch && t.date >= from && t.date <= to);
    const dayQ = new Map<string, number>(); for (const t of ts) dayQ.set(t.date, Math.max(dayQ.get(t.date) ?? 0, t.k === 'day' ? t.q : 1));
    const days = r2([...dayQ.values()].reduce((a, n) => a + n, 0)); const min = r2(ts.reduce((a, t) => a + t.min, 0));
    let rew = 0, rej = 0; for (const j of f.jobs) for (const q of j.qc ?? []) if (q.wk === wk.id && q.date >= from && q.date <= to) { rew += q.rew; rej += q.rej; }
    return { wk, pieces: ts.reduce((a, t) => a + (t.k === 'piece' ? t.q : 0), 0), min, days, amt: r2(ts.reduce((a, t) => a + t.amt, 0)), eff: days > 0 && s.hours > 0 && min > 0 ? Math.round((min / (days * s.hours * 60)) * 100) : null, rew, rej };
  });
}
/** rework not fixed yet on an order */
export const qcOpen = (j: Pick<FacJob, 'qc'>) => (j.qc ?? []).reduce((a, q) => a + q.rew - q.fixed, 0);
/** the quality checks between two days: totals, the defect rate, and by defect, order and worker */
export function qcStats(f: FacState, from: string, to: string) {
  let chk = 0, rew = 0, rej = 0; const byDefect: Record<string, number> = {}; const byJob = new Map<string, { job: FacJob; chk: number; bad: number }>(); const byWk = new Map<string, number>();
  for (const j of f.jobs) for (const q of j.qc ?? []) {
    if (q.date < from || q.date > to) continue;
    chk += q.chk; rew += q.rew; rej += q.rej;
    for (const [d, n] of Object.entries(q.defects)) byDefect[d] = (byDefect[d] ?? 0) + n;
    const x = byJob.get(j.id) ?? { job: j, chk: 0, bad: 0 }; x.chk += q.chk; x.bad += q.rew + q.rej; byJob.set(j.id, x);
    if (q.wk) byWk.set(q.wk, (byWk.get(q.wk) ?? 0) + q.rew + q.rej);
  }
  const pct = (bad: number, all: number) => (all > 0 ? Math.round((bad / all) * 1000) / 10 : 0);
  return {
    chk, rew, rej, rate: pct(rew + rej, chk),
    defects: Object.entries(byDefect).sort((a, b) => b[1] - a[1]),
    jobs: [...byJob.values()].map((x) => ({ ...x, rate: pct(x.bad, x.chk) })).sort((a, b) => b.rate - a.rate),
    workers: [...byWk.entries()].map(([wk, bad]) => ({ wk: f.wks.find((w) => w.id === wk), bad })).sort((a, b) => b.bad - a.bad),
    open: f.jobs.filter((j) => !j.arch && !j.cx && qcOpen(j) > 0),
  };
}

// ------------------------------------------------------------------ sales (CRM)

export const qtNo = (q: Pick<FacQuote, 'no'>) => `ع-${String(q.no).padStart(4, '0')}`;
export const qtValue = (q: Pick<FacQuote, 'lines'>) => r2(q.lines.reduce((a, l) => a + l.q * l.price, 0));
/** a quotation still waiting for the client's answer */
export const qtOpen = (q: FacQuote) => !q.arch && (q.st === 'draft' || q.st === 'sent');
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);

export interface AgeRow { date: string; due: string; desc: string; amt: number; /** not paid of it yet */ left: number; /** days past its due day (≤ 0: not due yet) */ late: number }
export const AGE_BUCKETS = ['لسه ما استحقش', '1–30 يوم', '31–60 يوم', '61–90 يوم', 'أكتر من 90 يوم'] as const;
/**
 * What a client owes, by how late it is: each delivery (and the opening balance) is due its date + the client's payment days;
 * the payments and discounts pay the oldest first. buckets: not due yet, 1–30, 31–60, 61–90, over 90 days late.
 */
export function aging(f: FacState, cl: string, today: string) {
  const terms = Math.max(0, num(f.clients.find((x) => x.id === cl)?.terms));
  const rows: AgeRow[] = [];
  for (const r of statement(f, cl).rows) if (r.dr > 0) { const due = addDay(r.date, terms); rows.push({ date: r.date, due, desc: r.desc, amt: r.dr, left: r.dr, late: daysBetween(due, today) }); }
  let paid = f.pays.filter((p) => p.cl === cl && !p.arch && p.k !== 'open').reduce((a, p) => a + p.amt, 0);
  for (const r of rows) { const x = Math.min(r.left, paid); r.left = r2(r.left - x); paid = r2(paid - x); }
  const buckets = [0, 0, 0, 0, 0];
  for (const r of rows) if (r.left > 0) buckets[r.late <= 0 ? 0 : r.late <= 30 ? 1 : r.late <= 60 ? 2 : r.late <= 90 ? 3 : 4] += r.left;
  const owing = rows.filter((r) => r.left > 0);
  return { rows: owing, buckets: buckets.map(r2), overdue: r2(buckets.slice(1).reduce((a, n) => a + n, 0)), oldest: owing.reduce((a, r) => Math.max(a, r.late), 0), terms };
}
/** the client's credit: what it owes + the orders not delivered yet, against its limit (0 = no limit) */
export function credit(f: FacState, cl: string, more = 0) {
  const s = statement(f, cl); const limit = Math.max(0, num(f.clients.find((x) => x.id === cl)?.limit));
  const used = r2(Math.max(0, s.bal) + s.openValue + more);
  return { limit, used, room: limit ? r2(limit - used) : Infinity, over: limit > 0 && used > limit };
}
/** follow-ups due by today, the oldest first */
export const dueActs = (f: FacState, today: string) => f.acts.filter((a) => !a.done && a.next && a.next <= today).sort((a, b) => a.next.localeCompare(b.next));
/** quotations and samples waiting for the client, and what came of the quotations (won ÷ answered) */
export function salesFunnel(f: FacState) {
  const qs = f.qts.filter((q) => !q.arch);
  const won = qs.filter((q) => q.st === 'won'), lost = qs.filter((q) => q.st === 'lost');
  return {
    open: qs.filter(qtOpen), won, lost, rate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
    samples: f.jobs.filter((j) => j.kind === 'sample' && !j.arch && !j.cx && !j.appr && j.dlv.length > 0),
  };
}
const qtyN = (n: number) => String(Math.round(n * 100) / 100);

export type FacCmd =
  | { k: 'client'; row: Partial<FacClient> }
  | { k: 'clientArch'; id: string }
  | { k: 'model'; row: Partial<FacModel> }
  | { k: 'modelArch'; id: string }
  | { k: 'mat'; row: Partial<FacMat>; open?: number }
  | { k: 'matArch'; id: string }
  | { k: 'move'; mt: string; kind: 'rcv' | 'ret' | 'adj'; q: number; jb?: string; note?: string; date?: string; cost?: number; lot?: string; freight?: number }
  | { k: 'issue'; jb: string; q: Record<string, number>; /** the lot each material is issued from */ lots?: Record<string, string> }
  /** materials from a sheet: new by name, or the existing one of that name updated */
  | { k: 'matImport'; rows: { name: string; kind?: string; unit: string; cost?: number; min?: number; lead?: number; open?: number }[] }
  /** models from a sheet (name, code, sizes, colours, price): new, or the one with that code updated */
  | { k: 'modelImport'; rows: { code: string; name: string; sizes: string[]; colors: string[]; price?: number }[] }
  | { k: 'job'; row: Pick<FacJob, 'cl' | 'md' | 'kind' | 'due' | 'grid'> & { price?: number; note?: string; mfg?: string; from?: string } }
  /** what a step turned out on a day, colour × size (a negative cell corrects an earlier entry) */
  | { k: 'output'; id: string; s: ProdStep; grid: Record<string, number>; date?: string; note?: string }
  | { k: 'jobEdit'; id: string; due?: string; price?: number; note?: string; grid?: Record<string, number> }
  | { k: 'stage'; id: string; st: FacStage }
  | { k: 'prod'; id: string; f: 'cut' | 'sewn' | 'fin'; q: number }
  | { k: 'deliver'; id: string; grid: Record<string, number>; date?: string; note?: string; /** transport paid for this delivery */ freight?: number }
  /** an expense on an order (transport, and the like) */
  | { k: 'jobExp'; id: string; amt: number; kind: JobExpKind; date?: string; note?: string }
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
  | { k: 'poRecv'; id: string; q: Record<string, number>; date?: string; note?: string; lots?: Record<string, string>; /** transport paid for this delivery, spread over what came by its value */ freight?: number }
  | { k: 'spay'; sup: string; amt: number; kind: PayKind; date?: string; note?: string }
  /** a new quotation, or a draft / sent one changed */
  | { k: 'quote'; row: { id?: string; cl: string; valid?: string; note?: string; lines: { md: string; q: number; price: number; note?: string }[] } }
  | { k: 'quoteState'; id: string; st: 'sent' | 'lost'; why?: string }
  /** the client took it: a work order for each line given its colours × sizes */
  | { k: 'quoteWin'; id: string; due?: string; grids: Record<number, Record<string, number>> }
  /** what the client said of a sample */
  | { k: 'sample'; id: string; ok: boolean; note?: string }
  | { k: 'act'; row: { cl: string; k: ActKind; note: string; date?: string; next?: string } }
  | { k: 'actDone'; id: string }
  | { k: 'worker'; row: Partial<FacWorker> }
  | { k: 'wkArch'; id: string }
  /** pieces of an operation a worker did on an order (a negative number corrects) */
  | { k: 'work'; wk: string; jb: string; op: string; q: number; date?: string; note?: string }
  /** a day (or half) a worker paid by the day was present */
  | { k: 'attend'; wk: string; days: number; date?: string; note?: string }
  | { k: 'tkArch'; id: string }
  | { k: 'wpay'; wk: string; amt: number; kind: WkPayKind; date?: string; note?: string }
  | { k: 'qc'; id: string; chk: number; rew: number; rej: number; defects?: Record<string, number>; wk?: string; date?: string; note?: string }
  | { k: 'qcFix'; id: string; qc: string; q: number };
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
  const move = (mt: string, q: number, k: MoveKind, o: { jb?: string; note?: string; date?: string; cost?: number; lot?: string } = {}) => {
    const v: FacMove = { id: c.uid('v'), date: o.date && isDay(o.date) ? o.date : c.today, mt, q: r2(q), k, jb: o.jb ?? '', note: text(o.note, 200), by: c.actor, t: c.now };
    if (o.cost != null && o.cost > 0) v.cost = r2(o.cost);
    const lot = text(o.lot, 40); if (lot) v.lot = lot;
    f.moves.push(v); return v;
  };
  const mkJob = (r: Extract<FacCmd, { k: 'job' }>['row'], qt?: string): FacResult => {
    const cl = f.clients.find((x) => x.id === r.cl && !x.arch) ?? fail('اختار العميل.');
    const m = f.models.find((x) => x.id === r.md && !x.arch) ?? fail('اختار الموديل.');
    const grid = cleanGrid(r.grid); if (!Object.keys(grid).length) fail('اكتب الكميات.');
    if (r.due && !isDay(r.due)) fail('تاريخ التسليم غلط.');
    const no = Math.max(0, ...f.jobs.map((x) => x.no)) + 1;
    for (const k of Object.keys(grid)) { const [cc, zz] = splitCell(k); if (!m.colors.includes(cc) || !m.sizes.includes(zz)) fail(`${cellAr(k)} مش في ألوان ومقاسات الموديل.`); }
    const j: FacJob = { id: c.uid('j'), no, cl: cl.id, md: m.id, kind: r.kind === 'sample' ? 'sample' : 'order', date: c.today, due: r.due ?? '', price: r2(Math.max(0, num(r.price ?? m.price))), grid, st: m.pat ? 'pattern' : 'new', cut: 0, sewn: 0, fin: 0, dlv: [], log: [], note: text(r.note), cx: null, arch: false, prod: [] };
    if (r.mfg) { if (!/^MFG-\d{4}-\d{2}-\d{2}$/.test(r.mfg)) fail('أوردر التصنيع غلط.'); if (!cl.own) fail('أوردر المخزن بيتعمل على عميل المخزن.'); j.mfg = r.mfg; }
    if (qt) j.qt = qt;
    if (r.from) {
      const sm = f.jobs.find((x) => x.id === r.from) ?? fail('العينة دي مش موجودة.');
      if (sm.kind !== 'sample' || sm.cl !== cl.id || sm.md !== m.id) fail('العينة لازم تبقى لنفس العميل ونفس الموديل.');
      if (sm.appr && !sm.appr.ok) fail('العميل رفض العينة دي.');
      j.from = sm.id; log(sm, `اتفتح منها أمر إنتاج ${jobNo(j)}`);
    }
    log(j, `اتفتح الأمر: ${jobQty(j)} قطعة${j.due ? `، التسليم ${j.due}` : ''}${j.mfg ? ` (من ${j.mfg})` : ''}${j.from ? ` (من العينة ${jobNo(f.jobs.find((x) => x.id === j.from)!)})` : ''}`);
    f.jobs.push(j); return { state: f, id: j.id };
  };
  switch (cmd.k) {
    case 'client': {
      const name = text(cmd.row.name, 80); if (!name) fail('اكتب اسم العميل.');
      if (f.clients.some((x) => !x.arch && x.id !== cmd.row.id && x.name === name)) fail('فيه عميل بنفس الاسم.');
      const x = cmd.row.id ? f.clients.find((y) => y.id === cmd.row.id) ?? fail('العميل ده مش موجود.') : null;
      const terms = Math.round(num(cmd.row.terms ?? x?.terms)); const limit = r2(num(cmd.row.limit ?? x?.limit));
      if (terms < 0 || terms > 365) fail('أيام السداد من 0 لـ 365.'); if (limit < 0) fail('حد الائتمان غلط.');
      const row: FacClient = { id: x?.id ?? c.uid('c'), name, phone: text(cmd.row.phone, 40), note: text(cmd.row.note), own: !!cmd.row.own, arch: x?.arch ?? false, terms, limit };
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
      if (x) { const d = modelDiff(f, x, row); row.log = [...(x.log ?? []), ...(d ? [{ t: c.now, by: c.actor, m: d }] : [])].slice(-100); Object.assign(x, row); }
      else { row.log = [{ t: c.now, by: c.actor, m: `اتعمل الموديل: ${bom.length} خامة، ${ops.length} عملية` }]; f.models.push(row); }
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
      const lead = Math.round(num(r.lead ?? x?.lead)); if (lead < 0 || lead > 365) fail('مهلة التوريد من 0 لـ 365 يوم.'); if (lead) row.lead = lead;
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
        if (cmd.lot) { const got2 = jobLots(f, j.id).rows.find((x) => x.mt === t.id)?.lots.find((x) => x.lot === cmd.lot)?.q ?? 0; if (q > got2 + 1e-9) fail(`المرتجع أكبر من اللي اتصرف للأمر من الدفعة ${cmd.lot} (${got2}).`); }
        return { state: f, id: move(t.id, q, 'ret', { jb: j.id, note: cmd.note, date: cmd.date, lot: cmd.lot }).id };
      }
      // a receipt at a new price makes it the material's price (as it arrived: with the freight on each unit)
      const fr = r2(num(cmd.freight)); if (fr < 0) fail('مصاريف النقل غلط.');
      const price = num(cmd.cost) > 0 ? r2(num(cmd.cost)) : fr > 0 ? t.cost : 0;
      if (num(cmd.cost) > 0 || fr > 0) t.cost = r2(price + fr / q);
      const mv = move(t.id, q, 'rcv', { note: cmd.note, date: cmd.date, cost: price, lot: cmd.lot }); if (fr > 0) mv.fr = fr;
      return { state: f, id: mv.id };
    }
    case 'issue': {
      const j = openJob(cmd.jb); const out: string[] = [];
      const items = Object.entries(cmd.q).map(([mt, v]) => [mt, r2(num(v))] as const).filter(([, q]) => q > 0);
      if (!items.length) fail('اكتب كمية لخامة واحدة على الأقل.');
      for (const [mt, q] of items) {
        const t = f.mats.find((x) => x.id === mt) ?? fail('في خامة مش موجودة.');
        if (q > matBalance(f, mt) + 1e-9) fail(`رصيد ${t.name} مش مكفّي (${matBalance(f, mt)} ${t.unit}).`);
        const lot = text(cmd.lots?.[mt], 40);
        if (lot) { const lb = lotBalances(f, mt).find((x) => x.lot === lot)?.q ?? 0; if (q > lb + 1e-9) fail(`${t.name}: الدفعة ${lot} فيها ${lb} ${t.unit} بس.`); }
        move(mt, -q, 'iss', { jb: j.id, note: `صرف لـ ${jobNo(j)}`, lot }); out.push(`${t.name} ${q}${lot ? ` (دفعة ${lot})` : ''}`);
      }
      log(j, `صرف خامات: ${out.join('، ')}`);
      return { state: f };
    }
    case 'matImport': {
      if (!cmd.rows?.length) fail('الشيت فاضي.'); if (cmd.rows.length > 2000) fail('الشيت كبير قوي (2000 سطر بالكتير).');
      let made = 0, changed = 0; const ids: string[] = [];
      cmd.rows.forEach((r, i) => {
        const name = text(r.name, 80), unit = text(r.unit, 20); if (!name) return; if (!unit) fail(`سطر ${i + 2}: الوحدة فاضية (${name}).`);
        const kind = (Object.entries(MAT_KIND_AR).find(([k, v]) => r.kind === k || r.kind === v)?.[0] ?? 'fabric') as MatKind;
        const cost = r2(num(r.cost)), min = r2(num(r.min)), lead = Math.round(num(r.lead));
        if (cost < 0 || min < 0 || lead < 0 || lead > 365) fail(`سطر ${i + 2}: أرقام غلط (${name}).`);
        const x = f.mats.find((t) => !t.arch && t.name === name);
        if (x) { Object.assign(x, { kind, unit, ...(r.cost != null ? { cost } : {}), ...(r.min != null ? { min } : {}) }); if (r.lead != null) x.lead = lead; changed++; ids.push(x.id); return; }
        const t: FacMat = { id: c.uid('x'), name, kind, unit, cost, min, sup: '', note: '', arch: false, ...(lead ? { lead } : {}) };
        f.mats.push(t); made++; ids.push(t.id);
        if (num(r.open) > 0) move(t.id, num(r.open), 'adj', { note: 'رصيد افتتاحي (من شيت)' });
      });
      if (!ids.length) fail('مفيش أسطر فيها اسم خامة.');
      return { state: f, id: `${made}/${changed}` };
    }
    case 'modelImport': {
      if (!cmd.rows?.length) fail('الشيت فاضي.'); if (cmd.rows.length > 1000) fail('الشيت كبير قوي (1000 سطر بالكتير).');
      let made = 0, changed = 0;
      cmd.rows.forEach((r, i) => {
        const name = text(r.name, 80), code = text(r.code, 30); if (!name) return;
        const sizes = [...new Set((r.sizes ?? []).map((x) => text(x, 20)).filter(Boolean))], colors = [...new Set((r.colors ?? []).map((x) => text(x, 40)).filter(Boolean))];
        if (!sizes.length || !colors.length) fail(`سطر ${i + 2}: المقاسات والألوان فاضية (${name}).`);
        const x = code ? f.models.find((m) => !m.arch && m.code.toLowerCase() === code.toLowerCase()) : f.models.find((m) => !m.arch && m.name === name);
        const price = r2(num(r.price));
        if (x) {
          const nx: FacModel = { ...x, name, code: code || x.code, sizes: [...new Set([...x.sizes, ...sizes])], colors: [...new Set([...x.colors, ...colors])], price: r.price != null ? price : x.price };
          const d = modelDiff(f, x, nx); if (d) { nx.log = [...(x.log ?? []), { t: c.now, by: c.actor, m: `من شيت: ${d}` }]; Object.assign(x, nx); changed++; }
          return;
        }
        f.models.push({ id: c.uid('m'), code, name, cl: '', wh: '', sizes, colors, bom: [], ops: [], pat: false, mk: false, mkNote: '', price, note: '', arch: false, log: [{ t: c.now, by: c.actor, m: 'اتعمل الموديل من شيت' }] }); made++;
      });
      return { state: f, id: `${made}/${changed}` };
    }
    case 'job': return mkJob(cmd.row);
    case 'quote': {
      const r = cmd.row; const cl = f.clients.find((x) => x.id === r.cl && !x.arch) ?? fail('اختار العميل.');
      if (r.valid && !isDay(r.valid)) fail('تاريخ صلاحية العرض غلط.');
      const lines: FacQtLine[] = (r.lines ?? []).filter((l) => l.md).map((l) => {
        const m = f.models.find((x) => x.id === l.md && !x.arch) ?? fail('موديل مش موجود.'); const q = Math.round(num(l.q)); const price = r2(num(l.price));
        if (!(q > 0)) fail(`اكتب كمية ${m.name}.`); if (price < 0) fail('السعر غلط.');
        return { md: m.id, q, price, note: text(l.note, 200) };
      });
      if (!lines.length) fail('العرض لازم يبقى فيه موديل واحد على الأقل.');
      const desc = `${lines.length} موديل، ${lines.reduce((a, l) => a + l.q, 0)} قطعة، ${qtValue({ lines })} ج`;
      if (r.id) {
        const q = f.qts.find((x) => x.id === r.id) ?? fail('العرض ده مش موجود.'); if (!qtOpen(q)) fail(`${qtNo(q)} مينفعش يتعدّل.`);
        Object.assign(q, { cl: cl.id, valid: r.valid ?? q.valid, note: text(r.note), lines }); q.log.push({ t: c.now, by: c.actor, m: `اتعدّل العرض: ${desc}` });
        return { state: f, id: q.id };
      }
      const q: FacQuote = { id: c.uid('q'), no: Math.max(0, ...f.qts.map((x) => x.no)) + 1, cl: cl.id, date: c.today, valid: r.valid ?? '', lines, st: 'draft', why: '', note: text(r.note), log: [{ t: c.now, by: c.actor, m: `اتعمل عرض السعر: ${desc}` }], jobs: [], arch: false };
      f.qts.push(q); return { state: f, id: q.id };
    }
    case 'quoteState': {
      const q = f.qts.find((x) => x.id === cmd.id) ?? fail('العرض ده مش موجود.'); if (!qtOpen(q)) fail(`${qtNo(q)} اتقفل.`);
      if (cmd.st === 'sent') { if (q.st !== 'draft') fail('العرض اتبعت قبل كده.'); q.st = 'sent'; q.log.push({ t: c.now, by: c.actor, m: 'اتبعت للعميل' }); }
      else if (cmd.st === 'lost') { q.st = 'lost'; q.why = text(cmd.why, 200); q.log.push({ t: c.now, by: c.actor, m: `العميل رفض${q.why ? `: ${q.why}` : ''}` }); }
      else fail('حالة غلط.');
      return { state: f };
    }
    case 'quoteWin': {
      const q = f.qts.find((x) => x.id === cmd.id) ?? fail('العرض ده مش موجود.'); if (!qtOpen(q)) fail(`${qtNo(q)} اتقفل.`);
      const ids: string[] = [];
      q.lines.forEach((l, i) => {
        const g = cmd.grids?.[i]; if (!g || !Object.values(g).some((n) => num(n) > 0)) return;
        ids.push(mkJob({ cl: q.cl, md: l.md, kind: 'order', due: cmd.due ?? '', grid: g, price: l.price, note: [`من عرض السعر ${qtNo(q)}`, l.note].filter(Boolean).join(' · ') }, q.id).id!);
      });
      if (!ids.length) fail('اكتب كميات لون × مقاس لموديل واحد على الأقل.');
      q.st = 'won'; q.jobs = ids; q.log.push({ t: c.now, by: c.actor, m: `العميل وافق: اتفتح ${ids.length} أمر شغل (${ids.map((id) => jobNo(f.jobs.find((j) => j.id === id)!)).join('، ')})` });
      return { state: f, id: ids[0] };
    }
    case 'sample': {
      const j = job(cmd.id); if (j.kind !== 'sample') fail('ده مش أمر عينة.'); if (j.cx || j.arch) fail(`${jobNo(j)} مقفول.`);
      j.appr = { ok: !!cmd.ok, date: c.today, by: c.actor, note: text(cmd.note, 200) };
      log(j, `${cmd.ok ? 'العميل وافق على العينة' : 'العميل رفض العينة'}${j.appr.note ? `: ${j.appr.note}` : ''}`);
      return { state: f };
    }
    case 'act': {
      const r = cmd.row; const cl = f.clients.find((x) => x.id === r.cl) ?? fail('العميل ده مش موجود.');
      if (!(r.k in ACT_KIND_AR)) fail('نوع غلط.'); const note = text(r.note); if (!note) fail('اكتب حصل إيه.');
      const date = r.date && isDay(r.date) ? r.date : c.today; if (date > c.today) fail('التاريخ في المستقبل.');
      if (r.next && (!isDay(r.next) || r.next < date)) fail('يوم المتابعة غلط.');
      // a new follow-up with a client answers the ones that were due for them
      for (const a of f.acts) if (a.cl === cl.id && !a.done && a.next && a.next <= date) a.done = true;
      const a: FacAct = { id: c.uid('a'), cl: cl.id, date, k: r.k, note, next: r.next ?? '', done: false, by: c.actor, t: c.now };
      f.acts.push(a); return { state: f, id: a.id };
    }
    case 'actDone': {
      const a = f.acts.find((x) => x.id === cmd.id) ?? fail('المتابعة دي مش موجودة.'); a.done = true; return { state: f };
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
      const fr = r2(num(cmd.freight)); if (fr < 0) fail('مصاريف النقل غلط.');
      if (fr > 0) { (j.exp ??= []).push({ id: c.uid('e'), date: d.date, k: 'ship', amt: fr, note: `نقل التسليم (${q} قطعة)`, by: c.actor, t: c.now }); log(j, `نقل التسليم: ${fr} ج`); }
      if (dlvQty(j) >= jobQty(j)) { j.st = 'done'; log(j, 'اتسلّم الأمر بالكامل'); }
      else if (stageIdx(j.st) < stageIdx('ready') && j.fin >= jobQty(j)) j.st = 'ready';
      return { state: f, id: d.id };
    }
    case 'jobExp': {
      const j = job(cmd.id); if (j.arch) fail(`${jobNo(j)} مقفول.`);
      const amt = r2(num(cmd.amt)); if (!(amt > 0)) fail('اكتب المبلغ.'); if (!(cmd.kind in JOB_EXP_AR)) fail('نوع غلط.');
      const date = cmd.date && isDay(cmd.date) ? cmd.date : c.today; if (date > c.today) fail('التاريخ في المستقبل.');
      const x: FacJobExp = { id: c.uid('e'), date, k: cmd.kind, amt, note: text(cmd.note, 200), by: c.actor, t: c.now };
      (j.exp ??= []).push(x); log(j, `${JOB_EXP_AR[x.k]}: ${amt} ج${x.note ? ` · ${x.note}` : ''}`);
      return { state: f, id: x.id };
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
      const lead = Math.round(num(cmd.row.lead ?? x?.lead)); if (lead < 0 || lead > 365) fail('مهلة التوريد من 0 لـ 365 يوم.');
      const row: FacSupplier = { id: x?.id ?? c.uid('s'), name, phone: text(cmd.row.phone, 40), note: text(cmd.row.note), arch: x?.arch ?? false, ...(lead ? { lead } : {}) };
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
      if (cmd.st === 'sent') { if (p.st !== 'draft') fail('أمر الشراء مش مسودة.'); p.st = 'sent'; p.sent = c.today; p.log.push({ t: c.now, by: c.actor, m: 'اتبعت للمورد' }); }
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
      const fr = r2(num(cmd.freight)); if (fr < 0) fail('مصاريف النقل غلط.');
      // the freight spread over what came, by its value (by quantity when nothing has a price)
      const val = (mt: string, q: number) => q * (p.lines.find((x) => x.mt === mt)?.price ?? 0);
      const tv = items.reduce((a, [mt, q]) => a + val(mt, q), 0), tq = items.reduce((a, [, q]) => a + q, 0);
      let left = fr;
      const share = items.map(([mt, q], i) => { const x = i === items.length - 1 ? r2(left) : r2(fr * (tv > 0 ? val(mt, q) / tv : q / tq)); left = r2(left - x); return x; });
      for (const [i, [mt, q]] of items.entries()) {
        const l = p.lines.find((x) => x.mt === mt) ?? fail('الخامة دي مش في أمر الشراء.'); const t = f.mats.find((x) => x.id === mt)!;
        if (l.got + q > l.q * 1.5) fail(`${t.name}: اللي وصل (${r2(l.got + q)}) أكتر من المطلوب (${l.q}) بكتير.`);
        l.got = r2(l.got + q); if (l.price > 0 || share[i] > 0) t.cost = r2((l.price || t.cost) + share[i] / q);
        const lot = text(cmd.lots?.[mt], 40);
        const v = move(mt, q, 'rcv', { date, cost: l.price, lot, note: `استلام ${poNo(p)}${cmd.note ? ` · ${text(cmd.note, 150)}` : ''}` }); v.po = p.id; if (share[i] > 0) v.fr = share[i];
        out.push(`${t.name} ${q}${lot ? ` (دفعة ${lot})` : ''}`);
      }
      p.st = p.lines.every((l) => l.got >= l.q - 1e-9) ? 'done' : 'part';
      p.log.push({ t: c.now, by: c.actor, m: `استلام${date !== c.today ? ` (${date})` : ''}: ${out.join('، ')}${fr > 0 ? ` · نقل ${fr} ج` : ''}` });
      return { state: f };
    }
    case 'spay': {
      const sup = f.sups.find((x) => x.id === cmd.sup) ?? fail('المورد ده مش موجود.'); const amt = r2(num(cmd.amt));
      if (!(amt > 0)) fail('اكتب المبلغ.'); if (!(cmd.kind in SUP_PAY_AR)) fail('نوع غلط.');
      const x: FacSupPay = { id: c.uid('sp'), sup: sup.id, date: cmd.date && isDay(cmd.date) ? cmd.date : c.today, amt, k: cmd.kind, note: text(cmd.note, 200), by: c.actor, t: c.now, arch: false };
      f.spays.push(x); return { state: f, id: x.id };
    }
    case 'worker': {
      const r = cmd.row; const name = text(r.name, 80); if (!name) fail('اكتب اسم العامل.');
      if (f.wks.some((x) => !x.arch && x.id !== r.id && x.name === name)) fail('فيه عامل بنفس الاسم.');
      const x = r.id ? f.wks.find((y) => y.id === r.id) ?? fail('العامل ده مش موجود.') : null;
      const sec = (r.sec ?? x?.sec ?? 'sew') as WkSec; if (!(sec in WK_SEC_AR)) fail('القسم غلط.');
      const pay = (r.pay ?? x?.pay ?? 'piece') as WkPayBy; if (!(pay in WK_PAYBY_AR)) fail('طريقة القبض غلط.');
      const day = r2(num(r.day ?? x?.day)); if (day < 0) fail('اليومية غلط.'); if (pay === 'day' && !(day > 0)) fail('اكتب اليومية.');
      const row: FacWorker = { id: x?.id ?? c.uid('w'), name, phone: text(r.phone, 40), sec, pay, day, note: text(r.note), arch: x?.arch ?? false };
      if (x) Object.assign(x, row); else f.wks.push(row);
      return { state: f, id: row.id };
    }
    case 'wkArch': {
      const x = f.wks.find((y) => y.id === cmd.id) ?? fail('العامل ده مش موجود.'); x.arch = true; return { state: f };
    }
    case 'work': {
      const w = f.wks.find((x) => x.id === cmd.wk && !x.arch) ?? fail('اختار العامل.');
      const j = job(cmd.jb); if (j.cx || j.arch) fail(`${jobNo(j)} مقفول.`);
      const m = f.models.find((x) => x.id === j.md); const o = m?.ops.find((x) => x.n === cmd.op) ?? fail('اختار العملية من عمليات الموديل.');
      const q = Math.round(num(cmd.q)); if (!q) fail('اكتب عدد القطع.');
      const date = cmd.date && isDay(cmd.date) ? cmd.date : c.today; if (date > c.today) fail('التاريخ في المستقبل.');
      const done = opDone(f, j.id, o.n) + q;
      if (done < 0) fail('العدد هيبقى بالسالب.'); if (done > jobQty(j)) fail(`${o.n}: ${done} أكتر من كمية الأمر (${jobQty(j)}).`);
      const rate = opRate(f, m, o.n);
      const t: FacTicket = { id: c.uid('t'), date, wk: w.id, k: 'piece', jb: j.id, op: o.n, q, rate, amt: r2(q * rate), min: r2((q * num(o.sec)) / 60), note: text(cmd.note, 200), by: c.actor, t: c.now, arch: false };
      f.tks.push(t); return { state: f, id: t.id };
    }
    case 'attend': {
      const w = f.wks.find((x) => x.id === cmd.wk && !x.arch) ?? fail('اختار العامل.'); if (!(w.day > 0)) fail('العامل ده مالوش يومية.');
      const q = num(cmd.days); if (q !== 0.5 && q !== 1) fail('يوم أو نص يوم.');
      const date = cmd.date && isDay(cmd.date) ? cmd.date : c.today; if (date > c.today) fail('التاريخ في المستقبل.');
      const had = f.tks.filter((t) => t.wk === w.id && t.k === 'day' && t.date === date && !t.arch).reduce((a, t) => a + t.q, 0);
      if (had + q > 1) fail(`${w.name} متسجل له حضور يوم ${date}.`);
      const t: FacTicket = { id: c.uid('t'), date, wk: w.id, k: 'day', jb: '', op: '', q, rate: w.day, amt: r2(q * w.day), min: 0, note: text(cmd.note, 200), by: c.actor, t: c.now, arch: false };
      f.tks.push(t); return { state: f, id: t.id };
    }
    case 'tkArch': {
      const t = f.tks.find((x) => x.id === cmd.id) ?? fail('التذكرة دي مش موجودة.'); t.arch = true; return { state: f };
    }
    case 'wpay': {
      const w = f.wks.find((x) => x.id === cmd.wk) ?? fail('العامل ده مش موجود.'); const amt = r2(num(cmd.amt));
      if (!(amt > 0)) fail('اكتب المبلغ.'); if (!(cmd.kind in WK_PAY_AR)) fail('نوع غلط.');
      const p: FacWkPay = { id: c.uid('wp'), wk: w.id, date: cmd.date && isDay(cmd.date) ? cmd.date : c.today, amt, k: cmd.kind, note: text(cmd.note, 200), by: c.actor, t: c.now, arch: false };
      f.wpays.push(p); return { state: f, id: p.id };
    }
    case 'qc': {
      const j = job(cmd.id); if (j.cx || j.arch) fail(`${jobNo(j)} مقفول.`);
      const chk = Math.round(num(cmd.chk)), rew = Math.round(num(cmd.rew)), rej = Math.round(num(cmd.rej));
      if (!(chk > 0)) fail('اكتب عدد القطع اللي اتفحصت.'); if (rew < 0 || rej < 0) fail('الأعداد غلط.'); if (rew + rej > chk) fail('التصليح والتالف أكتر من اللي اتفحص.');
      const defects: Record<string, number> = {};
      for (const [d, v] of Object.entries(cmd.defects ?? {})) { const n = Math.round(num(v)); if (n > 0) defects[text(d, 60)] = n; }
      if (Object.values(defects).reduce((a, n) => a + n, 0) > rew + rej) fail('العيوب أكتر من القطع اللي فيها مشكلة.');
      if (cmd.wk && !f.wks.some((w) => w.id === cmd.wk)) fail('العامل ده مش موجود.');
      const date = cmd.date && isDay(cmd.date) ? cmd.date : c.today; if (date > c.today) fail('التاريخ في المستقبل.');
      const q: FacQc = { id: c.uid('k'), date, chk, rew, rej, defects, wk: cmd.wk ?? '', note: text(cmd.note, 200), by: c.actor, t: c.now, fixed: 0 };
      (j.qc ??= []).push(q);
      log(j, `فحص جودة: ${chk} قطعة، ${rew} تصليح، ${rej} تالف${Object.keys(defects).length ? ` (${Object.entries(defects).map(([d, n]) => `${d} ${n}`).join('، ')})` : ''}`);
      return { state: f, id: q.id };
    }
    case 'qcFix': {
      const j = job(cmd.id); const q = (j.qc ?? []).find((x) => x.id === cmd.qc) ?? fail('الفحص ده مش موجود.');
      const n = Math.round(num(cmd.q)); if (!(n > 0)) fail('اكتب العدد.'); if (q.fixed + n > q.rew) fail(`الباقي تصليحه ${q.rew - q.fixed} بس.`);
      q.fixed += n; log(j, `اتصلّح ${n} قطعة من فحص ${q.date}`); return { state: f };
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
