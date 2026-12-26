import { addDays, dayDiff, dmy, dmyText, plainText } from '@/femini/domain/dates';
import { seesCollections, seesMoney } from '@/femini/access';
import { lineOf } from '@/femini/domain/lines';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, CalendarCheck, ShoppingBag, ArrowDownRight, ArrowLeft, ArrowUpRight, BarChart3, Bell, FileDown, FileSpreadsheet, PackageX, Sparkles, Store, Truck, Wallet } from 'lucide-react';
import { mkTaken, useDerived, type Taken } from '@/femini/hooks/data';
import { storeDaily } from '@/femini/domain/shop';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Pill, Seg, Sheet, TableWrap, Tip, th, td } from '@/femini/components/ui';
import { ErrorBox } from '@/femini/components/shared';
import { Thumb } from '@/femini/components/Thumb';
import { Spinner } from '@/femini/components/Spinner';
import { C, CompareArea, HBars, Heatmap, Pareto, ShareRows, Sparkline, StateDonut } from '@/femini/components/charts';
import { PERIODS, change, comparePeriods, exportExcel, lastDays, rangeDays, riskAlerts, shopRates, type AllRates, type ExportSheet, type Period, type Range, type RiskAlert } from '@/femini/insights-tools';
import { RateCell, RATE_HOW, READY_HOW, COVER_HOW, coverTip } from '@/femini/components/RateTip';
import { useNavigate } from '@/femini/router';
import { useToast } from '@/femini/components/toast';
import { useSearchParams } from '@/femini/router';
import { qty } from '@/femini/domain/ledger';
import { cairoDay, timeCairo } from '@/femini/domain/dates';
import { skuLabel } from '@/femini/domain/orders';
import { cn, fmt, pct } from '@/femini/cn';
import type { Derived } from '@/femini/hooks/data';
import { FinancialReport, financialSheets } from '@/femini/components/FinancialReport';
import { CollectionsView } from '@/femini/components/Collections';
import { MarketView } from '@/femini/components/Market';
import { useAllRates, useMarketData, useMarketView } from '@/femini/hooks/market';
import { marketDaily, marketDemand, MK_NAME, type Channel, type MkPiece, type Recipe } from '@/femini/domain/market';
import { Deferred } from '@/femini/components/Deferred';
import { WarehouseDayView } from '@/femini/components/WarehouseDay';
import { ShopSupplyView, shopSheets } from '@/femini/components/ShopSupply';
import { PeriodPicker } from '@/femini/components/PeriodPicker';
import { lateDays, lateLevel, warehouseDays } from '@/femini/domain/warehouseDay';
import { serverEdition } from '@/femini/data';
import { OpsSummary } from '@/femini/components/OpsSummary';
import { LateDot } from '@/femini/components/LateDot';
import { CancelSheet, OrderSheet } from '@/femini/components/OrderSheets';
import { ItemCard, ItemsDetail, OrdersDetail } from '@/femini/components/DetailSheets';
import { STAGNANT_DAYS, stagnantSkus } from '@/femini/domain/stagnant';
import type { Order } from '@/femini/domain/types';
import { settleSummary, type SettleSummary } from '@/femini/domain/settle';


const LINE_COLOR: Record<string, string> = { بانتي: C.accent, برا: C.scrap, شورت: C.factory, 'موديلات أخرى': C.dirty };
const topN = (o: Record<string, number>, n: number) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);

type Sec = 'summary' | 'market' | 'collect' | 'whday' | 'shop' | 'finance';
const SECTIONS: { id: Sec; label: string; icon: typeof BarChart3 }[] = [
  { id: 'summary', label: 'الملخص', icon: Sparkles },
  { id: 'collect', label: 'التحصيل', icon: Wallet },
  { id: 'whday', label: 'تقفيل اليوم', icon: CalendarCheck },
  { id: 'shop', label: 'توريد المحل', icon: Store },
  { id: 'finance', label: 'قيمة المخزون', icon: FileSpreadsheet },
];
/** the sections this person sees: collections and the day close are the admin's only */
const secs = () => SECTIONS.filter((s) => (seesCollections() || (s.id !== 'collect' && s.id !== 'whday')) && (seesMoney() || s.id !== 'finance'));
/** The parts of the summary, in reading order. Risk, demand and team were tabs of their own: their old links open here. */
type Part = 'trend' | 'blocked' | 'demand' | 'stock' | 'team';
const PARTS: { id: Part; label: string }[] = [
  { id: 'trend', label: 'الاتجاه' }, { id: 'blocked', label: 'المتوقف' },
  { id: 'demand', label: 'الطلب' }, { id: 'stock', label: 'المخزون' }, { id: 'team', label: 'الفريق' },
];
/** an old tab's address → the part of the summary that holds it now */
const OLD_TABS: Record<string, Part> = { risk: 'blocked', demand: 'demand', team: 'team' };

/**
 * Scrolls to a part of the summary and keeps it in place while the parts above it finish drawing (they fill in after the
 * first paint and change height). Stops at once if the person scrolls by hand.
 */
function jump(id: Part) {
  const el = () => document.getElementById(`part-${id}`);
  el()?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  let stop = false; const cancel = () => { stop = true; };
  const opts = { once: true, passive: true } as const;
  window.addEventListener('wheel', cancel, opts); window.addEventListener('touchstart', cancel, opts); window.addEventListener('keydown', cancel, opts);
  const t0 = performance.now();
  const step = () => {
    const x = el(); const t = performance.now() - t0;
    if (stop || !x || t > 2500) { window.removeEventListener('wheel', cancel); window.removeEventListener('touchstart', cancel); window.removeEventListener('keydown', cancel); return; }
    // after the smooth scroll had its time, put it back where it belongs if something above it grew or shrank
    if (t > 700) { const want = parseFloat(getComputedStyle(x).scrollMarginTop) || 0; if (Math.abs(x.getBoundingClientRect().top - want) > 8) x.scrollIntoView({ block: 'start' }); }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

type ChanPick = 'ALL' | 'VENDOOR' | 'STORE' | Channel;
const CHANS: [ChanPick, string][] = [['ALL', 'الكل'], ['VENDOOR', 'فيندور'], ['STORE', 'المحل'], ['AMAZON', 'أمازون'], ['NOON', 'نون']];
type Ch = 'VENDOOR' | 'STORE' | Channel;
type By = Record<Ch, number>;
const zeroBy = (): By => ({ VENDOOR: 0, STORE: 0, AMAZON: 0, NOON: 0 });
const CH_NAME: Record<Ch, string> = { VENDOOR: 'فيندور', STORE: 'المحل', AMAZON: 'أمازون', NOON: 'نون' };

/**
 * The summary's numbers for the chosen channels: the shop's orders (pickups) and Amazon / noon pieces from the sales sheet
 * (confirmed codes only, by order day, cancelled out).
 */
function useStats(d: Derived | null, range: Range | null, mkPieces: MkPiece[] | null, chan: ChanPick) {
  return useMemo(() => {
    if (!d || !range) return null;
    const { from, to } = range;
    const withShop = chan === 'ALL' || chan === 'VENDOOR'; const withStore = chan === 'ALL' || chan === 'STORE';
    const mkOn = (ch: Channel) => chan === 'ALL' || chan === ch;
    const mp = (mkPieces ?? []).filter((p) => p.state !== 'cancel' && mkOn(p.ch));
    // requested in the chosen window: orders whose pickup day is inside it (the same rule as the period comparison)
    const live = withShop ? d.snap.orders.filter((o) => { const pd = d.pickupDate.get(o.pickupId) ?? ''; return o.status !== 'cancelled' && pd >= from && pd <= to; }) : [];
    const pull: Record<string, number> = {}; const skuPull: Record<string, number> = {}; const byCh: Record<string, By> = {};
    const heat: Record<string, Record<string, number>> = {}; const heatColor: Record<string, Record<string, number>> = {};
    const add = (sku: string, ch: Ch, n: number) => {
      skuPull[sku] = (skuPull[sku] ?? 0) + n; (byCh[sku] ??= zeroBy())[ch] += n;
      const k = d.skuMap.get(sku); if (!k) return;
      pull[k.model] = (pull[k.model] ?? 0) + n;
      (heat[k.model] ??= {})[k.size] = (heat[k.model][k.size] ?? 0) + n;
      const cc = (heatColor[`${k.model}|${k.size}`] ??= {}); cc[k.color] = (cc[k.color] ?? 0) + n;
    };
    for (const o of live) for (const s of o.lines) add(s, 'VENDOOR', 1);
    for (const p of mp) if (p.date >= from && p.date <= to) add(p.sku, p.ch, p.qty);
    if (withStore) for (const p of d.storePieces) if (p.date >= from && p.date <= to) add(p.sku, 'STORE', p.qty);
    const pieces = Object.values(skuPull).reduce((a, n) => a + n, 0);
    const shipped = live.filter((o) => o.status === 'shipped');
    const sorted = Object.entries(pull).sort((a, b) => b[1] - a[1]); const total = sorted.reduce((a, x) => a + x[1], 0);
    let cum = 0, n80 = 0; for (const [, v] of sorted) { cum += v; n80++; if (cum / (total || 1) >= 0.8) break; }
    const byLine: Record<string, number> = {}; for (const [m, v] of sorted) byLine[lineOf(m)] = (byLine[lineOf(m)] ?? 0) + v;
    const neg = d.snap.skus.filter((s) => qty(d.snap.balances, s.id, 'READY') < 0);
    // pieces per day per item from the chosen channels: the shop's pull speed plus the marketplaces' over their last 14 days
    const dm = marketDemand(mp, d.today, 14, addDays(d.today, -3));
    const rate: Record<string, number> = {}; const open: Record<string, number> = {};
    for (const s of d.snap.skus) {
      const r = (withShop ? d.velocity[s.id] ?? 0 : 0) + (withStore ? d.storeVelocity[s.id] ?? 0 : 0) + (dm.velocity[s.id] ?? 0); if (r) rate[s.id] = r;
      const o = (withShop ? d.demand[s.id] ?? 0 : 0) + (dm.pending[s.id] ?? 0); if (o) open[s.id] = o;
    }
    // the last day each item was asked for on the marketplaces: an item that sells there is not stagnant
    const mkLast: Record<string, string> = {}; for (const p of [...mp, ...(withStore ? d.storePieces : [])]) if (!mkLast[p.sku] || p.date > mkLast[p.sku]) mkLast[p.sku] = p.date;
    // the real pieces behind `rate`, for its hover: only the channels picked
    const taken: Taken = { vendoor: withShop ? d.taken.vendoor : {}, vendoorDays: d.taken.vendoorDays, store: withStore ? d.taken.store : {}, storeDays: d.taken.storeDays, mk: mp.length ? mkTaken(dm) : null, mkDays: dm.span };
    const dead = stagnantSkus(d.snap.skus, d.snap.balances, withShop ? d.snap.orders : [], d.pickupDate, d.today, STAGNANT_DAYS, mkLast);   // ready stock not requested for 14+ days
    const stuckPcs = d.open.filter((o) => d.blocked.has(o.ref)).reduce((a, o) => a + o.lines.length, 0);
    // most requested variants with how long the ready stock lasts
    const hot = topN(skuPull, 40).map(([id, n]) => { const r = qty(d.snap.balances, id, 'READY'); const v = rate[id] ?? 0; return { id, n, ready: r, open: open[id] ?? 0, cover: v > 0 ? r / v : null }; });
    // ready stock per production line (now), for the demand / stock switch
    const stockLine: Record<string, number> = {}; for (const k of d.snap.skus) { const r = qty(d.snap.balances, k.id, 'READY'); if (r) stockLine[lineOf(k.model)] = (stockLine[lineOf(k.model)] ?? 0) + r; }
    return { chan, withShop, withStore, taken, live, pieces, shipped, sorted, total, n80, byLine, stockLine, pull, byCh, heat, heatColor, rate, open, neg, dead, stuckPcs, hot };
  }, [d, range, mkPieces, chan]);
}

export default function Insights() {
  const { d, isLoading, error } = useDerived();
  const [sp, setSp] = useSearchParams();
  const tabP = sp.get('tab') ?? '';
  const sec = (secs().some((s) => s.id === tabP) ? tabP : 'summary') as Sec;
  const navTo = useNavigate();
  useEffect(() => { if (tabP === 'market') navTo('/market'); }, [tabP]);   // eslint-disable-line react-hooks/exhaustive-deps   // Amazon / noon has its own page now
  // an old address (?tab=risk / demand / team) opens the summary at that part, and the address becomes the summary's
  const oldPart = OLD_TABS[tabP] ?? null;
  useEffect(() => {
    if (!oldPart || !d) return;
    const p = new URLSearchParams(sp); p.delete('tab'); setSp(p, { replace: true });
    // not cancelled by the re-render that the new address brings (that would drop the jump); harmless if the page closed
    setTimeout(() => jump(oldPart), 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oldPart, !!d]);
  const go = (v: Sec) => { const p = new URLSearchParams(sp); if (v === 'summary') p.delete('tab'); else p.set('tab', v); setSp(p, { replace: true }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const period = (PERIODS.find((x) => String(x) === sp.get('p')) ?? 14) as Period;
  // a chosen date range (from / to in the address) replaces the ready-made periods
  const iso = /^\d{4}-\d{2}-\d{2}$/; const fromP = sp.get('from') ?? '', toP = sp.get('to') ?? '';
  const custom = !!d && iso.test(fromP) && iso.test(toP) && fromP <= toP && toP <= d.today;
  const range = useMemo<Range | null>(() => (d ? (custom ? { from: fromP, to: toP } : lastDays(d.today, period)) : null), [d, custom, fromP, toP, period]);
  const days = range ? rangeDays(range) : period;
  const rangeLabel = custom ? `${fromP} → ${toP} (${days} يوم)` : `آخر ${period} يوم`;
  // one place that writes the range: the last N days up to today keep the short address (?p=N)
  const setRange = (r: Range) => {
    const p = new URLSearchParams(sp); const n = rangeDays(r);
    p.delete('from'); p.delete('to'); p.delete('p');
    if (r.to === d?.today && (PERIODS as readonly number[]).includes(n)) { if (n !== 14) p.set('p', String(n)); }
    else { p.set('from', r.from); p.set('to', r.to); }
    setSp(p, { replace: true });
  };
  const setParam = (k: string, v: string | null) => { const p = new URLSearchParams(sp); if (v === null) p.delete(k); else p.set(k, v); setSp(p, { replace: true }); };
  // which channels the summary counts (remembered in this browser); Amazon / noon only once the sales sheet answered
  const mk = useMarketData(); const mv = useMarketView(d, mk.data);
  // the first day with anything to show (moves, pickups, Amazon / noon orders): «كل المدة» starts there
  const first = useMemo(() => { if (!d) return undefined; let f = d.today; const see = (x?: string) => { if (x && x < f) f = x; };
    for (const m of d.snap.moves) see(m.date); for (const p of d.snap.pickups) see(p.date); for (const l of mk.data?.lines ?? []) see(l.date); return f; }, [d, mk.data]);
  const [chanPick, setChanState] = useState<ChanPick>(() => { try { const v = localStorage.getItem('femini-insights-chan'); return (CHANS.some(([k]) => k === v) ? v : 'ALL') as ChanPick; } catch { return 'ALL'; } });
  const setChan = (v: ChanPick) => { setChanState(v); try { localStorage.setItem('femini-insights-chan', v); } catch { /* private mode */ } };
  // without the sales sheet Amazon / noon cannot be picked: the shop's channels stay
  const chan: ChanPick = mv || chanPick === 'ALL' || chanPick === 'VENDOOR' || chanPick === 'STORE' ? chanPick : 'ALL';
  const st = useStats(d, range, mv?.pieces ?? null, chan);
  const cmp = useMemo(() => (d && range ? comparePeriods(d, range) : null), [d, range]);
  // the trend with the chosen channels: the shop's days plus the marketplaces' (orders by order day; leaving: noon by its shipping day, Amazon by its order day)
  const trend = useMemo(() => {
    if (!cmp || !d) return null;
    const recipes = new Map<string, Recipe>((d.snap.recipes ?? []).map((r) => [r.id, r]));
    const n = cmp.curDays.length; const withShop = chan === 'ALL' || chan === 'VENDOOR'; const withStore = chan === 'ALL' || chan === 'STORE';
    const chs: Channel[] = chan === 'ALL' ? ['AMAZON', 'NOON'] : chan === 'AMAZON' || chan === 'NOON' ? [chan] : [];
    const mix = (days: typeof cmp.curDays, from: string) => {
      const m = mk.data && chs.length ? marketDaily(mk.data.lines, recipes, from, n) : null;
      // the shop's supplies leave the day they are written: asked and left are the same
      const st = withStore ? storeDaily(d.storePieces, from, n) : null;
      return days.map((r, i) => { const x = m?.[i]; const y = st?.[i]; const sv = (k: 'req' | 'pcs' | 'ship' | 'shipPcs') => (y ? (k === 'req' || k === 'ship' ? y.req : y.pcs) : 0); const s = (k: 'req' | 'pcs' | 'ship' | 'shipPcs') => (withShop ? r[k] : 0) + sv(k) + (x ? chs.reduce((a, c) => a + x[k][c], 0) : 0); return { day: r.day, req: s('req'), pcs: s('pcs'), ship: s('ship'), shipPcs: s('shipPcs') }; });
    };
    return { ...cmp, curDays: mix(cmp.curDays, cmp.cur.from), prevDays: mix(cmp.prevDays, cmp.prev.from) };
  }, [cmp, d, chan, mk.data]);
  const rates = useAllRates(d);
  const alerts = useMemo(() => (d && cmp ? riskAlerts(d, cmp, rates ?? undefined) : []), [d, cmp, rates]);
  const late = useMemo(() => (d && seesCollections() ? lateDays(d.snap, d.today) : null), [d]);   // open warehouse days that have waited too long
  const toast = useToast();
  const sheetP = sp.get('sheet') as Kind | null; const sheet = sheetP && SHEETS.includes(sheetP) ? sheetP : null;
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d || !st || !cmp) return <Spinner />;
  const counts: Partial<Record<Sec, number>> = {};
  const secLabel = secs().find((x) => x.id === sec)?.label ?? 'الملخص';
  const periodLabel = dmyText(sec === 'finance' ? `الرسوم من ${cmp.cur.from} لـ ${cmp.cur.to} · جدول القيمة بالأرصدة الحالية حتى ${d.today} وسعر التوريد المسجل حاليًا` : `${custom ? 'من' : `آخر ${period} يوم`} (${cmp.cur.from} → ${cmp.cur.to}) مقارنةً بـ ${cmp.prev.from} → ${cmp.prev.to}`);
  const filters = 'بدون فلاتر إضافية';
  const doExcel = () => exportExcel({ section: secLabel, period: plainText(periodLabel), filters, date: d.today }, buildSheets(sec, d, st, cmp, alerts))
    .then(() => toast('تم تصدير ملف Excel'), () => toast('تعذّر التصدير', { tone: 'err' }));
  return (
    <>
      <PageHead title="التحليلات" sub="إيه اللي بيتباع، وإيه اللي هيخلص، وإيه اللي محتاج قرار.">
        {!d.velocityOK && <Pill tone="warn">بيانات {d.days} يوم فقط · السرعة تقديرية</Pill>}
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button onClick={doExcel}><FileSpreadsheet className="size-4" /> Excel</Button>
          <Button onClick={() => window.print()}><FileDown className="size-4" /> PDF</Button>
        </div>
      </PageHead>
      <div className="mb-4 hidden rounded-xl border border-line p-3 text-xs print:block">
        <b>Fémini Stock · تقرير التحليلات — {secLabel}</b>
        <div>الفترة: {periodLabel}</div><div>الفلاتر: {filters}</div><div>تاريخ التصدير: {dmy(d.today)}</div>
      </div>

      {/* the tabs and the dates stay in front while scrolling; the dates drive every section of the page */}
      <div className="print:hidden sticky top-[57px] z-10 -mx-1 mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/90 p-1 shadow-card backdrop-blur">
      <nav aria-label="أقسام التحليلات" className="grid min-w-0 flex-[1_1_34rem] grid-cols-5 gap-1 sm:ltr:grid-cols-[repeat(5,auto)]">
        {secs().map(({ id, label, icon: Icon }) => (
          <Button key={id} variant={sec === id ? 'primary' : 'ghost'} onClick={() => go(id)} aria-pressed={sec === id}
            className={cn('group flex h-auto items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition sm:ltr:gap-1.5 sm:ltr:px-2 sm:ltr:text-[13px] max-sm:flex-col max-sm:gap-1 max-sm:px-1 max-sm:py-2 max-sm:text-[11px] max-sm:leading-tight', sec === id ? 'bg-accent text-on-accent' : 'text-ink hover:bg-lav')}>
            <Icon className="size-[18px] shrink-0" />
            {/* the count sits right next to its own label, so it cannot be read as the neighbour's */}
            <span className="inline-flex min-w-0 items-center gap-1.5"><span className="truncate max-sm:whitespace-normal max-sm:text-center">{label}</span>{counts[id] ? <span aria-label={`${counts[id]} عاجل`} className={cn('grid min-w-5 place-items-center rounded-full px-1.5 font-mono text-[11px] leading-5', sec === id ? 'bg-on-accent/25' : 'bg-crit text-on-accent')}>{counts[id]}</span> : null}{id === 'whday' && late ? <LateDot level={late.level} late={late.late} /> : null}</span>
          </Button>
        ))}
      </nav>
      {range && <div className="ms-auto flex shrink-0 items-center max-sm:w-full max-sm:justify-center"><PeriodPicker value={range} today={d.today} first={first} onChange={setRange} /></div>}
      </div>

      {sec === 'summary' && (
        <div className="grid gap-8">
          <div className="print:hidden -mt-1 grid gap-2">
            <p className="text-[11px] text-muted"><i className="me-1 inline-block size-2 rounded-full bg-chart-primary align-middle" />الحالية <span className="num" dir="ltr">{cmp.cur.from} → {cmp.cur.to}</span><span className="mx-2 text-line">|</span><i className="me-1 inline-block size-2 rounded-full bg-chart-previous align-middle" />للمقارنة <span className="num" dir="ltr">{cmp.prev.from} → {cmp.prev.to}</span></p>
            <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted">القنوات:</span><Seg label="القنوات" value={chan} onChange={setChan} options={mv ? CHANS : CHANS.slice(0, 3)} />{(chan === 'ALL' || chan === 'STORE') && <span className="text-[11px] text-muted">المحل بتاريخ مستند التوريد{mv && chan === 'ALL' ? '، و' : ''}</span>}{mv && (chan === 'ALL' || chan === 'AMAZON' || chan === 'NOON') && <span className="text-[11px] text-muted">أمازون ونون بيوم الطلب، والقطع من الأكواد المتأكدة بس</span>}</div>
            <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
              <span className="shrink-0 self-center pe-1 text-xs text-muted">انتقل إلى:</span>
              {PARTS.filter((x) => x.id !== 'blocked' || d.open.some((o) => d.blocked.has(o.ref))).map((x) => <button key={x.id} type="button" onClick={() => jump(x.id)} className="shrink-0 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-accent/50 hover:bg-lav">{x.label}</button>)}
            </div>
          </div>
          {serverEdition && <OpsSummary />}
          <Trend cmp={trend ?? cmp} period={days} />
          {d.open.some((o) => d.blocked.has(o.ref)) && <Block id="blocked" n={2} title="الأوردرات المتوقفة" hint="ناقص فيها صنف"><Deferred minHeight={320}><Blocked d={d} /></Deferred></Block>}
          <Block id="demand" n={3} title="الطلب" hint={rangeLabel}><Deferred minHeight={600}><Demand d={d} st={st} /></Deferred></Block>
          <Block id="stock" n={4} title="المخزون" hint="الوضع دلوقتي"><Deferred minHeight={520}><StockPart d={d} st={st} /></Deferred></Block>
          <Block id="team" n={5} title="الفريق" hint="الشحن المسجّل لكل موظف"><Deferred minHeight={420}><Team d={d} st={st} range={range} /></Deferred></Block>
        </div>
      )}
      {sheet && <InsightSheet d={d} st={st} kind={sheet} range={null} rates={rates ?? shopRates(d)} onClose={() => setParam('sheet', null)} />}
      {sec === 'collect' && range && <CollectionsView d={d} from={range.from} to={range.to} />}
      {sec === 'whday' && range && <WarehouseDayView d={d} from={range.from} to={range.to} />}
      {sec === 'shop' && range && <ShopSupplyView d={d} from={range.from} to={range.to} />}
      {sec === 'finance' && range && <FinancialReport s={d.snap} from={range.from} to={range.to} />}
    </>
  );
}

type Stats = NonNullable<ReturnType<typeof useStats>>;
/** no range = everything */
const inRange = (r: Range | null, day: string) => !r || (day >= r.from && day <= r.to);

type Cmp = ReturnType<typeof comparePeriods>;

/** Change vs the previous period. `upIsGood=false` for metrics where growth is bad. */
function Delta({ cur, prev, upIsGood = true, suffix = '' }: { cur: number; prev: number; upIsGood?: boolean; suffix?: string }) {
  const c = change(cur, prev);
  if (c === null) return <span className="text-[11px] text-muted">لا توجد بيانات للفترة السابقة</span>;
  const good = c === 0 ? null : (c > 0) === upIsGood; const Icon = c >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-muted">
      <span className={cn('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-mono font-semibold', good === null ? 'bg-lav text-muted' : good ? 'bg-good-bg text-good' : 'bg-crit-bg text-crit')}><Icon className="size-3" />{c > 0 ? '+' : ''}{c}%</span>
      مقابل {fmt(prev)}{suffix} في الفترة السابقة
    </span>
  );
}

function Stat({ icon: Icon, label, value, sub, tone = 'accent', children, onClick }: { icon: typeof BarChart3; label: string; value: ReactNode; sub?: ReactNode; tone?: 'accent' | 'good' | 'warn' | 'crit'; children?: ReactNode; /** opens the detail behind the number */ onClick?: () => void }) {
  const t = { accent: 'bg-accent-soft text-accent', good: 'bg-good-bg text-good', warn: 'bg-warn-bg text-warn', crit: 'bg-crit-bg text-crit' }[tone];
  const cls = 'fade-up group relative flex min-h-[132px] flex-col rounded-2xl border border-line bg-surface p-4 shadow-card';
  const body = (
    <>
      <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium text-muted">{label}</span><span className={cn('grid size-7 shrink-0 place-items-center rounded-lg', t)}><Icon className="size-3.5" /></span></div>
      <b className="num mt-2 text-[28px] leading-none font-semibold tracking-tight">{value}</b>
      {sub && <span className="mt-1.5 text-xs text-muted">{sub}</span>}
      {children && <div className="mt-auto pt-2">{children}</div>}
      {onClick && <ArrowLeft aria-hidden="true" className="absolute bottom-3 end-3 size-4 text-muted opacity-0 transition group-hover:opacity-100 print:hidden" />}
    </>
  );
  return onClick ? <button type="button" onClick={onClick} className={cls + ' w-full cursor-pointer text-start transition hover:border-accent/50 hover:shadow-md'}>{body}</button> : <div className={cls}>{body}</div>;
}

type Kind = 'rate' | 'pieces' | 'shipped' | 'cancelled' | 'blocked' | 'old' | 'neg' | 'dead' | 'out' | 'low' | 'team';
/** the item lists an alert opens straight from its address (?sheet=…), from this page or from the bell */
const SHEETS: Kind[] = ['out', 'low', 'neg', 'dead'];
/** The detail behind a card of the analytics: the orders or the items the number is made of. */
function InsightSheet({ d, st, kind, range, rates = shopRates(d), onClose }: { d: Derived; st: Stats; kind: Kind; range: Range | null; rates?: AllRates; onClose: () => void }) {
  const pd = (o: Order) => d.pickupDate.get(o.pickupId) ?? '';
  const dateCol = { head: 'تاريخ البيك أب', cell: (o: Order) => <span className="num">{dmy(pd(o)) || '—'}</span> };
  const shipCol = { head: 'اتشحن', cell: (o: Order) => <span className="num">{o.shippedAt ? `${cairoDay(o.shippedAt)} · ${timeCairo(o.shippedAt)}` : '—'}</span> };
  const label = range ? `${range.from} → ${range.to}` : '';
  if (kind === 'rate') return <OrdersDetail d={d} title="نسبة الشحن" hint={`أوردرات الفترة ${label}: اتشحن منها ${fmt(st.shipped.length)} من ${fmt(st.live.length)}.`} orders={st.live} onClose={onClose}
    chips={[{ id: 'shipped', label: 'مشحون', test: (o) => o.status === 'shipped' }, { id: 'wait', label: 'لسه', test: (o) => o.status !== 'shipped' }]} cols={[dateCol, shipCol]} />;
  if (kind === 'pieces') return <OrdersDetail d={d} title="القطع المطلوبة" hint={`${fmt(st.pieces)} قطعة في ${fmt(st.live.length)} أوردر · ${label}`} orders={st.live} startTab="items" onClose={onClose} cols={[dateCol]} />;
  if (kind === 'shipped') return <OrdersDetail d={d} title="القطع المشحونة" hint={`${fmt(st.shipped.reduce((a, o) => a + o.lines.length, 0))} قطعة في ${fmt(st.shipped.length)} أوردر · ${label}`} orders={st.shipped} startTab="items" onClose={onClose} cols={[dateCol, shipCol]} />;
  if (kind === 'cancelled') {
    const inRange = d.snap.orders.filter((o) => o.status === 'cancelled' && (!range || (pd(o) >= range.from && pd(o) <= range.to)));
    return <OrdersDetail d={d} title="الأوردرات الملغاة" hint={`أوردرات ألغيت في الفترة ${label}، بسبب وتاريخ كل إلغاء.`} orders={inRange} onClose={onClose}
      cols={[dateCol, { head: 'السبب', cell: (o) => <span className="text-xs">{o.cancel?.reason || '—'}</span> }, { head: 'ألغاه', cell: (o) => <span className="text-xs">{o.cancel ? `${o.cancel.by} · ${cairoDay(o.cancel.at)}` : '—'}</span> }]} />;
  }
  if (kind === 'blocked') {
    const bl = d.open.filter((o) => d.blocked.has(o.ref));
    return <OrdersDetail d={d} title="متوقف بسبب المخزون الآن" hint="الأوردرات اللي ناقص فيها صنف، والصنف الناقص جنب كل واحد." orders={bl} onClose={onClose}
      cols={[dateCol, { head: 'الناقص', cell: (o) => <span className="text-xs text-crit">{(d.blocked.get(o.ref) ?? []).map((x) => `${skuLabel(d.skuMap, x.sku)} (${x.short})`).join('، ')}</span> }]} />;
  }
  if (kind === 'old') return <OrdersDetail d={d} title="من أيام سابقة" hint="أوردرات اتطلبت قبل النهارده ولسه ما اتشحنتش، الأقدم أول." orders={d.open.filter((o) => pd(o) < d.today).sort((a, b) => pd(a).localeCompare(pd(b)))} onClose={onClose}
    cols={[dateCol, { head: 'عمره', cell: (o) => <span className="num">{dayDiff(pd(o), d.today)} يوم</span> }]} />;
  if (kind === 'neg') return <ItemsDetail d={d} title="الرصيد السالب" hint="أصناف شُحن منها أكتر من الرصيد. محتاجة جرد." head={['الجاهز', 'مطلوب مفتوح']} empty="مفيش رصيد سالب."
    rows={st.neg.map((s) => ({ sku: s.id, cells: [<b key="r" className="text-crit">{fmt(qty(d.snap.balances, s.id, 'READY'))}</b>, fmt(d.demand[s.id] ?? 0)] }))} onClose={onClose} />;
  if (kind === 'dead') return <ItemsDetail d={d} title="الأصناف الراكدة" hint={`رصيد جاهز لم يُطلب من ${STAGNANT_DAYS} يوم أو أكتر (بتاريخ البيك أب)، الأكبر رصيدًا أول.`} head={['جاهز', 'آخر طلب', 'من كام يوم']} empty="مفيش أصناف راكدة."
    rows={st.dead.map((x) => ({ sku: x.sku, cells: [fmt(x.ready), x.last || 'لم يُطلب أبدًا', x.idle === null ? '—' : `${x.idle} يوم`] }))} onClose={onClose} />;
  if (kind === 'out') {
    const xs = d.snap.skus.filter((s) => qty(d.snap.balances, s.id, 'READY') <= 0 && (rates.open[s.id] ?? 0) > 0).sort((a, b) => (rates.open[b.id] ?? 0) - (rates.open[a.id] ?? 0));
    return <ItemsDetail d={d} title="أصناف نفدت وعليها طلب مفتوح" hint={`مفيش منها جاهز، وفي أوردرات مستنياها${rates.withMarket ? ' (فيندور، وأمازون ونون اللي لسه ماخرجتش)' : ''}. الأكتر طلبًا أول.`} head={['الجاهز', 'مطلوب مفتوح']} empty="مفيش أصناف نفدت وعليها طلب."
      rows={xs.map((s) => ({ sku: s.id, cells: [<b key="r" className="text-crit">{fmt(qty(d.snap.balances, s.id, 'READY'))}</b>, fmt(rates.open[s.id] ?? 0)] }))} onClose={onClose} />;
  }
  if (kind === 'low') {
    const xs = d.snap.skus.map((s) => { const r = qty(d.snap.balances, s.id, 'READY'); const v = rates.rate[s.id] ?? 0; return { s, r, v, c: v > 0 ? r / v : Infinity }; }).filter((x) => x.r > 0 && x.v > 0 && x.c < 3).sort((a, b) => a.c - b.c);
    return <ItemsDetail d={d} title="أصناف تكفي أقل من 3 أيام" hint={`بسرعة السحب الحالية من كل القنوات${d.velocityOK ? '' : ' (تقديرية)'}، الأقل أول.`} head={[{ label: 'الجاهز', tip: READY_HOW }, { label: 'سحب في اليوم', tip: RATE_HOW }, { label: 'يكفي', tip: COVER_HOW }]} empty="مفيش أصناف قربت تخلص."
      rows={xs.map((x) => ({ sku: x.s.id, cells: [fmt(x.r), <RateCell key="v" t={rates.taken} sku={x.s.id} rate={x.v} />, <Tip key="c" tip={coverTip(x.r, x.v)}><Pill tone={x.c < 1 ? 'crit' : 'warn'}>{x.c < 1 ? 'أقل من يوم' : `${Math.floor(x.c)} يوم`}</Pill></Tip>] }))} onClose={onClose} />;
  }
  // team: every shipped order with who scanned it
  const shipped = d.snap.orders.filter((o) => o.status === 'shipped' && o.shippedBy && inRange(range, o.shippedAt ? cairoDay(o.shippedAt) : '')).sort((a, b) => (b.shippedAt ?? '').localeCompare(a.shippedAt ?? ''));
  const who = [...new Set(shipped.map((o) => o.shippedBy as string))];
  return <OrdersDetail d={d} title="الأوردرات المشحونة" hint={`الأوردرات اللي خرجت بالإسكان${range ? ` من ${range.from} لـ ${range.to}` : ''}، والموظف اللي سجّلها.`} orders={shipped} onClose={onClose}
    chips={who.map((w) => ({ id: w, label: w, test: (o: Order) => o.shippedBy === w }))} cols={[{ head: 'الموظف', cell: (o) => o.shippedBy }, shipCol]} />;
}

function Ring({ value }: { value: number }) {
  const r = 16, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 40 40" className="size-8 -rotate-90" role="img" aria-label={`نسبة الشحن ${value}%`}><circle cx="20" cy="20" r={r} fill="none" stroke="var(--chart-track)" strokeWidth="3" />
      <circle cx="20" cy="20" r={r} fill="none" stroke="var(--chart-secondary)" strokeWidth="3" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} className="transition-all duration-700 motion-reduce:transition-none" /></svg>
  );
}

/** A numbered part of the summary: a small heading over its content, so the page reads top-down in blocks. */
function Block({ id, n, title, hint, children }: { id: Part; n: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section id={`part-${id}`} aria-labelledby={`part-${id}-h`} className="grid scroll-mt-36 gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line pb-2">
        <span className="grid size-6 place-items-center rounded-lg bg-accent-soft font-mono text-xs font-semibold text-accent">{n}</span>
        <h2 id={`part-${id}-h`} className="font-display text-lg font-semibold">{title}</h2>{hint && <span className="text-xs text-muted">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/** the orders that cannot leave for a missing item, and the items that block them most: every row opens its details */
function Blocked({ d }: { d: Derived }) {
  const [openRef, setOpenRef] = useState<string | null>(null); const [cancelRef, setCancelRef] = useState<string | null>(null); const [item, setItem] = useState<string | null>(null);
  const bl = d.open.filter((o) => d.blocked.has(o.ref));
  const bv: Record<string, number> = {}; for (const o of bl) for (const x of d.blocked.get(o.ref) ?? []) bv[x.sku] = (bv[x.sku] ?? 0) + 1;
  const ks = Object.entries(bv).sort((a, b) => b[1] - a[1]);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <Card title={`الأوردرات المتوقفة (${fmt(bl.length)})`}><TableWrap maxHeight="17rem"><table className="text-sm"><thead><tr>{['البوليصة', 'تاريخ البيك أب', 'قطع', 'الناقص فيه'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>{bl.map((o) => <tr key={o.ref} className="cursor-pointer hover:bg-lav" onClick={() => setOpenRef(o.ref)}><td className={td + ' font-mono text-accent'}>{o.ref}</td><td className={td + ' font-mono text-muted'}>{dmy(d.pickupDate.get(o.pickupId)) || '—'}</td><td className={td + ' font-mono'}>{o.lines.length}</td><td className={td}>{(d.blocked.get(o.ref) ?? []).map((x) => <span key={x.sku} className="m-0.5 inline-block"><Pill tone="crit">{skuLabel(d.skuMap, x.sku)} ×{x.short}</Pill></span>)}</td></tr>)}</tbody></table></TableWrap></Card>
      <Card title="الأصناف اللي موقفاهم" hint="توفيرها يحرّك أوردرات أكتر"><HBars maxRows={5} rows={ks.map(([s, n]) => ({ label: skuLabel(d.skuMap, s), value: n }))} color={C.scrap} unit="أوردر متوقف" onPick={(i) => setItem(ks[i][0])} /></Card>
      {openRef && <OrderSheet d={d} orderRef={openRef} onClose={() => setOpenRef(null)} onCancel={(c) => { setOpenRef(null); setCancelRef(c); }} />}
      {cancelRef && <CancelSheet d={d} initial={cancelRef} onClose={() => setCancelRef(null)} />}
      {item && <ItemCard d={d} sku={item} onClose={() => setItem(null)} />}
    </div>
  );
}

/** 3 · this period against the one before */
function Trend({ cmp, period }: { cmp: Cmp; period: number }) {
  const [metric, setMetric] = useState<'pcs' | 'req' | 'ship'>('req');
  const series = cmp.curDays.map((r, i) => ({ day: r.day, cur: r[metric], prev: cmp.prevDays[i]?.[metric] ?? 0 }));
  return (
    <Block id="trend" n={1} title="الاتجاه" hint={`${period} يوم مقابل ${period} يوم`}>
      <Deferred minHeight={380}>
      <Card title="الفترة الحالية مقابل السابقة" action={<span className="print:hidden"><Seg value={metric} onChange={setMetric} options={[['req', 'أوردرات'], ['pcs', 'قطع مطلوبة'], ['ship', 'مشحون']]} /></span>}>
        <CompareArea data={series} />
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted"><span><i className="me-1.5 inline-block size-2.5 rounded-full bg-chart-primary" />الحالية (<span dir="ltr">{cmp.cur.from} → {cmp.cur.to}</span>)</span><span><i className="me-1.5 inline-block h-0.5 w-4 border-t-2 border-dashed border-chart-previous align-middle" /> السابقة (<span dir="ltr">{cmp.prev.from} → {cmp.prev.to}</span>)</span></div>
      </Card>
      </Deferred>
    </Block>
  );
}

/** 4 · demand: the 80/20 models with the lines, the variants to make first, and the model × size map */
function Demand({ d, st }: { d: Derived; st: Stats }) {
  const [model, setModel] = useState<string | null>(null); const [item, setItem] = useState<string | null>(null);
  // pieces requested per model x size, and per colour inside each cell (shown on hover), from the chosen channels
  const m = st.heat; const byColor = st.heatColor;
  const models = Object.keys(m).sort((a, b) => (st.pull[b] ?? 0) - (st.pull[a] ?? 0)).slice(0, 14); const sizes = d.snap.sizes.filter((z) => models.some((x) => m[x][z]));
  if (!st.pieces) return <Card><Empty>مفيش طلبات في الفترة دي.</Empty></Card>;
  return (
    <div className="grid gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card title="باريتو 80/20: الموديلات الأكثر طلبًا" hint={`${st.n80} موديل = 80% من الطلب`}><Pareto pull={st.pull} limit={200} maxRows={5} onPick={setModel} /></Card>
        <LineCard d={d} st={st} />
      </div>
      <Card title="الأصناف الأكثر طلبًا" hint="مع الرصيد الجاهز ويكفي كام يوم">
        <TableWrap maxHeight="19rem"><table className="text-sm"><thead><tr>{['', 'الصنف', 'مطلوب', 'طلب مفتوح', 'جاهز', 'يكفي'].map((h) => <th key={h} className={th}>{h === 'جاهز' ? <Tip tip={READY_HOW}>{h}</Tip> : h === 'يكفي' ? <Tip tip={COVER_HOW}>{h}</Tip> : h === 'مطلوب' ? <Tip tip="القطع اللي اتطلبت في الفترة المختارة من القنوات المختارة (فيندور بتاريخ البيك أب، المحل بتاريخ التوريد، أمازون ونون بيوم الطلب).">{h}</Tip> : h === 'طلب مفتوح' ? <Tip tip="قطع على أوردرات لسه ما اتشحنتش: أوردرات فيندور المفتوحة، وأمازون ونون اللي لسه ماخرجتش.">{h}</Tip> : h}</th>)}</tr></thead>
          <tbody>{st.hot.map((r, i) => { const k = d.skuMap.get(r.id); return (
            <tr key={r.id} className="cursor-pointer hover:bg-lav" onClick={() => setItem(r.id)}><td className={td + ' w-10 font-mono text-muted'}>{i + 1}</td>
              <td className={td}><span className="flex items-center gap-2"><Thumb model={k ? d.modelMap.get(k.model) : undefined} size={36} />{skuLabel(d.skuMap, r.id)}</span></td>
              <td className={td + ' font-mono font-semibold'}>{fmt(r.n)}</td><td className={td + ' font-mono'}>{fmt(r.open)}</td><td className={td + ' font-mono'}>{fmt(r.ready)}</td>
              <td className={td}>{r.cover === null ? <span className="text-muted">—</span> : <Tip tip={coverTip(r.ready, st.rate[r.id] ?? 0)}><Pill tone={r.cover < 7 ? 'crit' : r.cover < 14 ? 'warn' : 'good'}>{Math.floor(r.cover)} يوم</Pill></Tip>}</td></tr>); })}</tbody></table></TableWrap>
      </Card>
      <Card title="خريطة الطلب: الموديل × المقاس" hint="أعلى 14 موديل"><Heatmap models={models} sizes={sizes} value={(x, z) => m[x][z] ?? 0} total={(x) => st.pull[x] ?? 0} breakdown={(x, z) => Object.entries(byColor[`${x}|${z}`] ?? {}).sort((p, q) => q[1] - p[1]).map(([label, n]) => ({ label, n }))} /></Card>
      {model && <ModelDetail d={d} st={st} model={model} view="demand" onClose={() => setModel(null)} />}
      {item && <ItemCard d={d} sku={item} onClose={() => setItem(null)} />}
    </div>
  );
}

/** 5 · the stock now: by state, how long the ready stock lasts, and what is not selling */
function StockPart({ d, st }: { d: Derived; st: Stats }) {
  const [bucket, setBucket] = useState<string | null>(null); const [item, setItem] = useState<string | null>(null);
  const buckets: Record<string, number> = { 'أقل من 3 أيام': 0, '3 - 7': 0, '7 - 14': 0, '14 - 30': 0, 'أكثر من 30': 0, 'بدون طلب': 0 };
  const members: Record<string, string[]> = {};   // the items of each group, to open it
  for (const s of d.snap.skus) { const r = qty(d.snap.balances, s.id, 'READY'); if (!r && !st.open[s.id]) continue; const v = st.rate[s.id]; const key = !v ? 'بدون طلب' : (() => { const c = r / v; return c < 3 ? 'أقل من 3 أيام' : c < 7 ? '3 - 7' : c < 14 ? '7 - 14' : c < 30 ? '14 - 30' : 'أكثر من 30'; })(); buckets[key]++; (members[key] ??= []).push(s.id); }
  const tones = [C.scrap, C.scrap, C.dirty, C.ready, C.factory, C.muted];
  return (
    <div className="grid gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="المخزون حسب الحالة"><StateDonut d={d} compact /></Card>
        <Card title="الأصناف حسب أيام التغطية" hint={d.velocityOK ? 'الجاهز يكفي كام يوم بسرعة السحب · اضغط على مجموعة' : 'تقديري'}><HBars rows={Object.entries(buckets).map(([k, v], i) => ({ label: k, value: v, color: tones[i] }))} unit="صنف" onPick={(i) => setBucket(Object.keys(buckets)[i])} /></Card>
      </div>
      <Card title="أكبر الأصناف الراكدة" hint={`رصيد جاهز ما اتطلبش من ${STAGNANT_DAYS} يوم أو أكتر · ${fmt(st.dead.length)} صنف`}>{st.dead.length ? <TableWrap maxHeight="19rem"><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>جاهز</th><th className={th}>آخر طلب</th></tr></thead><tbody>{st.dead.map((s) => <tr key={s.sku} className="cursor-pointer hover:bg-lav" onClick={() => setItem(s.sku)}><td className={td}>{skuLabel(d.skuMap, s.sku)}</td><td className={td + ' font-mono'}>{fmt(s.ready)}</td><td className={td + ' font-mono text-muted'}>{s.last || 'لم يُطلب'}</td></tr>)}</tbody></table></TableWrap> : <Empty>مفيش أصناف راكدة.</Empty>}</Card>
      {bucket && <ItemsDetail d={d} title={`أصناف ${bucket === 'بدون طلب' ? 'بدون طلب' : `تكفي ${bucket}${/^\d/.test(bucket) ? ' يوم' : ''}`}`} hint="الجاهز يكفي كام يوم بسرعة السحب. الأقل أول." head={[{ label: 'الجاهز', tip: READY_HOW }, { label: 'سحب في اليوم', tip: RATE_HOW }, { label: 'يكفي', tip: COVER_HOW }]}
        rows={(members[bucket] ?? []).map((id) => { const r = qty(d.snap.balances, id, 'READY'); const v = st.rate[id] ?? 0; return { id, r, v, c: v ? r / v : Infinity }; }).sort((a, b) => a.c - b.c || b.r - a.r).map((x) => ({ sku: x.id, cells: [fmt(x.r), x.v ? <RateCell key="v" t={st.taken} sku={x.id} rate={x.v} /> : '—', Number.isFinite(x.c) ? <Tip key="c" tip={coverTip(x.r, x.v)}>{`${Math.floor(x.c)} يوم`}</Tip> : '—'] }))}
        onItem={setItem} onClose={() => setBucket(null)} />}
      {item && <ItemCard d={d} sku={item} onClose={() => setItem(null)} />}
    </div>
  );
}

/** 6 · the team: who recorded the shipping in the dates */
function Team({ d, st, range }: { d: Derived; st: Stats; range: Range | null }) {
  const [kind, setKind] = useState<Kind | null>(null);
  const e: Record<string, { o: number; p: number; days: Set<string>; mo: number }> = {}; let last = '';
  // shipping recorded inside the chosen dates (by the Cairo day of the scan)
  for (const o of d.snap.orders) if (o.status === 'shipped' && o.shippedBy && o.shippedAt && inRange(range, cairoDay(o.shippedAt))) { const x = (e[o.shippedBy] ??= { o: 0, p: 0, days: new Set(), mo: 0 }); x.o++; x.p += o.lines.length; x.days.add(cairoDay(o.shippedAt)); last = o.shippedAt > last ? o.shippedAt : last; }
  // Amazon / noon orders that left count for that day's shipper (two people, or nobody: the supervisor)
  for (const m of d.mkShippers(range?.from ?? '0000-00-00', range?.to ?? d.today)) { const x = (e[m.by] ??= { o: 0, p: 0, days: new Set(), mo: 0 }); x.o++; x.mo++; x.p += m.pieces; x.days.add(m.day); }
  const ks = Object.keys(e).sort((a, b) => e[b].o - e[a].o); const tot = ks.reduce((a, k) => a + e[k].o, 0);
  if (!ks.length) return <Card><Empty>مفيش أوردرات اتشحنت في الفترة دي.</Empty></Card>;
  return (
    <div className="grid gap-4">
      {kind && <InsightSheet d={d} st={st} kind={kind} range={range} onClose={() => setKind(null)} />}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="الأوردرات حسب الموظف" hint={`${fmt(tot)} أوردر${last ? ` · آخر تسجيل ${timeCairo(last)}` : ''}`} action={<Button size="sm" className="print:hidden" onClick={() => setKind('team')}>كل الأوردرات</Button>}><HBars rows={ks.map((k) => ({ label: k, value: e[k].o }))} color={C.ready} unit="أوردر" /></Card>
        <Card title="التفاصيل"><TableWrap><table className="text-sm"><thead><tr>{['الموظف', 'أوردرات', ...(d.mkOn ? ['أمازون ونون'] : []), 'قطع', 'أيام', 'متوسط/يوم'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>{ks.map((k) => <tr key={k}><td className={td}>{k}</td><td className={td + ' font-mono'}>{e[k].o} <span className="text-muted">({pct(e[k].o, tot)}%)</span></td>{d.mkOn && <td className={td + ' font-mono'}>{e[k].mo}</td>}<td className={td + ' font-mono'}>{e[k].p}</td><td className={td + ' font-mono'}>{e[k].days.size}</td><td className={td + ' font-mono'}>{Math.round(e[k].o / e[k].days.size)}</td></tr>)}</tbody></table></TableWrap></Card>
      </div>
      <p className="text-xs text-muted">وقت الإسكان هو وقت رفع الملف مش وقت التغليف، فماتقيّمش بيه السرعة.{d.mkOn ? ' أوردرات أمازون ونون بتتحسب للي شحن فيندور يوم ما خرجت (نون بيوم الشحن، أمازون بيوم الطلب)، ولو اتنين أو محدش بتتحسب لعبدالله.' : ''}</p>
    </div>
  );
}

function AlertsPanel({ alerts }: { alerts: RiskAlert[] }) {
  const nav = useNavigate();
  const cls = { crit: 'border-crit-line bg-crit-bg', warn: 'border-warn-line bg-warn-bg', info: 'border-info-line bg-info-bg' };
  const ico = { crit: 'bg-crit text-on-accent', warn: 'bg-warn text-on-accent', info: 'bg-info text-on-accent' };
  const lbl = { crit: 'عاجل', warn: 'انتبه', info: 'للعلم' };
  const n = alerts.filter((a) => a.level === 'crit').length;
  return (
    <Card title={<span className="flex items-center gap-2"><Bell className="size-4" /> تنبيهات تستدعي التدخل</span>} hint={alerts.length ? `${n} عاجل · ${alerts.length} إجمالي` : ''}>
      {!alerts.length ? <Alert tone="good">لا توجد مؤشرات خطر حاليًا. المخزون والأوردرات في وضع سليم.</Alert> : (
        <div className="grid gap-2">{alerts.map((a, i) => (
          <div key={i} className={cn('grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl border p-3', cls[a.level])}>
            <span className={cn('grid size-9 place-items-center rounded-xl', ico[a.level])}>{a.level === 'info' ? <Bell className="size-4" /> : <AlertTriangle className="size-4" />}</span>
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><b className="text-ink">{a.title}</b><Pill tone={a.level === 'info' ? 'info' : a.level}>{lbl[a.level]}</Pill></div><span className="text-[13px] text-muted">{a.body}</span></div>
            <Button size="sm" className="print:hidden" onClick={() => nav(a.to)}>{a.cta}</Button>
          </div>))}</div>
      )}
    </Card>
  );
}

/** Sheets for the Excel export: the comparison is always included, plus the rows of the open section. */
function buildSheets(sec: Sec, d: Derived, st: Stats, cmp: Cmp, alerts: RiskAlert[]): ExportSheet[] {
  if (sec === 'finance') return financialSheets(d.snap);
  if (sec === 'shop') return shopSheets(d, cmp.cur.from, cmp.cur.to);
  const ch = (a: number, b: number) => { const c = change(a, b); return c === null ? '—' : `${c > 0 ? '+' : ''}${c}%`; };
  const { cur, prev } = cmp;
  const sheets: ExportSheet[] = [{ name: 'المقارنة', rows: [
    ['المؤشر', `الحالية (${cur.from} → ${cur.to})`, `السابقة (${prev.from} → ${prev.to})`, 'التغير'],
    ['أوردرات مطلوبة', cur.orders, prev.orders, ch(cur.orders, prev.orders)],
    ['قطع مطلوبة', cur.pieces, prev.pieces, ch(cur.pieces, prev.pieces)],
    ['أوردرات مشحونة', cur.shipped, prev.shipped, ch(cur.shipped, prev.shipped)],
    ['قطع مشحونة', cur.shippedPcs, prev.shippedPcs, ch(cur.shippedPcs, prev.shippedPcs)],
    ['نسبة الشحن %', cur.rate, prev.rate, ch(cur.rate, prev.rate)],
    ['ملغاة', cur.cancelled, prev.cancelled, ch(cur.cancelled, prev.cancelled)],
  ] }, { name: 'يومي', rows: [['اليوم', 'قطع مطلوبة', 'أوردرات', 'مشحون', 'اليوم المقابل', 'قطع مطلوبة (سابقة)'], ...cmp.curDays.map((r, i) => [r.day, r.pcs, r.req, r.ship, cmp.prevDays[i]?.day ?? '', cmp.prevDays[i]?.pcs ?? 0])] }];
  if (sec === 'summary') {   // the summary holds demand, risk and team now
    sheets.push({ name: 'باريتو', rows: [['الموديل', 'قطع', '% من الطلب'], ...st.sorted.map(([m, v]) => [m, v, pct(v, st.total)])] });
    sheets.push({ name: 'الأكثر طلبا', rows: [['الصنف', 'مطلوب', 'طلب مفتوح', 'جاهز', 'يكفي (يوم)'], ...st.hot.map((r) => [skuLabel(d.skuMap, r.id), r.n, r.open, r.ready, r.cover === null ? '—' : Math.round(r.cover)])] });
  }
  if (sec === 'summary') {
    sheets.push({ name: 'التنبيهات', rows: [['المستوى', 'التنبيه', 'التفاصيل'], ...alerts.map((a) => [a.level === 'crit' ? 'عاجل' : a.level === 'warn' ? 'انتبه' : 'للعلم', a.title, a.body])] });
    sheets.push({ name: 'المتوقف', rows: [['البوليصة', 'رقم الأوردر', 'تاريخ البيك أب', 'قطع', 'الناقص'], ...d.open.filter((o) => d.blocked.has(o.ref)).map((o) => [o.ref, o.waybill, d.pickupDate.get(o.pickupId) ?? '', o.lines.length, (d.blocked.get(o.ref) ?? []).map((x) => `${skuLabel(d.skuMap, x.sku)} ×${x.short}`).join('، ')])] });
  }
  if (sec === 'whday') {
    // every order on the day it left the warehouse, whatever day its money came on
    const days = warehouseDays(d.snap, cur.from, cur.to);
    const open = days.filter((x) => x.pending > 0).sort((a, b) => a.day.localeCompare(b.day));
    const closed = days.filter((x) => !x.pending).sort((a, b) => b.closedOn.localeCompare(a.closedOn) || b.day.localeCompare(a.day));
    const collectedAt = (x: (typeof days)[number]) => x.paidOn.map((p) => `${p.date} (${p.n})`).join('، ');
    const head = ['يوم الخروج', 'أوردرات', 'قطع', 'قيمة الأوردرات', 'اتحصّل', 'قطع اتحصّلت', 'التوريد', 'مرتجع', 'قطع مرتجعة', 'قيمة المرتجع', 'لسه', 'قطع لسه', 'قيمة اللي لسه', 'اتحصّل في تسويات'];
    const cells = (x: (typeof days)[number]) => [x.day, x.orders, x.pieces, x.value, x.collected, x.collectedPieces, x.due, x.returned, x.returnedPieces, x.returnedValue, x.pending, x.pendingPieces, x.pendingValue, collectedAt(x)];
    sheets.push({ name: 'أيام لسه مفتوحة', rows: [[...head, 'عدّى كام يوم', 'متأخر'], ...open.map((x) => { const age = dayDiff(x.day, d.today); return [...cells(x), age, lateLevel(age) === 2 ? 'متأخر جدًا (10+)' : lateLevel(age) === 1 ? 'متأخر (7+)' : '']; })] });
    sheets.push({ name: 'أيام اتقفلت', rows: [[...head, 'اتقفل يوم', 'بعد كام يوم'], ...closed.map((x) => [...cells(x), x.closedOn, Math.max(0, dayDiff(x.day, x.closedOn))])] });
    sheets.push({ name: 'أوردرات الأيام', rows: [['يوم الخروج', 'البوليصة', 'رقم الأوردر', 'قطع', 'قطع مرتجعة', 'الحالة', 'اتقفل يوم', 'التوريد', 'التسوية'],
      ...days.flatMap((x) => x.list.map((w) => [x.day, w.ref, w.waybill, w.pieces, w.cameBack ?? (w.state === 'returned' ? w.pieces : 0), w.state === 'collected' ? 'اتحصّل' : w.state === 'returned' ? 'مرتجع' : 'لسه', w.closedOn, w.due, w.stl.join('، ')]))] });
  }
  if ((sec === 'summary' && seesCollections()) || sec === 'collect') {
    // the settlement sheets of the period, and what is shipped and not collected yet
    const inRange = (d.snap.settles ?? []).filter((s) => s.date >= cur.from && s.date <= cur.to).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const ords = new Map(d.snap.orders.map((o) => [o.ref, { pieces: o.lines.length, value: Number(o.total) || 0 }]));
    const sums = inRange.map((s) => settleSummary(s, (r) => ords.get(r)));
    const cellsOf = (x: SettleSummary) => [x.all.n, x.all.pieces, x.all.value, x.collect.n, x.collect.pieces, x.collect.money, x.return.n, x.return.pieces, x.return.value, x.partial.n, x.partial.pieces, x.partial.value];
    const tot = (f: (x: SettleSummary) => number) => sums.reduce((a, x) => a + f(x), 0);
    const add = (k: keyof SettleSummary) => ({ n: tot((x) => x[k].n), pieces: tot((x) => x[k].pieces), money: tot((x) => x[k].money), value: tot((x) => x[k].value) });
    sheets.push({ name: 'التسويات', rows: [['التاريخ', 'الرقم', 'الأوردرات', 'قطع', 'قيمة الأوردرات', 'اتحصّل', 'قطع اتحصّلت', 'توريد المحصّل', 'مرتجع', 'قطع مرتجع', 'قيمة المرتجع', 'جزئي / استبدال', 'قطع جزئي', 'قيمة الجزئي', 'التوريد', 'رفعه'],
      ...inRange.map((s, i) => [s.date, s.id, ...cellsOf(sums[i]), s.totals.due, s.by]),
      ['الإجمالي', `${inRange.length} تسوية`, ...cellsOf({ all: add('all'), collect: add('collect'), return: add('return'), partial: add('partial') }), inRange.reduce((a, s) => a + s.totals.due, 0), '']] });
    const waiting = d.snap.orders.filter((o) => o.status === 'shipped' && !o.returned && !d.collected.has(o.ref) && !d.settleReturned.has(o.ref))
      .map((o) => ({ o, day: o.shippedAt ? cairoDay(o.shippedAt) : '' })).sort((a, b) => a.day.localeCompare(b.day));
    sheets.push({ name: 'لسه ما اتحصلش', rows: [['البوليصة', 'رقم الأوردر', 'تاريخ البيك أب', 'اتشحن', 'قطع'], ...waiting.map(({ o, day }) => [o.ref, o.waybill, d.pickupDate.get(o.pickupId) ?? '', day, o.lines.length])] });
  }
  if (sec === 'summary') {
    const e: Record<string, { o: number; p: number }> = {};
    for (const o of d.snap.orders) if (o.status === 'shipped' && o.shippedBy && o.shippedAt && inRange({ from: cur.from, to: cur.to }, cairoDay(o.shippedAt))) { const x = (e[o.shippedBy] ??= { o: 0, p: 0 }); x.o++; x.p += o.lines.length; }
    for (const m of d.mkShippers(cur.from, cur.to)) { const x = (e[m.by] ??= { o: 0, p: 0 }); x.o++; x.p += m.pieces; }
    sheets.push({ name: 'الفريق', rows: [['الموظف', 'أوردرات', 'قطع'], ...Object.entries(e).sort((a, b) => b[1].o - a[1].o).map(([k, v]) => [k, v.o, v.p])] });
  }
  return sheets;
}

/** Demand (in the chosen period) or ready stock (now) per production line, in aligned rows. */
function LineCard({ d, st }: { d: Derived; st: Stats }) {
  const [view, setView] = useState<'demand' | 'stock'>('demand'); const [line, setLine] = useState<string | null>(null); const [model, setModel] = useState<string | null>(null);
  const src = view === 'demand' ? st.byLine : st.stockLine;
  const rows = Object.entries(src).sort((a, b) => b[1] - a[1]).map(([l, v]) => ({ label: l, value: v, color: LINE_COLOR[l] ?? C.dirty }));
  return (
    <Card title={view === 'demand' ? 'الطلب حسب الموديل' : 'المخزون حسب الموديل'} hint={view === 'demand' ? 'قطع مطلوبة في الفترة · اضغط على نوع تشوف موديلاته' : 'جاهز للبيع دلوقتي · اضغط على نوع تشوف موديلاته'} action={<Seg value={view} onChange={setView} options={[['demand', 'الطلب'], ['stock', 'المخزون']]} />}>
      {rows.length ? <ShareRows rows={rows} unit="قطعة" onPick={setLine} /> : <Empty>{view === 'demand' ? 'لا توجد طلبات في الفترة دي.' : 'لا يوجد مخزون جاهز.'}</Empty>}
      {line && <LineDetail d={d} st={st} line={line} view={view} onModel={setModel} onClose={() => setLine(null)} />}
      {model && <ModelDetail d={d} st={st} model={model} view={view} onClose={() => setModel(null)} />}
    </Card>
  );
}

/** the models of one line: the pieces, and how many orders ask for each; a model opens its own orders */
function LineDetail({ d, st, line, view, onModel, onClose }: { d: Derived; st: Stats; line: string; view: 'demand' | 'stock'; onModel: (m: string) => void; onClose: () => void }) {
  const models = d.snap.models.map((m) => m.code).filter((c) => lineOf(c) === line);
  const rows = models.map((m) => {
    const ords = st.live.filter((o) => o.lines.some((l) => d.skuMap.get(l)?.model === m)).length;
    const ready = d.snap.skus.reduce((a, k) => a + (k.model === m ? qty(d.snap.balances, k.id, 'READY') : 0), 0);
    return { m, pieces: st.pull[m] ?? 0, orders: ords, ready };
  }).filter((r) => (view === 'demand' ? r.pieces > 0 : r.ready > 0)).sort((a, b) => (view === 'demand' ? b.pieces - a.pieces : b.ready - a.ready));
  const total = rows.reduce((a, r) => a + (view === 'demand' ? r.pieces : r.ready), 0) || 1;
  return (
    <Sheet title={`${line} · ${view === 'demand' ? 'الطلب' : 'المخزون'} حسب الموديل`} onClose={onClose}>
      <p className="text-sm text-muted">{view === 'demand' ? 'القطع المطلوبة في الفترة وعدد الأوردرات اللي فيها كل موديل. اضغط على موديل تشوف أوردراته.' : 'الجاهز للبيع دلوقتي من كل موديل. اضغط على موديل تشوف تفاصيله.'}</p>
      {!rows.length ? <Empty>مفيش موديلات.</Empty> : <TableWrap><table className="text-sm">
        <thead><tr><th className={th}>الموديل</th><th className={th}>{view === 'demand' ? 'قطع مطلوبة' : 'جاهز'}</th>{view === 'demand' && st.withShop && <th className={th}>{st.chan === 'ALL' ? 'أوردرات فيندور' : 'أوردرات'}</th>}<th className={th}>النسبة</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.m} className="cursor-pointer hover:bg-lav" onClick={() => onModel(r.m)}><td className={td}><span className="flex items-center gap-2"><Thumb model={d.modelMap.get(r.m)} size={32} /><b className="font-mono">{r.m}</b><span className="text-xs text-muted">{d.modelMap.get(r.m)?.name}</span></span></td><td className={td + ' font-mono tabular-nums font-semibold'}>{fmt(view === 'demand' ? r.pieces : r.ready)}</td>{view === 'demand' && st.withShop && <td className={td + ' font-mono tabular-nums'}>{fmt(r.orders)}</td>}<td className={td + ' font-mono tabular-nums text-muted'}>{pct(view === 'demand' ? r.pieces : r.ready, total)}%</td></tr>)}</tbody>
      </table></TableWrap>}
    </Sheet>
  );
}

/** one model: the orders of the period that have it (items on the second tab), or its items with their stock */
function ModelDetail({ d, st, model, view, onClose }: { d: Derived; st: Stats; model: string; view: 'demand' | 'stock'; onClose: () => void }) {
  const [item, setItem] = useState<string | null>(null);
  const name = `${model} · ${d.modelMap.get(model)?.name ?? ''}`;
  const orders = st.live.filter((o) => o.lines.some((l) => d.skuMap.get(l)?.model === model));
  if (view === 'demand' && st.chan === 'VENDOOR') return <OrdersDetail d={d} title={name} hint={`${fmt(st.pull[model] ?? 0)} قطعة في ${fmt(orders.length)} أوردر في الفترة`} orders={orders} startTab="items" onClose={onClose} />;
  if (view === 'demand') {
    // other channels (the shop, Amazon / noon): the model's items and the pieces each channel asked for in the period
    const chs: Ch[] = st.chan === 'ALL' ? (['VENDOOR', 'STORE', 'AMAZON', 'NOON'] as Ch[]).filter((c) => c === 'VENDOOR' || c === 'STORE' || Object.values(st.byCh).some((b) => b[c])) : [st.chan];
    const name2 = (c: Ch) => CH_NAME[c];
    const xs = d.snap.skus.filter((k) => k.model === model && st.byCh[k.id]).sort((a, b) => (st.byCh[b.id] ? chs.reduce((s, c) => s + st.byCh[b.id][c], 0) : 0) - (st.byCh[a.id] ? chs.reduce((s, c) => s + st.byCh[a.id][c], 0) : 0));
    return <>
      <ItemsDetail d={d} title={name} hint={`${fmt(st.pull[model] ?? 0)} قطعة مطلوبة في الفترة، لكل صنف حسب القناة.`} head={[...chs.map(name2), 'جاهز']} rows={xs.map((k) => ({ sku: k.id, cells: [...chs.map((c) => fmt(st.byCh[k.id][c])), fmt(qty(d.snap.balances, k.id, 'READY'))] }))} onItem={setItem} onClose={onClose} />
      {item && <ItemCard d={d} sku={item} onClose={() => setItem(null)} />}
    </>;
  }
  const skus = d.snap.skus.filter((k) => k.model === model);
  return (
    <>
      <ItemsDetail d={d} title={name} hint="أصناف الموديل بالجاهز والطلب المفتوح." head={['الجاهز', 'طلب مفتوح']} rows={skus.map((k) => ({ sku: k.id, r: qty(d.snap.balances, k.id, 'READY') })).sort((a, b) => b.r - a.r).map((x) => ({ sku: x.sku, cells: [fmt(x.r), fmt(d.demand[x.sku] ?? 0)] }))} onItem={setItem} onClose={onClose} />
      {item && <ItemCard d={d} sku={item} onClose={() => setItem(null)} />}
    </>
  );
}
