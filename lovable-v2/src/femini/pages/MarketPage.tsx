import { useMemo } from 'react';
import { useDerived } from '@/femini/hooks/data';
import { useMarketData } from '@/femini/hooks/market';
import { useSearchParams } from '@/femini/router';
import { PageHead } from '@/femini/components/PageHead';
import { PeriodPicker } from '@/femini/components/PeriodPicker';
import { MarketView } from '@/femini/components/Market';
import { ErrorBox } from '@/femini/components/shared';
import { Spinner } from '@/femini/components/Spinner';
import { lastDays, type Range } from '@/femini/insights-tools';

/** Amazon and noon, a page of their own: the orders of each channel, the sales, the stock moves from the sheet, the returns,
 * the codes to confirm and every order with its story. The period is in the address (?from=&to=), 14 days by default. */
export default function MarketPage() {
  const { d, isLoading, error } = useDerived();
  const mk = useMarketData();
  const [sp, setSp] = useSearchParams();
  const iso = /^\d{4}-\d{2}-\d{2}$/; const fromP = sp.get('from') ?? '', toP = sp.get('to') ?? '';
  const range = useMemo<Range | null>(() => (d ? (iso.test(fromP) && iso.test(toP) && fromP <= toP && toP <= d.today ? { from: fromP, to: toP } : lastDays(d.today, 14)) : null), [d, fromP, toP]);   // eslint-disable-line react-hooks/exhaustive-deps
  const first = useMemo(() => { let f = d?.today ?? ''; for (const l of mk.data?.lines ?? []) if (l.date && l.date < f) f = l.date; return f || undefined; }, [d, mk.data]);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d || !range) return <Spinner />;
  const setRange = (r: Range) => { const p = new URLSearchParams(sp); p.set('from', r.from); p.set('to', r.to); setSp(p, { replace: true }); };
  return (
    <>
      <PageHead title="أمازون ونون" sub="الأوردرات والمبيعات وحركة المخزن من شيت المبيعات.">
        <PeriodPicker value={range} today={d.today} first={first} onChange={setRange} />
      </PageHead>
      <MarketView d={d} from={range.from} to={range.to} order={sp.get('order') ?? undefined} />
    </>
  );
}
