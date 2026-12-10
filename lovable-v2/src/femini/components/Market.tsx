import { useMemo, useState } from 'react';
import { Check, Minus, Plus, RefreshCw, Undo2 } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { useAct } from '@/femini/hooks/data';
import { COVER_DAYS, MARKET_DAYS, MarketNotSet, TARGET_DAYS, useMarketData, useMarketView } from '@/femini/hooks/market';
import { repo } from '@/femini/data';
import { channelCounts, MK_NAME, MK_STATE_AR, piecesOf, propose, recipeId, titleIssues, titlePieces, type Channel, type MkLine, type Recipe, type RecipeLine, type Unconfirmed } from '@/femini/domain/market';
import { skuLabel } from '@/femini/domain/orders';
import { addDays, dayDiff, timeCairo } from '@/femini/domain/dates';
import { fmt } from '@/femini/cn';
import { Alert, Button, Card, Empty, Field, Pill, Sheet, TableWrap, th, td } from './ui';
import { Thumb } from './Thumb';
import { ItemCard } from './DetailSheets';

const chPill = (ch: Channel) => <Pill tone={ch === 'AMAZON' ? 'warn' : 'info'}>{MK_NAME[ch]}</Pill>;

/** "PAN3 · أسود × 2" for a recipe line */
function lineText(d: Derived, l: RecipeLine) {
  const ar = d.snap.colors.find((c) => c.code === l.color)?.ar ?? l.color;
  return `${l.model} · ${ar}${l.qty > 1 ? ` × ${l.qty}` : ''}`;
}

/** The recipe lines that the catalog does not have in any size (a model or colour that does not exist) */
function unknownLines(d: Derived, lines: RecipeLine[]) {
  return lines.filter((l) => !d.snap.skus.some((k) => k.id.startsWith(`${l.model}-${l.color}-`)));
}

/** Confirm (or change) what one marketplace code is made of. Anyone who can write may do it; every change is kept with its name. */
export function RecipeSheet({ d, ch, family, title, example, sizes, start, notes, current, onClose }: {
  d: Derived; ch: Channel; family: string; title: string; example: string; sizes: string[];
  start: RecipeLine[]; notes: string[]; current?: Recipe; onClose: () => void;
}) {
  const act = useAct();
  const [lines, setLines] = useState<RecipeLine[]>(start.length ? start.map((l) => ({ ...l })) : [{ model: '', color: '', qty: 1 }]);
  const [against, setAgainst] = useState(false);
  const models = d.modelOrder.length ? d.modelOrder : d.snap.models.map((m) => m.code);
  const colorsOf = (model: string) => d.snap.colors.filter((c) => d.snap.skus.some((k) => k.id.startsWith(`${model}-${c.code}-`)));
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
        <div className="text-sm font-semibold">القطع في كل وحدة بتتباع (نفس مقاس الكود)</div>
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
      <div className="text-sm">الإجمالي: <b className="font-mono">{total}</b> قطعة في كل وحدة{tp !== null && <> · اسم المنتج بيقول <b className="font-mono">{tp}</b></>}</div>
      {unknown.length > 0 && <Alert tone="crit">مش موجود في الكتالوج: {unknown.map((l) => lineText(d, l)).join('، ')}. ضيفه في الكتالوج الأول أو اختار غيره.</Alert>}
      {dup && <Alert tone="crit">نفس الموديل واللون متكرر؛ زوّد العدد بدل ما تكرره.</Alert>}
      {tp !== null && tp !== total && <Alert tone="crit">العدد لازم يبقى {tp} قطعة زي اسم المنتج.</Alert>}
      {issues.length > 0 && <Alert tone="warn"><b>{issues.join(' · ')}</b><label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={against} onChange={(e) => setAgainst(e.target.checked)} /> متأكد إن التركيبة دي صح رغم اسم المنتج</label></Alert>}
    </Sheet>
  );
}

/** Analytics › Amazon and noon: codes waiting for a person, the pieces that will run short, and the confirmed recipes. */
export function MarketView({ d, from, to }: { d: Derived; from: string; to: string }) {
  const act = useAct();
  const mk = useMarketData();
  const v = useMarketView(d, mk.data);
  const [open, setOpen] = useState<{ ch: Channel; family: string } | null>(null);
  const [item, setItem] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastLine = useMemo(() => { const m = new Map<string, MkLine>(); for (const l of mk.data?.lines ?? []) { const k = recipeId(l.ch, l.family); const x = m.get(k); if (!x || l.date >= x.date) m.set(k, l.title || !x ? l : { ...l, title: x.title }); } return m; }, [mk.data]);

  if (mk.error instanceof MarketNotSet) return <Card title="أمازون ونون"><Alert tone="warn">{mk.error.message} أول ما سكريبت الشيت يتعمل ويتحط عنوانه في إعدادات السيرفر، المبيعات هتظهر هنا لوحدها.</Alert></Card>;
  if (mk.error) return <Card title="أمازون ونون"><Alert tone="crit">{(mk.error as Error).message}</Alert><Button className="mt-3" onClick={() => void mk.refetch()}><RefreshCw className="size-4" /> جرّب تاني</Button></Card>;
  if (mk.isLoading || !v || !mk.data) return <Card title="أمازون ونون"><Empty>بجيب شيت المبيعات…</Empty></Card>;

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

      <ChannelsCard lines={mk.data.lines} from={from} to={to} />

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

      <Card title={all ? `كل القطع اللي اتطلبت من أمازون ونون (${fmt(v.rows.length)})` : `القطع اللي هتنقص (${fmt(v.short.length)})`}
        hint={`الطلب آخر ${MARKET_DAYS} يوم من أمازون ونون وفيندور مع بعض · ناقص لو المتاح يكفي أقل من ${COVER_DAYS} يوم · «محتاج» يكفّي ${TARGET_DAYS} يوم · «محجوز» أوردرات أمازون ونون اللي لسه ماخرجتش وأوردرات فيندور المفتوحة`}
        action={<Button size="sm" onClick={() => setAll((x) => !x)}>{all ? 'الناقص بس' : 'كل القطع'}</Button>}>
        {shown.length ? <TableWrap maxHeight="26rem"><table className="text-sm"><thead><tr>{['الصنف', 'أمازون', 'نون', 'فيندور', 'في اليوم', 'جاهز', 'محجوز', 'يكفي', 'محتاج'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>
          {shown.map((r) => <tr key={r.sku} className="cursor-pointer hover:bg-lav" onClick={() => setItem(r.sku)}>
            <td className={td}><span className="flex items-center gap-2"><Thumb model={d.modelMap.get(d.skuMap.get(r.sku)?.model ?? '')} size={28} />{skuLabel(d.skuMap, r.sku)}</span></td>
            <td className={td + ' font-mono'}>{r.amazon || '—'}</td><td className={td + ' font-mono'}>{r.noon || '—'}</td><td className={td + ' font-mono'}>{r.shop || '—'}</td>
            <td className={td + ' font-mono'}>{r.rate.toFixed(1)}</td>
            <td className={td + ' font-mono'}>{fmt(r.ready)}</td>
            <td className={td + ' font-mono'}>{r.pending + (d.demand[r.sku] ?? 0) || '—'}</td>
            <td className={td}>{r.cover === null ? <span className="text-muted">—</span> : <Pill tone={r.cover < 7 ? 'crit' : r.cover < COVER_DAYS ? 'warn' : 'good'}>{Math.floor(r.cover)} يوم</Pill>}</td>
            <td className={td + ' font-mono font-semibold'}>{r.need || '—'}</td>
          </tr>)}
        </tbody></table></TableWrap> : <Empty>{v.rows.length ? `مفيش قطعة هتنقص في الـ ${COVER_DAYS} يوم الجايين.` : 'لسه مفيش مبيعات متأكدة تتحسب.'}</Empty>}
        {v.missing.size > 0 && <Alert tone="warn" className="mt-3">قطع اتباعت ومش في الكتالوج (مش داخلة في الحساب): <span dir="ltr" className="font-mono">{[...v.missing.entries()].map(([k, n]) => `${k} ×${n}`).join('، ')}</span></Alert>}
        {v.noSize.length > 0 && <Alert className="mt-3">{v.noSize.length} سطر الكود بتاعه من غير مقاس (زي <span dir="ltr" className="font-mono">{v.noSize[0].sku}</span>)، مش داخلين في الحساب.</Alert>}
      </Card>

      <Card title={`التركيبات المتأكدة (${fmt(recipes.length)})`} hint="اضغط على كود عشان تعدّله · ⚠ اتأكدت بعكس اسم المنتج على المنصة">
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
function ChannelsCard({ lines, from, to }: { lines: MkLine[]; from: string; to: string }) {
  const days = dayDiff(from, to) + 1;
  const cur = channelCounts(lines, from, to);
  const prev = channelCounts(lines, addDays(from, -days), addDays(from, -1));
  const states = ['pending', 'out', 'done', 'back', 'cancel'] as const;
  const chs: Channel[] = ['AMAZON', 'NOON'];
  const delta = (a: number, b: number) => (b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%` : '—');
  return <Card title="أوردرات كل قناة لوحدها" hint={`من ${from} لـ ${to} (${days} يوم، بيوم الطلب) · الأوردر الملغي مش محسوب · المقارنة بالـ ${days} يوم اللي قبلهم`}>
    <div className="grid gap-3 sm:grid-cols-2">
      {chs.map((ch) => <div key={ch} className="rounded-2xl border border-line p-3">
        <div className="flex items-center justify-between gap-2">{chPill(ch)}<span className="text-xs text-muted">قبلها {fmt(prev[ch].orders)} · {delta(cur[ch].orders, prev[ch].orders)}</span></div>
        <div className="mt-2 flex items-baseline gap-2"><b className="font-mono text-3xl">{fmt(cur[ch].orders)}</b><span className="text-sm text-muted">أوردر · {fmt(cur[ch].units)} وحدة</span></div>
      </div>)}
    </div>
    <TableWrap className="mt-3"><table className="text-sm"><thead><tr><th className={th}>حالة الأوردر</th>{chs.map((ch) => <th key={ch} className={th}>{MK_NAME[ch]}</th>)}</tr></thead><tbody>
      {states.map((s) => <tr key={s}><td className={td}>{MK_STATE_AR[s]}</td>{chs.map((ch) => <td key={ch} className={td + ' font-mono'}>{fmt(cur[ch].byState[s])}</td>)}</tr>)}
    </tbody></table></TableWrap>
  </Card>;
}

/** Today: a card when marketplace codes wait for a person */
export function MarketWaiting({ d, onOpen }: { d: Derived; onOpen: () => void }) {
  const mk = useMarketData();
  const v = useMarketView(d, mk.data);
  if (!v || !v.waiting.length) return null;
  const lines = v.waiting.reduce((a, w) => a + w.lines, 0);
  return <Alert tone="warn"><div className="flex flex-wrap items-center justify-between gap-2"><span><b>{fmt(v.waiting.length)} كود جديد من أمازون ونون محتاج تأكيد</b> · {fmt(lines)} سطر مبيعات مستنيين</span><Button size="sm" variant="primary" onClick={onOpen}>أكّدهم</Button></div></Alert>;
}
