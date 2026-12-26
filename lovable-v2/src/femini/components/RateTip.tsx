import type { ReactNode } from 'react';
import type { Taken } from '@/femini/hooks/data';
import { VELOCITY_DAYS, STORE_DAYS } from '@/femini/hooks/data';
import { daysAr } from '@/femini/domain/range';
import { fmt } from '@/femini/cn';
import { Tip } from './ui';

/** pieces a day shown as a whole number: nothing taken → 0, anything taken → at least 1, otherwise the nearest whole number */
export const perDay = (v: number): number => (v > 0 ? Math.max(1, Math.round(v)) : 0);
const dec = (v: number) => (Math.round(v * 100) / 100).toString();

export interface RatePart { label: string; n: number; days: number }
/** the real pieces behind an item's rate, per channel, with the days each was counted over (channels with nothing left out) */
export function rateParts(t: Taken, sku: string): RatePart[] {
  return [
    { label: 'فيندور', n: t.vendoor[sku] ?? 0, days: t.vendoorDays },
    { label: 'المحل', n: t.store[sku] ?? 0, days: t.storeDays },
    ...(t.mk ? [{ label: 'أمازون ونون', n: t.mk[sku] ?? 0, days: t.mkDays }] : []),
  ].filter((p) => p.n > 0);
}

/** how «سحب في اليوم» is worked out, for the column's heading */
const RateHow = () => (
  <div className="grid gap-1">
    <b>سحب في اليوم = لكل قناة: القطع اللي اتسحبت ÷ عدد الأيام، وبعدين مجموع القنوات</b>
    <span>• فيندور: قطع البيك أب آخر {VELOCITY_DAYS} أيام (الملغي مش محسوب)، والأيام من أول بيك أب في المدة لحد النهارده.</span>
    <span>• المحل: قطع «توريد المحل» آخر {STORE_DAYS} يوم (المعكوس مش محسوب)، والأيام من أول توريد في المدة.</span>
    <span>• أمازون ونون: قطع الطلبات آخر {STORE_DAYS} يوم بيوم الطلب، من الأكواد المتأكدة بس، والأيام من أول طلب في المدة.</span>
    <span>الرقم بيتقرّب لأقرب رقم صحيح؛ لو في سحب أقل حاجة 1، ولو مفيش 0. الحسابات التانية (يكفي، التصنيع) بتستخدم الرقم قبل التقريب.</span>
  </div>
);
export const RATE_HOW: ReactNode = <RateHow />;
const ReadyHow = () => <span>الجاهز = رصيد مكان «جاهز» دلوقتي من سجل الحركات: كل اللي دخل جاهز (توريد، مرتجع سليم، جرد) ناقص كل اللي خرج منه (شحن، توريد المحل، خروج أمازون ونون). الأوردرات المفتوحة لسه ما اتخصمتش منه.</span>;
export const READY_HOW: ReactNode = <ReadyHow />;
const CoverHow = () => <span>يكفي = الجاهز ÷ سحب في اليوم (الرقم قبل التقريب)، ومقرّب لتحت. أقل من يوم يعني ممكن يخلص النهارده.</span>;
export const COVER_HOW: ReactNode = <CoverHow />;

/** an item's rate as a whole number, with the pieces and days of each channel on hover */
export function RateCell({ t, sku, rate }: { t: Taken; sku: string; rate: number }) {
  const parts = rateParts(t, sku);
  return (
    <Tip tip={<div className="grid gap-1">
      {parts.map((p) => <span key={p.label}>{p.label}: <b className="num">{fmt(p.n)}</b> قطعة في {daysAr(p.days)} = <span className="num">{dec(p.n / p.days)}</span> في اليوم</span>)}
      {!parts.length && <span>مفيش سحب في المدة.</span>}
      <span className="border-t border-line pt-1">المجموع <span className="num">{dec(rate)}</span> في اليوم ← بيظهر <b className="num">{perDay(rate)}</b></span>
    </div>}><span className="num">{perDay(rate)}</span></Tip>
  );
}

/** «يكفي» with its sum on hover */
export function coverTip(ready: number, rate: number): ReactNode {
  return <span>الجاهز <b className="num">{fmt(ready)}</b> ÷ <span className="num">{dec(rate)}</span> في اليوم = <b className="num">{dec(ready / rate)}</b> يوم</span>;
}
