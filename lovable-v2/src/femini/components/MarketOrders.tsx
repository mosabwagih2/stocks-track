import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Alert, Card, Empty, Pill, Seg, Sheet, TableWrap, th, td } from './ui';
import type { Derived } from '@/femini/hooks/data';
import { fmt } from '@/femini/cn';
import { cairoDay, dmy, timeCairo } from '@/femini/domain/dates';
import { MK_NAME, postId, recipeId, splitSku, versionFor, type Channel, type Recipe } from '@/femini/domain/market';

/**
 * Every Amazon / noon order the server kept (it compares the sales sheet every 10 minutes and keeps what changed), each with its
 * whole story like a shop order: ordered, first seen, every change of state, the code confirmed, taken out of the stock, returned.
 */
interface Line { item: string; sku: string; qty: number; status: string }
interface Row { ch: Channel; order: string; day: string | null; status: string; /** sold for (pounds): only for whoever sees money */ total?: number | null; firstSeen: string; lastChange: string; events: number; lines: Line[] }
interface Ev { at: string; k: 'new' | 'status' | 'line' | 'field'; item?: string; sku?: string; status?: string; from?: string; to?: string; f?: string }
interface Full { ch: Channel; order: string; day: string | null; ordered: string; status: string; total?: number | null; firstSeen: string; lastChange: string; lines: Record<string, { sku: string; qty: number; status: string; raw: Record<string, string> }>; events: Ev[] }

async function get<T>(path: string): Promise<T> {
  const r = await fetch(path, { credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(String(j.message ?? 'السيرفر رفض الطلب.'));
  return j as T;
}
/** the server's times are UTC "Y-m-d H:i:s" */
const srv = (t: string) => (t ? `${t.replace(' ', 'T')}Z` : '');
/** a sheet time: Amazon's ISO, or noon's "12/11/2026 10:00" (taken as Cairo time) */
function sheetTime(s: string): string {
  if (!s) return '';
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) return new Date(`${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}T${(m[4] ?? '0').padStart(2, '0')}:${m[5] ?? '00'}:00+02:00`).toISOString();
  const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString() : '';
}
const when = (iso: string) => (iso ? `${dmy(cairoDay(iso))} ${timeCairo(iso)}` : '—');
const chPill = (ch: Channel) => <Pill tone={ch === 'AMAZON' ? 'warn' : 'info'}>{MK_NAME[ch]}</Pill>;

export function MarketOrdersCard({ d, recipes }: { d: Derived; recipes: Map<string, Recipe> }) {
  const [q, setQ] = useState(''); const [ch, setCh] = useState<'all' | Channel>('all'); const [open, setOpen] = useState<{ ch: Channel; order: string } | null>(null);
  const list = useQuery({ queryKey: ['mk-orders', q.trim(), ch], queryFn: () => get<{ orders: Row[] }>(`/api/market/orders?limit=300&q=${encodeURIComponent(q.trim())}${ch === 'all' ? '' : `&ch=${ch}`}`), staleTime: 60_000 });
  const rows = list.data?.orders ?? [];
  const money = rows.some((r) => 'total' in r); const sum = rows.reduce((a, r) => a + (r.total ?? 0), 0);
  return (
    <Card title="كل أوردرات أمازون ونون" hint="كل أوردر بقصته، حتى لو اختفى من الشيت">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="رقم الأوردر أو الكود…" className="w-full ps-8" /></span>
        <Seg value={ch} onChange={setCh} label="القناة" options={[['all', 'الكل'], ['AMAZON', 'أمازون'], ['NOON', 'نون']]} />
      </div>
      {list.error ? <Alert tone="crit">{(list.error as Error).message}</Alert> : list.isLoading ? <Empty>بجيب الأوردرات…</Empty> : !rows.length ? <Empty>{q ? 'مفيش أوردر بالرقم أو الكود ده.' : 'لسه مفيش أوردرات متسجلة؛ بتتسجل مع أول قراءة للشيت.'}</Empty> : (
        <TableWrap maxHeight="28rem"><table className="text-sm"><thead><tr>{['يوم الطلب', 'القناة', 'الأوردر', 'الأكواد', ...(money ? ['السعر'] : []), 'الحالة', 'آخر تغيير'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.ch}|${r.order}`} className="cursor-pointer hover:bg-lav" onClick={() => setOpen({ ch: r.ch, order: r.order })}>
              <td className={td + ' font-mono'}>{dmy(r.day ?? '')}</td><td className={td}>{chPill(r.ch)}</td>
              <td className={td}><bdi dir="ltr" className="font-mono">{r.order}</bdi></td>
              <td className={td}><bdi dir="ltr" className="font-mono text-xs">{r.lines.map((l) => `${l.sku}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join('، ')}</bdi></td>
              {money && <td className={td + ' font-mono'}>{r.total == null ? '—' : fmt(r.total)}</td>}
              <td className={td}>{r.status}</td><td className={td + ' text-xs text-muted'}>{when(srv(r.lastChange))}{r.events > 1 ? ` · ${fmt(r.events)} حدث` : ''}</td>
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
  const [raw, setRaw] = useState<string | null>(null);
  if (!o) return <Sheet title={`أوردر ${MK_NAME[ch]} ${order}`} onClose={onClose}>{one.error ? <Alert tone="crit">{(one.error as Error).message}</Alert> : <Empty>بجيب الأوردر…</Empty>}</Sheet>;
  const posts = new Map((d.snap.mkposts ?? []).map((p) => [p.id, p]));
  // the whole story, oldest first
  const tl: { at: string; text: string; tone?: 'good' | 'warn' | 'crit' | 'info' }[] = [];
  const ordered = sheetTime(o.ordered); if (ordered) tl.push({ at: ordered, text: 'العميل طلب الأوردر' });
  for (const e of o.events) {
    const at = srv(e.at); const code = e.sku ? ` (${e.sku})` : '';
    if (e.k === 'new') tl.push({ at, text: `السيستم شاف الأوردر أول مرة · الحالة: ${e.status ?? ''}`, tone: 'info' });
    else if (e.k === 'status') tl.push({ at, text: `الحالة اتغيرت${code}: ${e.from || '—'} ← ${e.to}`, tone: /cancel/i.test(e.to ?? '') ? 'crit' : /deliver/i.test(e.to ?? '') ? 'good' : /return|cir|reject/i.test(e.to ?? '') ? 'warn' : 'info' });
    else if (e.k === 'line') tl.push({ at, text: `اتضاف للأوردر${code} · ${e.status ?? ''}` });
    else tl.push({ at, text: `«${e.f}»${code}: ${e.from || '—'} ← ${e.to || '—'}` });
  }
  for (const [item, l] of Object.entries(o.lines)) {
    const shipAt = sheetTime(l.raw.shipment_timestamp ?? ''); if (shipAt) tl.push({ at: shipAt, text: `اتشحن حسب الشيت (${l.sku})`, tone: 'info' });
    const { family } = splitSku(l.sku);
    const v = versionFor(recipes.get(recipeId(ch, family)), o.day ?? '');
    if (v?.at) tl.push({ at: v.at, text: `الكود ${family} اتأكد${v.by ? ` (${v.by})` : ''}`, tone: 'good' });
    const p = posts.get(postId(ch, item));
    if (p) {
      if (p.wait) tl.push({ at: p.wait.at, text: `خرج حسب الشيت (${l.sku}) والرصيد لا يسمح: ما اتخصمش، ومستني تعديل المقاسات وتأكيد الخروج`, tone: 'crit' });
      else {
        if (p.waited) tl.push({ at: p.waited, text: `خرج حسب الشيت (${l.sku}) والرصيد ما كانش يسمح وقتها`, tone: 'warn' });
        tl.push({ at: p.at, text: p.pre ? `اتسجل خروجه (${l.sku}) · قبل الجرد، ما اتخصمش من المخزن` : `اتخصم من المخزن (${l.sku}): ${p.pieces.map((x) => `${x.sku} ×${x.qty}`).join('، ')} · ${p.doc}`, tone: p.pre ? 'warn' : 'good' });
      }
      if (p.ret) tl.push({ at: p.ret.at, text: p.ret.how === 'received' ? `المرتجع وصل واتسجل (${p.ret.by})${p.ret.doc ? ` · ${p.ret.doc}` : ''}` : `اتقفل من غير مرتجع (${p.ret.by}): ${p.ret.note}`, tone: p.ret.how === 'received' ? 'good' : 'warn' });
    }
  }
  tl.sort((a, b) => a.at.localeCompare(b.at));
  const dot = { good: 'bg-good', warn: 'bg-warn', crit: 'bg-crit', info: 'bg-info' } as const;
  return (
    <Sheet wide title={<span className="flex flex-wrap items-center gap-2">{chPill(ch)}<bdi dir="ltr" className="font-mono">{o.order}</bdi></span>} onClose={onClose}>
      <div className="grid gap-4">
        <p className="text-sm text-muted">يوم الطلب {dmy(o.day ?? '')}{o.total != null ? <> · السعر <b className="text-ink">{fmt(o.total)}</b> جنيه</> : null} · الحالة دلوقتي: <b className="text-ink">{o.status}</b> · السيستم شافه أول مرة {when(srv(o.firstSeen))}</p>
        <ol className="grid gap-2 border-s-2 border-line ps-4">{tl.map((x, i) => (
          <li key={i} className="relative text-sm"><i className={`absolute -start-[1.4rem] top-1.5 size-2.5 rounded-full ${x.tone ? dot[x.tone] : 'bg-muted'}`} /><span className="text-xs text-muted">{when(x.at)}</span><p>{x.text}</p></li>))}</ol>
        <TableWrap><table className="text-sm"><thead><tr>{['السطر', 'الكود', 'العدد', 'الحالة', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{Object.entries(o.lines).map(([item, l]) => (
            <tr key={item}><td className={td}><bdi dir="ltr" className="font-mono text-xs">{item}</bdi></td><td className={td}><bdi dir="ltr" className="font-mono">{l.sku}</bdi></td><td className={td + ' font-mono'}>{fmt(l.qty)}</td><td className={td}>{l.status}</td>
              <td className={td}><button type="button" className="text-xs text-accent" onClick={() => setRaw(raw === item ? null : item)}>{raw === item ? 'اخفي' : 'كل البيانات'}</button></td></tr>))}</tbody></table></TableWrap>
        {raw && o.lines[raw] && <TableWrap maxHeight="20rem"><table className="text-xs"><tbody>{Object.entries(o.lines[raw].raw).map(([k, v]) => <tr key={k}><td className={td + ' font-mono text-muted'} dir="ltr">{k}</td><td className={td} dir="auto">{v}</td></tr>)}</tbody></table></TableWrap>}
        <p className="text-xs text-muted">بيانات العميل (الاسم والعنوان والتليفون) مش بتتسجل.</p>
      </div>
    </Sheet>
  );
}
