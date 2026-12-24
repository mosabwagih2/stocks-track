import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, FileSpreadsheet, RotateCcw } from 'lucide-react';
import { useDerived, type Derived } from '@/femini/hooks/data';
import { usePlanner } from '@/femini/hooks/planner';
import { compareOf, plan, projection, shifts, type Base, type PlanRow, type PlanState, type SaleChannel, type Settings, type Shift } from '@/femini/domain/planner';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Field, Kpi, Pill, Sheet, Tabs, TableWrap, th, td } from '@/femini/components/ui';
import { C, TrendArea } from '@/femini/components/charts';
import { ErrorBox } from '@/femini/components/shared';
import { Spinner } from '@/femini/components/Spinner';
import { Thumb } from '@/femini/components/Thumb';
import { seesMoney } from '@/femini/access';
import { cn, fmt } from '@/femini/cn';
import { skuLabel } from '@/femini/domain/orders';
import { addDays, dmy } from '@/femini/domain/dates';
import { exportExcel } from '@/femini/insights-tools';

type Tab = 'order' | 'chase' | 'over' | 'shift' | 'compare' | 'trust';
const STATE: Record<PlanState, [string, 'crit' | 'warn' | 'good' | 'info' | 'neutral']> = { late: ['هيخلص قبل التوريد', 'crit'], order: ['اطلبه النهارده', 'warn'], ok: ['كفاية', 'good'], over: ['زيادة', 'info'], idle: ['مفيش طلب عليه', 'neutral'], check: ['اجرده الأول', 'crit'] };
const CHANNEL: Record<SaleChannel, string> = { vendoor: 'فيندور', amazon: 'أمازون', noon: 'نون', store: 'المحل' };
const pc = (n: number) => `${Math.round(n * 100)}%`;
const one = (n: number) => (n >= 10 ? fmt(n) : String(Math.round(n * 10) / 10));
/** a count with its noun as Arabic says it: 1 يوم، يومين، 3 أيام، 11 يوم */
const count = (n: number, single: string, two: string, few: string) => (n === 2 ? two : `${fmt(n)} ${n >= 3 && n <= 10 ? few : single}`);
const daysAr = (n: number) => count(n, 'يوم', 'يومين', 'أيام'); const itemsAr = (n: number) => count(n, 'صنف', 'صنفين', 'أصناف'); const piecesAr = (n: number) => count(n, 'قطعة', 'قطعتين', 'قطع');
const runsOut = (r: PlanRow, today: string) => (r.ready - r.open <= 0 ? 'خلص' : r.out === null ? 'بعد أكتر من 60 يوم' : r.out === 0 ? 'النهارده' : dmy(addDays(today, r.out)));
const lasts = (r: PlanRow) => (r.rate <= 0 ? 'مفيش طلب' : r.ready / r.rate > 365 ? 'أكتر من سنة' : daysAr(Math.floor(r.ready / r.rate)));
/** a number inside Arabic text or a table cell: its unit stays after it, and the cell stays a cell (`num` is inline-block) */
const N = ({ v, unit, className }: { v: string | number; unit?: string; className?: string }) => <span className={cn('whitespace-nowrap', className)}><span className="num">{typeof v === 'number' ? fmt(v) : v}</span>{unit && ` ${unit}`}</span>;

/** the lead and target days are facts about the factory: remembered on this device; the what-if numbers never are */
const KEY = 'femini.planner';
const saved = (): Partial<Settings> & { skipOrders?: boolean } => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };
const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || 0)));

/** One item: its days ahead without a new order, and the sum behind the amount, line by line. */
function ItemSheet({ d, b, s, r, skipped, onClose }: { d: Derived; b: Base; s: Settings; r: PlanRow; /** open production orders are left out */ skipped: boolean; onClose: () => void }) {
  const rows = useMemo(() => projection(b, r.sku, s, Math.min(45, Math.max(14, (r.out ?? 45) + 7))), [b, r.sku, r.out, s]); const days = s.lead + s.target;
  const line = (k: string, v: ReactNode, strong = false) => <div className={cn('flex items-center justify-between gap-3 border-b border-grid py-2 text-sm last:border-0', strong && 'font-semibold')}><span className={strong ? '' : 'text-muted'}>{k}</span><b>{v}</b></div>;
  return (
    <Sheet title={<span className="flex items-center gap-2"><Thumb model={d.modelMap.get(r.model)} /> {skuLabel(d.skuMap, r.sku)}</span>} onClose={onClose} wide>
      <div className="flex flex-wrap items-center gap-2"><Pill tone={STATE[r.state][1]}>{STATE[r.state][0]}</Pill>{r.rate > 0 && r.state !== 'check' && <span className="text-sm text-muted">هيخلص يوم: <b className="text-ink">{runsOut(r, b.today)}</b></span>}{r.missing > 0 && <span className="text-sm text-muted">هينقص قبل التوريد: <b className="text-crit">{piecesAr(r.missing)}</b></span>}</div>
      {r.state === 'check' && <Alert tone="crit">الرصيد على السيستم بالسالب (<N v={r.ready} />)، يعني العدد غلط. أي توقع عليه هيطلع غلط، فاجرد الصنف الأول.</Alert>}
      {r.rate > 0 && r.state !== 'check' && <div><h3 className="mb-2 text-sm font-semibold">الرصيد الأيام الجاية لو ما طلبتش حاجة جديدة</h3>
        <TrendArea data={rows} height={220} series={[{ key: 'mid', name: 'المتوقع', color: C.accent, total: 'last' }, { key: 'low', name: 'لو الطلب عالي', color: C.lost, dash: true, total: 'last' }, { key: 'high', name: 'لو الطلب واطي', color: C.ready, dash: true, total: 'last' }]} /></div>}
      {r.state !== 'check' && <div className="rounded-xl border border-line px-3 py-1">
        {line('جاهز على الرف', <N v={r.ready} />)}
        {r.open > 0 && line('محجوز لأوردرات ما خرجتش', <N v={`− ${fmt(r.open)}`} />)}
        {r.owed > 0 && line(skipped ? 'في الطريق من المصنع' : `عند المصنع (محسوب بعد ${daysAr(s.lead)})`, <N v={`+ ${fmt(r.owed)}`} />)}
        {r.back > 0 && line(`راجع متوقع خلال ${daysAr(days)}`, <N v={`+ ${fmt(r.back)}`} />)}
        {r.rate > 0 && line(`الطلب خلال ${daysAr(days)}: ${one(r.rate)} في اليوم${r.band.hi > 1.005 ? `، ومعاه احتياطي ${pc(r.band.hi - 1)}` : ''}`, <N v={`− ${fmt(r.rate * r.band.hi * days)}`} />)}
        {r.qty > 0 ? line('اطلب من المصنع', <N v={r.qty} className="text-accent" />, true) : line('اطلب من المصنع', 'مش محتاج دلوقتي', true)}
        {r.surplus > 0 && line('زيادة عن بيع 60 يوم', <N v={r.surplus} />)}
      </div>}
      {skipped && <p className="text-xs text-muted">أوامر التصنيع المفتوحة مش محسوبة هنا.</p>}
      {r.qty > 0 && s.cap > 0 && <p className="text-xs text-muted">الكمية مقصوصة على حد المصنع.</p>}
    </Sheet>
  );
}

type Col = [head: string, cell: (r: PlanRow) => ReactNode];
function Rows({ d, rows, onPick, cols }: { d: Derived; rows: PlanRow[]; onPick: (r: PlanRow) => void; cols: Col[] }) {
  const [all, setAll] = useState(false); const shown = all ? rows : rows.slice(0, 40);
  if (!rows.length) return <Empty>مفيش أصناف هنا</Empty>;
  return <><TableWrap><table className="w-full text-sm"><thead><tr><th className={th}>الصنف</th>{cols.map(([h]) => <th key={h} className={th}>{h}</th>)}</tr></thead>
    <tbody>{shown.map((r) => <tr key={r.sku} className="cursor-pointer hover:bg-lav/60" onClick={() => onPick(r)}>
      <td className={td}><button type="button" className="flex items-center gap-2 text-start font-medium whitespace-nowrap"><Thumb model={d.modelMap.get(r.model)} size={28} />{skuLabel(d.skuMap, r.sku)}</button></td>
      {cols.map(([h, f]) => <td key={h} className={cn(td, 'whitespace-nowrap')}>{f(r)}</td>)}</tr>)}</tbody></table></TableWrap>
    {rows.length > 40 && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAll(!all)}>{all ? 'اعرض أقل' : `اعرض الكل (${fmt(rows.length)})`}</Button>}</>;
}

function ShiftList({ title, rows }: { title: string; rows: Shift[] }) {
  return <Card title={title} className="p-4"><table className="w-full text-sm"><thead><tr className="text-xs text-muted">{['', 'المعتاد', 'آخر 7 أيام', 'الفرق'].map((h) => <th key={h} className="pb-1.5 text-start font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
    <tbody>{rows.slice(0, 8).map((x) => <tr key={x.key} className={cn('border-t border-grid', !x.real && 'text-muted')}><td className="py-2 pe-2 font-medium">{x.key}</td><td className="py-2 pe-2"><N v={x.before} /></td><td className="py-2 pe-2"><N v={x.now} /></td>
      <td className={cn('py-2 whitespace-nowrap', x.real && (x.diff > 0 ? 'font-semibold text-good' : 'font-semibold text-crit'))}><N v={x.pct !== null ? `${x.diff > 0 ? '+' : ''}${x.pct}%` : `+${fmt(x.diff)}`} />{x.real && (x.diff > 0 ? ' ▲' : ' ▼')}</td></tr>)}</tbody></table></Card>;
}

export default function Planner() {
  const { d, isLoading, error } = useDerived(); const [skip, setSkip] = useState(() => saved().skipOrders === true); const p = usePlanner(d, skip);
  const [tab, setTab] = useState<Tab>('order'); const [pick, setPick] = useState<string | null>(null); const tabs = useRef<HTMLDivElement>(null);
  const start = useMemo<Settings>(() => ({ lead: saved().lead ?? d?.snap.plan.cover ?? 7, target: saved().target ?? d?.snap.plan.target ?? 7, growth: 0, cap: 0 }), [d?.snap.plan.cover, d?.snap.plan.target]);
  const [edit, setEdit] = useState<Partial<Settings>>({}); const [model, setModel] = useState(''); const [boost, setBoost] = useState(0);
  const s = useMemo<Settings>(() => ({ ...start, ...edit, models: model && boost ? { [model]: boost } : undefined }), [start, edit, model, boost]);
  const b = p?.base ?? null;
  const now = useMemo(() => (b ? plan(b, s) : null), [b, s]); const usual = useMemo(() => (b ? plan(b, { lead: s.lead, target: s.target, growth: 0, cap: 0 }) : null), [b, s.lead, s.target]);
  const cmp = useMemo(() => (p && usual ? compareOf(p.levels, usual.rows) : null), [p, usual]);
  const moved = useMemo(() => (b && d ? { model: shifts(b, (k) => d.skuMap.get(k)?.model ?? k), size: shifts(b, (k) => d.skuMap.get(k)?.size ?? k), color: shifts(b, (k) => d.skuMap.get(k)?.color ?? k) } : null), [b, d]);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  if (!b || !now || !usual || !cmp || !moved) return <><PageHead title="التخطيط" /><Empty>مفيش طلب متسجل لسه، فمفيش حاجة تتحسب عليها توقعات</Empty></>;

  const money = seesMoney(); const cost = (m: string) => d.snap.costs[m]?.cost ?? 0; const value = (rows: PlanRow[], k: 'qty' | 'surplus') => rows.reduce((a, r) => a + r[k] * cost(r.model), 0);
  const of = (...st: PlanState[]) => now.rows.filter((r) => st.includes(r.state)); const total = (rows: PlanRow[], k: 'missing' | 'surplus' | 'back' | 'owed' | 'rate') => rows.reduce((a, r) => a + r[k], 0);
  const late = of('late'); const buy = now.rows.filter((r) => r.qty > 0); const chase = late.filter((r) => r.qty === 0); const check = of('check');
  const over = of('over', 'idle').filter((r) => r.surplus > 0).sort((x, y) => (money ? y.surplus * cost(y.model) - x.surplus * cost(x.model) : y.surplus - x.surplus));
  const missing = total(late, 'missing'); const surplus = total(over, 'surplus'); const back = total(now.rows, 'back'); const owed = total(now.rows, 'owed'); const days = s.lead + s.target;
  const whatIf = s.growth !== 0 || s.cap > 0 || !!s.models; const backAll = b.curve[b.curve.length - 1]; const real = [...moved.model, ...moved.size, ...moved.color].filter((x) => x.real);
  const mkLast = b.channels.filter((x) => x.ch === 'amazon' || x.ch === 'noon').reduce((a, x) => (x.last > a ? x.last : a), '');
  const set = (k: 'lead' | 'target' | 'growth' | 'cap', v: number) => { setEdit((e) => ({ ...e, [k]: v })); if (k === 'lead' || k === 'target') try { localStorage.setItem(KEY, JSON.stringify({ ...saved(), lead: s.lead, target: s.target, [k]: v })); } catch { /* private window: kept for this visit only */ } };
  const orders = p!.orders; const skipped = skip && orders > 0;   // open production orders left out of every number
  const countOrders = (on: boolean) => { setSkip(!on); if (!on && tab === 'chase') setTab('order'); try { localStorage.setItem(KEY, JSON.stringify({ ...saved(), skipOrders: !on })); } catch { /* private window: kept for this visit only */ } };
  const row = pick ? now.rows.find((r) => r.sku === pick) : undefined; const names = (rows: PlanRow[]) => rows.slice(0, 3).map((r) => `\u2067${skuLabel(d.skuMap, r.sku)}\u2069`).join('، ');   // each name kept whole: colour and size do not mix with the next one
  const go = (t: Tab) => { setTab(t); tabs.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const xls = () => exportExcel({ section: 'التخطيط: المطلوب من المصنع', period: `${s.lead} يوم توصيل + ${s.target} يوم تغطية`, filters: (skipped ? 'من غير أوامر التصنيع المفتوحة، ' : '') + (whatIf ? `سيناريو: طلب ${s.growth}%${s.models ? `، ${model} ${boost}%` : ''}${s.cap ? `، حد ${s.cap} قطعة` : ''}` : 'الوضع العادي'), date: d.today },
    [{ name: 'المطلوب', rows: [['الكود', 'الموديل', 'اللون', 'المقاس', 'اطلب', 'الحالة', 'جاهز', 'محجوز لأوردرات', 'عند المصنع', 'الطلب في اليوم', 'راجع متوقع'], ...buy.map((r) => { const k = d.skuMap.get(r.sku); return [r.sku, r.model, k?.color ?? '', k?.size ?? '', r.qty, STATE[r.state][0], r.ready, r.open, r.owed, Math.round(r.rate * 10) / 10, r.back]; })] }]);
  const numIn = (k: 'lead' | 'target' | 'cap', min: number, max: number) => <input key={`${k}${s[k]}`} type="number" min={min} max={max} defaultValue={s[k] || (k === 'cap' ? '' : s[k])} placeholder={k === 'cap' ? 'من غير حد' : undefined} onBlur={(e) => set(k, num(e.target.value, min, max))} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
  const col = { out: ['هيخلص يوم', (r) => <Pill tone={STATE[r.state][1]} title={STATE[r.state][0]}>{runsOut(r, b.today)}</Pill>], ready: ['جاهز', (r) => <N v={r.ready} />], owed: ['عند المصنع', (r) => <N v={r.owed} />], rate: ['الطلب في اليوم', (r) => <N v={one(r.rate)} />], missing: ['هينقص', (r) => (r.missing ? <N v={r.missing} className="font-semibold text-crit" /> : '—')] } satisfies Record<string, Col>;
  const coming: Col[] = !skipped ? [col.owed] : owed > 0 ? [['في الطريق', col.owed[1]]] : [];
  const todo: { tab: Tab; tone: string; title: ReactNode; text: ReactNode }[] = [
    ...(check.length ? [{ tab: 'order' as const, tone: 'bg-crit', title: <>اجرد {itemsAr(check.length)}</>, text: 'رصيدهم على السيستم بالسالب، فمش داخلين في الحساب لحد ما يتجردوا.' }] : []),
    ...(buy.length ? [{ tab: 'order' as const, tone: 'bg-accent', title: <>اطلب {piecesAr(now.total)} من المصنع</>, text: <>في {itemsAr(buy.length)}، وابدأ بـ {names(buy)}.</> }] : []),
    ...(chase.length ? [{ tab: 'chase' as const, tone: 'bg-warn', title: <>استعجل المصنع في {itemsAr(chase.length)}</>, text: <>مطلوبين منه قبل كده بكمية كفاية، بس هيخلصوا قبل ما توصل. أولهم {names(chase)}.</> }] : []),
    ...(over.length ? [{ tab: 'over' as const, tone: 'bg-muted', title: <>ما تصنّعش من {itemsAr(over.length)}</>, text: <>عندك منهم {piecesAr(surplus)} أكتر من بيع 60 يوم. أكبرهم {names(over)}.</> }] : []),
  ];

  return (
    <>
      <PageHead title="التخطيط" sub={`محسوب من آخر ${daysAr(b.historyDays)} في مخزنك، لحد ${dmy(b.end)}`}><Button onClick={() => void xls()} disabled={!buy.length}><FileSpreadsheet className="size-4" /> المطلوب Excel</Button></PageHead>
      <div className="grid gap-4">
        {b.stale > 3 && <Alert tone="warn">آخر بيك أب متسجل من {daysAr(b.stale)} ({dmy(b.end)}). الحساب بيفترض إن الرصيد لسه زي ما هو، فارفع الجديد الأول قبل ما تاخد قرار.</Alert>}
        {skipped && <Alert tone="warn"><span className="flex flex-wrap items-center justify-between gap-2"><span>أوامر التصنيع المفتوحة ({piecesAr(orders)}) مش محسوبة، والأرقام كأنها مش جاية. لو المصنع سلّمها، هيبقى عندك زيادة.</span><Button size="sm" onClick={() => countOrders(true)}>احسبها تاني</Button></span></Alert>}
        {whatIf && <Alert tone="info">الأرقام دي على السيناريو اللي اخترته تحت، مش الوضع العادي.</Alert>}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 [&_b.num]:justify-self-start">
          <Kpi label="هيخلص قبل التوريد" value={fmt(late.length)} sub={late.length ? `صنف، هينقصهم ${piecesAr(missing)} خلال ${daysAr(s.lead)}` : 'مفيش صنف هيخلص قبل ما الجديد يوصل'} tone={late.length ? 'crit' : 'good'} onClick={() => go('order')} />
          <Kpi label="اطلب من المصنع" value={fmt(now.total)} sub={`قطعة في ${itemsAr(buy.length)}${money && buy.length ? `، بـ ${fmt(value(buy, 'qty'))} ج` : ''}`} onClick={() => go('order')} />
          <Kpi label="لسه عند المصنع" value={fmt(owed + (skipped ? orders : 0))} sub={skipped ? 'قطعة، مش داخلة في الحساب' : 'قطعة اتطلبت وما وصلتش'} onClick={chase.length ? () => go('chase') : undefined} />
          <Kpi label="الطلب في اليوم" value={fmt(total(now.rows, 'rate'))} sub={whatIf ? 'قطعة، على السيناريو' : b.channels.filter((x) => x.rate >= 0.5).map((x) => `${CHANNEL[x.ch]} ${fmt(x.rate)}`).join(' · ')} />
          <Kpi label="راجع متوقع من العملاء" value={fmt(back)} sub={`قطعة خلال ${daysAr(days)}، مخصومة من المطلوب`} />
          <Kpi label="زيادة عن بيع 60 يوم" value={fmt(surplus)} sub={`قطعة في ${itemsAr(over.length)}${money ? `، بـ ${fmt(value(over, 'surplus'))} ج` : ''}`} tone={surplus ? 'warn' : undefined} onClick={() => go('over')} />
        </div>
        {todo.length > 0 && <Card title="تعمل إيه دلوقتي">
          <ol className="grid divide-y divide-grid">{todo.map((x, n) => <li key={n}><button type="button" onClick={() => go(x.tab)} className="group flex w-full items-center gap-3 rounded-lg py-3 text-start hover:bg-lav/60">
            <i className={cn('h-9 w-1 shrink-0 rounded-full', x.tone)} /><span className="min-w-0 flex-1"><b className="block text-[15px] font-semibold">{x.title}</b><span className="text-sm leading-relaxed text-muted">{x.text}</span></span><ChevronLeft className="size-4 shrink-0 text-muted" /></button></li>)}</ol>
        </Card>}
        <Card title="الحساب مبني على إيه؟" hint="غيّر أي رقم والصفحة كلها بتتحسب من جديد، ومفيش رصيد بيتغير" action={whatIf ? <Button size="sm" variant="ghost" onClick={() => { setEdit((e) => ({ lead: e.lead ?? s.lead, target: e.target ?? s.target })); setModel(''); setBoost(0); }}><RotateCcw className="size-3.5" /> ارجع للوضع العادي</Button> : undefined}>
          <div className="grid gap-6 lg:grid-cols-[2fr_3fr]">
            <div><h3 className="mb-3 text-sm font-semibold">المصنع</h3><div className="grid grid-cols-2 items-start gap-4"><Field label="أيام التصنيع">{numIn('lead', 0, 30)}</Field><Field label="تكفي كام يوم بعد الاستلام">{numIn('target', 1, 30)}</Field></div>
              {orders > 0 && <label className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={!skip} onChange={(e) => countOrders(e.target.checked)} className="size-4 accent-accent" /> احسب أوامر التصنيع المفتوحة ({piecesAr(orders)})</label>}</div>
            <div><h3 className="mb-3 text-sm font-semibold">لو حصل كذا؟</h3><div className="grid items-start gap-4 sm:grid-cols-3">
              <Field label={s.growth ? `الطلب كله ${s.growth > 0 ? 'يزيد' : 'يقل'} ${Math.abs(s.growth)}%` : 'الطلب كله زي ما هو'}><input type="range" min={-50} max={100} step={10} value={s.growth} onChange={(e) => set('growth', Number(e.target.value))} className="h-9 accent-accent" /></Field>
              <div className="grid gap-1.5"><Field label={model ? `الطلب على ${model} ${boost < 0 ? 'يقل' : 'يزيد'} ${Math.abs(boost)}%` : 'حملة على موديل'}><select value={model} onChange={(e) => { setModel(e.target.value); setBoost(e.target.value ? boost || 50 : 0); }}><option value="">من غير</option>{d.modelOrder.map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
                {model && <input type="range" aria-label={`الطلب على ${model}`} min={-50} max={200} step={10} value={boost} onChange={(e) => setBoost(Number(e.target.value))} className="accent-accent" />}</div>
              <Field label="أقصى قطع المصنع يصنعها">{numIn('cap', 0, 1_000_000)}</Field>
            </div></div>
          </div>
          {whatIf && <Alert tone="info" className="mt-4">{now.wanted !== usual.total ? <>المطلوب في السيناريو ده <b>{fmt(now.wanted)}</b> بدل <b>{fmt(usual.total)}</b>، والناقص قبل التوريد <b>{fmt(missing)}</b> بدل <b>{fmt(total(usual.rows, 'missing'))}</b>.</> : 'السيناريو ده مش بيغيّر المطلوب.'}
            {s.cap > 0 && now.wanted > now.total && <> المصنع هيصنع <b>{fmt(now.total)}</b> من <b>{fmt(now.wanted)}</b>، فالكمية هتكفي {now.lasts > 0 ? `${daysAr(now.lasts)} بس بعد الاستلام بدل ${daysAr(s.target)}` : 'لحد الاستلام بالكتير'}، موزعة على الأصناف كلها.</>}{s.cap > 0 && now.wanted <= now.total && ' حد المصنع كفاية للمطلوب كله.'}</Alert>}
        </Card>
        <div ref={tabs} className="scroll-mt-20"><Tabs value={tab} onChange={setTab} className="mb-0" tabs={[['order', `اطلب (${fmt(buy.length)})`], ...(skipped && !chase.length ? [] : [['chase', `استعجل المصنع (${fmt(chase.length)})`] as [Tab, string]]), ['over', `زيادة (${fmt(over.length)})`], ['shift', `إيه اللي اتغير${real.length ? ` (${fmt(real.length)})` : ''}`], ['compare', 'مقارنة بالقاعدة'], ['trust', 'الدقة وطريقة الحساب']]} /></div>
        {tab === 'order' && <Card title="اطلب من المصنع النهارده" hint="دوس على أي صنف تشوف الحسبة خطوة بخطوة">
          <Rows d={d} rows={buy} onPick={(r) => setPick(r.sku)} cols={[['اطلب', (r) => <N v={r.qty} className="font-semibold text-accent" />], col.out, col.missing, col.ready, ...coming, col.rate, ['راجع متوقع', (r) => <N v={r.back} />]]} />
          {check.length > 0 && <div className="mt-5"><h3 className="mb-2 text-sm font-semibold">اجردهم الأول: رصيدهم بالسالب ({fmt(check.length)})</h3><Rows d={d} rows={[...check].sort((x, y) => y.rate - x.rate)} onPick={(r) => setPick(r.sku)} cols={[['على السيستم', (r) => <N v={r.ready} className="font-semibold text-crit" />], col.rate]} /></div>}
        </Card>}
        {tab === 'chase' && <Card title="استعجلهم من المصنع" hint="اتطلبوا قبل كده بكمية كفاية، بس هيخلصوا قبل ما توصل">
          <Rows d={d} rows={chase} onPick={(r) => setPick(r.sku)} cols={[col.out, col.missing, col.ready, ...coming, col.rate]} />
          {owed > 0 && <p className="mt-3 text-xs leading-relaxed text-muted">لو أمر قديم مش هيتسلّم، اقفله من صفحة التصنيع. طول ما هو مفتوح، الكمية بتاعته بتتخصم من المطلوب.</p>}
        </Card>}
        {tab === 'over' && <Card title="عندك منها أكتر من بيع 60 يوم" hint="ما تصنّعش منها، وفكر في عرض أو باندل">
          <Rows d={d} rows={over} onPick={(r) => setPick(r.sku)} cols={[['الزيادة', (r) => <N v={r.surplus} className="font-semibold" />], ...(money ? [['قيمتها', (r: PlanRow) => <N v={r.surplus * cost(r.model)} unit="ج" />] as Col] : []), col.ready, ['يكفي', lasts], col.rate]} />
          {money && <p className="mt-3 text-xs text-muted">القيمة بسعر التوريد، مش بسعر البيع.</p>}
        </Card>}
        {tab === 'shift' && (moved.model.length ? <><p className="text-sm leading-relaxed text-muted">القطع المطلوبة من {dmy(addDays(b.end, -6))} لـ {dmy(b.end)}، قصاد متوسط الأسبوع في الـ 3 أسابيع اللي قبلها. اللي عليه ▲ أو ▼ اتغير أكتر من التذبذب المعتاد عندك.</p>
          <div className="grid items-start gap-4 lg:grid-cols-3"><ShiftList title="الموديلات" rows={moved.model} /><ShiftList title="المقاسات" rows={moved.size} /><ShiftList title="الألوان" rows={moved.color} /></div></> : <Empty>محتاج 4 أسابيع بيانات على الأقل</Empty>)}
        {tab === 'compare' && <Card title="قاعدة التصنيع القديمة قصاد الحساب ده" hint="في الوضع العادي، من غير السيناريو">
          <p className="mb-4 text-sm leading-relaxed text-muted">القاعدة القديمة (أوردرات التصنيع لحد #9): أي صنف يقل عن {fmt(d.snap.plan.lv.max)} يكمّل لـ {fmt(d.snap.plan.lv.goal)}، مهما كان بيبيع قد إيه. لو كانت لسه شغالة كانت هتطلب النهارده {piecesAr(cmp.total)}{cmp.slow > 0 ? `، منهم ${fmt(cmp.slow)} (${pc(cmp.slow / cmp.total)}) في أصناف هيبقى عندك منها أكتر من شهرين` : ''}{cmp.under > 0 ? `، وأقل من المحتاج بـ ${piecesAr(cmp.under)} في الأصناف السريعة` : ''}.</p>
          <Rows d={d} rows={cmp.diff.map((x) => x.r)} onPick={(r) => setPick(r.sku)} cols={[['القاعدة', (r) => <N v={cmp.cur.get(r.sku) ?? 0} />], ['الحساب', (r) => <N v={r.qty} className="font-semibold text-accent" />], col.rate, col.ready, ...coming]} />
        </Card>}
        {tab === 'trust' && <Card title="التوقع بيغلط قد إيه؟">
          {b.test.weeks ? <><p className="mb-4 text-sm leading-relaxed text-muted">رجعنا لآخر {count(b.test.weeks, 'أسبوع', 'أسبوعين', 'أسابيع')}، وتوقعنا كل أسبوع من اللي قبله بس، وقارنّاه باللي اتطلب فعلًا.{b.test.weeks < 6 && ' العدد ده قليل، فخد الأرقام كمؤشر.'}</p>
            <div className="grid gap-3 sm:grid-cols-3 [&_b.num]:justify-self-start"><Kpi label="على المخزن كله" value={pc(b.test.all)} sub="متوسط الغلط في الأسبوع" /><Kpi label="على الموديل" value={pc(b.test.model)} sub="متوسط الغلط في الأسبوع" /><Kpi label="على الصنف (لون ومقاس)" value={pc(b.test.item)} sub="عشان كده فيه احتياطي في الكمية" /></div></> : <p className="text-sm text-muted">البيانات أقل من 3 أسابيع، فلسه مفيش تجربة تتعمل، والاحتياطي مبدئي.</p>}
          <h3 className="mt-6 mb-2 text-sm font-semibold">كل رقم محسوب إزاي</h3>
          <dl className="grid gap-x-6 gap-y-3 text-sm leading-relaxed sm:grid-cols-2 [&_dd]:text-muted [&_dt]:font-medium">
            <div><dt>الطلب في اليوم</dt><dd>متوسط آخر 14 يوم وآخر 28 يوم، من فيندور وأمازون ونون والمحل.</dd></div>
            <div><dt>هيخلص</dt><dd>أول يوم الجاهز والراجع مش هيكفوا فيه الطلب المتوقع.</dd></div>
            <div><dt>هينقص</dt><dd>القطع اللي هتتطلب ومش هتلاقيها لحد ما الجديد يوصل.</dd></div>
            <div><dt>اطلب</dt><dd>طلب {daysAr(days)} ومعاه الاحتياطي، ناقص الجاهز والراجع{skipped ? '. أوامر التصنيع المفتوحة مش محسوبة.' : ' واللي عند المصنع.'}</dd></div>
            <div><dt>راجع متوقع</dt><dd>من كل 100 قطعة خرجت من فيندور بيرجع حوالي {fmt(backAll * 100)}. نفس المعدل لكل الموديلات، ومن غير مرتجع أمازون ونون.</dd></div>
            <div><dt>زيادة</dt><dd>الجاهز اللي هيفضل بعد 60 يوم بيع، حتى لو الطلب زاد.</dd></div>
          </dl>
          <ul className="mt-5 grid list-disc gap-1.5 ps-5 text-sm leading-relaxed text-muted"><li>التوقع مش شايف المواسم ولا الإعلانات الجاية. لو عندك حملة، جرّبها في «لو حصل كذا؟».</li>
            {p!.market === 'recorded' && <li>أمازون ونون محسوبين من الأوردرات المتسجل خروجها هنا، وآخرها {dmy(mkLast)}. شيت المبيعات مش واصل، فممكن يكون فيه أوردرات أحدث مش محسوبة.</li>}
            {p!.market === 'none' && <li>أمازون ونون مش محسوبين: مفيش شيت واصل ولا أوردرات متسجلة.</li>}</ul>
        </Card>}
      </div>
      {row && <ItemSheet d={d} b={b} s={s} r={row} skipped={skipped} onClose={() => setPick(null)} />}
    </>
  );
}
