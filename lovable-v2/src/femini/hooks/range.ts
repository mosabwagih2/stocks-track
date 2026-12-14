import { useMemo } from 'react';
import { useSearchParams } from '@/femini/router';
import { PERIODS, lastDays, rangeDays, type Period, type Range } from '@/femini/insights-tools';

/**
 * The page's date range in the address, the same way as التحليلات: the last 7 / 14 / 30 days up to today (?p=N, 14 by
 * default, no parameter), or a chosen range (?from=&to=, never past today). Returns the range and the one place that writes it.
 */
export function useRangeParam(today: string | undefined) {
  const [sp, setSp] = useSearchParams();
  const period = (PERIODS.find((x) => String(x) === sp.get('p')) ?? 14) as Period;
  const iso = /^\d{4}-\d{2}-\d{2}$/; const fromP = sp.get('from') ?? '', toP = sp.get('to') ?? '';
  const custom = !!today && iso.test(fromP) && iso.test(toP) && fromP <= toP && toP <= today;
  const range = useMemo<Range | null>(() => (today ? (custom ? { from: fromP, to: toP } : lastDays(today, period)) : null), [today, custom, fromP, toP, period]);
  const setRange = (r: Range) => {
    const p = new URLSearchParams(sp); const n = rangeDays(r);
    p.delete('from'); p.delete('to'); p.delete('p');
    if (r.to === today && (PERIODS as readonly number[]).includes(n)) { if (n !== 14) p.set('p', String(n)); }
    else { p.set('from', r.from); p.set('to', r.to); }
    setSp(p, { replace: true });
  };
  return { range, setRange, label: custom ? `${fromP} → ${toP}` : `آخر ${period} يوم` };
}
