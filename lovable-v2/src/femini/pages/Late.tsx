import { searchable } from '@/femini/i18n';
import { useDeferredValue, useMemo, useState } from 'react';
import { Copy, Printer } from 'lucide-react';
import { useDerived } from '@/femini/hooks/data';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Chip, Empty, Kpi, Pill, TableWrap, th, td } from '@/femini/components/ui';
import { ErrorBox } from '@/femini/components/shared';
import { Spinner } from '@/femini/components/Spinner';
import { useToast } from '@/femini/components/toast';
import { CancelSheet, OrderSheet } from '@/femini/components/OrderSheets';
import { ItemsDetail, SkuOrders } from '@/femini/components/DetailSheets';
import { fmt } from '@/femini/cn';
import { qty } from '@/femini/domain/ledger';
import { skuLabel } from '@/femini/domain/orders';
import { dayDiff, dmy } from '@/femini/domain/dates';
import type { Order } from '@/femini/domain/types';
import type { Derived } from '@/femini/hooks/data';

type Filter = 'all' | 'blocked' | 'wait';
const PAGE = 100;

/** The pieces of an order as «صنف ×2», each item once. */
function pieces(d: Derived, o: Order) {
  const m = new Map<string, number>(); for (const s of o.lines) m.set(s, (m.get(s) ?? 0) + 1);
  return [...m].map(([s, n]) => skuLabel(d.skuMap, s) + (n > 1 ? ` ×${n}` : '')).join('، ');
}
const daysLate = (d: Derived, o: Order) => dayDiff(d.pickupDate.get(o.pickupId) ?? d.today, d.today);

/**
 * أوردرات متأخرة: open orders from a pickup before today, the oldest first (the same list as Today's «متأخر من أيام سابقة»
 * and the side menu's number). Each with its waybill, pickup day, days late, pieces, and what stock it is waiting for.
 * Customer names and phones are never stored, so they are not here. `embedded`: the «المتأخرة» tab of Today.
 */
export default function Late({ embedded = false }: { embedded?: boolean } = {}) {
  const { d, isLoading, error } = useDerived();
  const toast = useToast();
  const [f, setF] = useState<Filter>('all'); const [day, setDay] = useState(''); const [q, setQ] = useState(''); const dq = useDeferredValue(q);
  const [n, setN] = useState(PAGE); const [orderRef, setOrderRef] = useState<string | null>(null); const [cancel, setCancel] = useState<string | null>(null);
  const [short, setShort] = useState(false); const [skuOrd, setSkuOrd] = useState<string | null>(null);

  const days = useMemo(() => {
    if (!d) return [];
    const m = new Map<string, number>(); for (const o of d.late) { const k = d.pickupDate.get(o.pickupId) ?? ''; m.set(k, (m.get(k) ?? 0) + 1); }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [d]);
  const list = useMemo(() => {
    if (!d) return [];
    const s = dq.trim().toLowerCase();
    return d.late.filter((o) => {
      if (f === 'blocked' && !d.blocked.has(o.ref)) return false;
      if (f === 'wait' && d.blocked.has(o.ref)) return false;
      if (day && d.pickupDate.get(o.pickupId) !== day) return false;
      return !s || o.ref.toLowerCase().includes(s) || o.waybill.includes(s) || searchable(o.gov).toLowerCase().includes(s) || o.lines.some((x) => x.toLowerCase().includes(s));
    });
  }, [d, f, day, dq]);
  const shortRows = useMemo(() => {
    if (!d) return [];
    const m: Record<string, { q: number; n: number }> = {};
    for (const o of d.late) for (const x of d.blocked.get(o.ref) ?? []) { const e = (m[x.sku] ??= { q: 0, n: 0 }); e.q += x.short; e.n++; }
    return Object.entries(m).sort((a, b) => b[1].q - a[1].q);
  }, [d]);

  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const late = d.late; const blk = late.filter((o) => d.blocked.has(o.ref));
  const pcs = (a: Order[]) => a.reduce((s, o) => s + o.lines.length, 0);
  const oldest = late[0] ? d.pickupDate.get(late[0].pickupId) : undefined;
  const copy = async () => {
    const text = list.map((o) => [o.ref, o.waybill, dmy(d.pickupDate.get(o.pickupId)), o.gov, pieces(d, o)].join('\t')).join('\n');
    try { await navigator.clipboard.writeText(text); toast(`اتنسخ ${fmt(list.length)} أوردر (البوليصة، رقم الشحنة، البيك أب، المحافظة، القطع)`); }
    catch { toast('المتصفح ما سمحش بالنسخ', { tone: 'err' }); }
  };
  const tools = <>
    <Button onClick={copy} disabled={!list.length}><Copy className="size-4" /> نسخ البوالص</Button>
    <Button onClick={() => window.print()} disabled={!list.length}><Printer className="size-4" /> طباعة</Button>
  </>;

  return (
    <>
      {embedded
        ? <div className="mb-4 flex flex-wrap items-center gap-2"><p className="text-sm text-muted">أوردرات من أيام فاتت لسه ما اتشحنتش، الأقدم الأول.</p><div className="ms-auto flex flex-wrap gap-2 print:hidden">{tools}</div></div>
        : <PageHead title="أوردرات متأخرة" sub="أوردرات من أيام فاتت لسه ما اتشحنتش، الأقدم الأول.">{tools}</PageHead>}
      {!late.length ? <Card><Empty>مفيش أوردرات متأخرة. كل البيك أب اللي فات اتشحن.</Empty></Card> : <>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 print:hidden">
          <Kpi label="أوردرات متأخرة" value={fmt(late.length)} sub={`${fmt(pcs(late))} قطعة`} tone="crit" onClick={() => setF('all')} />
          <Kpi label="متوقفة بسبب المخزون" value={fmt(blk.length)} sub={blk.length ? `${fmt(shortRows.length)} صنف ناقص · اضغط للأصناف` : 'كلها رصيدها موجود'} tone={blk.length ? 'crit' : 'good'} onClick={blk.length ? () => setShort(true) : undefined} />
          <Kpi label="مستنية الإسكان بس" value={fmt(late.length - blk.length)} sub="رصيدها موجود" tone={late.length - blk.length ? 'warn' : undefined} onClick={() => setF('wait')} />
          <Kpi label="أقدم بيك أب" value={<span className="num">{dmy(oldest)}</span>} sub={oldest ? `متأخر ${fmt(dayDiff(oldest, d.today))} يوم` : undefined} />
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
          {([['all', 'الكل', late.length], ['blocked', 'متوقف', blk.length], ['wait', 'مستني الإسكان', late.length - blk.length]] as [Filter, string, number][]).map(([v, l, c]) =>
            <Chip key={v} pressed={f === v} onClick={() => { setF(v); setN(PAGE); }}>{l} <span className="font-mono text-xs opacity-75">{c}</span></Chip>)}
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setN(PAGE); }} placeholder="بحث بالبوليصة أو رقم الشحنة أو المحافظة أو الصنف" className="min-w-52 max-w-sm flex-1" aria-label="بحث" />
        </div>
        {days.length > 1 && <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden"><span className="text-xs text-muted">يوم البيك أب:</span>
          <Chip pressed={!day} onClick={() => setDay('')}>كل الأيام</Chip>
          {days.map(([k, c]) => <Chip key={k} pressed={day === k} onClick={() => { setDay(day === k ? '' : k); setN(PAGE); }}><span className="num">{dmy(k)}</span> <span className="font-mono text-xs opacity-75">{c}</span></Chip>)}
        </div>}
        {list.length < late.length && <Alert className="mb-3 print:hidden">بيعرض <b>{fmt(list.length)}</b> من {fmt(late.length)} أوردر متأخر.</Alert>}
        {/* phone and narrow screens: one card per order */}
        <ul className="grid gap-2 sm:grid-cols-2 lg:hidden print:hidden">
          {list.slice(0, n).map((o) => (
            <li key={o.ref} onClick={() => setOrderRef(o.ref)} className={`cursor-pointer rounded-xl border border-line p-3 ${d.blocked.has(o.ref) ? 'bg-crit-bg/60' : ''}`}>
              <div className="flex items-center gap-2"><b className="font-mono">{o.ref}</b>{o.type === 'exchange' && <Pill tone="lost">استبدال</Pill>}<span className="ms-auto"><Pill tone={daysLate(d, o) >= 3 ? 'crit' : 'warn'}>متأخر {daysLate(d, o)} يوم</Pill></span></div>
              <div className="num mt-1 flex flex-wrap gap-x-4 text-xs text-muted"><span>شحنة {o.waybill || '—'}</span><span>بيك أب {dmy(d.pickupDate.get(o.pickupId))}</span><span>{o.gov}</span></div>
              <p className="mt-2 text-sm">{pieces(d, o)}</p>
              {d.blocked.has(o.ref) && <p className="mt-1 text-xs text-crit">ناقص {d.blocked.get(o.ref)!.map((x) => `${skuLabel(d.skuMap, x.sku)} (${x.short})`).join('، ')}</p>}
            </li>
          ))}
          {!list.length && <li><Empty>مفيش أوردرات مطابقة.</Empty></li>}
        </ul>
        <div className="max-lg:hidden print:block"><TableWrap>
          <table className="text-sm"><thead><tr><th className={th}>البوليصة</th><th className={th}>رقم الشحنة</th><th className={th}>البيك أب</th><th className={th}>متأخر</th><th className={th}>المحافظة</th><th className={th}>القطع</th><th className={th}>الحالة</th></tr></thead>
            <tbody>
              {list.slice(0, n).map((o) => (
                <tr key={o.ref} className={`cursor-pointer align-top hover:bg-lav ${d.blocked.has(o.ref) ? 'bg-crit-bg/60' : ''}`} onClick={() => setOrderRef(o.ref)}>
                  <td className={td + ' font-mono whitespace-nowrap'}>{o.ref}{o.type === 'exchange' && <> <Pill tone="lost">استبدال</Pill></>}</td>
                  <td className={td + ' font-mono whitespace-nowrap'}>{o.waybill || '—'}</td>
                  <td className={td + ' font-mono whitespace-nowrap text-muted'}>{dmy(d.pickupDate.get(o.pickupId))}</td>
                  <td className={td + ' whitespace-nowrap'}><Pill tone={daysLate(d, o) >= 3 ? 'crit' : 'warn'}>{daysLate(d, o)} يوم</Pill></td>
                  <td className={td}>{o.gov}</td>
                  <td className={td + ' min-w-64'}><span className="num me-1 font-semibold">{o.lines.length}</span><span className="text-muted">· {pieces(d, o)}</span></td>
                  <td className={td}>{d.blocked.has(o.ref)
                    ? <><Pill tone="crit">متوقف</Pill><p className="mt-1 text-xs text-crit">ناقص {d.blocked.get(o.ref)!.map((x) => `${skuLabel(d.skuMap, x.sku)} (${x.short})`).join('، ')}</p></>
                    : <Pill tone="warn">مستني الإسكان</Pill>}</td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan={7}><Empty>مفيش أوردرات مطابقة.</Empty></td></tr>}
            </tbody>
          </table>
        </TableWrap></div>
        {list.length > n && <div className="mt-3 text-center print:hidden"><Button onClick={() => setN((x) => x + PAGE)}>عرض المزيد ({fmt(list.length - n)} متبقي)</Button></div>}
      </>}
      {short && <ItemsDetail d={d} title="الأصناف الناقصة في الأوردرات المتأخرة" hint="دي اللي موقّفة الأوردرات المتأخرة" head={['جاهز', 'ناقص', 'أوردرات']} empty="مفيش أصناف ناقصة."
        rows={shortRows.map(([s, e]) => ({ sku: s, cells: [fmt(qty(d.snap.balances, s, 'READY')), <b key="s" className="text-crit">{fmt(e.q)}</b>, fmt(e.n)] }))} onItem={setSkuOrd} onClose={() => setShort(false)} />}
      {skuOrd && <SkuOrders d={d} sku={skuOrd} onClose={() => setSkuOrd(null)} />}
      {orderRef && <OrderSheet d={d} orderRef={orderRef} onClose={() => setOrderRef(null)} onCancel={(c) => { setOrderRef(null); setCancel(c); }} />}
      {cancel !== null && <CancelSheet d={d} initial={cancel} onClose={() => setCancel(null)} />}
    </>
  );
}
