/**
 * The factory's sales pieces (CRM), shared by المبيعات and the client's sheet: the
 * aging of what a client owes.
 */
import { cn } from '@/femini/cn';
import { AGE_BUCKETS, aging, credit, type FacState } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { money } from './kit';

/** what a client owes by how late it is, and its credit limit */
export function AgingBox({ f, d, cl }: { f: FacState; d: Derived; cl: string }) {
  const a = aging(f, cl, d.today); const c = credit(f, cl);
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {AGE_BUCKETS.map((b, i) => (
          <div key={b} className={cn('rounded-xl border px-3 py-2', a.buckets[i] > 0 && i >= 2 ? 'border-crit-line bg-crit-bg' : a.buckets[i] > 0 && i === 1 ? 'border-warn-line bg-warn-bg' : 'border-line bg-surface')}>
            <div className="text-xs text-muted">{b}</div><div className="num mt-0.5 font-semibold">{money(a.buckets[i])}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">
        مدة السداد: {a.terms ? `${a.terms} يوم من التسليم` : 'عند التسليم'}.
        {c.limit ? <> حد الائتمان {money(c.limit)}، مستخدم منه {money(c.used)} (الرصيد + الأوامر اللي لسه ما اتسلمتش){c.over ? <b className="text-crit"> · عدّى الحد</b> : <> · فاضل {money(c.room)}</>}.</> : ' مفيش حد ائتمان.'}
      </p>
    </div>
  );
}
