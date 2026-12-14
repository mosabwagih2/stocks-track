import { colorCmp, sortColors } from '@/femini/domain/constants';
import { useMemo, useState } from 'react';
import { Factory, FileSpreadsheet, LayoutGrid, Play, Printer, RefreshCw, Send, Lock, RotateCcw, Table2 } from 'lucide-react';
import { useAct, useDerived, type Derived } from '@/femini/hooks/data';
import { buildMfg, canMakeMfg, useMfgProgress, withPickups } from '@/femini/hooks/mfg';
import { repo } from '@/femini/data';
import { can } from '@/femini/data/cpanel/ops';
import { PageHead } from '@/femini/components/PageHead';
import { LevelsCard } from '@/femini/components/PlanCard';
import { Alert, Button, Card, Empty, Kpi, NoteBox, Pill, Tabs, TableWrap, Tip, th, td } from '@/femini/components/ui';
import { perDay } from '@/femini/components/RateTip';
import { ErrorBox } from '@/femini/components/shared';
import { Spinner } from '@/femini/components/Spinner';
import { Thumb } from '@/femini/components/Thumb';
import { PiecesSheet, type PieceCol, type PieceRow } from '@/femini/components/ModelPieces';
import { fmt } from '@/femini/cn';
import { cairoDay, dmy, timeCairo } from '@/femini/domain/dates';
import { canRemake, MFG_STATUS_AR, mfgAge, mfgExplain, mfgId, mfgNumbers, type MfgLine, type MfgOrder, type MfgProgress } from '@/femini/domain/mfg';

/** day and time in Cairo */
const when = (iso: string) => `${dmy(cairoDay(iso))} ${timeCairo(iso)}`;
/** the order's days, for the hovers of its lines */
type Plan = { cover: number; target: number; lv?: import('@/femini/domain/mfg').Levels };
const Lines2 = ({ xs }: { xs: string[] }) => <div className="grid gap-1">{xs.map((x, i) => <span key={i}>{x}</span>)}</div>;
/** how one line's amount was worked out */
const whyTip = (l: MfgLine | undefined, plan: Plan | null) => (l && plan ? <Lines2 xs={mfgExplain(l, plan.cover, plan.target, plan.lv)} /> : undefined);
const H = {
  stock: 'رصيد «جاهز» دلوقتي من سجل الحركات (لو بالسالب بيظهر 0). بيتحدّث لحظة بلحظة، فممكن يختلف عن الجاهز وقت حساب الأوردر.',
  open: 'قطع على أوردرات لسه ما خرجتش دلوقتي من كل القنوات: أوردرات فيندور المفتوحة، وأمازون ونون اللي لسه ماخرجتش.',
  asked: 'الكمية اللي الأوردر طلبها. الأحمر مستعجل، والبرتقاني تصنيع. قف على أي رقم تشوف حسبته.',
  got: 'اللي اتسلّم من المصنع (استلام: المصنع ← جاهز) على الأوردر ده. الاستلامات بتتوزع على أوردرات التصنيع من الأقدم للأحدث، وكل استلام بس على أوردرات يومه أو قبله.',
  left: 'يتصنع − اتسلّم. بيتخصم لوحده مع كل استلام.',
  owed: 'اللي لسه ما اتسلّمش من كل أوردرات التصنيع المفتوحة (المقفولة مش محسوبة).',
};
/** an order's items with what was asked, received and is left (a closed order leaves nothing) */
const ORDER_COLS: PieceCol[] = [{ key: 'asked', label: 'مطلوب' }, { key: 'got', label: 'اتسلّم', tone: 'good' }, { key: 'left', label: 'فاضل', tone: 'warn' }];
function orderPieces(orders: MfgOrder[], p: MfgProgress): PieceRow[] {
  return orders.flatMap((o) => o.lines.map((l) => { const got = Math.min(l.qty, p.got[o.id]?.[l.sku] ?? 0); return { sku: l.sku, v: { asked: l.qty, got, left: o.status === 'closed' ? 0 : l.qty - got } }; }));
}
const ageLabel = (n: number) => (n === 0 ? 'النهارده' : n === 1 ? 'امبارح' : n === 2 ? 'أول امبارح' : `من ${n} يوم`);

/** One model's pieces as a colours × sizes table: what is asked, what came, what is left. */
function ModelGrid({ d, model, cells, why, plan }: { d: Derived; model: string; cells: { sku: string; asked: number; got: number; why?: MfgOrder['lines'][number] }[]; why: boolean; plan: Plan | null }) {
  const skus = cells.map((c) => ({ ...c, k: d.skuMap.get(c.sku) }));
  const sizes = d.snap.sizes.filter((z) => skus.some((c) => c.k?.size === z)).concat([...new Set(skus.map((c) => c.k?.size ?? '?'))].filter((z) => !d.snap.sizes.includes(z)));
  const colors = sortColors([...new Set(skus.map((c) => c.k?.color ?? '?'))]);
  const colorAr = (c: string) => d.snap.colors.find((x) => x.code === c)?.ar ?? c;
  const at = (c: string, z: string) => skus.find((x) => x.k?.color === c && x.k?.size === z);
  const asked = cells.reduce((a, c) => a + c.asked, 0); const got = cells.reduce((a, c) => a + Math.min(c.asked, c.got), 0);
  const m = d.modelMap.get(model);
  return (
    <div className="break-inside-avoid rounded-2xl border border-line bg-surface p-3.5">
      <div className="mb-2.5 flex items-center gap-2.5">
        <Thumb model={m} size={44} />
        <div className="grid min-w-0 gap-0.5"><p><b className="font-mono text-base">{model}</b>{m?.name && m.name !== model && <span className="ms-2 text-sm text-muted">{m.name}</span>}</p>
          <p className="text-xs text-muted"><span className="num">{fmt(asked)}</span> قطعة{got > 0 && <> · اتسلّم <span className="num">{fmt(got)}</span> · فاضل <b className="num text-ink">{fmt(asked - got)}</b></>}</p></div>
        <span className="ms-auto"><Pill tone={got >= asked ? 'good' : got > 0 ? 'warn' : 'neutral'}>{got >= asked ? 'خلص' : got > 0 ? `${Math.round((got / asked) * 100)}%` : 'لسه'}</Pill></span>
      </div>
      <TableWrap><table className="text-sm"><thead><tr><th className={th}>اللون</th>{sizes.map((z) => <th key={z} className={th + ' text-center font-mono'}>{z}</th>)}<th className={th + ' text-center'}>المجموع</th></tr></thead>
        <tbody>{colors.map((c) => {
          const row = sizes.map((z) => at(c, z)); const tot = row.reduce((a, x) => a + (x?.asked ?? 0), 0); const tg = row.reduce((a, x) => a + Math.min(x?.asked ?? 0, x?.got ?? 0), 0);
          return <tr key={c}><td className={td + ' whitespace-nowrap font-medium'}>{colorAr(c)}</td>
            {row.map((x, i) => {
              if (!x) return <td key={i} className={td + ' text-center text-muted'}>·</td>;
              const left = x.asked - Math.min(x.asked, x.got);
              return <td key={i} className={`${td} text-center ${left === 0 ? 'bg-good-bg/70' : x.got > 0 ? 'bg-warn-bg/60' : ''}`}
                >
                <Tip tip={whyTip(x.why, plan) ?? (x.got > 0 ? `اتطلب ${x.asked} · اتسلّم ${Math.min(x.asked, x.got)} · فاضل ${left}` : undefined)}><b className={`num text-[15px] ${left && plan?.lv && x.why ? (x.why.urgent ? 'text-crit' : 'text-warn') : ''}`}>{left === 0 ? '✓' : fmt(left)}</b></Tip>
                {x.got > 0 && <div className="num text-[10px] text-muted">من {fmt(x.asked)}</div>}
                {why && x.why && <div className="mt-0.5 grid text-[10px] leading-tight whitespace-nowrap text-muted"><span>جاهز <span className="num">{x.why.ready}</span> · أوردرات <span className="num">{x.why.open}</span></span><span><span className="num">{perDay(x.why.rate)}</span> في اليوم{x.why.owed ? <> · عند المصنع <span className="num">{x.why.owed}</span></> : null}</span></div>}
              </td>;
            })}
            <td className={td + ' num text-center font-semibold'}>{fmt(tot - tg)}{tg > 0 && <span className="text-[10px] font-normal text-muted"> / {fmt(tot)}</span>}</td></tr>;
        })}</tbody></table></TableWrap>
    </div>
  );
}

/** Lines grouped by model, the model with most pieces first (several orders together when `orders` has more than one). */
function byModel(d: Derived, orders: MfgOrder[], p: MfgProgress, leftOnly: boolean) {
  const m = new Map<string, Map<string, { sku: string; asked: number; got: number; why?: MfgOrder['lines'][number] }>>();
  for (const o of orders) for (const l of o.lines) {
    const got = Math.min(l.qty, p.got[o.id]?.[l.sku] ?? 0);
    if (leftOnly && (o.status === 'closed' || got >= l.qty)) continue;
    const model = d.skuMap.get(l.sku)?.model ?? l.sku.split('-')[0];
    const row = (m.get(model) ?? m.set(model, new Map()).get(model)!);
    const e = row.get(l.sku) ?? { sku: l.sku, asked: 0, got: 0, why: orders.length === 1 ? l : undefined };
    e.asked += leftOnly ? l.qty - got : l.qty; e.got += leftOnly ? 0 : got; row.set(l.sku, e);
  }
  return [...m].map(([model, x]) => ({ model, cells: [...x.values()] })).sort((a, b) => b.cells.reduce((s, c) => s + c.asked, 0) - a.cells.reduce((s, c) => s + c.asked, 0) || a.model.localeCompare(b.model, 'en', { numeric: true }));
}

/** One row of the production table: an item, what is in stock and on orders right now, what is asked, received and left. */
interface Row { sku: string; model: string; color: string; size: string; stock: number; open: number; asked: number; got: number; left: number; why?: MfgLine }

/** The lines of `groups` (byModel) as table rows, in the order of the models, then colour, then size. */
function rowsOf(d: Derived, groups: ReturnType<typeof byModel>, owedOnly: boolean): Row[] {
  const colorAr = (c: string) => d.snap.colors.find((x) => x.code === c)?.ar ?? c;
  const zi = (z: string) => { const i = d.snap.sizes.indexOf(z); return i < 0 ? 99 : i; };
  return groups.flatMap((g) => g.cells.map((c) => {
    const k = d.skuMap.get(c.sku); const got = owedOnly ? 0 : Math.min(c.asked, c.got);
    return { sku: c.sku, model: g.model, color: colorAr(k?.color ?? '?'), size: k?.size ?? '?', stock: Math.max(0, d.snap.balances[c.sku]?.READY ?? 0), open: d.openAll[c.sku] ?? 0, asked: c.asked, got, left: c.asked - got, why: c.why };
  }).sort((a, b) => colorCmp(a.color, b.color) || a.color.localeCompare(b.color, 'ar') || zi(a.size) - zi(b.size)));
}

/** The production table: for each item, what is in stock now and what has to be made. */
function MfgTable({ rows, owedOnly, plan }: { rows: Row[]; owedOnly: boolean; plan: Plan | null }) {
  const tot = rows.reduce((a, r) => ({ stock: a.stock + r.stock, open: a.open + r.open, asked: a.asked + r.asked, got: a.got + r.got, left: a.left + r.left }), { stock: 0, open: 0, asked: 0, got: 0, left: 0 });
  const n = 'text-center tabular-nums';
  return (
    <TableWrap><table className="w-full text-sm">
      <thead className="sticky top-0 z-10 bg-surface"><tr>
        <th className={th}>الموديل</th><th className={th}>اللون</th><th className={th + ' text-center'}>المقاس</th>
        <th className={th + ' text-center'}><Tip tip={H.stock}>في المخزن دلوقتي</Tip></th><th className={th + ' text-center'}><Tip tip={H.open}>على أوردرات</Tip></th>
        {owedOnly ? <th className={th + ' text-center'}><Tip tip={H.owed}>فاضل عند المصنع</Tip></th> : <><th className={th + ' text-center'}><Tip tip={H.asked}>يتصنع</Tip></th><th className={th + ' text-center'}><Tip tip={H.got}>اتسلّم</Tip></th><th className={th + ' text-center'}><Tip tip={H.left}>فاضل</Tip></th></>}
      </tr></thead>
      <tbody>{rows.map((r, i) => {
        const first = i === 0 || rows[i - 1].model !== r.model;
        return <tr key={r.sku} className={first && i ? 'border-t-2 border-line' : ''}>
          <td className={td + ' font-mono font-semibold whitespace-nowrap'}>{first ? r.model : ''}</td>
          <td className={td + ' whitespace-nowrap'}>{r.color}</td><td className={td + ' text-center font-mono'}>{r.size}</td>
          <td className={`${td} ${n} ${r.stock === 0 ? 'text-warn' : ''}`}><Tip tip={r.why ? `دلوقتي ${fmt(r.stock)} · وقت حساب الأوردر كان ${fmt(r.why.ready)}` : undefined}>{fmt(r.stock)}</Tip></td>
          <td className={`${td} ${n} text-muted`}><Tip tip={r.why ? `دلوقتي ${fmt(r.open)} · وقت حساب الأوردر كان ${fmt(r.why.open)}` : undefined}>{fmt(r.open)}</Tip></td>
          {owedOnly ? <td className={`${td} ${n} font-bold`}>{fmt(r.left)}</td> : <>
            <td className={`${td} ${n} font-bold ${plan?.lv && r.why ? (r.why.urgent ? 'text-crit' : 'text-warn') : ''}`}><Tip tip={whyTip(r.why, plan)}>{fmt(r.asked)}</Tip></td>
            <td className={`${td} ${n} ${r.got ? 'text-good' : 'text-muted'}`}>{r.got ? fmt(r.got) : '·'}</td>
            <td className={`${td} ${n} ${r.left === 0 ? 'bg-good-bg/70' : r.got ? 'bg-warn-bg/60' : ''} font-semibold`}><Tip tip={`${fmt(r.asked)} − ${fmt(r.got)} = ${fmt(r.left)}`}>{r.left === 0 ? '✓' : fmt(r.left)}</Tip></td></>}
        </tr>;
      })}</tbody>
      <tfoot><tr className="border-t-2 border-ink/20 font-bold">
        <td className={td} colSpan={3}>الإجمالي · {fmt(rows.length)} صنف</td>
        <td className={`${td} ${n}`}>{fmt(tot.stock)}</td><td className={`${td} ${n}`}>{fmt(tot.open)}</td>
        {owedOnly ? <td className={`${td} ${n}`}>{fmt(tot.left)}</td> : <><td className={`${td} ${n}`}>{fmt(tot.asked)}</td><td className={`${td} ${n}`}>{fmt(tot.got)}</td><td className={`${td} ${n}`}>{fmt(tot.left)}</td></>}
      </tr></tfoot>
    </table></TableWrap>
  );
}

/** The same table as an Excel file (right to left), with a title line. */
async function mfgExcel(title: string, file: string, rows: Row[], owedOnly: boolean) {
  const X = await import('xlsx');
  const head = ['الموديل', 'اللون', 'المقاس', 'الكود', 'في المخزن دلوقتي', 'على أوردرات', ...(owedOnly ? ['فاضل عند المصنع'] : ['يتصنع', 'اتسلّم', 'فاضل'])];
  const body = rows.map((r) => [r.model, r.color, r.size, r.sku, r.stock, r.open, ...(owedOnly ? [r.left] : [r.asked, r.got, r.left])]);
  const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const aoa: (string | number)[][] = [[title.replace(/[\u2066-\u2069]/g, '')], [], head, ...body,
    ['الإجمالي', '', '', `${rows.length} صنف`, sum((r) => r.stock), sum((r) => r.open), ...(owedOnly ? [sum((r) => r.left)] : [sum((r) => r.asked), sum((r) => r.got), sum((r) => r.left)])]];
  const ws = X.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [14, 16, 10, 26, 14, 12, 14, 10, 10].slice(0, head.length).map((wch) => ({ wch }));
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: head.length - 1 } }];
  ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 2, c: 0 }, e: { r: 2 + body.length, c: head.length - 1 } }) };
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'التصنيع'); wb.Workbook = { Views: [{ RTL: true }] };
  X.writeFile(wb, file);
}

/** Table or model grids, with the Excel button. */
function Lines({ d, groups, owedOnly, why, title, file, plan = null }: { d: Derived; groups: ReturnType<typeof byModel>; owedOnly: boolean; why: boolean; title: string; file: string; plan?: Plan | null }) {
  const [view, setView] = useState<'table' | 'grid'>(() => (localStorage.getItem('femini.mfg.view') === 'grid' ? 'grid' : 'table'));
  const pick = (v: 'table' | 'grid') => { setView(v); localStorage.setItem('femini.mfg.view', v); };
  const rows = rowsOf(d, groups, owedOnly);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Button size="sm" variant={view === 'table' ? 'primary' : 'default'} onClick={() => pick('table')}><Table2 className="size-4" /> جدول: المخزن والمطلوب</Button>
        <Button size="sm" variant={view === 'grid' ? 'primary' : 'default'} onClick={() => pick('grid')}><LayoutGrid className="size-4" /> ألوان × مقاسات</Button>
        <Button size="sm" className="ms-auto" disabled={!rows.length} onClick={() => void mfgExcel(title, file, rows, owedOnly)}><FileSpreadsheet className="size-4" /> Excel</Button>
      </div>
      {view === 'table' ? <MfgTable rows={rows} owedOnly={owedOnly} plan={plan} />
        : <div className="grid gap-3 xl:grid-cols-2 print:block print:space-y-3">{groups.map((g) => <ModelGrid key={g.model} d={d} model={g.model} cells={g.cells} why={why} plan={plan} />)}</div>}
    </div>
  );
}

/**
 * التصنيع: the production orders, one a day, made by the system after the day's pickup (domain/mfg.ts). Everyone with the page
 * sees them the same way: the warehouse, the managers and the factory (role «المصنع», permission mfg). The factory marks an
 * order started and writes notes; what arrived comes from the factory receipts by itself.
 */
export default function Mfg() {
  const { d, isLoading, error } = useDerived();
  const p = useMfgProgress(d);
  const act = useAct();
  const [tab, setTab] = useState<'day' | 'owed'>('day');
  const [sel, setSel] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [gotAll, setGotAll] = useState(false);
  const orders = useMemo(() => (d ? [...d.snap.mfg].sort((a, b) => b.day.localeCompare(a.day)) : []), [d]);
  const nums = useMemo(() => mfgNumbers(orders), [orders]);

  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d || !p) return <Spinner />;
  const maker = canMakeMfg(); const factory = can('mfg');
  const cur = orders.find((o) => o.id === sel) ?? orders[0];
  const today = orders.find((o) => o.id === mfgId(d.today));
  const openOrders = orders.filter((o) => o.status !== 'closed' && (p.sum[o.id]?.left ?? 0) > 0);
  const owedPcs = Object.values(p.owed).reduce((a, n) => a + n, 0);
  const preview = maker && (!today || canRemake(today, d.today, p.sum[today.id]?.got ?? 0)) ? withPickups(buildMfg(d), today) : null;
  const make = () => preview && act(() => repo.saveMfg(preview), (r) => (r === 'new' ? `اتعمل أوردر التصنيع: ${preview.lines.length} صنف` : 'اتحسب أوردر النهارده تاني'));

  return (
    <>
      <PageHead title="التصنيع" sub="أوردر تصنيع بيتعمل لوحده كل يوم بعد البيك أب، ويتحدّث لحد ما المصنع يبدأ. اللي بيتسلّم بيتخصم منه لوحده.">
        {maker && preview && preview.lines.length > 0 && <Button variant="primary" onClick={make}>{today ? <><RefreshCw className="size-4" /> احسب أوردر النهارده تاني</> : <><Factory className="size-4" /> اعمل أوردر النهارده</>}</Button>}
        <Button onClick={() => window.print()} disabled={!orders.length}><Printer className="size-4" /> طباعة</Button>
      </PageHead>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 print:hidden">
        <Kpi label="أوردر النهارده" value={today ? <Tip tip="مجموع قطع أوردر تصنيع النهارده. بيتحسب تاني لوحده مع كل بيك أب أو إلغاء لحد ما المصنع يبدأ أو يوصل منه حاجة.">{fmt(p.sum[today.id]?.asked ?? 0)}</Tip> : '—'} sub={today ? `${fmt(today.lines.length)} صنف · ${MFG_STATUS_AR[today.status]}` : d.snap.pickups.some((x) => x.date === d.today) ? 'مفيش حاجة محتاجة تتصنع' : 'بيتعمل بعد بيك أب النهارده'} onClick={today ? () => { setTab('day'); setSel(today.id); } : undefined} />
        <Kpi label="فاضل عند المصنع" value={<Tip tip={H.owed}>{fmt(owedPcs)}</Tip>} sub={`قطعة في ${fmt(openOrders.length)} أوردر`} tone={owedPcs ? 'warn' : 'good'} onClick={() => setTab('owed')} />
        <Kpi label="اتسلّم من المصنع" value={<Tip tip={H.got}>{fmt(Object.values(p.sum).reduce((a, s) => a + s.got, 0))}</Tip>} sub="على أوردرات التصنيع كلها" onClick={orders.length ? () => setGotAll(true) : undefined} />
        {maker ? <Kpi label="الحدود (قطع)" value={<Tip tip={`فاضل ${d.snap.plan.lv.min} أو أقل: مستعجل. لحد ${d.snap.plan.lv.max}: تصنيع. بنطلب لحد ${d.snap.plan.lv.goal}.`}><span dir="rtl">{d.snap.plan.lv.min}<span className="text-muted"> / </span>{d.snap.plan.lv.max}<span className="text-muted"> / </span>{d.snap.plan.lv.goal}</span></Tip>} sub="الأدنى / الأقصى / الهدف" />
          : <Kpi label="أوردرات مفتوحة" value={fmt(openOrders.length)} sub="لسه فيها قطع ما اتسلّمتش" />}
      </div>

      {can('settings') && <div className="mb-4 print:hidden"><LevelsCard /></div>}

      {!orders.length ? <Card><Empty>{maker ? 'لسه مفيش أوردرات تصنيع. أول أوردر بيتعمل لوحده بعد بيك أب النهارده، أو اضغط «اعمل أوردر النهارده».' : 'لسه مفيش أوردرات تصنيع.'}</Empty></Card> : <>
        <Tabs value={tab} onChange={setTab} className="mb-4 print:hidden" tabs={[['day', 'أوردر كل يوم'], ['owed', `المطلوب من المصنع كله (${fmt(owedPcs)})`]]} />
        {tab === 'owed' ? (
          <>
            <Alert className="mb-3">كل اللي لسه ما اتسلّمش من أوردرات التصنيع المفتوحة، وجنبه اللي في المخزن دلوقتي. ده اللي المصنع شغال عليه.</Alert>
            {owedPcs === 0 ? <Card><Empty>المصنع سلّم كل المطلوب.</Empty></Card> :
              <Lines d={d} groups={byModel(d, openOrders, p, true)} owedOnly why={false} title={`المطلوب من المصنع كله · ${dmy(d.today)}`} file={`تصنيع-المطلوب-كله-${d.today}.xlsx`} />}
          </>
        ) : <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
          {/* the orders, day by day: today, yesterday, the day before… */}
          <div className="grid content-start gap-2 print:hidden">
            {orders.map((o) => {
              const s = p.sum[o.id] ?? { asked: 0, got: 0, left: 0 }; const on = o.id === cur?.id; const pc = s.asked ? Math.min(100, (s.got / s.asked) * 100) : 0;
              return (
                <button key={o.id} type="button" onClick={() => setSel(o.id)} className={`grid gap-1.5 rounded-2xl border p-3 text-start transition ${on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-accent/50'}`}>
                  <span className="flex items-center gap-2"><b>أوردر #{nums.get(o.id)}</b><span className="num text-xs text-muted">{dmy(o.day)}</span><span className="ms-auto text-xs text-muted">{ageLabel(mfgAge(o, d.today))}</span></span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-grid"><i className="block h-full bg-ready" style={{ width: `${pc}%` }} /></span>
                  <span className="flex items-center justify-between text-xs"><span className="num">{fmt(s.got)} / {fmt(s.asked)} قطعة</span>
                    {o.status === 'closed' ? <Pill tone="neutral">اتقفل</Pill> : s.left === 0 ? <Pill tone="good">اتسلّم كله</Pill> : o.status === 'working' ? <Pill tone="info">شغال</Pill> : <Pill tone="warn">جديد</Pill>}</span>
                </button>
              );
            })}
          </div>
          {cur && <OrderView d={d} o={cur} p={p} n={nums.get(cur.id) ?? 0} maker={maker} factory={factory} note={note} setNote={setNote} remade={!!preview && preview.lines.length > 0} />}
        </div>}
      </>}
      {gotAll && <PiecesSheet d={d} title="اتسلّم من المصنع" sub="كل اللي اتسلّم على أوردرات التصنيع كلها، موديل موديل." rows={orderPieces(orders, p).map((r) => ({ sku: r.sku, v: { got: r.v.got } }))} cols={[{ key: 'got', label: 'اتسلّم', tone: 'good' }]} onClose={() => setGotAll(false)} />}
    </>
  );
}

function OrderView({ d, o, p, n, maker, factory, note, setNote, remade }: { remade: boolean; d: Derived; o: MfgOrder; p: MfgProgress; n: number; maker: boolean; factory: boolean; note: string; setNote: (v: string) => void }) {
  const act = useAct();
  const s = p.sum[o.id] ?? { asked: 0, got: 0, left: 0 };
  const groups = byModel(d, [o], p, false);
  const [show, setShow] = useState<'asked' | 'got' | 'left' | null>(null);
  const status = (st: MfgOrder['status'], msg: string) => act(() => repo.setMfgStatus(o.id, st), msg);
  const send = async () => { if (await act(() => repo.addMfgNote(o.id, note), 'اتكتبت الملاحظة') !== undefined) setNote(''); };
  return (
    <div className="grid min-w-0 content-start gap-3">
      <Card>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="font-display text-xl font-semibold">أوردر تصنيع #{n}</h2>
          <span className="num text-muted">{dmy(o.day)} · {ageLabel(mfgAge(o, d.today))}</span>
          <Pill tone={o.status === 'closed' ? 'neutral' : s.left === 0 ? 'good' : o.status === 'working' ? 'info' : 'warn'}>{o.status !== 'closed' && s.left === 0 ? 'اتسلّم كله' : MFG_STATUS_AR[o.status]}</Pill>
          <span className="ms-auto flex flex-wrap gap-2 print:hidden">
            {(factory || maker) && o.status === 'new' && <Button size="sm" variant="primary" onClick={() => status('working', 'اتسجّل إن المصنع بدأ في الأوردر')}><Play className="size-4" /> بدأنا الشغل</Button>}
            {maker && o.status !== 'closed' && s.left > 0 && <Button size="sm" onClick={() => { if (confirm(`تقفل أوردر #${n}؟ الـ ${s.left} قطعة اللي فاضلين مش هيتحسبوا على المصنع، وأوردر بكرة هيطلبهم تاني لو لسه ناقصين.`)) void status('closed', 'اتقفل الأوردر'); }}><Lock className="size-4" /> اقفل الباقي</Button>}
            {maker && o.status === 'closed' && <Button size="sm" onClick={() => status('working', 'الأوردر اتفتح تاني')}><RotateCcw className="size-4" /> افتحه تاني</Button>}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <Kpi label="مطلوب" value={<Tip tip={H.asked}>{fmt(s.asked)}</Tip>} sub={`${fmt(o.lines.length)} صنف · ${fmt(groups.length)} موديل`} onClick={() => setShow('asked')} />
          <Kpi label="اتسلّم" value={<Tip tip={H.got}>{fmt(s.got)}</Tip>} sub={s.asked ? `${Math.round((s.got / s.asked) * 100)}%` : undefined} tone={s.got >= s.asked ? 'good' : undefined} onClick={() => setShow('got')} />
          <Kpi label="فاضل" value={<Tip tip={o.status === 'closed' ? 'الأوردر اتقفل: الباقي مش محسوب على المصنع.' : `${fmt(s.asked)} − ${fmt(s.got)}`}>{fmt(o.status === 'closed' ? 0 : s.asked - s.got)}</Tip>} sub={o.status === 'closed' ? 'الأوردر اتقفل' : 'بيتخصم مع كل استلام'} tone={o.status !== 'closed' && s.asked - s.got > 0 ? 'warn' : 'good'} onClick={() => setShow('left')} />
        </div>
        {(!o.lv || o.lv.min !== d.snap.plan.lv.min || o.lv.max !== d.snap.plan.lv.max || o.lv.goal !== d.snap.plan.lv.goal) && o.status !== 'closed' && <p className="mt-3 rounded-xl bg-warn/10 p-3 text-xs leading-relaxed text-ink print:hidden">
          الأوردر ده اتحسب على {o.lv ? `حدود قديمة (${o.lv.min} / ${o.lv.max} / ${o.lv.goal})` : 'الطريقة القديمة (بالأيام)'}، والمحفوظ دلوقتي {d.snap.plan.lv.min} / {d.snap.plan.lv.max} / {d.snap.plan.lv.goal}.{' '}
          {o.day !== d.today ? 'ده أوردر يوم فات؛ أوردر النهارده هو اللي بياخد الحدود الجديدة.'
            : canRemake(o, d.today, s.got) ? (remade ? <>بيتحسب تاني لوحده في ثواني، أو دوس «احسب أوردر النهارده تاني» فوق.</> : <>بالحدود الجديدة مفيش صنف محتاج تصنيع. لو مش محتاجه دوس «اقفل الباقي».</>)
            : 'المصنع بدأ فيه أو وصل منه حاجة، فمش هيتحسب تاني؛ أوردر بكرة هياخد الحدود الجديدة.'}
        </p>}
        <p className="mt-2 text-xs text-muted">اتعمل {when(o.at)} · {o.by}{o.statusBy && <> · {MFG_STATUS_AR[o.status]} بواسطة {o.statusBy} {when(o.statusAt!)}</>}</p>
      </Card>
      <Lines d={d} groups={groups} owedOnly={false} plan={{ cover: o.cover, target: o.target, lv: o.lv }} why={false} title={`أوردر تصنيع #${n} · ${dmy(o.day)}`} file={`أوردر-تصنيع-${n}-${o.day}.xlsx`} />
      {show && <PiecesSheet d={d} title={`أوردر تصنيع #${n} · ${ORDER_COLS.find((c) => c.key === show)!.label}`} sub={`${dmy(o.day)} · موديل موديل، والأكبر الأول. دوس على الموديل تشوف ألوانه ومقاساته.`}
        rows={orderPieces([o], p).filter((r) => r.v[show] > 0)} cols={ORDER_COLS} sortBy={show} onClose={() => setShow(null)} />}
      <Card title="ملاحظات" hint="بين المخزن والمصنع على الأوردر ده" className="print:hidden">
        {(o.notes ?? []).length ? <ul className="mb-3 grid gap-2">{(o.notes ?? []).map((x, i) => <li key={i} className="rounded-xl bg-lav px-3 py-2 text-sm"><b>{x.by}</b> <span className="num text-xs text-muted">{when(x.at)}</span><p className="mt-0.5 whitespace-pre-wrap">{x.text}</p></li>)}</ul> : <p className="mb-3 text-sm text-muted">لسه مفيش ملاحظات.</p>}
        {(factory || maker) && <div className="flex items-end gap-2"><NoteBox value={note} onChange={setNote} onSend={() => void send()} placeholder="اكتب ملاحظة (مثلًا: القماش الأحمر هيوصل الخميس)" /><Button variant="primary" disabled={!note.trim()} onClick={send}><Send className="size-4" /> إرسال</Button></div>}
      </Card>
    </div>
  );
}
