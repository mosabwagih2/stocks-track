import { useMemo, useState } from 'react';
import { Factory, Play, Printer, RefreshCw, Send, Lock, RotateCcw } from 'lucide-react';
import { useAct, useDerived, type Derived } from '@/femini/hooks/data';
import { buildMfg, canMakeMfg, useMfgProgress } from '@/femini/hooks/mfg';
import { repo } from '@/femini/data';
import { can } from '@/femini/data/cpanel/ops';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Kpi, Pill, Tabs, TableWrap, th, td } from '@/femini/components/ui';
import { ErrorBox } from '@/femini/components/shared';
import { Spinner } from '@/femini/components/Spinner';
import { Thumb } from '@/femini/components/Thumb';
import { fmt } from '@/femini/cn';
import { cairoDay, dmy, timeCairo } from '@/femini/domain/dates';
import { canRemake, MFG_STATUS_AR, mfgAge, mfgId, mfgNumbers, type MfgOrder, type MfgProgress } from '@/femini/domain/mfg';

/** day and time in Cairo */
const when = (iso: string) => `${dmy(cairoDay(iso))} ${timeCairo(iso)}`;
const ageLabel = (n: number) => (n === 0 ? 'النهارده' : n === 1 ? 'امبارح' : n === 2 ? 'أول امبارح' : `من ${n} يوم`);

/** One model's pieces as a colours × sizes table: what is asked, what came, what is left. */
function ModelGrid({ d, model, cells, why }: { d: Derived; model: string; cells: { sku: string; asked: number; got: number; why?: MfgOrder['lines'][number] }[]; why: boolean }) {
  const skus = cells.map((c) => ({ ...c, k: d.skuMap.get(c.sku) }));
  const sizes = d.snap.sizes.filter((z) => skus.some((c) => c.k?.size === z)).concat([...new Set(skus.map((c) => c.k?.size ?? '?'))].filter((z) => !d.snap.sizes.includes(z)));
  const colors = [...new Set(skus.map((c) => c.k?.color ?? '?'))];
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
                title={why && x.why ? `جاهز ${x.why.ready} · على أوردرات ${x.why.open} · بيتسحب ${x.why.rate} في اليوم · كان عند المصنع ${x.why.owed}` : undefined}>
                <b className="num text-[15px]">{left === 0 ? '✓' : fmt(left)}</b>
                {x.got > 0 && <div className="num text-[10px] text-muted">من {fmt(x.asked)}</div>}
                {why && x.why && <div className="mt-0.5 grid text-[10px] leading-tight whitespace-nowrap text-muted"><span>جاهز <span className="num">{x.why.ready}</span> · أوردرات <span className="num">{x.why.open}</span></span><span><span className="num">{x.why.rate}</span> في اليوم{x.why.owed ? <> · عند المصنع <span className="num">{x.why.owed}</span></> : null}</span></div>}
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
  const [why, setWhy] = useState(false); const [note, setNote] = useState('');
  const orders = useMemo(() => (d ? [...d.snap.mfg].sort((a, b) => b.day.localeCompare(a.day)) : []), [d]);
  const nums = useMemo(() => mfgNumbers(orders), [orders]);

  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d || !p) return <Spinner />;
  const maker = canMakeMfg(); const factory = can('mfg');
  const cur = orders.find((o) => o.id === sel) ?? orders[0];
  const today = orders.find((o) => o.id === mfgId(d.today));
  const openOrders = orders.filter((o) => o.status !== 'closed' && (p.sum[o.id]?.left ?? 0) > 0);
  const owedPcs = Object.values(p.owed).reduce((a, n) => a + n, 0);
  const preview = maker && (!today || canRemake(today, d.today, p.sum[today.id]?.got ?? 0)) ? buildMfg(d) : null;
  const make = () => preview && act(() => repo.saveMfg(preview), (r) => (r === 'new' ? `اتعمل أوردر التصنيع: ${preview.lines.length} صنف` : 'اتحسب أوردر النهارده تاني'));

  return (
    <>
      <PageHead title="التصنيع" sub="كل يوم بعد البيك أب السيستم بيعمل أوردر تصنيع لوحده: الأصناف اللي هتنقص والكمية اللي تكفّي. اللي بيتسلّم من المصنع بيتخصم من الأوردر تلقائي.">
        {maker && preview && preview.lines.length > 0 && <Button variant="primary" onClick={make}>{today ? <><RefreshCw className="size-4" /> احسب أوردر النهارده تاني</> : <><Factory className="size-4" /> اعمل أوردر النهارده</>}</Button>}
        <Button onClick={() => window.print()} disabled={!orders.length}><Printer className="size-4" /> طباعة</Button>
      </PageHead>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 print:hidden">
        <Kpi label="أوردر النهارده" value={today ? fmt(p.sum[today.id]?.asked ?? 0) : '—'} sub={today ? `${fmt(today.lines.length)} صنف · ${MFG_STATUS_AR[today.status]}` : d.snap.pickups.some((x) => x.date === d.today) ? 'مفيش حاجة محتاجة تتصنع' : 'بيتعمل بعد بيك أب النهارده'} onClick={today ? () => { setTab('day'); setSel(today.id); } : undefined} />
        <Kpi label="فاضل عند المصنع" value={fmt(owedPcs)} sub={`قطعة في ${fmt(openOrders.length)} أوردر`} tone={owedPcs ? 'warn' : 'good'} onClick={() => setTab('owed')} />
        <Kpi label="اتسلّم من المصنع" value={fmt(Object.values(p.sum).reduce((a, s) => a + s.got, 0))} sub="على أوردرات التصنيع كلها" />
        {maker ? <Kpi label="الأيام" value={`${d.snap.plan.cover} / ${d.snap.plan.target}`} sub="ناقص لو يكفي أقل من · يكفّي كام يوم (الإعدادات)" />
          : <Kpi label="أوردرات مفتوحة" value={fmt(openOrders.length)} sub="لسه فيها قطع ما اتسلّمتش" />}
      </div>

      {!orders.length ? <Card><Empty>{maker ? 'لسه مفيش أوردرات تصنيع. أول أوردر بيتعمل لوحده بعد بيك أب النهارده، أو اضغط «اعمل أوردر النهارده».' : 'لسه مفيش أوردرات تصنيع.'}</Empty></Card> : <>
        <Tabs value={tab} onChange={setTab} className="mb-4 print:hidden" tabs={[['day', 'أوردر كل يوم'], ['owed', `المطلوب من المصنع كله (${fmt(owedPcs)})`]]} />
        {tab === 'owed' ? (
          <>
            <Alert className="mb-3">كل اللي لسه ما اتسلّمش من أوردرات التصنيع المفتوحة، مجمّع بالموديل. ده اللي المصنع شغال عليه دلوقتي.</Alert>
            {owedPcs === 0 ? <Card><Empty>المصنع سلّم كل المطلوب.</Empty></Card> :
              <div className="grid gap-3 xl:grid-cols-2">{byModel(d, openOrders, p, true).map((g) => <ModelGrid key={g.model} d={d} model={g.model} cells={g.cells} why={false} />)}</div>}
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
          {cur && <OrderView d={d} o={cur} p={p} n={nums.get(cur.id) ?? 0} why={why} setWhy={setWhy} maker={maker} factory={factory} note={note} setNote={setNote} />}
        </div>}
      </>}
    </>
  );
}

function OrderView({ d, o, p, n, why, setWhy, maker, factory, note, setNote }: { d: Derived; o: MfgOrder; p: MfgProgress; n: number; why: boolean; setWhy: (v: boolean) => void; maker: boolean; factory: boolean; note: string; setNote: (v: string) => void }) {
  const act = useAct();
  const s = p.sum[o.id] ?? { asked: 0, got: 0, left: 0 };
  const groups = byModel(d, [o], p, false);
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
            {maker && <Button size="sm" variant={why ? 'primary' : 'default'} onClick={() => setWhy(!why)}>ليه الكميات دي؟</Button>}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <Kpi label="مطلوب" value={fmt(s.asked)} sub={`${fmt(o.lines.length)} صنف · ${fmt(groups.length)} موديل`} />
          <Kpi label="اتسلّم" value={fmt(s.got)} sub={s.asked ? `${Math.round((s.got / s.asked) * 100)}%` : undefined} tone={s.got >= s.asked ? 'good' : undefined} />
          <Kpi label="فاضل" value={fmt(o.status === 'closed' ? 0 : s.asked - s.got)} sub={o.status === 'closed' ? 'الأوردر اتقفل' : 'بيتخصم مع كل استلام'} tone={o.status !== 'closed' && s.asked - s.got > 0 ? 'warn' : 'good'} />
        </div>
        {why && maker && <p className="mt-3 text-xs text-muted print:hidden">تحت كل رقم: الجاهز وقت الحساب، والقطع اللي على أوردرات مفتوحة، وكام قطعة بتتسحب في اليوم، واللي كان لسه عند المصنع من أوردرات قبله. القطعة بتتطلب لو اللي فاضل منها يكفي أقل من {o.cover} يوم، والكمية تكفّي {o.target} يوم.</p>}
        <p className="mt-2 text-xs text-muted">اتعمل {when(o.at)} · {o.by}{o.statusBy && <> · {MFG_STATUS_AR[o.status]} بواسطة {o.statusBy} {when(o.statusAt!)}</>}</p>
      </Card>
      <div className="grid gap-3 xl:grid-cols-2 print:block print:space-y-3">{groups.map((g) => <ModelGrid key={g.model} d={d} model={g.model} cells={g.cells} why={why && maker} />)}</div>
      <Card title="ملاحظات" hint="بين المخزن والمصنع على الأوردر ده" className="print:hidden">
        {(o.notes ?? []).length ? <ul className="mb-3 grid gap-2">{(o.notes ?? []).map((x, i) => <li key={i} className="rounded-xl bg-lav px-3 py-2 text-sm"><b>{x.by}</b> <span className="num text-xs text-muted">{when(x.at)}</span><p className="mt-0.5 whitespace-pre-wrap">{x.text}</p></li>)}</ul> : <p className="mb-3 text-sm text-muted">لسه مفيش ملاحظات.</p>}
        {(factory || maker) && <div className="flex gap-2"><input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && note.trim()) void send(); }} placeholder="اكتب ملاحظة (مثلًا: القماش الأحمر هيوصل الخميس)" className="flex-1" maxLength={500} /><Button variant="primary" disabled={!note.trim()} onClick={send}><Send className="size-4" /> إرسال</Button></div>}
      </Card>
    </div>
  );
}
