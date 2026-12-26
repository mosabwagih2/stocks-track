import { uiLocale } from '@/femini/i18n';
import type { Snapshot } from '@/femini/domain/types';
import { financialReport } from '@/femini/domain/reports';
import { supplyPrice } from '@/femini/domain/price';
import { Alert, Button, Kpi, TableWrap, th, td } from './ui';
import { fmt } from '@/femini/cn';
import { useNavigate } from '@/femini/router';
import type { ExportSheet } from '@/femini/insights-tools';
import { useMemo } from 'react';
import { Card } from './ui';
import { C, TrendArea } from './charts';
import { stockByDay } from '@/femini/domain/trends';
import { lostSettlement } from '@/femini/domain/shop';

const money = (n: number) => new Intl.NumberFormat(uiLocale(), { maximumFractionDigits: 2 }).format(n);
export function financialSheets(s: Snapshot): ExportSheet[] {
  const r = financialReport(s);
  return [{ name: 'قيمة المخزون', rows: [['التقييم بسعر التوريد المسجل حاليًا؛ ليس أرباحًا ولا تقييمًا تاريخيًا'], ['الموديل', 'سعر التوريد', 'جاهز', 'نظافة', 'عند المصنع', 'هالك', 'مفقود', 'قيمة الجاهز', 'قيمة الهالك', 'قيمة المفقود'], ...r.rows.map((x) => [x.code, x.cost ?? 'غير مسجلة', x.units.READY, x.units.DIRTY, x.units.FACTORY, x.units.SCRAP, x.units.LOST, x.cost === null ? 'غير محسوبة' : x.units.READY * x.cost, x.cost === null ? 'غير محسوبة' : x.units.SCRAP * x.cost, x.cost === null ? 'غير محسوبة' : x.units.LOST * x.cost])] }, { name: 'بيانات ناقصة', rows: [['البيان', 'التفاصيل'], ...r.missing.map((x) => ['سعر توريد غير مسجل', x.code]), ...r.unknown.map((x) => ['صنف غير معروف', x]), ...r.negative.map((x) => ['رصيد سالب يحتاج مراجعة', x]), ['الأرباح غير محسوبة', 'لا توجد تكلفة تاريخية مؤكدة أو تحصيلات فعلية أو مصروفات شحن وعمولات وضرائب.'], ['المستلزمات', 'غير مشمولة؛ تكلفتها غير مسجلة.']] }];
}
/** `from` / `to`: the analytics page's dates, for the graphs. The value table is the stock as it is now. */
export function FinancialReport({ s, from, to }: { s: Snapshot; from: string; to: string }) {
  const r = financialReport(s); const nav = useNavigate();
  return <div className="grid gap-5">
    <StockTrend s={s} from={from} to={to} />
    <LostMoney s={s} from={from} to={to} />
    <div><h2 className="text-lg font-semibold">قيمة المخزون</h2><p className="mt-1 text-sm text-muted">الرصيد الحالي × سعر التوريد المسجل حاليًا · جنيه مصري</p></div>
    <Alert tone={r.missing.length || r.unknown.length || r.negative.length ? 'warn' : 'info'}>القيم تخص الموديلات اللي ليها سعر توريد فقط؛ الهالك والمفقود منفصلان عن المخزون القابل للاسترداد. {r.missing.length > 0 && `سعر التوريد ناقص في ${r.missing.length} موديل.`} {r.negative.length > 0 && `${r.negative.length} صنف برصيد سالب يحتاج مراجعة قبل اعتماد التقرير.`} {r.unknown.length > 0 && `${r.unknown.length} صنف غير معروف وغير مشمول بالتقييم.`}</Alert>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[['جاهز للبيع', r.ready], ['نظافة وعند المصنع', { units: r.dirty.units + r.factory.units, known: r.dirty.known + r.factory.known, missing: r.dirty.missing + r.factory.missing }], ['هالك بسعر التوريد', r.scrap], ['مفقود بسعر التوريد', r.lost]].map(([label, value]) => { if (typeof value === 'string' || typeof label !== 'string') return null; return <Kpi key={label} label={label} value={`${money(value.known)} ج.م`} sub={`${fmt(value.units)} قطعة · ${value.missing ? 'تقييم جزئي' : 'بسعر التوريد المسجل'}`} />; })}</div>
    <TableWrap><table className="text-sm"><thead><tr>{['الموديل', 'سعر التوريد', 'قيمة الجاهز', 'قيمة الهالك', 'قيمة المفقود'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>{r.rows.map((x) => <tr key={x.code}><td className={td}><b>{x.code}</b><span className="block text-xs text-muted">{x.name}</span></td><td className={td}>{x.cost === null ? <span className="text-warn">غير مسجلة</span> : money(x.cost)}</td>{(['READY', 'SCRAP', 'LOST'] as const).map((loc) => <td key={loc} className={td}>{x.cost === null ? '—' : money(x.units[loc] * x.cost)}<span className="block text-xs text-muted">{fmt(x.units[loc])} قطعة</span></td>)}</tr>)}</tbody></table></TableWrap>
    <section className="border-t border-line pt-4"><h3 className="font-semibold">ما ينقص لاعتماد الأرقام</h3><p className="mt-2 text-sm text-muted">الأرباح غير محسوبة: تحصيلات البيع الفعلية، التكلفة التاريخية، الشحن والعمولات والخصومات والضرائب غير متوفرة. المستلزمات غير مشمولة لعدم تسجيل تكلفتها.</p>{r.missing.length > 0 && <p className="my-2 text-sm text-warn">سعر توريد ناقص: {r.missing.map((x) => x.code).join('، ')}</p>}<Button className="mt-3 print:hidden" onClick={() => nav('/settings')}>استكمال سعر التوريد</Button></section>
  </div>;
}
/** Lost pieces decided in the dates: settled (paid for, counted in money at cost) and lost for good. */
function LostMoney({ s, from, to }: { s: Snapshot; from: string; to: string }) {
  const r = useMemo(() => lostSettlement(s, from, to), [s, from, to]);
  const egp = (v: number) => <span dir="rtl" className="inline-flex items-baseline gap-1.5"><span className="num">{money(Math.round(v))}</span><span className="font-sans text-sm font-medium text-muted">جنيه</span></span>;
  const note = (n: number) => (n ? ` · ${fmt(n)} قطعة من غير سعر توريد` : '');
  return <div className="grid gap-2">
    <h3 className="font-semibold">تسوية المفقود في الفترة</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <Kpi label="تمت تسويته (اتعوّض)" value={egp(r.comp.value)} sub={`${fmt(r.comp.pieces)} قطعة بسعر التوريد${note(r.comp.noCost)}`} tone="good" />
      <Kpi label="مفقود نهائي" value={egp(r.off.value)} sub={`${fmt(r.off.pieces)} قطعة خسارة بسعر التوريد${note(r.off.noCost)}`} tone={r.off.pieces ? 'crit' : undefined} />
    </div>
  </div>;
}
/** The stock's value and pieces at the end of each day (ledger replayed), over the page's dates (never before the first move). */
function StockTrend({ s, from, to }: { s: Snapshot; from: string; to: string }) {
  const first = useMemo(() => s.moves.reduce((a, m) => (m.date < a ? m.date : a), s.today), [s]);
  const rows = useMemo(() => stockByDay(s, from < first ? first : from, to), [s, from, to, first]);
  const anyCost = Object.values(s.costs ?? {}).some((c) => supplyPrice(c) > 0);
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card title="قيمة المخزون على مدار الأيام" hint={anyCost ? 'جاهز + نظافة وعند المصنع · بسعر التوريد المسجل حاليًا' : 'سجّل سعر التوريد للموديلات علشان القيمة تظهر'}>
      {anyCost ? <TrendArea money data={rows} series={[{ key: 'value', name: 'قيمة القابل للبيع', color: C.accent, total: 'last' }, { key: 'readyValue', name: 'منها الجاهز', color: C.ready, total: 'last' }]} />
        : <p className="grid h-[260px] place-items-center text-center text-sm text-muted">مفيش موديل متسجّل له سعر توريد لسه. سجّلها من الإعدادات ← «سعر التوريد»، والقيمة هتظهر هنا يوم بيوم.</p>}
    </Card>
    <Card title="القطع حسب الحالة" hint="رصيد آخر كل يوم من سجل الحركات">
      <TrendArea data={rows} series={[{ key: 'ready', name: 'جاهز للبيع', color: C.ready, total: 'last' }, { key: 'clean', name: 'نظافة وعند المصنع', color: C.dirty, total: 'last' }, { key: 'scrap', name: 'هالك', color: C.scrap, total: 'last', dash: true }, { key: 'lost', name: 'مفقود', color: C.lost, total: 'last', dash: true }]} />
    </Card>
  </div>;
}
