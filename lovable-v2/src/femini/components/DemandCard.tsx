import type { ReactNode } from 'react';
import { Alert, Button, Card, Field } from './ui';
import { fmt } from '@/femini/cn';
import { skuLabel } from '@/femini/domain/orders';
import type { Derived } from '@/femini/hooks/data';
import { CAP_MAX, CHANNEL_AR, type DemandSet, type MfgDemand } from '@/femini/domain/mfgDemand';
import type { MfgOrder } from '@/femini/domain/mfg';

export type Draft = { lead: string; target: string; cap: string };
export const draftOf = (s: DemandSet): Draft => ({ lead: String(s.lead), target: String(s.target), cap: s.cap ? String(s.cap) : '' });
/** a whole number from what was typed (Arabic digits too), or NaN */
const int = (v: string) => { const t = v.trim().replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (x) => String(x.charCodeAt(0) - 0x6f0)); return /^\d{1,6}$/.test(t) ? Number(t) : NaN; };
/** what was typed as numbers, or why it cannot be used */
export function readDraft(v: Draft): { set: DemandSet; why: '' } | { set: null; why: string } {
  const set = { lead: int(v.lead), target: int(v.target), cap: v.cap.trim() ? int(v.cap) : 0 }; const day = (n: number) => n >= 1 && n <= 30;
  if (!day(set.lead)) return { set: null, why: 'أيام التصنيع لازم تبقى رقم من 1 لـ 30.' };
  if (!day(set.target)) return { set: null, why: 'أيام التغطية لازم تبقى رقم من 1 لـ 30.' };
  if (!(set.cap >= 0 && set.cap <= CAP_MAX)) return { set: null, why: `أقصى قطع المصنع يصنعها لازم يبقى رقم لحد ${fmt(CAP_MAX)}، أو سيبه فاضي لو مفيش حد.` };
  return { set, why: '' };
}
export const daysAr = (n: number) => (n === 1 ? 'يوم' : n === 2 ? 'يومين' : `${n} ${n <= 10 ? 'أيام' : 'يوم'}`);
const one = (n: number) => (n >= 10 ? fmt(Math.round(n)) : String(Math.round(n * 10) / 10));

/** what each channel takes a day, and the whole */
export function ChannelRates({ rates }: { rates: MfgDemand['rates'] }) {
  const all = Object.values(rates).reduce((a, n) => a + n, 0);
  return <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">{(['vendoor', 'amazon', 'noon', 'store'] as const).map((k) => <span key={k}>{CHANNEL_AR[k]} <b className="num text-ink">{one(rates[k] ?? 0)}</b></span>)}<span>المجموع <b className="num text-ink">{one(all)}</b> قطعة في اليوم</span></span>;
}

/** The numbers the day's order is made with, and what they give before saving. */
export function DemandCard({ d, v, set, why, order, check, sheet, loading, stale, dirty, locked, exists, onChange, onSave }: {
  d: Derived; v: Draft; onChange: (v: Draft) => void; set: DemandSet | null; why: string; /** the order these numbers give now */ order: MfgOrder | null; check: string[];
  /** the Amazon / noon sheet answered */ sheet: boolean; /** still reading it: the order waits, or their demand would be left out */ loading: boolean; /** days since the last recorded demand */ stale: number; /** changed and not saved */ dirty: boolean;
  /** today's order cannot be made again */ locked: boolean; exists: boolean; onSave: () => void;
}) {
  const f = (k: keyof Draft, label: string, hint: string) => <div className="grid content-start gap-1"><Field label={label}><input type="text" inputMode="numeric" dir="ltr" disabled={locked} placeholder={k === 'cap' ? 'من غير حد' : undefined} value={v[k]} onChange={(e) => onChange({ ...v, [k]: e.target.value })} /></Field><p className="text-[11px] leading-relaxed text-muted">{hint}</p></div>;
  const dm = order?.dm; const pcs = order?.lines.reduce((a, l) => a + l.qty, 0) ?? 0; const urgent = order?.lines.filter((l) => l.urgent).length ?? 0; const b = (x: ReactNode) => <b className="num">{x}</b>;
  return (
    <Card title="أرقام أوردر التصنيع" hint="الكمية بتتحسب من معدل الطلب">
      <div className="grid items-start gap-3 sm:grid-cols-3">
        {f('lead', 'أيام التصنيع', 'من يوم الأوردر لحد ما البضاعة تدخل المخزن')}
        {f('target', 'تكفي كام يوم بعد الاستلام', 'البيع اللي البضاعة لازم تغطيه بعد ما توصل')}
        {f('cap', 'أقصى قطع المصنع يصنعها', 'في الأوردر الواحد. سيبه فاضي لو مفيش حد')}
      </div>
      {locked ? <p className="mt-3 text-xs text-muted">المصنع بدأ في أوردر النهارده أو سلّم منه، فالأرقام دي ثابتة. تقدر تغيّرها مع أوردر بكرة.</p>
        : why ? <p key={why} className="shake mt-3 text-xs text-crit">{why}</p>
          : dm && set && <div className="mt-3 grid gap-1.5 rounded-xl bg-lav p-3 text-sm leading-relaxed text-ink">
            {pcs > 0 ? <span>الأوردر: {b(fmt(pcs))} قطعة في {b(fmt(order.lines.length))} صنف{urgent > 0 && <>، منهم {b(fmt(urgent))} <span className="font-semibold text-crit">مستعجل</span> (هيخلصوا قبل ما المصنع يسلّم)</>}.</span> : <span>بالأرقام دي مفيش صنف محتاج تصنيع النهارده.</span>}
            {set.cap > 0 && dm.wanted > pcs && <span className="text-warn">المطلوب {b(fmt(dm.wanted))} قطعة والحد {b(fmt(set.cap))}، فالكمية {dm.lasts > 0 ? `هتكفي ${daysAr(dm.lasts)} بعد الاستلام بدل ${daysAr(set.target)}` : 'مش هتكفي بعد الاستلام، والأصناف المستعجلة بتتاخد الأول'}.</span>}
            <span className="text-xs text-muted">السحب في اليوم: <ChannelRates rates={dm.rates} /></span>
            <span className="text-xs text-muted">الكمية = طلب {daysAr(set.lead + dm.lasts)} ومعاه احتياطي، ناقص الجاهز والمرتجع المتوقع واللي المصنع لسه ما سلّموش. الصنف بيتطلب لما يقرّب يخلص على ميعاد التسليم.</span>
          </div>}
      {!locked && <div className="mt-3 flex flex-wrap items-center gap-3"><Button variant="primary" disabled={loading || !!why || !pcs || (exists && !dirty)} onClick={onSave}>{exists ? 'احفظ واحسب أوردر النهارده' : 'اعمل أوردر النهارده'}</Button>{dirty && !why && <span className="text-xs text-warn">لسه ما اتحفظش. {exists ? '' : 'الأرقام بتتحفظ مع الأوردر.'}</span>}</div>}
      {check.length > 0 && <Alert tone="crit" className="mt-3">اجرد {fmt(check.length)} صنف الأول: رصيدهم بالسالب، فمش داخلين في الأوردر. {check.slice(0, 4).map((x) => `\u2067${skuLabel(d.skuMap, x)}\u2069`).join('، ')}{check.length > 4 ? '…' : ''}</Alert>}
      {!sheet && <Alert tone="warn" className="mt-3">شيت أمازون ونون مش واصل دلوقتي، فسحبهم محسوب من الأوردرات المتسجل خروجها هنا بس.</Alert>}
      {stale > 3 && <Alert tone="warn" className="mt-3">آخر طلب متسجل من {daysAr(stale)}. ارفع البيك أب الجديد الأول عشان المعدل يبقى صح.</Alert>}
    </Card>
  );
}
