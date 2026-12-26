import { approvesReturns, seesMoney } from '@/femini/access';
import { useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, Minus, PackageCheck, Plus, RefreshCw, Search, ShieldCheck, Undo2, X } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { mkTaken, useAct } from '@/femini/hooks/data';
import { RateCell, RATE_HOW, READY_HOW, COVER_HOW, coverTip } from './RateTip';
import { canPostMarket, MARKET_DAYS, MarketNotSet, useMarketData, useMarketView } from '@/femini/hooks/market';
import { repo } from '@/femini/data';
import { useNavigate } from '@/femini/router';
import { channelCounts, didItComeBack, notInSheetYet, marketDrafts, MK_NAME, orderKey, MK_STATE_AR, RETURN_KIND_AR, piecesOf, propose, recipeId, stockFrom, titleIssues, titlePieces, type BackAnswer, type BackState, type EarlyOne, type Channel, type MkLine, type ExpectedReturn, type MkPost, type Recipe, type RecipeLine, type Unconfirmed } from '@/femini/domain/market';
import { skuCode, skuLabel } from '@/femini/domain/orders';
import { addDays, cairoDay, dayDiff, dmy, timeCairo } from '@/femini/domain/dates';
import { MarketOrdersCard } from './MarketOrders';
import { MarketShort } from './MarketShort';
import { fmt } from '@/femini/cn';
import { LOC_AR } from '@/femini/domain/constants';
import { AnswerBar, RequestNotes } from './AnswerBar';
import { useToast } from './toast';
import { Alert, Button, Card, Empty, Field, Pill, Sheet, TableWrap, Tip, th, td } from './ui';
import { Thumb } from './Thumb';
import { ItemCard } from './DetailSheets';

const chPill = (ch: Channel) => <Pill tone={ch === 'AMAZON' ? 'warn' : 'info'}>{MK_NAME[ch]}</Pill>;

/** Recipes are kept by a model's first code (its items are coded by it); people see and pick the present one. */
const firstCode = (d: Derived, m: string) => d.snap.skus.find((k) => k.was && k.model === m)?.was ?? m;
const shownCode = (d: Derived, m: string) => d.snap.skus.find((k) => k.was === m)?.model ?? m;

/** "PAN3 · أسود × 2" for a recipe line */
function lineText(d: Derived, l: RecipeLine) {
  const ar = d.snap.colors.find((c) => c.code === l.color)?.ar ?? l.color;
  return `${shownCode(d, l.model)} · ${ar}${l.qty > 1 ? ` × ${l.qty}` : ''}`;
}

/** The recipe lines that the catalog does not have in any size (a model or colour that does not exist) */
function unknownLines(d: Derived, lines: RecipeLine[]) {
  return lines.filter((l) => !d.snap.skus.some((k) => k.id.startsWith(`${firstCode(d, l.model)}-${l.color}-`)));
}

/** Confirm (or change) what one marketplace code is made of. Anyone who can write may do it; every change is kept with its name. */
export function RecipeSheet({ d, ch, family, title, example, sizes, start, notes, current, onClose }: {
  d: Derived; ch: Channel; family: string; title: string; example: string; sizes: string[];
  start: RecipeLine[]; notes: string[]; current?: Recipe; onClose: () => void;
}) {
  const act = useAct();
  const [lines, setLines] = useState<RecipeLine[]>(start.length ? start.map((l) => ({ ...l, model: shownCode(d, l.model) })) : [{ model: '', color: '', qty: 1 }]);
  const [against, setAgainst] = useState(false);
  const models = d.modelOrder.length ? d.modelOrder : d.snap.models.map((m) => m.code);
  const colorsOf = (model: string) => d.snap.colors.filter((c) => d.snap.skus.some((k) => k.id.startsWith(`${firstCode(d, model)}-${c.code}-`)));
  const filled = lines.filter((l) => l.model && l.color);
  const issues = title ? titleIssues(title, filled) : [];
  const tp = titlePieces(title);
  const unknown = unknownLines(d, filled);
  const total = piecesOf(filled);
  const dup = new Set(filled.map((l) => `${l.model}|${l.color}`)).size !== filled.length;
  const blocked = !filled.length || filled.length !== lines.length || dup || unknown.length > 0 || (tp !== null && tp !== total) || (issues.length > 0 && !against);
  const set = (i: number, p: Partial<RecipeLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const save = async () => {
    const r = await act(() => repo.saveRecipe({ ch, family, lines: filled, againstTitle: issues.length > 0 }), (x) => (x === 'new' ? `اتأكد ${family} على ${MK_NAME[ch]}` : `اتغيرت تركيبة ${family}، من النهارده`));
    if (r) onClose();
  };
  return (
    <Sheet title={current ? 'تعديل تركيبة كود' : 'تأكيد كود جديد'} onClose={onClose} wide
      footer={<Button variant="primary" disabled={blocked} onClick={save}><Check className="size-4" />{current ? 'حفظ التعديل' : 'تأكيد'}</Button>}>
      <div className="flex flex-wrap items-center gap-2"><span dir="ltr" className="font-mono text-base font-semibold">{family}</span>{chPill(ch)}</div>
      <div className="grid gap-0.5 text-sm text-muted"><div>مثال: <bdi dir="ltr" className="font-mono">{example}</bdi></div>{sizes.length > 0 && <div>المقاسات اللي اتباعت: <bdi dir="ltr" className="font-mono">{sizes.join(' ')}</bdi></div>}</div>
      {title && <div className="rounded-xl border border-line bg-lav/40 p-3 text-sm"><div className="text-xs text-muted">اسم المنتج على {MK_NAME[ch]}</div><div dir="ltr" className="text-start">{title}</div></div>}
      {current && <Alert>التعديل بيمشي على الأوردرات من النهارده. الأوردرات القديمة بتفضل على التركيبة القديمة.</Alert>}
      {notes.map((n) => <Alert key={n} tone="warn">{n}</Alert>)}
      <div className="grid gap-2">
        <div className="text-sm font-semibold">القطع اللي جوا الكود ده (نفس مقاس الكود)</div>
        {lines.map((l, i) => {
          const m = d.modelMap.get(l.model);
          return (
            <div key={i} className="flex flex-wrap items-end gap-2 rounded-xl border border-line p-2">
              <Thumb model={m} size={40} />
              <Field label="الموديل" className="min-w-36 flex-1"><select value={l.model} onChange={(e) => set(i, { model: e.target.value, color: colorsOf(e.target.value).some((c) => c.code === l.color) ? l.color : '' })}><option value="">اختار</option>{models.map((c) => <option key={c} value={c}>{c} · {d.modelMap.get(c)?.name}</option>)}</select></Field>
              <Field label="اللون" className="min-w-32 flex-1"><select value={l.color} onChange={(e) => set(i, { color: e.target.value })} disabled={!l.model}><option value="">اختار</option>{(l.model ? colorsOf(l.model) : []).map((c) => <option key={c.code} value={c.code}>{c.ar}</option>)}{l.color && l.model && !colorsOf(l.model).some((c) => c.code === l.color) && <option value={l.color}>{l.color} (مش في الكتالوج)</option>}</select></Field>
              <Field label="العدد" className="w-20"><input type="number" min={1} max={99} value={l.qty} className="text-center" onChange={(e) => set(i, { qty: Math.max(1, Math.min(99, Math.floor(+e.target.value || 1))) })} /></Field>
              <Button size="sm" variant="ghost" aria-label="شيل القطعة" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Minus className="size-4" /></Button>
            </div>
          );
        })}
        <div><Button size="sm" onClick={() => setLines((ls) => [...ls, { model: '', color: '', qty: 1 }])}><Plus className="size-4" /> قطعة</Button></div>
      </div>
      <div className="text-sm">الإجمالي: <b className="font-mono">{total}</b> قطعة في الكود{tp !== null && <> · اسم المنتج بيقول <b className="font-mono">{tp}</b></>}</div>
      {unknown.length > 0 && <Alert tone="crit">مش موجود في الكتالوج: {unknown.map((l) => lineText(d, l)).join('، ')}. ضيفه في الكتالوج الأول أو اختار غيره.</Alert>}
      {dup && <Alert tone="crit">نفس الموديل واللون متكرر؛ زوّد العدد بدل ما تكرره.</Alert>}
      {tp !== null && tp !== total && <Alert tone="crit">العدد لازم يبقى {tp} قطعة زي اسم المنتج.</Alert>}
      {issues.length > 0 && <Alert tone="warn"><b>{issues.join(' · ')}</b><label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={against} onChange={(e) => setAgainst(e.target.checked)} /> متأكد إن التركيبة دي صح رغم اسم المنتج</label></Alert>}
    </Sheet>
  );
}

/** Analytics › Amazon and noon: codes waiting for a person, the pieces that will run short, and the confirmed recipes. */
export function MarketView({ d, from, to, order }: { d: Derived; from: string; to: string; /** one order to open at once (?order=) */ order?: string }) {
  const act = useAct();
  const mk = useMarketData();
  const v = useMarketView(d, mk.data);
  const early = useMemo(() => (mk.data ? notInSheetYet(d?.snap.mkposts ?? [], mk.data.lines, mk.data.refunds) : []), [d?.snap.mkposts, mk.data]);
  const manual = useMemo(() => new Set(early.map((x) => `${x.post.ch}|${x.post.order}`)), [early]);
  const [open, setOpen] = useState<{ ch: Channel; family: string } | null>(null);
  const [item, setItem] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastLine = useMemo(() => { const m = new Map<string, MkLine>(); for (const l of mk.data?.lines ?? []) { const k = recipeId(l.ch, l.family); const x = m.get(k); if (!x || l.date >= x.date) m.set(k, l.title || !x ? l : { ...l, title: x.title }); } return m; }, [mk.data]);

  if (mk.error instanceof MarketNotSet) return <Card title="أمازون ونون"><Alert tone="warn">{mk.error.message} أول ما سكريبت الشيت يتعمل ويتحط عنوانه في إعدادات السيرفر، المبيعات هتظهر هنا لوحدها.</Alert></Card>;
  if (mk.error) return <Card title="أمازون ونون"><Alert tone="crit">{(mk.error as Error).message}</Alert><Button className="mt-3" onClick={() => void mk.refetch()}><RefreshCw className="size-4" /> جرّب تاني</Button></Card>;
  if (mk.isLoading || !v || !mk.data) return <Card title="أمازون ونون"><Empty>بجيب شيت المبيعات…</Empty></Card>;

  const taken = { ...d.taken, mk: mkTaken(v.dm), mkDays: v.dm.span };
  const refresh = async () => { setBusy(true); await act(() => mk.refresh(), 'اتحدّث شيت المبيعات'); setBusy(false); };
  const sheetFor = (ch: Channel, family: string) => {
    const rec = v.recipes.get(recipeId(ch, family)); const w = v.waiting.find((x) => x.ch === ch && x.family === family);
    const last = lastLine.get(recipeId(ch, family));
    const other = v.other(ch, family); const prop = w?.proposal ?? propose(family);
    const cur = rec?.versions.at(-1);
    const start = cur?.lines ?? other?.versions.at(-1)?.lines ?? prop?.lines ?? [];
    const notes = [...(!rec && other ? [`الكود ده متأكد على ${MK_NAME[other.ch]} بالتركيبة دي. راجعها وأكد.`] : []), ...(!rec && !other ? prop?.notes ?? [] : []), ...(!rec && !other && !prop ? ['السيستم مقدرش يقرا الكود ده. اكتب القطع اللي جواه بإيدك.'] : [])];
    return <RecipeSheet d={d} ch={ch} family={family} title={last?.title ?? ''} example={w?.example ?? last?.sku ?? family} sizes={w?.sizes ?? []} start={start} notes={notes} current={rec} onClose={() => setOpen(null)} />;
  };
  const waitingLines = v.waiting.reduce((a, w) => a + w.lines, 0);
  const shown = all ? v.rows : v.short;
  const recipes = [...v.recipes.values()].sort((a, b) => a.ch.localeCompare(b.ch) || a.family.localeCompare(b.family));

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>الشيت: {fmt(v.counts.amazon)} سطر أمازون · {fmt(v.counts.noon)} سطر نون · آخر قراءة {timeCairo(mk.data.at)}</span>
        <Button size="sm" disabled={busy} onClick={refresh}><RefreshCw className="size-4" /> تحديث من الشيت</Button>
      </div>

      <Card title={`أكواد محتاجة تأكيد (${fmt(v.waiting.length)})`} hint={v.waiting.length ? `${fmt(waitingLines)} سطر مبيعات مستنيين، مش داخلين في الحساب لحد ما تتأكد · اضغط على الكود` : undefined}>
        {v.waiting.length ? <TableWrap maxHeight="22rem"><table className="text-sm"><thead><tr>{['الكود', 'القناة', 'مستني', 'السيستم فهمه', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>
          {v.waiting.map((w: Unconfirmed) => {
            const other = v.other(w.ch, w.family);
            return <tr key={w.ch + w.family} className="cursor-pointer hover:bg-lav" onClick={() => setOpen({ ch: w.ch, family: w.family })}>
              <td className={td}><span dir="ltr" className="whitespace-nowrap font-mono">{w.family}</span><div className="text-xs text-muted" dir="ltr">{w.sizes.join(' ')}</div></td>
              <td className={td}>{chPill(w.ch)}</td>
              <td className={td + ' font-mono'}>{fmt(w.lines)}</td>
              <td className={td}>{other ? <Pill tone="good">متأكد على {MK_NAME[other.ch]}</Pill> : w.proposal ? <span className="text-xs">{w.proposal.lines.map((l) => lineText(d, l)).join('، ')}</span> : <Pill tone="crit">محتاج يتكتب بالإيد</Pill>}{(w.proposal?.notes.length ?? 0) > 0 && !other && <span className="ms-1"><Pill tone="warn">راجع</Pill></span>}</td>
              <td className={td}><Button size="sm" variant="primary">تأكيد</Button></td>
            </tr>;
          })}
        </tbody></table></TableWrap> : <Empty>كل الأكواد اللي اتباعت متأكدة.</Empty>}
      </Card>

      <MarketShort d={d} />
      <ChannelsCard lines={mk.data.lines} from={from} to={to} recipes={v.recipes} />
      <MovesCard d={d} posts={[...v.posts.values()]} waiting={v.ship.waiting.length} waitingOld={(() => { const f = stockFrom(d.snap.archivedPickups); return f ? v.ship.waiting.filter((l) => l.date < f).length : 0; })()} ready={v.ship.ready.length} missing={v.ship.missing} stale={v.stale.length} />
      <ReturnsCard d={d} returns={v.returns} />
      <ManualReturns d={d} early={early} />


      <Card title={all ? `كل القطع اللي اتطلبت من أمازون ونون (${fmt(v.rows.length)})` : `القطع اللي هتنقص (${fmt(v.short.length)})`}
        hint={`الطلب آخر ${MARKET_DAYS} يوم من أمازون ونون وفيندور والمحل مع بعض · ناقص لو المتاح يكفي ${v.planCover} يوم أو أقل · «محتاج» يكفّي ${v.planTarget} يوم · «محجوز» أوردرات أمازون ونون اللي لسه ماخرجتش وأوردرات فيندور المفتوحة`}
        action={<Button size="sm" onClick={() => setAll((x) => !x)}>{all ? 'الناقص بس' : 'كل القطع'}</Button>}>
        {shown.length ? <TableWrap maxHeight="26rem"><table className="text-sm"><thead><tr>{['الصنف', 'أمازون', 'نون', 'فيندور', 'المحل', 'في اليوم', 'جاهز', 'محجوز', 'يكفي', 'محتاج'].map((h) => <th key={h} className={th}>{h === 'في اليوم' ? <Tip tip={RATE_HOW}>{h}</Tip> : h === 'جاهز' ? <Tip tip={READY_HOW}>{h}</Tip> : h === 'يكفي' ? <Tip tip={COVER_HOW}>{h}</Tip> : h}</th>)}</tr></thead><tbody>
          {shown.map((r) => <tr key={r.sku} className="cursor-pointer hover:bg-lav" onClick={() => setItem(r.sku)}>
            <td className={td}><span className="flex items-center gap-2"><Thumb model={d.modelMap.get(d.skuMap.get(r.sku)?.model ?? '')} size={28} />{skuLabel(d.skuMap, r.sku)}</span></td>
            <td className={td + ' font-mono'}>{r.amazon || '—'}</td><td className={td + ' font-mono'}>{r.noon || '—'}</td><td className={td + ' font-mono'}>{r.shop || '—'}</td><td className={td + ' font-mono'}>{r.store || '—'}</td>
            <td className={td + ' font-mono'}><RateCell t={taken} sku={r.sku} rate={r.rate} /></td>
            <td className={td + ' font-mono'}>{fmt(r.ready)}</td>
            <td className={td + ' font-mono'}>{r.pending + (d.demand[r.sku] ?? 0) || '—'}</td>
            <td className={td}>{r.cover === null ? <span className="text-muted">—</span> : <Tip tip={coverTip(Math.max(0, r.ready - r.pending - (d.demand[r.sku] ?? 0)), r.rate)}><Pill tone={r.cover < 7 ? 'crit' : r.cover < v.planCover ? 'warn' : 'good'}>{Math.floor(r.cover)} يوم</Pill></Tip>}</td>
            <td className={td + ' font-mono font-semibold'}>{r.need || '—'}</td>
          </tr>)}
        </tbody></table></TableWrap> : <Empty>{v.rows.length ? `مفيش قطعة هتنقص في الـ ${v.planCover} يوم الجايين.` : 'لسه مفيش مبيعات متأكدة تتحسب.'}</Empty>}
        {v.missing.size > 0 && <Alert tone="warn" className="mt-3">قطع اتباعت ومش في الكتالوج (مش داخلة في الحساب): <span dir="ltr" className="font-mono">{[...v.missing.entries()].map(([k, n]) => `${k} ×${n}`).join('، ')}</span></Alert>}
        {v.noSize.length > 0 && <Alert className="mt-3">{v.noSize.length} سطر الكود بتاعه من غير مقاس (زي <span dir="ltr" className="font-mono">{v.noSize[0].sku}</span>)، مش داخلين في الحساب.</Alert>}
      </Card>

      <MarketOrdersCard d={d} recipes={v.recipes} first={order} manual={manual} />

      <Card title={`التركيبات المتأكدة (${fmt(recipes.length)})`} hint="⚠ = اتأكدت بعكس اسم المنتج على المنصة">
        {recipes.length ? <TableWrap maxHeight="22rem"><table className="text-sm"><thead><tr>{['الكود', 'القناة', 'القطع', 'أكدها', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>
          {recipes.map((r) => { const cur = r.versions.at(-1)!; return <tr key={r.id} className="cursor-pointer hover:bg-lav" onClick={() => setOpen({ ch: r.ch, family: r.family })}>
            <td className={td}><span dir="ltr" className="whitespace-nowrap font-mono">{r.family}</span> {cur.againstTitle && <span title="اتأكدت بعكس اسم المنتج"><Pill tone="warn">⚠</Pill></span>}</td>
            <td className={td}>{chPill(r.ch)}</td>
            <td className={td + ' text-xs'}>{cur.lines.map((l) => lineText(d, l)).join('، ')} <span className="text-muted">({piecesOf(cur.lines)} قطعة)</span></td>
            <td className={td + ' text-xs text-muted'}>{cur.by}{cur.from ? ` · من ${cur.from}` : ''}{r.versions.length > 1 ? ` · ${r.versions.length} نسخ` : ''}</td>
            <td className={td}><Button size="sm" variant="ghost" title={r.versions.length > 1 ? 'رجّع التركيبة اللي قبلها' : 'إلغاء التأكيد'} onClick={(e) => { e.stopPropagation(); void act(() => repo.undoRecipe(r.id), r.versions.length > 1 ? 'رجعت التركيبة اللي قبلها' : 'اتلغى التأكيد'); }}><Undo2 className="size-4" /></Button></td>
          </tr>; })}
        </tbody></table></TableWrap> : <Empty>لسه مفيش أكواد متأكدة.</Empty>}
      </Card>

      {open && sheetFor(open.ch, open.family)}
      {item && <ItemCard d={d} sku={item} onClose={() => setItem(null)} />}
    </div>
  );
}

/** Amazon and noon each on its own: how many orders each brought in the period, and where they are now */
function ChannelsCard({ lines, from, to, recipes }: { lines: MkLine[]; from: string; to: string; recipes: Map<string, Recipe> }) {
  const days = dayDiff(from, to) + 1;
  const cur = channelCounts(lines, from, to, recipes);
  const prev = channelCounts(lines, addDays(from, -days), addDays(from, -1), recipes);
  const states = ['pending', 'out', 'done', 'back', 'cancel'] as const;
  const chs: Channel[] = ['AMAZON', 'NOON'];
  const delta = (a: number, b: number) => (b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%` : '—');
  return <Card title="أوردرات كل قناة لوحدها" hint={`من ${from} لـ ${to} (${days} يوم، بيوم الطلب) · الأوردر الملغي مش محسوب · المقارنة بالـ ${days} يوم اللي قبلهم`}>
    {seesMoney() && (cur.AMAZON.priced || cur.NOON.priced) && <div className="mb-3 rounded-xl bg-lav p-3 text-sm">إجمالي مبيعات أمازون ونون في الفترة: <b className="font-mono text-lg">{fmt(cur.AMAZON.sales + cur.NOON.sales)}</b> جنيه</div>}
    <div className="grid gap-3 sm:grid-cols-2">
      {chs.map((ch) => <div key={ch} className="rounded-2xl border border-line p-3">
        <div className="flex items-center justify-between gap-2">{chPill(ch)}<span className="text-xs text-muted">قبلها {fmt(prev[ch].orders)} · {delta(cur[ch].orders, prev[ch].orders)}</span></div>
        <div className="mt-2 flex items-baseline gap-2"><b className="font-mono text-3xl">{fmt(cur[ch].orders)}</b><span className="text-sm text-muted">أوردر · {fmt(cur[ch].pieces)} قطعة</span></div>
        {seesMoney() && cur[ch].priced && <div className="mt-1 text-sm">مبيعات <b className="font-mono">{fmt(cur[ch].sales)}</b> جنيه <span className="text-xs text-muted">· قبلها {fmt(prev[ch].sales)} ({delta(cur[ch].sales, prev[ch].sales)})</span></div>}
        {cur[ch].unknown > 0 && <div className="mt-1 text-xs text-warn">{fmt(cur[ch].unknown)} سطر كوده لسه متأكدش: قطعه مش محسوبة لحد ما يتأكد</div>}
      </div>)}
    </div>
    <TableWrap className="mt-3"><table className="text-sm"><thead><tr><th className={th}>حالة الأوردر</th>{chs.map((ch) => <th key={ch} className={th}>{MK_NAME[ch]}</th>)}</tr></thead><tbody>
      {states.map((s) => <tr key={s}><td className={td}>{MK_STATE_AR[s]}</td>{chs.map((ch) => <td key={ch} className={td + ' font-mono'}>{fmt(cur[ch].byState[s])}</td>)}</tr>)}
    </tbody></table></TableWrap>
  </Card>;
}

/** what the sheet moved in the stock: lines posted out per channel, and what still waits */
function MovesCard({ d, posts, waiting, waitingOld, ready, missing, stale }: { d: Derived; posts: MkPost[]; waiting: number; waitingOld: number; ready: number; missing: string[]; stale: number }) {
  const from = stockFrom(d.snap.archivedPickups);
  const chs: Channel[] = ['AMAZON', 'NOON'];
  const sum = (ch: Channel) => { const all = posts.filter((p) => p.ch === ch); const ps = all.filter((p) => !p.pre && !p.wait); /* a waiting line («الرصيد لا يسمح») never left the stock */ const pre = all.filter((p) => p.pre); return { preLines: pre.length, prePieces: pre.reduce((a, p) => a + p.pieces.reduce((b, x) => b + x.qty, 0), 0), lines: ps.length, pieces: ps.reduce((a, p) => a + p.pieces.reduce((b, x) => b + x.qty, 0), 0), back: ps.filter((p) => p.ret?.how === 'received').reduce((a, p) => a + (p.ret?.pieces ?? []).reduce((b, x) => b + x.qty, 0), 0) }; };
  const docs = d.snap.docs.filter((x) => x.type === 'MKS' || x.type === 'MKR').slice(-1)[0];
  return <Card title="حركات المخزن من الشيت" hint={`اللي الشيت بيقول إنه خرج بيتخصم من الجاهز لوحده (مرة واحدة لكل سطر)، والمرتجع بيدخل بإيدك لما يوصل${from ? ` · أوردرات قبل ${dmy(from)} (قبل الجرد) ما بتتخصمش حتى لو كودها اتأكد` : ''}`}>
    <div className="grid gap-3 sm:grid-cols-2">
      {chs.map((ch) => { const s = sum(ch); return <div key={ch} className="rounded-2xl border border-line p-3">
        {chPill(ch)}
        <div className="mt-2 text-sm"><b className="font-mono text-2xl">{fmt(s.pieces)}</b> قطعة خرجت · {fmt(s.lines)} سطر</div>
        <div className="text-xs text-muted">رجع واتسجل: {fmt(s.back)} قطعة</div>
        {s.preLines > 0 && <div className="text-xs text-muted">قبل الجرد (ما اتخصمش من المخزن): {fmt(s.prePieces)} قطعة · {fmt(s.preLines)} سطر</div>}
      </div>; })}
    </div>
    {ready > 0 && <Alert className="mt-3">{fmt(ready)} سطر خرجوا ولسه هيتسجلوا{canPostMarket() ? ' دلوقتي…' : '. هيتسجلوا أول ما حد من المخزن يفتح السيستم.'}</Alert>}
    {waiting > 0 && <Alert tone="warn" className="mt-3">{fmt(waiting)} سطر خرجوا ومش متسجلين لسه{waitingOld > 0 ? <> ({fmt(waitingOld)} منهم قبل {dmy(from)}: بيتسجلوا من غير خصم، و{fmt(waiting - waitingOld)} من {dmy(from)} وبعده: بيتخصموا)</> : null}: كودهم محتاج تأكيد{missing.length ? <> أو قطعة مش في الكتالوج (<bdi dir="ltr" className="font-mono">{missing.slice(0, 6).join('، ')}{missing.length > 6 ? '…' : ''}</bdi>)</> : null}.</Alert>}
    {stale > 0 && <Alert tone="warn" className="mt-3">{fmt(stale)} سطر في الشيت لسه «ماخرجش» من أكتر من 3 أيام. غالبًا التقرير ما اتحدثش: نزّل تقرير جديد والصقه في الشيت، عشان اللي خرج يتخصم.</Alert>}
    {docs && <div className="mt-3 text-xs text-muted">آخر مستند: <bdi className="font-mono">{docs.no}</bdi> · {docs.date} · {docs.by}</div>}
  </Card>;
}

/** «‹name› جرد المرتجع · مستني موافقة المدير», or sent back with the reason */
/** where the return a line is in stands */
function StandPill({ w }: { w: { state: 'draft' | 'pending' | 'rejected'; by: string; why: string } }) {
  if (w.state === 'draft') return <Pill tone="warn">مسودة</Pill>;
  if (w.state === 'pending') return <Pill tone="info">{w.by} جرد المرتجع · مستني موافقة المدير</Pill>;
  return <Pill tone="crit" title={w.why}>رجع للتعديل{w.why ? `: ${w.why}` : ''}</Pill>;
}

/**
 * Returns to wait for. One that arrived is recorded in the customer returns' own form (pages/Operations.tsx, OpHdr.mk): every
 * piece sound until marked, sent for approval, and only the approval moves the stock (MKR). Several can go in one return.
 */
function ReturnsCard({ d, returns }: { d: Derived; returns: ExpectedReturn[] }) {
  const nav = useNavigate(); const [review, setReview] = useState<ExpectedReturn | null>(null);
  const [close, setClose] = useState<ExpectedReturn | null>(null);
  const [ch, setCh] = useState<Channel | 'ALL'>('ALL'); const [on, setOn] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const approver = approvesReturns();
  const inDraft = useMemo(() => marketDrafts(d.snap.drafts ?? []), [d.snap.drafts]);
  /** counted one by one before the two returns became one: it has no draft, and is answered in its own sheet */
  const older = (r: ExpectedReturn) => (r.count && !r.count.draft ? r.count : null);
  const stand = (r: ExpectedReturn) => inDraft.get(r.id) ?? (older(r) ? { id: '', state: older(r)!.state, by: older(r)!.by, why: [...older(r)!.notes].reverse().find((n) => n.kind === 'reject')?.text ?? '' } : null);
  const waits = (r: ExpectedReturn) => stand(r)?.state === 'pending';
  const free = (r: ExpectedReturn) => { const w = stand(r); return !w || (!w.id && w.state !== 'pending'); };   // can go in a new return
  const key = orderKey(q); const mk = useMarketData();
  // two different things: asking whether an order came back (the search, records nothing), and recording that it did (its own box below)
  const ask = (x: string) => didItComeBack(x, d.snap.mkposts ?? [], mk.data?.lines ?? [], returns, inDraft);
  const answer = key.length > 3 ? ask(q) : null;
  const [num, setNum] = useState(''); const [said, setSaid] = useState<{ a: BackAnswer | null; q: string } | null>(null);
  const recordNow = (a: BackAnswer) => nav(`/operations?op=RTN&mk=${encodeURIComponent(((x) => (x.length ? x : a.open))(a.open.filter((id) => returns.some((r) => r.id === id))).join(','))}`);
  const recordTyped = () => { const a = ask(num); if (a?.open.length) recordNow(a); else setSaid({ a, q: num.trim() }); };
  const list = returns.filter((r) => (ch === 'ALL' || r.ch === ch) && (!key || orderKey(r.order).includes(key)))
    .sort((a, b) => Number(waits(b)) - Number(waits(a)));   // the counted ones first, then the newest day first (expectedReturns)
  const pending = returns.filter(waits).length; const chosen = returns.filter((r) => on.has(r.id) && free(r));
  const record = (rs: ExpectedReturn[]) => nav(`/operations?op=RTN&mk=${encodeURIComponent(rs.map((r) => r.id).join(','))}`);
  const go = (r: ExpectedReturn) => { const w = stand(r); if (w?.id) { if (!waits(r) || approver) nav(`/operations?op=RTN&draft=${encodeURIComponent(w.id)}`); } else if (waits(r)) { if (approver) setReview(r); } else record([r]); };
  const toggle = (r: ExpectedReturn) => setOn((x) => { const n = new Set(x); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; });
  return <Card title={`مرتجعات متوقعة (${fmt(returns.length)})`} hint={`بتتسجل زي مرتجع الشيت بالظبط: كله سليم وانت تعلّم اللي غير كده، والقطع بتدخل المخزن بعد موافقة المدير${pending ? ` · ${fmt(pending)} مستني موافقة` : ''}`}
    action={<div className="flex gap-1">{(['ALL', 'AMAZON', 'NOON'] as const).map((x) => <Button key={x} size="sm" variant={ch === x ? 'primary' : 'ghost'} onClick={() => setCh(x)}>{x === 'ALL' ? 'الكل' : MK_NAME[x]}</Button>)}</div>}>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="flex min-w-52 flex-1 items-center gap-2 rounded-xl border border-line px-3 py-2">
        <Search className="size-4 text-muted" />
        <input type="search" dir="ltr" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث برقم الأوردر: رجع ولا لأ؟" aria-label="ابحث برقم الأوردر" className="w-full border-0 bg-transparent p-0 text-start outline-none focus:ring-0" />
      </label>
      {chosen.length > 0 && <><Button variant="primary" onClick={() => record(chosen)}><PackageCheck className="size-4" />سجّل المختارين في مرتجع واحد ({fmt(chosen.length)})</Button><Button variant="ghost" onClick={() => setOn(new Set())}>شيل الاختيار ({fmt(chosen.length)})</Button></>}
    </div>
    {answer && <BackAnswerBox a={answer} onRecord={answer.open.length ? () => recordNow(answer) : undefined} />}
    {list.length ? <TableWrap maxHeight="24rem"><table className="text-sm"><thead><tr>{['', 'القناة', 'الأوردر', 'الكود', 'النوع', 'راجع', 'الحالة', ' '].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>
      {list.map((r) => { const w = stand(r); const mine = waits(r) && !approver; return <tr key={r.id} className={mine ? '' : 'cursor-pointer hover:bg-lav'} onClick={() => go(r)}>
        <td className={td} onClick={(e) => e.stopPropagation()}>{free(r) && <input type="checkbox" className="size-4" aria-label={`اختار ${r.order}`} checked={on.has(r.id)} onChange={() => toggle(r)} />}</td>
        <td className={td}>{chPill(r.ch)}</td>
        <td className={td}><bdi dir="ltr" className="whitespace-nowrap font-mono text-xs">{r.order}</bdi></td>
        <td className={td}><bdi dir="ltr" className="whitespace-nowrap font-mono text-xs">{r.code}</bdi></td>
        <td className={td}><Pill tone={r.kind === 'rto' ? 'info' : 'warn'}>{RETURN_KIND_AR[r.kind]}</Pill></td>
        <td className={td + ' whitespace-nowrap'}>{r.qty < r.of ? <Pill tone="warn">{r.qty} من {r.of}</Pill> : <span className="font-mono">{r.qty}</span>} · {fmt(r.pieces.reduce((a, x) => a + x.qty, 0))} قطعة</td>
        <td className={td + ' text-xs text-muted'}>{w ? <div className="mb-1"><StandPill w={w} /></div> : null}<bdi dir="ltr">{r.status}</bdi>{r.date ? ` · ${dmy(r.date)}` : ''}</td>
        <td className={td}><div className="flex gap-1">
          {mine ? <span className="whitespace-nowrap text-xs text-muted">مستني الموافقة</span> : <Button size="sm" variant="primary" onClick={(e) => { e.stopPropagation(); go(r); }}>{waits(r) ? <><ShieldCheck className="size-4" />راجع ووافق</> : <><PackageCheck className="size-4" />{w?.id ? 'كمّل المرتجع' : 'وصل'}</>}</Button>}
          {!w?.id && (approver || !mine) && <Button size="sm" variant="ghost" title="مش هيرجع" onClick={(e) => { e.stopPropagation(); setClose(r); }}><X className="size-4" /></Button>}</div></td>
      </tr>; })}
    </tbody></table></TableWrap> : !answer && <Empty>{key ? 'مفيش أوردر بالرقم ده. اكتب الرقم كامل.' : 'مفيش مرتجعات مستنية.'}</Empty>}
    <form className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl bg-lav p-3" onSubmit={(e) => { e.preventDefault(); if (num.trim()) recordTyped(); }}>
      <p className="text-sm"><b>تسجيل مرتجع وصل:</b> اكتب رقم الأوردر حتى لو الشيت لسه ما سجّلوش. لما الشيت يتحدّث مش هيتسجل تاني.</p>
      <div className="flex flex-wrap gap-2">
        <input dir="ltr" value={num} onChange={(e) => { setNum(e.target.value); setSaid(null); }} placeholder="402-1234567-1234567" aria-label="رقم الأوردر اللي وصل" className="min-w-48 flex-1 bg-surface text-start font-mono" />
        <Button variant="primary" type="submit" disabled={!num.trim()}><PackageCheck className="size-4" />سجّله مرتجع</Button>
      </div>
      {said && (said.a ? <BackAnswerBox a={said.a} /> : <p role="alert" className="text-sm text-crit">مش لاقي أوردر بالرقم <bdi dir="ltr" className="font-mono">{said.q}</bdi>. اكتب الرقم كامل، ولو لسه خارج استنى الشيت يسجل خروجه.</p>)}
    </form>
    {review && <ReviewReturnSheet d={d} r={review} onClose={() => setReview(null)} />}
    {close && <CloseReturnSheet r={close} onClose={() => setClose(null)} />}
  </Card>;
}

/**
 * Returns recorded by hand that the sheet still does not call returned: here until it does, to follow up with Amazon / noon.
 * Nothing to do in the stock: they are in it already.
 */
function ManualReturns({ d, early }: { d: Derived; early: EarlyOne[] }) {
  const toast = useToast(); if (!early.length) return null;
  const orders = [...new Set(early.map((x) => x.post.order))];
  const copy = async () => { try { await navigator.clipboard.writeText(orders.join('\n')); toast(`اتنسخ ${fmt(orders.length)} رقم أوردر`); } catch { toast('مقدرتش أنسخ'); } };
  return <Card title={`مرتجع يدوي، والشيت لسه ما سجّلوش (${fmt(orders.length)})`} hint="تابعهم مع أمازون ونون. أول ما الشيت يسجّل الأوردر مرتجع بيختفي من هنا لوحده" action={<Button size="sm" onClick={() => void copy()}><Copy className="size-4" />انسخ الأرقام</Button>}>
    <TableWrap maxHeight="24rem"><table className="text-sm"><thead><tr>{['القناة', 'الأوردر', 'الكود', 'اتسجل رجوعه', 'المستند', 'الشيت بيقول', 'من إمتى'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>
      {early.map(({ post: p, status }) => { const day = cairoDay(p.ret!.at); const days = Math.max(0, dayDiff(day, d.today)); return <tr key={p.id}>
        <td className={td}>{chPill(p.ch)}</td>
        <td className={td}><bdi dir="ltr" className="whitespace-nowrap font-mono text-xs">{p.order}</bdi></td>
        <td className={td}><bdi dir="ltr" className="whitespace-nowrap font-mono text-xs">{p.code}</bdi></td>
        <td className={td + ' whitespace-nowrap'}>{dmy(day)} · <bdi>{p.ret!.by}</bdi></td>
        <td className={td}><bdi dir="ltr" className="whitespace-nowrap font-mono text-xs">{p.ret!.doc}</bdi></td>
        <td className={td}>{status ? <bdi dir="ltr" className="text-xs">{status}</bdi> : 'مش فيه'}</td>
        <td className={td}><Pill tone={days >= 7 ? 'warn' : 'neutral'}>{days ? `من ${days} يوم` : 'النهارده'}</Pill></td>
      </tr>; })}
    </tbody></table></TableWrap>
  </Card>;
}

/** «did it come back?» answered in a line, with who recorded it, when and what came back; recording it is another button, never the answer itself */
const backSays = (s: BackState): [string, 'good' | 'warn' | 'crit' | 'info' | 'neutral'] => ({
  back: ['رجع واتسجل', 'good'], part: ['جزء منه رجع واتسجل', 'warn'], closed: ['اتقفل: مش هيرجع', 'neutral'], pending: ['وصل ومستني موافقة المدير', 'warn'], draft: ['مرتجعه بيتسجل ولسه ما خلصش', 'warn'],
  expected: ['الشيت بيقول راجع، ولسه ما اتسجلش وصوله', 'info'], out: ['لسه ما رجعش', 'neutral'], blocked: ['لسه ما اتخصمش من المخزن (الرصيد لا يسمح)', 'crit'], left: ['خرج ولسه ما اتخصمش من المخزن', 'warn'], unsent: ['الشيت بيقول لسه ما خرجش', 'neutral'], cancelled: ['اتلغى وما خرجش', 'neutral'],
} as Record<BackState, [string, 'good' | 'warn' | 'crit' | 'info' | 'neutral']>)[s];
function BackAnswerBox({ a, onRecord }: { a: BackAnswer; onRecord?: () => void }) {
  const [text, tone] = backSays(a.state); const rets = [...new Map(a.posts.filter((p) => p.ret).map((p) => [`${p.ret!.doc}|${p.ret!.at}`, p.ret!])).values()];
  const went = new Map<string, number>(); for (const p of a.posts) for (const x of p.ret?.pieces ?? []) went.set(x.to, (went.get(x.to) ?? 0) + x.qty);
  const day = a.posts.map((p) => p.date).sort()[0];
  return <div role="status" className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface p-3 text-sm">
    <div className="grid min-w-52 flex-1 gap-1">
      <p className="flex flex-wrap items-center gap-2">{chPill(a.ch)}<bdi dir="ltr" className="font-mono">{a.order}</bdi><Pill tone={tone}>{text}</Pill></p>
      {rets.map((r) => <p key={`${r.doc}|${r.at}`} className="text-muted">{r.doc && <><bdi dir="ltr" className="font-mono">{r.doc}</bdi> · </>}{dmy(cairoDay(r.at))} · <bdi>{r.by}</bdi>{r.note && <> · <bdi>{r.note}</bdi></>}</p>)}
      {went.size > 0 && <p className="flex flex-wrap gap-x-3 text-muted">{[...went].map(([to, n]) => <span key={to}>{LOC_AR[to] ?? to}: <b className="num text-ink">{fmt(n)}</b></span>)}</p>}
      <p className="flex flex-wrap gap-x-3 text-xs text-muted">{day && <span>يوم الطلب {dmy(day)}</span>}<span>الشيت: {a.sheet.length ? <bdi dir="ltr">{a.sheet.join(', ')}</bdi> : 'مش فيه'}</span></p>
    </div>
    {onRecord && <Button onClick={onRecord}><PackageCheck className="size-4" />{a.state === 'part' ? 'سجّل الباقي مرتجع' : 'وصل؟ سجّله مرتجع'}</Button>}
  </div>;
}

const RET_TO: [string, string][] = [['READY', 'جاهز'], ['DIRTY', 'محتاج نضافة'], ['SCRAP', 'هالك']];
const retTo = (to: string) => RET_TO.find(([k]) => k === to)?.[1] ?? to;
/** a count to answer: the kind, and the pieces expected, are only known while its line is in the channel's sheet */
export type CountedReturn = Omit<ExpectedReturn, 'kind'> & { kind?: ExpectedReturn['kind'] };
/** the approver: the warehouse's count as it was sent; approve (the pieces go in now) or send it back with a reason. On the home page: a card, with `top` above it. */
export function ReviewReturnSheet({ d, r, onClose, onAnswered = onClose, card, top }: { d: Derived; r: CountedReturn; onClose: () => void; onAnswered?: () => void; card?: boolean; top?: ReactNode }) {
  const approver = approvesReturns();
  const act = useAct(); const c = r.count!;
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const total = c.pieces.reduce((a, x) => a + x.qty, 0); const expected = r.pieces.reduce((a, x) => a + x.qty, 0);
  const answer = async (ok: boolean) => {
    setBusy(true);
    const res = await act(() => repo.reviewMarketReturn({ id: r.id, ok, note }), (x) => (x ? `اتوافق واتسجل ${x.doc}: ${x.pieces} قطعة دخلت المخزن` : 'رجع الجرد للمخزن مع السبب'));
    setBusy(false); if (res !== undefined) onAnswered();
  };
  return <Sheet title="مراجعة جرد مرتجع" onClose={onClose} wide card={card} footer={approver && <AnswerBar ok={`موافقة (${total} قطعة تدخل المخزن)`} back="رجّعه للمخزن" busy={busy} note={note} setNote={setNote} onAnswer={(ok) => void answer(ok)} />}>
    {top}
    <div className="flex flex-wrap items-center gap-2">{chPill(r.ch)}<bdi dir="ltr" className="font-mono">{r.order}</bdi>{r.kind && <Pill tone={r.kind === 'rto' ? 'info' : 'warn'}>{RETURN_KIND_AR[r.kind]}</Pill>}</div>
    <div className="text-sm text-muted"><bdi dir="ltr" className="font-mono">{r.code}</bdi>{r.kind && r.qty < r.of ? ` · مرتجع جزئي: ${r.qty} من ${r.of}` : ''}{r.reason ? ` · ${r.reason}` : ''}{r.status && <> · <bdi dir="ltr">{r.status}</bdi></>}{r.date ? ` · ${dmy(r.date)}` : ''}</div>
    {top ? c.note && <RequestNotes notes={[{ at: c.at, by: c.by, kind: 'note', text: c.note }]} /> : <Alert tone="info"><b>{c.by}</b> جرد المرتجع · {dmy(c.at.slice(0, 10))} {timeCairo(c.at)} · {total} قطعة{r.kind ? ` (المتوقع ${expected})` : ''}{c.note ? ` · ${c.note}` : ''}</Alert>}
    {top && r.kind && expected !== total && <Alert tone="warn">المتوقع {expected} قطعة، واللي اتجرد {total}.</Alert>}
    <TableWrap><table className="text-sm"><thead><tr>{['الصنف', 'العدد', 'يروح فين'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>
      {c.pieces.map((x, i) => <tr key={x.sku + i}><td className={td}>{skuLabel(d.skuMap, x.sku)}</td><td className={td + ' font-mono'}>{x.qty}</td><td className={td}>{retTo(x.to)}</td></tr>)}
    </tbody></table></TableWrap>
    {!approver && <p className="text-sm text-muted">مستني موافقة المدير. القطع مش هتدخل المخزن قبلها.</p>}
  </Sheet>;
}

/** a return that will not come back (refund only, lost…): closed with a reason, no stock moves */
function CloseReturnSheet({ r, onClose }: { r: ExpectedReturn; onClose: () => void }) {
  const act = useAct(); const [note, setNote] = useState('');
  return <Sheet title="مرتجع مش هيرجع" onClose={onClose} footer={<Button variant="primary" disabled={!note.trim()} onClick={async () => { const ok = await act(() => repo.closeMarketReturn({ id: r.id, note }).then(() => true), 'اتقفل المرتجع من غير حركة مخزن'); if (ok) onClose(); }}>قفل المرتجع</Button>}>
    <div className="flex flex-wrap items-center gap-2">{chPill(r.ch)}<bdi dir="ltr" className="font-mono">{r.order}</bdi></div>
    <Alert>القطع هتفضل محسوبة إنها خرجت (مع {MK_NAME[r.ch]})، ومش هتدخل المخزن.</Alert>
    <Field label="السبب (إجباري)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلًا: استرداد فلوس بس، العميل ما رجّعش القطعة" /></Field>
  </Sheet>;
}

/** Today: a card when marketplace codes wait for a person */
export function MarketWaiting({ d, onOpen }: { d: Derived; onOpen: () => void }) {
  const mk = useMarketData();
  const v = useMarketView(d, mk.data);
  if (!v || (!v.waiting.length && !v.returns.length)) return null;
  const lines = v.waiting.reduce((a, w) => a + w.lines, 0);
  return <>
    {v.waiting.length > 0 && <Alert tone="warn"><div className="flex flex-wrap items-center justify-between gap-2"><span><b>{fmt(v.waiting.length)} كود جديد من أمازون ونون محتاج تأكيد</b> · {fmt(lines)} سطر مبيعات مستنيين</span><Button size="sm" variant="primary" onClick={onOpen}>أكّدهم</Button></div></Alert>}
    {v.returns.length > 0 && <Alert><div className="flex flex-wrap items-center justify-between gap-2"><span><b>{fmt(v.returns.length)} مرتجع أمازون ونون مستني</b> · سجّله لما يوصل</span><Button size="sm" onClick={onOpen}>المرتجعات</Button></div></Alert>}
  </>;
}
