import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Alert, Card, Empty, Pill, Seg, Sheet, TableWrap, th, td } from './ui';
import { Thumb } from './Thumb';
import type { Derived } from '@/femini/hooks/data';
import { fmt } from '@/femini/cn';
import { cairoDay, dmy, timeCairo } from '@/femini/domain/dates';
import { MK_NAME, postId, recipeId, splitSku, versionFor, type Channel, type Recipe } from '@/femini/domain/market';
import { orderStatus, orderStory, serverTime, stockText, type OrderEvent, type OrderLine } from '@/femini/domain/marketStory';

/**
 * Every Amazon / noon order the server kept (it compares the sales sheet every 10 minutes and keeps what changed), each with
 * its short story (domain/marketStory.ts): ordered, shipped, delivered / cancelled / came back, and what left our stock for it.
 */
interface Line { item: string; sku: string; qty: number; status: string; shipped?: string }
interface Row { ch: Channel; order: string; day: string | null; status: string; /** sold for (pounds): only for whoever sees money */ total?: number | null; firstSeen: string; lastChange: string; events: number; lines: Line[] }
interface Full { ch: Channel; order: string; day: string | null; ordered: string; status: string; total?: number | null; firstSeen: string; lastChange: string; lines: Record<string, OrderLine>; events: OrderEvent[] }

async function get<T>(path: string): Promise<T> {
  const r = await fetch(path, { credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(String(j.message ?? 'السيرفر رفض الطلب.'));
  return j as T;
}
const when = (iso: string) => (iso ? `${dmy(cairoDay(iso))} ${timeCairo(iso)}` : '—');
const chPill = (ch: Channel) => <Pill tone={ch === 'AMAZON' ? 'warn' : 'info'}>{MK_NAME[ch]}</Pill>;

const States = ({ of }: { of: ReturnType<typeof orderStatus> }) => <span className="inline-flex flex-wrap gap-1">{of.map((x) => <Pill key={x.text} tone={x.tone}>{x.text}</Pill>)}</span>;

export function MarketOrdersCard({ d, recipes, first, manual }: { d: Derived; /** «AMAZON|number» of the orders recorded as returned by hand that the sheet does not call returned yet */ manual?: Set<string>; recipes: Map<string, Recipe>; /** «AMAZON|number»: the order to open at once (from an operation or the ledger) */ first?: string }) {
  const [q, setQ] = useState(''); const [ch, setCh] = useState<'all' | Channel>('all'); const [open, setOpen] = useState<{ ch: Channel; order: string } | null>(() => { const [c, order] = (first ?? '').split('|'); return order && (c === 'AMAZON' || c === 'NOON') ? { ch: c, order } : null; });
  const list = useQuery({ queryKey: ['mk-orders', q.trim(), ch], queryFn: () => get<{ orders: Row[] }>(`/api/market/orders?limit=300&q=${encodeURIComponent(q.trim())}${ch === 'all' ? '' : `&ch=${ch}`}`), staleTime: 60_000 });
  const rows = list.data?.orders ?? [];
  const money = rows.some((r) => 'total' in r); const sum = rows.reduce((a, r) => a + (r.total ?? 0), 0);
  return (
    <Card title="كل أوردرات أمازون ونون" hint="دوس على أي أوردر تشوف قطعه وحصل فيه إيه">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="رقم الأوردر أو الكود…" className="w-full ps-8" /></span>
        <Seg value={ch} onChange={setCh} label="القناة" options={[['all', 'الكل'], ['AMAZON', 'أمازون'], ['NOON', 'نون']]} />
      </div>
      {list.error ? <Alert tone="crit">{(list.error as Error).message}</Alert> : list.isLoading ? <Empty>بجيب الأوردرات…</Empty> : !rows.length ? <Empty>{q ? 'مفيش أوردر بالرقم أو الكود ده.' : 'لسه مفيش أوردرات متسجلة؛ بتتسجل مع أول قراءة للشيت.'}</Empty> : (
        <TableWrap maxHeight="28rem"><table className="text-sm"><thead><tr>{['يوم الطلب', 'القناة', 'الأوردر', 'الأكواد', ...(money ? ['السعر'] : []), 'الحالة', 'من إمتى'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.ch}|${r.order}`} className="cursor-pointer hover:bg-lav" onClick={() => setOpen({ ch: r.ch, order: r.order })}>
              <td className={td + ' font-mono'}>{dmy(r.day ?? '')}</td><td className={td}>{chPill(r.ch)}</td>
              <td className={td}><bdi dir="ltr" className="font-mono">{r.order}</bdi></td>
              <td className={td}><bdi dir="ltr" className="font-mono text-xs">{r.lines.map((l) => `${l.sku}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join('، ')}</bdi></td>
              {money && <td className={td + ' font-mono'}>{r.total == null ? '—' : fmt(r.total)}</td>}
              <td className={td}><span className="inline-flex flex-wrap gap-1"><States of={orderStatus(r.ch, r.lines)} />{manual?.has(`${r.ch}|${r.order}`) && <Pill tone="info">مرتجع يدوي</Pill>}</span></td><td className={td + ' text-xs text-muted'}>{when(serverTime(r.lastChange))}</td>
            </tr>))}</tbody></table></TableWrap>)}
      {money && rows.length > 0 && <p className="mt-2 text-sm">إجمالي الأوردرات الظاهرة: <b className="font-mono">{fmt(sum)}</b> جنيه <span className="text-xs text-muted">(من غير الملغي)</span></p>}
      {rows.length >= 300 && <p className="mt-2 text-xs text-muted">ظاهر أحدث 300؛ دوّر برقم الأوردر أو الكود تلاقي الأقدم.</p>}
      {open && <MarketOrderSheet d={d} recipes={recipes} ch={open.ch} order={open.order} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function MarketOrderSheet({ d, recipes, ch, order, onClose }: { d: Derived; recipes: Map<string, Recipe>; ch: Channel; order: string; onClose: () => void }) {
  const one = useQuery({ queryKey: ['mk-order', ch, order], queryFn: () => get<{ order: Full }>(`/api/market/orders/${ch}/${encodeURIComponent(order)}`) });
  const o = one.data?.order;
  if (!o) return <Sheet title={`أوردر ${MK_NAME[ch]} ${order}`} onClose={onClose}>{one.error ? <Alert tone="crit">{(one.error as Error).message}</Alert> : <Empty>بجيب الأوردر…</Empty>}</Sheet>;
  const posts = new Map((d.snap.mkposts ?? []).map((p) => [p.id, p])); const lines = Object.entries(o.lines);
  const states = orderStatus(ch, lines.map(([, l]) => ({ status: l.status, shipped: l.raw.shipment_timestamp }))); const stock = stockText(o, posts); const steps = orderStory(o, posts);
  // still waiting to leave: for how many days
  const days = states.some((x) => x.state === 'pending') && o.day ? Math.round((Date.parse(d.snap.today) - Date.parse(o.day)) / 864e5) : 0;
  const facts: [string, ReactNode][] = [
    ['الحالة', <><States of={states} />{days > 0 && <span className="ms-1.5 text-xs text-muted">من {days === 1 ? 'يوم' : days === 2 ? 'يومين' : `${fmt(days)} ${days <= 10 ? 'أيام' : 'يوم'}`}</span>}</>],
    ['المخزن', <span className={stock.tone === 'neutral' ? undefined : { good: 'text-good', warn: 'text-warn', crit: 'text-crit', info: 'text-info' }[stock.tone]}>{stock.text}</span>],
    ['يوم الطلب', <span className="num">{dmy(o.day ?? '')}</span>],
    ...(o.total != null ? [['السعر', <><b className="num">{fmt(o.total)}</b> جنيه</>] as [string, ReactNode]] : []),
  ];
  const dot = { good: 'bg-good', warn: 'bg-warn', crit: 'bg-crit', info: 'bg-info', neutral: 'bg-muted' } as const;
  return (
    <Sheet wide title={<span className="flex flex-wrap items-center gap-2">{chPill(ch)}<bdi dir="ltr" className="font-mono">{o.order}</bdi></span>} onClose={onClose}>
      <div className="grid gap-5">
        <dl className="grid grid-cols-2 gap-2">{facts.map(([k, v]) => <div key={k} className="rounded-xl border border-line bg-surface px-3 py-2"><dt className="text-xs text-muted">{k}</dt><dd className="mt-0.5 text-sm font-medium">{v}</dd></div>)}</dl>
        <section aria-label="القطع" className="grid gap-2">
          <h3 className="text-sm font-semibold">العميل طلب إيه</h3>
          {lines.map(([item, l]) => <LineCard key={item} d={d} l={l} pieces={posts.get(postId(ch, item))?.pieces ?? recipePieces(recipes, ch, l, o.day ?? '')} state={states.length > 1 ? orderStatus(ch, [{ status: l.status, shipped: l.raw.shipment_timestamp }]) : null} />)}
        </section>
        <section aria-label="اللي حصل" className="grid gap-3">
          <h3 className="text-sm font-semibold">اللي حصل</h3>
          <ol className="grid gap-3 border-s-2 border-line ps-4">{steps.map((x, i) => (
            <li key={i} className="relative text-sm"><i className={`absolute -start-[1.4rem] top-1.5 size-2.5 rounded-full ${dot[x.tone]}`} />
              <p className="font-medium">{x.text}</p>
              {x.codes && <p className="text-xs text-muted"><bdi dir="ltr" className="font-mono">{x.codes.join('، ')}</bdi></p>}
              <span className="num text-xs text-muted">{x.before ? 'قبل ' : ''}{when(x.at)}</span></li>))}</ol>
        </section>
        <details className="rounded-2xl border border-line bg-surface px-4 py-3"><summary className="cursor-pointer text-sm font-semibold">بيانات الشيت الأصلية</summary>
          <div className="grid gap-3 pt-3">{lines.map(([item, l]) => <TableWrap key={item} maxHeight="20rem"><table className="text-xs"><tbody>{Object.entries(l.raw).map(([k, v]) => <tr key={k}><td className={td + ' font-mono text-muted'} dir="ltr">{k}</td><td className={td} dir="auto">{v}</td></tr>)}</tbody></table></TableWrap>)}
            <p className="text-xs text-muted">بيانات العميل (الاسم والعنوان والتليفون) مش بتتسجل.</p></div></details>
      </div>
    </Sheet>
  );
}

/** the catalog pieces of a sold code: its confirmed pieces in the size sold; null while the code or its size is not known */
function recipePieces(recipes: Map<string, Recipe>, ch: Channel, l: OrderLine, day: string) {
  const { family, size } = splitSku(l.sku); const v = versionFor(recipes.get(recipeId(ch, family)), day);
  return v && size ? v.lines.map((x) => ({ sku: `${x.model}-${x.color}-${size}`, qty: x.qty * Math.max(1, l.qty) })) : null;
}

/** one sold code: what is really in it, by model, with the size once */
function LineCard({ d, l, pieces, state }: { d: Derived; l: OrderLine; pieces: { sku: string; qty: number }[] | null; state: ReturnType<typeof orderStatus> | null }) {
  const size = splitSku(l.sku).size; const n = (pieces ?? []).reduce((a, p) => a + p.qty, 0);
  const by = new Map<string, string[]>();
  for (const p of pieces ?? []) { const k = d.skuMap.get(p.sku); const m = k?.model ?? p.sku; by.set(m, [...(by.get(m) ?? []), `${k?.color ?? ''}${p.qty > 1 ? ` ×${p.qty}` : ''}`.trim()]); }
  return (
    <div className="grid gap-2 rounded-2xl border border-line bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><bdi dir="ltr" className="font-mono text-xs text-muted">{l.sku}</bdi>{n > 0 && <b>{fmt(n)} {n > 2 && n <= 10 ? 'قطع' : 'قطعة'}</b>}{size && <Pill>مقاس {size}</Pill>}{l.qty > 1 && <Pill>العدد {fmt(l.qty)}</Pill>}{state && <States of={state} />}</div>
      {!pieces ? <p className="text-warn">الكود ده لسه ما اتحددش جواه إيه.</p> : <ul className="grid gap-2">{[...by].map(([m, colors]) => (
        <li key={m} className="flex items-center gap-2"><Thumb model={d.modelMap.get(m)} size={36} /><span><b>{d.modelMap.get(m)?.name ?? m}</b> <span className="text-xs text-muted">{d.modelMap.has(m) ? m : ''}</span><span className="block text-muted">{colors.join('، ')}</span></span></li>))}</ul>}
    </div>
  );
}
