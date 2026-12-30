import { searchable } from '@/femini/i18n';
import { SUPPLY_AR, SUPPLY_TONE, suppliedLines, supplyState } from '@/femini/domain/shop';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DateField } from '@/femini/components/DateField';
import { ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Ban, ClipboardCheck, Factory, FileText, Minus, Plus, Printer, Pencil, Recycle, RotateCcw, ScanLine, Search, Shuffle, ArrowLeftRight, Hand, Store, Trash2, Truck, Undo2, Save, Upload, ChevronDown, X } from 'lucide-react';
import { useAct, useDerived } from '@/femini/hooks/data';
import { usePreloadAll } from '@/femini/components/preloadPhotos';
import { PageHead } from '@/femini/components/PageHead';
import { NoteBox, Alert, Button, Card, Chip, Empty, Field, Pill, Seg, Sheet, Tabs, TableWrap, th, td } from '@/femini/components/ui';
import { ErrorBox, Photo, PhotoInput } from '@/femini/components/shared';
import { VariantPicker } from '@/femini/components/VariantPicker';
import { FileDrop } from '@/femini/components/FileDrop';
import { Spinner } from '@/femini/components/Spinner';
import { LOCS, LOC_AR, LOC_COLOR, TYPE_AR, sortColors } from '@/femini/domain/constants';
import { docPieces, locTotal, qty } from '@/femini/domain/ledger';
import { findByCode, skuLabel } from '@/femini/domain/orders';
import { addDays, cairoDay, dmy, timeCairo } from '@/femini/domain/dates';
import { buildOp, effects, GROUP_AR, KEPT_WHOLE, keptWhole, markOf, mkOrder, noPhoto, returnCode, returnKind, splitReturn, uncount, returnOrder, MAY_GO_NEGATIVE, OPS, orderMarks, returnLines, type OpGroup, type OpHdr, type OpLine, type OpType, type ReturnExtra, type ReturnExtras, type ReturnMark, type ReturnMarks, type MkLineRef } from '@/femini/domain/ops';
import { postId, type MkPost, didItComeBack, earlyReturn, exitOf, linesByCode, marketDrafts, stockFrom, postsByCode, type ExpectedReturn } from '@/femini/domain/market';
import { newDraftId, useAutoDraft, useUnsavedDrafts } from '@/femini/hooks/autoDraft';
import { countOrder } from '@/femini/domain/count';
import { draftSize } from '@/femini/domain/autoDraft';
import { MarketNotSet, useMarketData, useMarketView } from '@/femini/hooks/market';
import { LostOrders } from '@/femini/components/LostOrders';
import { returnCodesFromSheet } from '@/femini/domain/returnsSheet';
import { labelMatches, queryWords } from '@/femini/domain/productSearch';
import { printDeliveryNote } from '@/femini/components/DeliveryNote';
import { Holds } from '@/femini/components/Holds';
import { CountReport } from '@/femini/components/CountReport';
import { DocDetails } from '@/femini/components/DocDetails';
import { ShopDetails } from '@/femini/components/ShopDetails';
import { OpHistory } from '@/femini/components/OpHistory';
import { MARK_KINDS, RefsCell, type MarkKind } from '@/femini/components/OrderRefs';
import { StatePieces } from '@/femini/components/StatePieces';
import { refsOf, refsText } from '@/femini/domain/docRefs';
import { AnswerBar, RequestNotes } from '@/femini/components/AnswerBar';
import { isOverdue } from '@/femini/domain/holds';
import { useNavigate, useSearchParams } from '@/femini/router';
import { cn, fmt } from '@/femini/cn';
import { repo, serverEdition } from '@/femini/data';
import { ApiError, isAdminUser, opsApi, uploadReturnPhoto, type Ticket } from '@/femini/data/cpanel/ops';
import { returnTicket } from '@/femini/domain/returnTicket';
import { actor } from '@/femini/data/repo';
import type { Derived } from '@/femini/hooks/data';
import type { Doc, Loc, Move, OpDraft, ReturnReview } from '@/femini/domain/types';
import { approvesReturns, canSwap, confirmsShopSupply, swapNeedsApproval, swapSide } from '@/femini/access';
import { useQueryClient } from '@tanstack/react-query';
import { actInbox, inboxFile, INBOX_KEY, type InboxItem } from '@/femini/data/cpanel/inbox';
import { inboxVisible, useInbox } from '@/femini/hooks/inbox';

const ICON: Record<string, typeof Truck> = { RCV: ArrowDownToLine, RTN: RotateCcw, SRT: Undo2, SHP: Store, CLN: Shuffle, FSD: Factory, FRC: Recycle, CNT: ClipboardCheck, LOS: Search, SWP: ArrowLeftRight, SCN: ScanLine };
const GROUP_TONE: Record<OpGroup, string> = { in: 'text-good bg-good/10', out: 'text-info bg-info/10', internal: 'text-warn bg-warn/10', control: 'text-accent bg-accent/10' };
const SOURCE: Partial<Record<OpType, (h: OpHdr) => Loc | undefined>> = { SHP: () => 'READY', CLN: (h) => h.from ?? 'READY', FSD: (h) => (h.kind === 'scrap' ? 'SCRAP' : 'DIRTY'), FRC: () => 'FACTORY', LOS: () => 'LOST', SWP: () => 'READY' };
const defaults = (t: OpType): OpHdr => (t === 'CLN' ? { from: 'READY', to: 'DIRTY' } : t === 'FSD' ? { kind: 'wash' } : t === 'CNT' ? { state: 'READY', cnt: {}, snap: {} } : t === 'RTN' ? { refs: [] } : {});

/** the stock states to choose from, each with how many pieces it holds now */
function StateTiles({ d, value, onChange, locs, label }: { d: Derived; value?: Loc; onChange: (l: Loc) => void; locs: Loc[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">{locs.map((l) => (
      <button key={l} type="button" aria-pressed={value === l} onClick={() => onChange(l)} className={cn('grid gap-0.5 rounded-xl border px-3 py-2 text-start transition', value === l ? 'border-accent bg-accent/5 ring-1 ring-accent' : 'border-line2 bg-surface hover:border-accent/60')}>
        <span className="flex items-center gap-1.5 text-sm font-medium"><i className={cn('size-2.5 shrink-0 rounded-full', LOC_COLOR[l])} />{LOC_AR[l]}</span>
        <span className="text-xs text-muted"><b className="num text-sm text-ink">{fmt(locTotal(d.snap.balances, l))}</b> قطعة</span>
      </button>))}</div>
  );
}

/** what a draft holds and when it was last written */
const draftLine = (x: OpDraft) => { const n = draftSize(x.type, x.hdr, x.lines); return `${fmt(n)} ${x.type === 'RTN' ? 'أوردر' : 'صنف'} · ${dmy(cairoDay(x.updatedAt))} ${timeCairo(x.updatedAt)}`; };

/* ------------------------------------------------------------------ launcher */
function Launcher({ d, onPick, onDraft, onHold }: { d: Derived; onPick: (t: OpType) => void; onDraft: (x: OpDraft) => void; onHold: () => void }) {
  const nav = useNavigate(); const act = useAct();
  const groups: OpGroup[] = ['in', 'out', 'internal', 'control'];
  const loc = (l: Loc) => Object.values(d.snap.balances).reduce((a, b) => a + (b[l] ?? 0), 0);
  const hint: Partial<Record<string, string>> = {
    CLN: '', FSD: loc('DIRTY') ? `${fmt(loc('DIRTY'))} قطعة محتاجة غسيل` : '', FRC: loc('FACTORY') ? `${fmt(loc('FACTORY'))} قطعة عند المصنع` : '',
    LOS: loc('LOST') ? `${fmt(loc('LOST'))} قطعة مفقودة مستنية تسوية` : '', SHP: `${(d.snap.docs.filter((x) => x.type === 'SHP' && x.status === 'done' && !x.hdr.delivered)).length || ''}`,
    SCN: d.open.length ? `${fmt(d.open.length)} أوردر مستني الشحن` : '',
  };
  if (hint.SHP) hint.SHP = `${hint.SHP} إذن مستني تأكيد التسليم`;
  return (
    <div className="grid gap-5">
      {(d.snap.drafts ?? []).length > 0 && (
        <Card title={`مسودات محتاجة تكمل (${(d.snap.drafts ?? []).length})`}>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{[...(d.snap.drafts ?? [])].reverse().map((x) => {
            const I = ICON[x.type] ?? FileText;
            return (
              <div key={x.id} className="flex items-center gap-3 rounded-xl border border-warn/40 bg-warn/5 p-3">
                <I className="size-5 text-warn" />
                <button className="min-w-0 flex-1 text-start" onClick={() => onDraft(x)}><b className="flex flex-wrap items-center gap-1.5">{x.type === 'RTN' && returnKind(x.hdr as OpHdr) === 'mk' ? 'مرتجع أمازون ونون' : TYPE_AR[x.type]}{(x.hdr.review as ReturnReview | undefined)?.state === 'pending' ? <Pill tone="warn">مستني موافقة</Pill> : (x.hdr.review as ReturnReview | undefined)?.state === 'rejected' ? <Pill tone="crit">رجع للتعديل</Pill> : null}</b><span className="text-xs text-muted">{draftLine(x)}{(x.hdr.review as ReturnReview | undefined)?.by ? ` · ${x.type === 'SWP' ? 'طلبه' : 'فرزه'} ${(x.hdr.review as ReturnReview).by}` : ''}</span></button>
                <Button size="sm" variant="ghost" aria-label="أرشفة المسودة" onClick={() => act(() => repo.deleteDraft(x.id), 'تمت أرشفة المسودة؛ يمكن استرجاعها من السجل')}><Trash2 className="size-4" /></Button>
              </div>);
          })}</div>
        </Card>
      )}
      {groups.map((g) => (
        <section key={g}>
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">{g === 'in' ? <ArrowDownToLine className="size-4" /> : g === 'out' ? <ArrowUpFromLine className="size-4" /> : g === 'internal' ? <Shuffle className="size-4" /> : <ClipboardCheck className="size-4" />}{GROUP_AR[g]}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {g === 'out' && (
              <button onClick={() => nav('/orders')} className="group flex items-start gap-3 rounded-2xl border border-dashed border-line2 bg-surface p-4 text-start transition hover:border-accent/50">
                <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl', GROUP_TONE.out)}><ScanLine className="size-5" /></span>
                <span className="min-w-0 flex-1"><b className="block">أوردرات اتشحنت</b><span className="text-sm text-muted">الخروج الفعلي من ملف الإسكان — من صفحة الأوردرات</span>{hint.SCN && <span className="mt-1.5 block text-xs font-semibold text-warn">{hint.SCN}</span>}</span>
              </button>)}
            {OPS.filter((o) => o.grp === g && (o.type !== 'SWP' || canSwap())).map((o) => { const I = ICON[o.type]; return (
              <button key={o.type} onClick={() => onPick(o.type)} className="group flex items-start gap-3 rounded-2xl border border-line bg-surface p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-md">
                <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl', GROUP_TONE[g])}><I className="size-5" /></span>
                <span className="min-w-0 flex-1"><b className="block">{o.ar}</b><span className="text-sm text-muted">{o.desc}</span>{hint[o.type] && <span className="mt-1.5 block text-xs font-semibold text-warn">{hint[o.type]}</span>}</span>
                <ArrowLeft className="size-4 self-center text-muted opacity-0 transition group-hover:opacity-100" />
              </button>); })}
            {g === 'out' && (() => { const oh = (d.snap.holds ?? []).filter((h) => h.status === 'open'); const late = oh.filter((h) => isOverdue(h)).length; return (
              <button onClick={onHold} className="group flex items-start gap-3 rounded-2xl border border-line bg-surface p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-md">
                <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl', GROUP_TONE.out)}><Hand className="size-5" /></span>
                <span className="min-w-0 flex-1"><b className="block">هولد</b><span className="text-sm text-muted">عينات تصوير أو عينات بتطلع وممكن ترجع أو تتخصم</span>{oh.length > 0 && <span className={cn('mt-1.5 block text-xs font-semibold', late ? 'text-crit' : 'text-warn')}>{oh.length} هولد مفتوح{late ? ` · ${late} متأخر` : ''}</span>}</span>
              </button>); })()}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ line editors */
type SetLines = (f: (l: OpLine[]) => OpLine[]) => void;
function Stepper({ v, on, min = 0, max, label, tight }: { v: number; on: (n: number) => void; min?: number; max?: number; label: string; /** in a table of many of them */ tight?: boolean }) {
  const clamp = (n: number) => Math.max(min, max === undefined ? n : Math.min(max, n));
  return (
    <span className="inline-flex items-center overflow-hidden rounded-lg border border-line2">
      <button type="button" aria-label={`${label} -`} className={cn(tight ? 'px-1.5 md:px-1' : 'px-2', 'py-1.5 hover:bg-lav')} onClick={() => on(clamp(v - 1))}><Minus className="size-3.5" /></button>
      <input type="number" min={min} max={max} value={v} aria-label={label} className={cn(tight ? 'w-8 px-0 md:w-6 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none' : 'w-14', 'rounded-none border-0 py-1 text-center')} onChange={(e) => on(clamp(Math.floor(+e.target.value || 0)))} />
      <button type="button" aria-label={`${label} +`} disabled={max !== undefined && v >= max} className={cn(tight ? 'px-1.5 md:px-1' : 'px-2', 'py-1.5 hover:bg-lav disabled:opacity-40')} onClick={() => on(clamp(v + 1))}><Plus className="size-3.5" /></button>
    </span>
  );
}
const upd = (set: SetLines, i: number, p: Partial<OpLine>) => set((ls) => ls.map((x, j) => (j === i ? { ...x, ...p } : x)));
/** `max`: what the source state holds; adding again never goes past it */
const addLine = (ls: OpLine[], sku: string, q: number, extra: Partial<OpLine> = {}, max?: number) => {
  // a line is the variant (and, for a shop return, the state it came back in): the same piece in two states is two lines
  const same = (l: OpLine) => l.sku === sku && (extra.to === undefined || l.to === extra.to);
  const cur = ls.find(same)?.q ?? 0; const next = max === undefined ? cur + q : Math.min(max, cur + q);
  if (next <= 0 || next === cur) return ls;
  return ls.some(same) ? ls.map((l) => (same(l) ? { ...l, q: next } : l)) : [...ls, { sku, q: next, ...extra }];
};

function SimpleLines({ d, type, lines, set, from }: { d: Derived; type: OpType; lines: OpLine[]; set: SetLines; from?: Loc }) {
  if (!lines.length) return <Empty>لسه مفيش أصناف. اختار الموديل واللون والمقاس ودوس إضافة.</Empty>;
  return (
    <TableWrap><table className="text-sm"><thead><tr>
      <th className={th}>الصنف</th>{from && <th className={th}>المتاح في {LOC_AR[from]}</th>}
      <th className={th}>{type === 'FRC' ? 'رجع سليم' : 'الكمية'}</th>{type === 'FRC' && <th className={th}>مرفوض (هالك)</th>}{type === 'LOS' && <th className={th}>القرار</th>}{type === 'SRT' && <th className={th}>حالتها</th>}<th className={th} /></tr></thead>
      <tbody>{lines.map((l, i) => (
        <tr key={`${l.sku}|${l.to ?? ''}|${i}`}>
          <td className={td}>{skuLabel(d.skuMap, l.sku)}</td>
          {from && <td className={td + ' font-mono'}>{fmt(qty(d.snap.balances, l.sku, from))}</td>}
          {/* never more than the source state holds (for FRC the rejected pieces come out of the same total) */}
          <td className={td}><Stepper v={l.q} on={(q) => upd(set, i, { q })} min={type === 'FRC' ? 0 : 1} max={from && !MAY_GO_NEGATIVE.has(type) ? Math.max(type === 'FRC' ? 0 : 1, qty(d.snap.balances, l.sku, from) - (type === 'FRC' ? l.rej ?? 0 : 0)) : undefined} label="الكمية" /></td>
          {type === 'FRC' && <td className={td}><Stepper v={l.rej ?? 0} on={(rej) => upd(set, i, { rej })} label="مرفوض" /></td>}
          {type === 'SRT' && <td className={td}><Seg value={(l.to as Loc) ?? 'READY'} onChange={(to) => upd(set, i, { to })} options={[['READY', 'سليم'], ['DIRTY', 'نضافة'], ['SCRAP', 'هالك']]} /></td>}
          {type === 'LOS' && <td className={td}><Seg value={l.res ?? 'FOUND'} onChange={(res) => upd(set, i, { res })} options={[['FOUND', 'لقيناه'], ['COMP', 'اتعوّض'], ['OFF', 'مفقود نهائي']]} /></td>}
          <td className={td}><Button size="sm" variant="ghost" aria-label="حذف" onClick={() => set((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button></td>
        </tr>))}</tbody></table></TableWrap>
  );
}

/** what each item has now and after the operation, per state */
type Effects = ReturnType<typeof effects>;
function EffectList({ eff, name }: { eff: Effects; name: (sku: string) => string }) {
  return <>{eff.map((e) => (
    <div key={e.sku} className="rounded-lg border border-line p-2"><b className="text-xs">{name(e.sku)}</b>
      {e.ch.map((c) => <div key={c.loc} className="flex items-center justify-between text-xs"><span className="text-muted">{LOC_AR[c.loc]}</span><span className="font-mono">{fmt(c.now)} ← <b className={c.after < 0 ? 'text-crit' : c.after > c.now ? 'text-good' : 'text-warn'}>{fmt(c.after)}</b></span></div>)}
    </div>))}</>;
}

/** The approval card's size swap: each line says the item, how many, and what both sizes have now and will have. */
function SwapSteps({ d, lines, eff }: { d: Derived; lines: OpLine[]; eff: Effects }) {
  const side = (sku: string, title: string, like?: string) => {
    const k = d.skuMap.get(sku); const o = like ? d.skuMap.get(like) : undefined; const c = eff.find((e) => e.sku === sku)?.ch.find((x) => x.loc === 'READY');
    const same = !o || (k?.model === o.model && k?.color === o.color);
    return <div className="min-w-0 rounded-xl bg-lav px-3 py-2.5">
      <span className="block text-xs text-muted">{title}</span>
      <b className="block text-xl leading-tight">{k ? (same ? k.size : skuLabel(d.skuMap, sku)) : sku}</b>
      {c && <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted"><span>الجاهز</span><span className="inline-flex items-center gap-1.5 whitespace-nowrap"><span className="num">{fmt(c.now)}</span><ArrowLeft className="size-3.5" aria-label="هيبقى" /><b className={cn('num', c.after < 0 ? 'text-crit' : 'text-ink')}>{fmt(c.after)}</b></span></span>}
    </div>;
  };
  return <ul className="grid gap-3">{lines.map((l, i) => { const k = d.skuMap.get(l.sku); return (
    <li key={i} className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2"><b>{k ? `${k.model} · ${k.color}` : l.sku}</b><span className="rounded-full bg-accent/10 px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap text-accent"><span className="num">{fmt(l.q)}</span> {l.q > 2 && l.q < 11 ? 'قطع' : 'قطعة'}</span></div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">{side(l.sku, 'من مقاس')}<ArrowLeft className="size-5 text-accent" aria-hidden />{l.to ? side(l.to, 'لمقاس', l.sku) : <span />}</div>
    </li>); })}</ul>;
}

/** A size-swap request as the other side sees it before answering (read only: they approve it as it was sent). */
function SwapView({ d, lines }: { d: Derived; lines: OpLine[] }) {
  return (
    <TableWrap><table className="w-full text-sm">
      <thead><tr><th className={th}>من</th><th className={th}>إلى</th><th className={th}>العدد</th></tr></thead>
      <tbody>{lines.map((l, i) => <tr key={i}><td className={td}>{skuLabel(d.skuMap, l.sku)}</td><td className={td}>{l.to ? skuLabel(d.skuMap, l.to) : ''}</td><td className={cn(td, 'num')}>{fmt(l.q)}</td></tr>)}</tbody>
    </table></TableWrap>
  );
}

function SwapLines({ d, lines, set }: { d: Derived; lines: OpLine[]; set: SetLines }) {
  const models = useMemo(() => { const has = new Set(d.snap.skus.map((s) => s.model)); return d.modelOrder.filter((m) => has.has(m)); }, [d]);
  const [m, setM] = useState(models[0] ?? ''); const [c, setC] = useState(''); const [a, setA] = useState(''); const [b, setB] = useState(''); const [q, setQ] = useState(1);
  const ms = d.snap.skus.filter((s) => s.model === m);
  const colors = sortColors([...new Set(ms.map((s) => s.color))]); const color = colors.includes(c) ? c : colors[0] ?? '';
  const sizes = ms.filter((s) => s.color === color).map((s) => s.size);
  const from = sizes.includes(a) ? a : sizes[0] ?? ''; const toSizes = sizes.filter((z) => z !== from); const to = toSizes.includes(b) ? b : toSizes[0] ?? '';
  const id = (z: string) => ms.find((s) => s.color === color && s.size === z)?.id;
  const fromId = id(from), toId = id(to);
  const avail = fromId ? qty(d.snap.balances, fromId, 'READY') : 0;
  const add = () => { if (!fromId || !toId) return; set((ls) => { const k = ls.findIndex((l) => l.sku === fromId && l.to === toId); return k >= 0 ? ls.map((l, j) => (j === k ? { ...l, q: l.q + q } : l)) : [...ls, { sku: fromId, to: toId, q }]; }); setQ(1); };
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 rounded-xl border border-line bg-lav p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="الموديل"><select value={m} onChange={(e) => setM(e.target.value)}>{models.map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>
          <Field label="اللون"><select value={color} onChange={(e) => setC(e.target.value)}>{colors.map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <Field label="من مقاس">
            <div className="flex flex-wrap gap-1.5">{sizes.map((z) => <Chip key={z} pressed={z === from} onClick={() => setA(z)}>{z}</Chip>)}</div>
          </Field>
          <span className="hidden size-9 place-items-center rounded-full bg-accent/10 text-accent sm:grid"><ArrowLeft className="size-4" /></span>
          <Field label="لمقاس">
            <div className="flex flex-wrap gap-1.5">{toSizes.map((z) => <Chip key={z} pressed={z === to} onClick={() => setB(z)}>{z}</Chip>)}</div>
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted">الجاهز في <b className="font-mono text-ink">{from}</b>: <b className="font-mono text-ink">{fmt(avail)}</b>{toId && <> · في <b className="font-mono text-ink">{to}</b>: <b className="font-mono text-ink">{fmt(qty(d.snap.balances, toId, 'READY'))}</b></>}</p>
          <div className="flex items-center gap-2"><Stepper v={q} on={setQ} min={1} label="الكمية" /><Button variant="primary" onClick={add} disabled={!fromId || !toId}><Plus className="size-4" /> إضافة تبديل</Button></div>
        </div>
      </div>
      {!lines.length ? <Empty>لسه مفيش تبديل. اختار الموديل واللون والمقاسين ودوس إضافة.</Empty> : (
        <TableWrap><table className="text-sm"><thead><tr><th className={th}>من</th><th className={th} /><th className={th}>إلى</th><th className={th}>الكمية</th><th className={th} /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={`${l.sku}>${l.to}`}>
              <td className={td}>{skuLabel(d.skuMap, l.sku)}</td><td className={td}><ArrowLeft className="size-4 text-accent" /></td>
              <td className={td}>{l.to ? skuLabel(d.skuMap, l.to) : '—'}</td>
              <td className={td}><Stepper v={l.q} on={(v) => upd(set, i, { q: v })} min={1} label="الكمية" /></td>
              <td className={td}><Button size="sm" variant="ghost" aria-label="حذف" onClick={() => set((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button></td>
            </tr>))}</tbody></table></TableWrap>)}
    </div>
  );
}

/** the approver's choice of orders on a return waiting for approval (to approve, send back or open tickets on some of them) */
interface OrderPick { on: Set<string>; set: (s: Set<string>) => void }

/**
 * The pieces of a line that did not come back: how many, and which they are, lost or kept by the customer (a partial delivery).
 * Several can be split between the two. `lost`: false for a line that came back as another item (nothing of it is lost).
 */
function ShortCell({ n, l, p, lost, on }: { n: number; l: number; p: number; lost: boolean; on: (m: { l: number; p: number }) => void }) {
  const all = l + p;
  // one more keeps what was chosen; the first one is lost until said otherwise
  const count = (v: number) => { if (!lost) on({ l: 0, p: v }); else if (v >= all) on(p && !l ? { l: 0, p: v } : { l: l + v - all, p }); else on({ l: Math.max(0, l - (all - v)), p: Math.min(p, v) }); };
  const name = (kept: number) => (kept === 0 ? 'مفقود' : kept === all ? 'تسليم جزئي' : `${all - kept} مفقود + ${kept} تسليم جزئي`);
  return (
    <span className="inline-grid justify-items-start gap-1.5">
      <Stepper tight v={all} max={n} on={count} label="ما رجعش" />
      {all > 0 && (lost ? <select aria-label="القطع الناقصة: مفقود ولا تسليم جزئي" value={p} onChange={(e) => on({ l: all - Number(e.target.value), p: Number(e.target.value) })} className={cn('w-auto max-w-32 py-1 text-xs font-semibold', p === all ? 'border-info text-info' : 'border-crit text-crit')}>
        {[0, all, ...Array.from({ length: all - 1 }, (_, i) => i + 1)].map((k) => <option key={k} value={k}>{name(k)}</option>)}</select> : <Pill tone="info">تسليم جزئي</Pill>)}
    </span>
  );
}

/** An order recorded before the sheet says it came back: why it is marked, and its picture (a must for the warehouse, up to the admin). */
function EarlyPhoto({ line, before, busy, onFile }: { line: MkLineRef; /** of a day before the stock count */ before: boolean; busy: boolean; onFile: (f: File) => void }) {
  return (
    <div className={cn('grid gap-2 rounded-xl border p-3', line.photo ? 'border-line bg-surface' : 'border-warn bg-warn-bg')}>
      <p className="text-sm"><b>{line.out ? 'الشيت لسه كاتب إن الأوردر ده ما خرجش.' : 'الشيت لسه ما سجّلش المرتجع ده.'}</b> {line.out && (before ? 'ده من قبل الجرد، فالقطع هتدخل المخزون من غير ما يتخصم خروجها. ' : 'هنسجّل خروجه ورجوعه مع بعض، فالرصيد مش هيزيد. ')}{line.photo ? 'هيتسجل دلوقتي، ولما الشيت يتحدّث مش هيتسجل تاني.' : isAdminUser() ? 'صورة الأوردر اختيارية ليك كأدمن.' : 'لازم ترفع صورة الأوردر عشان تبعته.'}</p>
      <div className="flex flex-wrap items-start gap-3">
        {line.photo && <Photo key={line.photo} path={`srvfile:${line.photo}`} zoom className="h-32 w-auto max-w-48 rounded-lg border border-line object-cover" />}
        <div className="min-w-52 flex-1"><FileDrop accept="image/*" capture="environment" compact onFile={onFile} title={busy ? 'الصورة بتترفع…' : line.photo ? 'غيّر الصورة' : 'صوّر الأوردر أو اختار صورة'} /></div>
      </div>
    </div>
  );
}

/** an expected Amazon / noon return as an order of the return: its pieces one by one, all sound until marked */
const mkLine = (r: ExpectedReturn): MkLineRef => ({ ch: r.ch, order: r.order, code: r.code, lines: r.pieces.flatMap((p) => Array.from({ length: p.qty }, () => p.sku)) });

/** the marketplaces' sheet is still on its way: what is expected back is not known yet */
const WAIT = 'استنى لحظة: بجيب المرتجعات المتوقعة من شيت أمازون ونون…';

function ReturnLines({ d, hdr, setHdr, lines, set, onSheet, pick: sel, inbox, brief, take, draftId }: { /** in the approval card: the orders to answer, without the tools that add more */ brief?: boolean; d: Derived; hdr: OpHdr; setHdr: (h: OpHdr) => void; lines: OpLine[]; set: SetLines; /** a returns sheet that gave orders: its file is kept with the return when it is confirmed */ onSheet: (f: File) => void; pick?: OrderPick; /** a returns sheet sent in the WhatsApp group: read once, as if it was dropped here */ inbox?: InboxItem; /** Amazon / noon lines chosen on their page: added once */ take?: string[]; draftId?: string }) {
  const [code, setCode] = useState(''); const [msg, setMsg] = useState<{ tone: 'crit' | 'good'; t: string } | null>(null); const [q, setQ] = useState('');
  /** the variant picker, open on one order: to change what a line came back as (sku), or to add a piece the order never had */
  const [pick, setPick] = useState<{ ref: string; sku?: string } | null>(null);
  const refs = hdr.refs ?? []; const marks = hdr.marks ?? {}; const extras = hdr.extras ?? {}; const sheets = hdr.sheets ?? []; const tickets = hdr.tickets ?? {};
  const [only, setOnly] = useState<'all' | 'ok' | MarkKind>('all');
  // the order of a code: the live orders first, then the orders of archived pickups (a reference for returns only)
  const ordOf = (ref: string) => returnOrder(hdr, ref, (r) => d.orderMap.get(r) ?? d.archivedOrders.get(r));
  const codeOf = (ref: string) => returnCode(hdr, ref);
  // one form for every order: the shop's, and Amazon's / noon's (kept in hdr.mk), whether their sheet says they are coming back or not yet
  const mk = hdr.mk; const market = useMarketData(); const seen = useMarketView(d, market.data)?.returns; const ready = !!seen || !market.isLoading; const expected = seen ?? [];   // no sheet now: every order of theirs is recorded by hand
  const now = useRef(hdr); now.current = hdr;
  // a return already sent, or opened to correct, stays the kind it is: it is one document
  const locked = refs.length && ((hdr as { review?: unknown }).review || hdr.editOf) ? returnKind(hdr) : null; const shopOrder = (c: string) => findByCode(d.snap.orders, c) ?? findByCode([...d.archivedOrders.values()], c);
  const archivedDone = (ref: string) => d.snap.docs.find((x) => x.type === 'RTN' && x.status === 'done' && ((x.hdr.refs as string[] | undefined) ?? []).includes(ref))?.no;
  const label = (sku: string) => skuLabel(d.skuMap, sku);
  // every change goes through here: the lines of the operation are rebuilt from the orders, their marks, exchanges and extra pieces
  const rebuild = (newRefs: string[], newMarks: ReturnMarks, newExtras: ReturnExtras, newSheets: string[] = sheets, newMk = mk) => {
    const orders = newRefs.map((r) => returnOrder({ mk: newMk }, r, (x) => d.orderMap.get(x) ?? d.archivedOrders.get(x))).filter((o): o is NonNullable<typeof o> => !!o);
    set(() => returnLines(orders, newMarks, newExtras));
    setHdr({ ...hdr, mk: newMk && Object.keys(newMk).length ? newMk : undefined, refs: newRefs, marks: newMarks, extras: newExtras, sheets: newSheets, counted: false });
  };
  const lookup = () => {
    const codes = code.split(/[\s,،]+/).filter(Boolean);
    if (!ready && codes.some((c) => !shopOrder(c))) { setMsg({ tone: 'crit', t: WAIT }); return; }
    addCodes(codes);
  };
  // codes typed / pasted, or the orders found in an uploaded returns sheet: each one checked the same way
  const addCodes = (codes: string[], from?: string, info?: string, problem?: string, sheet?: File) => {
    const added: string[] = []; const bad: string[] = []; const more: string[] = [];
    const newRefs = [...refs]; const newMk = { ...mk }; const busy = marketDrafts((d.snap.drafts ?? []).filter((x) => x.id !== draftId));
    const listed = new Map(expected.map((r) => [r.id, r])); const posted = new Set((d.snap.mkposts ?? []).map((p) => p.id)); const recipes = new Map((d.snap.recipes ?? []).map((r) => [r.id, r])); const outs = new Map<string, MkLineRef['out']>();
    for (const c of codes) {
      const live = findByCode(d.snap.orders, c); const o = live ?? shopOrder(c);
      const own = o ? [] : postsByCode(d.snap.mkposts ?? [], c);
      // lines of the order the sheet has not called shipped yet (it is late): their exit is recorded with the return
      const waitingLines = o ? [] : linesByCode(market.data?.lines ?? [], c).filter((l) => l.state !== 'cancel' && !posted.has(postId(l.ch, l.item)));
      const exits = waitingLines.flatMap((l) => { const x = exitOf(l, recipes, (id) => d.skuMap.has(id)); if (!x) bad.push(`${l.order}: الكود ${l.sku} لسه ما اتحددش جواه إيه. أكّده من صفحة أمازون ونون الأول`); return x ? [x] : []; });
      if (!o && !own.length && !exits.length) {
        const a = didItComeBack(c, [], market.data?.lines ?? [], [], new Map());
        if (!waitingLines.length) bad.push(a ? `${a.order}: اتلغى وما خرجش` : `${c}: مش لاقيه في فيندور ولا أمازون ولا نون`); continue;
      }
      if (locked && locked !== (o ? 'shop' : 'mk')) { bad.push(`${o?.ref ?? own[0]?.order ?? exits[0].line.order}: سجّله في مرتجع جديد. المرتجع المفتوح ده ${locked === 'mk' ? 'لأمازون ونون' : 'لفيندور'} بس`); continue; }
      if (o) {
        if (!live) { const prev = archivedDone(o.ref); if (prev) { bad.push(`${o.ref}: اتسجل له مرتجع (${prev})`); continue; } }   // archived: a reference, it only needs not to be returned already
        else if (o.status !== 'shipped') { bad.push(`${o.ref}: ${o.status === 'open' ? 'لسه ما اتشحنش' : 'ملغي'}`); continue; }
        else if (o.returned) { bad.push(`${o.ref}: اتسجل له مرتجع (${o.returned.doc})`); continue; }
        if (newRefs.includes(o.ref)) continue;
        newRefs.push(o.ref); added.push(o.ref);
        continue;
      }
      const back = own.filter((p) => p.ret); const waits = own.filter((p) => p.wait && !p.ret);
      if (back.length) bad.push(back[0].ret!.how === 'none' ? `${own[0].order}: اتقفل قبل كده «مش هيرجع»` : `${own[0].order}: اتسجل له مرتجع${back[0].ret!.doc ? ` (${back[0].ret!.doc})` : ''}`);
      if (waits.length) bad.push(`${own[0].order}: لسه ما اتخصمش من المخزن (الرصيد لا يسمح). أكّد خروجه الأول`);
      const known = own.filter((p) => listed.has(p.id)); const open: Pick<MkPost, 'id' | 'ch' | 'order' | 'code' | 'qty' | 'pieces' | 'count'>[] = [...own.filter((p) => !p.ret && !p.wait), ...exits.map((x) => ({ id: x.id, ch: x.line.ch, order: x.line.order, code: x.line.sku, qty: x.line.qty, pieces: x.pieces }))];
      for (const x of exits) outs.set(x.id, { item: x.line.item, date: x.line.date, qty: x.line.qty, pieces: x.pieces });
      // some lines are in the sheet's returns: those are what came back. None: the whole order, by hand
      // the number again, once they are in: the rest of the order came too
      const rest = known.length > 0 && known.every((p) => newRefs.includes(p.id)) ? open.filter((p) => !listed.has(p.id)) : [];
      if (known.length && !rest.length && open.some((p) => !listed.has(p.id) && !newRefs.includes(p.id))) more.push(own[0].order);
      const hits = (known.length ? (rest.length ? rest : known) : open).map((p) => listed.get(p.id) ?? earlyReturn(p));
      for (const r of hits) {
        if (newRefs.includes(r.id)) continue;
        if (busy.has(r.id) || (r.count?.state === 'pending' && !r.count.draft)) { bad.push(`${r.order}: في مرتجع تاني لسه ما اتأكدش`); continue; }
        newMk[r.id] = listed.has(r.id) ? mkLine(r) : { ...mkLine(r), early: true, ...(outs.has(r.id) ? { out: outs.get(r.id) } : {}) }; newRefs.push(r.id); added.push(r.id);
      }
    }
    rebuild(newRefs, marks, extras, sheet && added.length && !sheets.includes(sheet.name) ? [...sheets, sheet.name] : sheets, newMk); setCode(''); if (sheet && added.length) onSheet(sheet);
    const head = from ? `${from}: ` : '';
    // green: just how many orders and pieces were added; red only for a real problem (an order that can't be added, or returns the system doesn't know)
    const bits = [...bad, ...(problem ? [problem] : [])]; const tail = info ? ` ${info}` : '';
    const pieces = added.reduce((a, r) => a + ((newMk[r]?.lines ?? ordOf(r)?.lines)?.length ?? 0), 0); const done = `اتضاف ${fmt(added.length)} أوردر · ${fmt(pieces)} قطعة`;
    const also = more.length ? ` · ${more.join('، ')}: فيه كود تاني الشيت لسه ما سجّلوش مرتجع. لو رجع معاه، اكتب الرقم مرة كمان` : '';
    setMsg(bits.length ? { tone: 'crit', t: `${head}${added.length ? `${done} · ` : ''}${bits.join(' · ')}${also}${tail}` } : added.length ? { tone: 'good', t: done + also } : from ? { tone: 'crit', t: `${head}كل الأوردرات المرتجعة اللي فيه متضافة قبل كده.${tail}` } : null);
  };
  const readSheet = async (f: File) => {
    if (!ready) { setMsg({ tone: 'crit', t: WAIT }); return; }
    try {
      const X = await import('xlsx'); const wb = X.read(await f.arrayBuffer(), { type: 'array', cellDates: false });
      const aoa = wb.SheetNames.flatMap((n) => X.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: '' }));
      // the shop's orders, and the Amazon / noon ones expected back (all the lines of an order come with it)
      const of = new Map(expected.map((r) => [r.id, r]));
      const { refs: hits, returnRows, skippedRows, missing } = returnCodesFromSheet(aoa, [...d.snap.orders, ...d.archivedOrders.values(), ...expected.map((r) => mkOrder(r.id, mkLine(r)))]);
      const found = [...new Set(hits.map((r) => of.get(r)?.order ?? r))];
      // the courier's report has «collect» rows too: only its «return» rows are read, and the ones the system doesn't know are said out loud
      // the order codes as the system writes them (ol6550), with the days they were ordered on
      const list = (a: typeof missing) => `${a.slice(0, 30).map((m) => m.ref || m.serial).join('، ')}${a.length > 30 ? ` و${a.length - 30} كمان` : ''}`;
      const when = (a: typeof missing) => { const days = a.map((m) => m.date).filter(Boolean).sort(); return days.length ? ` من تاريخ ${dmy(days[0]) === dmy(days[days.length - 1]) ? dmy(days[0]) : `${dmy(days[0])} لـ ${dmy(days[days.length - 1])}`}` : ''; };
      const problem = missing.length ? `${missing.length} مرتجع مش موجودين في النظام${when(missing)} (${list(missing)}): أوردرات من قبل ما النظام يبدأ أو البيك أب بتاعها ما اترفعش` : '';
      if (!found.length) { setMsg({ tone: 'crit', t: returnRows ? `${f.name}: فيه ${returnRows} مرتجع، ولا واحد منهم موجود في النظام${when(missing)} (${list(missing)}). غالبًا أوردرات من قبل ما النظام يبدأ أو البيك أب بتاعها ما اترفعش.` : skippedRows ? `${f.name}: الشيت ده كله تحصيل (${skippedRows} صف)، مفيهوش ولا مرتجع.` : `${f.name}: مالقيتش فيه ولا بوليصة أو رقم أوردر من الأوردرات.` }); return; }
      addCodes(found, `${f.name} (${found.length} أوردر مرتجع في الشيت)`, undefined, problem, f);
    } catch (e) { setMsg({ tone: 'crit', t: `${f.name}: الملف ده مش بيتقري (${(e as Error).message})` }); }
  };
  // the sheet from the WhatsApp inbox goes through the same reader as a file dropped here, once
  const handed = useRef(0);
  useEffect(() => {
    if (!inbox || !ready || handed.current === inbox.id) return;
    handed.current = inbox.id;
    inboxFile(inbox).then((f) => readSheet(f), (e) => setMsg({ tone: 'crit', t: `${inbox.fileName}: مقدرتش أجيب الملف (${(e as Error).message})` }));
  });
  const taken = useRef(false);
  useEffect(() => { if (!take?.length || taken.current || !ready) return; taken.current = true; addCodes(take); });
  // the picture of an order recorded before the sheet: on the server at once, for every line of that order
  const [sending, setSending] = useState('');
  const setPhoto = async (order: string, f: File) => {
    setSending(order); setMsg(null);
    // written on the return as it is when the upload ends: what was marked meanwhile stays
    try { const id = await uploadReturnPhoto(f, order); const h = now.current; setHdr({ ...h, mk: h.mk && Object.fromEntries(Object.entries(h.mk).map(([k, l]) => [k, l.order === order ? { ...l, photo: id } : l])) }); } catch (e) { setMsg({ tone: 'crit', t: `الصورة ما اترفعتش: ${(e as Error).message}` }); }
    setSending('');
  };
  const setMark = (ref: string, sku: string, patch: ReturnMark) => {
    const cur = { ...(marks[ref]?.[sku] ?? {}), ...patch }; if (!cur.as) delete cur.as;
    rebuild(refs, { ...marks, [ref]: { ...(marks[ref] ?? {}), [sku]: cur } }, extras);
  };
  const setExtras = (ref: string, list: ReturnExtra[]) => rebuild(refs, marks, { ...extras, [ref]: list });
  const addExtra = (ref: string, sku: string, n: number) => { const cur = extras[ref] ?? []; setExtras(ref, cur.some((e) => e.sku === sku) ? cur.map((e) => (e.sku === sku ? { ...e, n: e.n + n } : e)) : [...cur, { sku, n }]); };

  // search: an order's code or waybill, or a product (model, colour, size in any order: "br2 احمر l") that one of its lines is or came back as
  const raw = q.trim().toLowerCase(); const tokens = queryWords(raw); const codeQ = raw.replace(/[#\s]/g, '');
  const lineHit = (ref: string, sku: string) => { if (!tokens.length) return false; const as = marks[ref]?.[sku]?.as; return [sku, as].some((s) => !!s && labelMatches(searchable(label(s)), raw)); };
  const extraHit = (_ref: string, e: ReturnExtra) => tokens.length > 0 && labelMatches(searchable(label(e.sku)), raw);
  const orderHit = (ref: string) => {
    if (!tokens.length) return true; const o = ordOf(ref); if (!o) return false;
    return codeOf(ref).toLowerCase().includes(codeQ) || o.waybill.replace(/\s/g, '').toLowerCase().includes(codeQ) || [...new Set(o.lines)].some((s) => lineHit(ref, s)) || (extras[ref] ?? []).some((e) => extraHit(ref, e));
  };
  // each order's marks, once; the orders with a problem (or a ticket) come first and the plain ones last (the return itself keeps its order)
  const state = new Map(refs.map((r) => { const o = ordOf(r); return [r, orderMarks(o?.lines ?? [], marks[r], extras[r])] as const; }));
  const bad = (r: string) => !state.get(r)?.plain || !!tickets[r];
  const nBad = refs.filter(bad).length;
  const allSwaps = refs.reduce((a, r) => a + (state.get(r)?.swaps ?? 0), 0); const allEx = refs.reduce((a, r) => a + (state.get(r)?.nEx ?? 0), 0);
  const shown = refs.filter((r) => orderHit(r) && (only === 'all' || (only === 'ok' ? !bad(r) : (state.get(r)?.[only] ?? 0) > 0))).map((r, i) => [r, i] as const)
    .sort((a, b) => Number(bad(b[0])) - Number(bad(a[0])) || a[1] - b[1]).map(([r]) => r);
  const toggle = (r: string, on: boolean) => { if (!sel) return; const n = new Set(sel.on); if (on) n.add(r); else n.delete(r); sel.set(n); };
  const hitPieces = tokens.length ? shown.reduce((a, r) => { const o = ordOf(r); if (!o) return a; const cnt = o.lines.filter((s) => lineHit(r, s)).length; return a + cnt + (extras[r] ?? []).filter((e) => extraHit(r, e)).reduce((b, e) => b + e.n, 0); }, 0) : 0;

  const tot = lines.reduce((a, l) => ({ n: a.n + (l.exp ?? 0), r: a.r + (l.r ?? 0), d: a.d + (l.d ?? 0), x: a.x + (l.x ?? 0) }), { n: 0, r: 0, d: 0, x: 0 });
  const lost = tot.n - tot.r - tot.d - tot.x; const kept = refs.reduce((a, r) => a + (state.get(r)?.mp ?? 0), 0);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {!brief && <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border border-line bg-lav p-3">
        <Field label="البوليصة أو رقم الأوردر: فيندور أو أمازون أو نون (تقدر تلصق أكتر من واحد)" className="grid-cols-[minmax(0,1fr)]">
          <div className="flex flex-wrap gap-2"><input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && lookup()} placeholder="امسح أو اكتب البوليصة أو رقم الأوردر" className="min-w-48 flex-1" /><Button variant="primary" onClick={lookup} disabled={!code.trim()}><Plus className="size-4" /> ضيفه للمرتجع</Button></div>
        </Field>
        <FileDrop compact accept=".xlsx,.xls,.csv" onFile={(f) => void readSheet(f)} title="اسحب شيت المرتجعات هنا أو اضغط للاختيار" hint="Excel أو CSV فيه البوليصة أو رقم الأوردر في أي عمود" />
        {!refs.length && (market.error ? !(market.error instanceof MarketNotSet) && <p className="text-xs text-muted">شيت أمازون ونون مش متاح دلوقتي: {(market.error as Error).message}</p>
          : ready ? expected.length > 0 && <p className="text-xs text-muted">أمازون ونون: متوقع يرجع {fmt(expected.length)}. ولو الأوردر وصل والشيت لسه ما سجّلوش، اكتب رقمه برضه وارفع صورته.</p> : <p className="text-xs text-muted">بجيب المرتجعات المتوقعة من شيت أمازون ونون…</p>)}
        {sheets.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-muted">الشيت:</span>{sheets.map((s) => <Pill key={s} tone="info"><span className="inline-flex items-center gap-1"><FileText className="size-3" />{s}</span></Pill>)}</div>}
        {msg && <p className={cn('text-xs', msg.tone === 'crit' ? 'text-crit' : 'text-good')}>{msg.t}</p>}
      </div>}

      {refs.length > 0 && <>
        {brief && sel ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <label className="flex cursor-pointer items-center gap-2 font-semibold"><input type="checkbox" className="size-4" checked={refs.every((r) => sel.on.has(r))} onChange={(e) => sel.set(new Set(e.target.checked ? refs : []))} /> كل الأوردرات ({fmt(refs.length)})</label>
          {nBad > 0 && nBad < refs.length && <Button size="sm" variant="ghost" onClick={() => sel.set(new Set(refs.filter((r) => !bad(r))))}>السليم بس ({fmt(refs.length - nBad)})</Button>}
          <span className="ms-auto flex flex-wrap items-center gap-1.5">{tot.r > 0 && <Pill tone="good">سليم {fmt(tot.r)}</Pill>}{tot.d > 0 && <Pill tone="warn">نضافة {fmt(tot.d)}</Pill>}{tot.x > 0 && <Pill tone="crit">هالك {fmt(tot.x)}</Pill>}{lost > 0 && <Pill tone="crit">مفقود {fmt(lost)}</Pill>}{kept > 0 && <Pill tone="info">تسليم جزئي {fmt(kept)}</Pill>}</span>
        </div> : <><div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-3 text-sm">
          <b className="num">{fmt(refs.length)}</b> أوردر · <b className="num">{fmt(tot.n)}</b> قطعة:
          <Pill tone="good">سليم {fmt(tot.r)}</Pill><Pill tone="warn">نضافة {fmt(tot.d)}</Pill><Pill tone="crit">هالك {fmt(tot.x)}</Pill><Pill tone="info">مفقود {fmt(lost)}</Pill><Pill tone="info">تسليم جزئي {fmt(kept)}</Pill><Pill tone="info">رجع مختلف {fmt(allSwaps)}</Pill><Pill tone="info">قطع زيادة {fmt(allEx)}</Pill>
          <span className="text-xs text-muted">الطبيعي كله سليم: افتح البوليصة وعلّم النضافة أو الهالك. القطع اللي ما رجعتش اكتب عددها واختار: «مفقود» ولا «تسليم جزئي» (العميل أخدها ودفع تمنها).</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Chip pressed={only === 'all'} onClick={() => setOnly('all')}>الكل ({fmt(refs.length)})</Chip>
          <Chip pressed={only === 'ok'} onClick={() => setOnly('ok')}>كله سليم ({fmt(refs.length - nBad)})</Chip>
          {MARK_KINDS.map(([k, label]) => { const c = refs.filter((r) => (state.get(r)?.[k] ?? 0) > 0).length; return c > 0 && <Chip key={k} pressed={only === k} onClick={() => setOnly(only === k ? 'all' : k)}>{label} ({fmt(c)})</Chip>; })}
          {sel && <span className="ms-auto flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted">اختار:</span>
            <Button size="sm" onClick={() => sel.set(new Set(refs.filter((r) => !bad(r))))}>كله سليم ({fmt(refs.length - nBad)})</Button>
            <Button size="sm" onClick={() => sel.set(new Set(refs.filter(bad)))}>اللي فيه ملاحظة ({fmt(nBad)})</Button>
            {sel.on.size > 0 && <Button size="sm" variant="ghost" onClick={() => sel.set(new Set())}>شيل الاختيار ({fmt(sel.on.size)})</Button>}
          </span>}
        </div></>}
        {(!brief || refs.length > 6) && <div className="relative"><Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث ببوليصة أو رقم أوردر أو منتج (مثلًا BR2 احمر L)" aria-label="بحث في المرتجعات" className="ps-9" /></div>}
        {tokens.length > 0 && <p className="text-xs text-muted"><b className="num text-ink">{fmt(shown.length)}</b> أوردر{hitPieces ? <> · <b className="num text-ink">{fmt(hitPieces)}</b> قطعة من اللي بتدوّر عليه</> : ''}</p>}
        <div className="grid gap-2">
          {!shown.length ? <Empty>مفيش أوردر أو منتج بالاسم ده في المرتجع.</Empty> : shown.map((ref) => {
            const o = ordOf(ref); if (!o) return null;
            const m = marks[ref] ?? {}; const ex = extras[ref] ?? [];
            const { cnt, md, mx, ml, mp, swaps, nEx, plain } = state.get(ref)!; const tk = tickets[ref];
            return (
              <details key={ref} open={(tokens.length > 0 && shown.length <= 8) || (brief && refs.length === 1) || (!!mk?.[ref]?.early && !mk[ref].photo)} className={cn('group rounded-xl border bg-surface', sel?.on.has(ref) ? 'border-accent ring-1 ring-accent' : !plain || tk ? 'border-warn/50' : 'border-line')}>
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 p-3 text-sm marker:content-none">
                  {sel && <input type="checkbox" aria-label={`اختار ${codeOf(ref)}`} className="size-4" checked={sel.on.has(ref)} onClick={(e) => e.stopPropagation()} onChange={(e) => toggle(ref, e.target.checked)} />}
                  <ChevronDown className="size-4 shrink-0 text-muted transition group-open:rotate-180" />
                  <b className="font-mono"><bdi dir="ltr">{codeOf(ref)}</bdi></b><span className="font-mono text-xs text-muted"><bdi dir="ltr">{mk?.[ref]?.code ?? o.waybill}</bdi></span><span className="text-xs text-muted">· {o.gov} · {fmt(o.lines.length)} قطعة</span>
                  <span className="ms-auto flex flex-wrap items-center gap-1.5">
                    {mk?.[ref]?.early && <Pill tone={mk[ref].photo ? 'info' : 'warn'}>{mk[ref].photo ? 'قبل الشيت · بصورة' : 'قبل الشيت · من غير صورة'}</Pill>}
                    {tk && <a href={`/tickets?q=${encodeURIComponent(codeOf(ref))}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Pill tone="warn">تذكرة {tk}</Pill></a>}
                    {plain ? <Pill tone="good">كله سليم</Pill> : <>{swaps > 0 && <Pill tone="info">رجع مختلف {swaps}</Pill>}{nEx > 0 && <Pill tone="info">قطع زيادة {nEx}</Pill>}{md > 0 && <Pill tone="warn">نضافة {md}</Pill>}{mx > 0 && <Pill tone="crit">هالك {mx}</Pill>}{ml > 0 && <Pill tone="info">مفقود {ml}</Pill>}{mp > 0 && <Pill tone="info">تسليم جزئي {mp}</Pill>}</>}
                  </span>
                </summary>
                <div className="grid gap-3 border-t border-line p-3">
                  {mk?.[ref]?.early && <EarlyPhoto line={mk[ref]} before={(mk[ref].out?.date ?? '') < stockFrom(d.snap.archivedPickups)} busy={sending === mk[ref].order} onFile={(f) => void setPhoto(mk[ref].order, f)} />}
                  <TableWrap><table className="text-sm"><thead><tr>{['الصنف', 'القطع', 'سليم', 'نضافة', 'هالك', 'ما رجعش'].map((h) => <th key={h} className={th + ' !px-1 whitespace-nowrap'}>{h}</th>)}</tr></thead>
                    <tbody>{Object.entries(cnt).map(([sku, n]) => {
                      const { as, d: dd, x: xx, l: ll, p: pp } = markOf(sku, n, m[sku]);
                      return <tr key={sku} className={lineHit(ref, sku) ? 'bg-accent/10' : ''}>
                        <td className={td + ' !px-1'}>{label(sku)}{as && <div className="text-xs font-medium text-accent">رجع: {label(as)}</div>}<div className="-ms-2">{as
                          ? <Button size="sm" variant="ghost" onClick={() => setMark(ref, sku, { as: '' })}>رجّعه زي الأصل</Button>
                          : <Button size="sm" variant="ghost" title="العميل بعت صنف أو مقاس تاني غير اللي في الأوردر" onClick={() => setPick(pick?.ref === ref && pick.sku === sku ? null : { ref, sku })}><ArrowLeftRight className="size-4" /> رجع صنف تاني</Button>}</div></td><td className={td + ' !px-1 font-mono tabular-nums'}>{n}</td>
                        <td className={td + ' !px-1'}><b className="num text-good">{n - dd - xx - ll - pp}</b></td>
                        <td className={td + ' !px-1'}><Stepper tight v={dd} max={n - xx - ll - pp} on={(v) => setMark(ref, sku, { d: v })} label="نضافة" /></td>
                        <td className={td + ' !px-1'}><Stepper tight v={xx} max={n - dd - ll - pp} on={(v) => setMark(ref, sku, { x: v })} label="هالك" /></td>
                        <td className={td + ' !px-1'}><ShortCell n={n - dd - xx} l={ll} p={pp} lost={!as} on={(v) => setMark(ref, sku, v)} /></td></tr>;
                    })}</tbody></table></TableWrap>
                  {ex.length > 0 && <TableWrap><table className="text-sm"><thead><tr>{['قطعة زيادة رجعت مع الأوردر', 'القطع', 'سليم', 'نضافة', 'هالك', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                    <tbody>{ex.map((e) => { const upd = (patch: Partial<ReturnExtra>) => setExtras(ref, ex.map((y) => (y.sku === e.sku ? { ...y, ...patch } : y))); const dd = e.d ?? 0, xx = e.x ?? 0; return (
                      <tr key={e.sku} className={extraHit(ref, e) ? 'bg-accent/10' : ''}><td className={td}>{label(e.sku)}</td>
                        <td className={td}><Stepper v={e.n} min={1} on={(v) => upd({ n: v, d: Math.min(dd, v), x: Math.min(xx, v - Math.min(dd, v)) })} label="القطع" /></td>
                        <td className={td}><b className="num text-good">{e.n - dd - xx}</b></td>
                        <td className={td}><Stepper v={dd} max={e.n - xx} on={(v) => upd({ d: v })} label="نضافة" /></td>
                        <td className={td}><Stepper v={xx} max={e.n - dd} on={(v) => upd({ x: v })} label="هالك" /></td>
                        <td className={td}><Button size="sm" variant="ghost" aria-label="شيل القطعة" onClick={() => setExtras(ref, ex.filter((y) => y.sku !== e.sku))}><Trash2 className="size-4" /></Button></td></tr>); })}</tbody></table></TableWrap>}
                  {pick?.ref === ref
                    ? <div className="grid gap-2"><p className="text-sm font-semibold">{pick.sku ? `الصنف اللي رجع بدل ${label(pick.sku)}` : 'القطعة الزيادة اللي رجعت مع الأوردر'}</p>
                      <VariantPicker d={d} pick={!!pick.sku} addLabel={pick.sku ? 'رجع ده' : 'أضف'} onAdd={(sku, n) => { if (pick.sku) setMark(ref, pick.sku, { as: sku, l: 0 }); else addExtra(ref, sku, n); setPick(null); }} />
                      <div><Button size="sm" onClick={() => setPick(null)}>إلغاء</Button></div></div>
                    : <div><Button size="sm" onClick={() => setPick({ ref })}><Plus className="size-4" /> رجّع معاه قطعة تانية</Button></div>}
                </div>
              </details>
            );
          })}
        </div>
      </>}
      {!lines.length && <Empty>دوّر بالبوليصة أو ارفع شيت المرتجعات عشان تظهر الأوردرات. كل القطع بتتحسب سليمة، وانت تعلّم اللي غير كده.</Empty>}
      {lines.length > 0 && !(brief && sel) && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!hdr.counted} onChange={(e) => setHdr({ ...hdr, counted: e.target.checked })} /> راجعت كل البوليصات وعلّمت النضافة والهالك والمفقود والتسليم الجزئي</label>}
    </div>
  );
}

/** `focus`: items an alert asked to count; they get their own entry in the model list, chosen first */
const FOCUS = '__alert';
function CountSheet({ d, hdr, setHdr, focus }: { d: Derived; hdr: OpHdr; setHdr: (h: OpHdr) => void; focus?: string[] }) {
  const models = d.modelOrder; const fset = useMemo(() => new Set(focus ?? []), [focus]);
  const [model, setModel] = useState(fset.size ? FOCUS : models[0] ?? ''); const [q, setQ] = useState('');
  const state = hdr.state ?? 'READY'; const cnt = hdr.cnt ?? {}; const snap = hdr.snap ?? {};
  // a whole colour with its sizes, then the next one: the way the shelves are counted
  const skus = countOrder(d.snap.skus.filter((s) => (model === FOCUS ? fset.has(s.id) : s.model === model) && (!q || `${searchable(s.color)} ${s.size}`.toLowerCase().includes(q.toLowerCase()))), models, d.snap.sizes);
  const group = (s: (typeof skus)[number]) => `${s.model}|${s.color}`; const inGroup = new Map<string, { n: number; done: number }>(); for (const s of skus) { const g = inGroup.get(group(s)) ?? { n: 0, done: 0 }; g.n++; if (s.id in cnt) g.done++; inGroup.set(group(s), g); }
  const setCnt = (sku: string, v: string) => {
    if (v === '') { setHdr(uncount(hdr, sku)); return; }   // the number wiped is the item not counted, as the × beside it
    const c = { ...cnt }; const s = { ...snap };
    c[sku] = Math.max(0, Math.floor(+v || 0)); if (!(sku in s)) s[sku] = qty(d.snap.balances, sku, state);
    setHdr({ ...hdr, cnt: c, snap: s, reveal: false });
  };
  const counted = Object.keys(cnt).length;
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="الحالة اللي بتعدّها"><select value={state} disabled={counted > 0} onChange={(e) => setHdr({ ...hdr, state: e.target.value as Loc, cnt: {}, snap: {}, reveal: false })}>{LOCS.map((l) => <option key={l} value={l}>{LOC_AR[l]}</option>)}</select></Field>
        <Field label="الموديل"><select value={model} onChange={(e) => setModel(e.target.value)}>{fset.size > 0 && <option value={FOCUS}>أصناف التنبيه ({fset.size})</option>}{models.map((m) => <option key={m} value={m}>{m} · {d.modelMap.get(m)?.name}</option>)}</select></Field>
        <Field label="بحث باللون أو المقاس"><input value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      </div>
      <Alert tone="info">العدّ أعمى: الرصيد اللي على السيستم مش بيظهر لحد ما تكشف الفروق. اتعدّ {fmt(counted)} صنف.</Alert>
      <TableWrap maxHeight="480px"><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>العدد الفعلي</th>{hdr.reveal && <><th className={th}>على السيستم</th><th className={th}>الفرق</th></>}</tr></thead>
        <tbody>{skus.map((s, i) => { const g = inGroup.get(group(s))!; const has = s.id in cnt; const now = qty(d.snap.balances, s.id, state); const diff = has ? cnt[s.id] - now : 0; return (
          <Fragment key={s.id}>{(!i || group(skus[i - 1]) !== group(s)) && <tr className="bg-lav"><th scope="colgroup" colSpan={hdr.reveal ? 4 : 2} className={cn(td, 'text-start text-sm font-semibold')}>{model === FOCUS && <span className="font-mono">{s.model} · </span>}{s.color} <span className={cn('num ms-1 text-xs font-medium', g.done === g.n ? 'text-good' : 'text-muted')}>{g.done === g.n ? '✓ ' : ''}{g.done}/{g.n}</span></th></tr>}
          <tr className={has ? 'bg-accent/5' : ''}><td className={td}>{model === FOCUS ? <span className="font-mono">{s.model} · </span> : null}{s.color} · {s.size}</td>
            <td className={td}><span className="inline-flex items-center gap-1"><input type="number" min={0} value={has ? cnt[s.id] : ''} onChange={(e) => setCnt(s.id, e.target.value)} className="w-16 sm:w-24" aria-label={`عدد ${s.color} ${s.size}`} />{has && <Button size="sm" variant="ghost" title="الغي جرد الصنف ده" aria-label={`الغي جرد ${s.color} ${s.size}`} onClick={() => setHdr(uncount(hdr, s.id))}><X className="size-4" /></Button>}</span></td>
            {hdr.reveal && <><td className={td + ' font-mono'}>{fmt(now)}</td><td className={td}>{!has ? '—' : diff === 0 ? <Pill tone="good">مطابق</Pill> : diff < 0 ? <Pill tone="crit">عجز {-diff}</Pill> : <Pill tone="warn">زيادة {diff}</Pill>}</td></>}
          </tr></Fragment>); })}</tbody></table></TableWrap>
      {counted > 0 && <Button onClick={() => setHdr({ ...hdr, reveal: !hdr.reveal })}>{hdr.reveal ? 'اخفي الفروق' : 'اكشف الفروق وراجعها'}</Button>}
      {hdr.reveal && Object.keys(snap).some((k) => snap[k] !== qty(d.snap.balances, k, state)) && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!hdr.ack} onChange={(e) => setHdr({ ...hdr, ack: e.target.checked })} /> موافق إن الفرق يتحسب على الرصيد الحالي</label>}
    </div>
  );
}

/* ------------------------------------------------------------------ operation form */
/**
 * The lines an alert opens an operation with: every listed item with all its pieces in the state the operation takes
 * them from (the lost pieces for LOS, the dirty ones for FSD). A count (CNT) gets no lines: the items are shown to be
 * counted, and nothing is counted for the person.
 */
function prefillLines(d: Derived, type: OpType, skus: string[]): OpLine[] {
  const loc: Loc | null = type === 'LOS' ? 'LOST' : type === 'FSD' ? 'DIRTY' : null;
  if (!loc) return [];
  return skus.map((sku) => ({ sku, q: qty(d.snap.balances, sku, loc), ...(type === 'LOS' ? { res: 'FOUND' as const } : {}) })).filter((l) => l.q > 0);
}

const REVIEW_KIND: Record<ReturnReview['notes'][number]['kind'], string> = { send: 'بعته للموافقة', ok: 'وافق', reject: 'رجّعه للتعديل', note: 'ملاحظة' };

/** Where a customer return stands in its approval, the notes both ways, and a box to write one. */
function ReturnReviewBox({ review, approver, note, setNote, onNote }: { review?: ReturnReview; approver: boolean; note: string; setNote: (v: string) => void; onNote?: () => void }) {
  return (
    <div className="mt-3 grid gap-2 rounded-xl border border-line p-3 text-sm">
      {!review ? <p className="text-xs text-muted">{approver ? 'انت عندك موافقة المرتجعات: التأكيد بيرجّع القطع للمخزن على طول.' : 'القطع مش هترجع المخزن غير لما مدير المخزن يوافق. افرز المرتجع وابعته.'}</p>
        : <div className="flex flex-wrap items-center gap-2">{review.state === 'pending' ? <Pill tone="warn">مستني موافقة</Pill> : <Pill tone="crit">رجع للتعديل</Pill>}<span className="text-xs text-muted">فرزه {review.by}</span></div>}
      {review && review.notes.some((n) => n.text || n.kind !== 'send') && <ul className="grid max-h-48 gap-1.5 overflow-auto">{review.notes.map((n, i) => (
        <li key={i} className={cn('rounded-lg p-2 text-xs', n.kind === 'reject' ? 'bg-crit/10' : n.kind === 'ok' ? 'bg-good/10' : 'bg-lav')}>
          <b>{n.by}</b> · {REVIEW_KIND[n.kind]} · <span className="num text-muted">{n.at.slice(0, 16).replace('T', ' ')}</span>{n.text && <p className="mt-0.5 whitespace-pre-wrap">{n.text}</p>}
        </li>))}</ul>}
      <NoteBox value={note} onChange={setNote} placeholder={approver && review ? 'ملاحظة للمخزن (لازم لو هترجّعه)' : 'ملاحظة لمدير المخزن (اختياري)'} className="w-full" />
      {onNote && <Button size="sm" disabled={!note.trim()} onClick={onNote}>اكتب الملاحظة بس</Button>}
    </div>
  );
}

/** the lines of one Amazon / noon order as one order: the marks of an item in two of them are added up */
function mergeLines(h: OpHdr, refs: string[]) {
  const marks: Record<string, ReturnMark> = {};
  for (const r of refs) for (const [sku, m] of Object.entries(h.marks?.[r] ?? {})) { const x = marks[sku]; marks[sku] = x ? { d: (x.d ?? 0) + (m.d ?? 0), x: (x.x ?? 0) + (m.x ?? 0), l: (x.l ?? 0) + (m.l ?? 0), p: (x.p ?? 0) + (m.p ?? 0), as: x.as || m.as } : m; }
  return { lines: refs.flatMap((r) => h.mk?.[r]?.lines ?? []), marks, extras: refs.flatMap((r) => h.extras?.[r] ?? []) };
}

/** `card`: draws the request inside the home page's approval card: what to decide in one column, the answer in its foot. */
export function OpForm({ d, type, draft, prefill, inbox, take, start, card, onDone, onBack, onSent, onAnswered, onOpen }: { card?: (body: ReactNode, foot: ReactNode) => ReactNode; d: Derived; type: OpType; draft?: OpDraft | null; /** items an alert sent, see prefillLines */ prefill?: string[]; /** a returns sheet from the WhatsApp inbox, see ReturnLines */ inbox?: InboxItem; /** a return of Amazon / noon orders: the lines chosen on their page ([]: none yet) */ take?: string[]; /** what the link that opened the form already chose (the states to move between, the kind of sending) */ start?: Partial<OpHdr>; onDone: (doc: string) => void; onBack: () => void; /** sent for approval */ onSent: () => void; /** a waiting request got its full answer */ onAnswered: (id: string) => void; onOpen: (no: string) => void }) {
  const qc = useQueryClient();
  // the inbox item is closed with what it became, once the return is confirmed or sent for approval
  const closeInbox = (r: string) => { if (inbox) void actInbox(inbox.id, 'done', r).finally(() => qc.invalidateQueries({ queryKey: INBOX_KEY })); };
  const act = useAct(); const nav = useNavigate(); const meta = OPS.find((o) => o.type === type)!; const I = ICON[type];
  const [hdr, setHdr] = useState<OpHdr>((draft?.hdr as OpHdr) ?? { ...defaults(type), ...start });
  const [lines, setLinesState] = useState<OpLine[]>(() => (draft?.lines as unknown as OpLine[]) ?? (prefill?.length ? prefillLines(d, type, prefill) : []));
  const set: SetLines = (f) => setLinesState(f);
  const [date, setDate] = useState(draft?.date ?? d.today); const [photo, setPhoto] = useState<File | null>(null); const [busy, setBusy] = useState(false);
  const [sheetFiles, setSheetFiles] = useState<File[]>([]);   // the returns sheets uploaded in this form (a customer return keeps them as originals)
  const [draftId, setDraftId] = useState(draft?.id); const draftKey = useRef(draft?.id);   // known at once, also while its first save is on the way
  const from = SOURCE[type]?.(hdr);
  const name = (s: string) => skuLabel(d.skuMap, s);
  const askedMk = draft?.hdr.review ? (draft.hdr as OpHdr).mk ?? {} : {};   // sent by the admin without a picture: not asked for again
  // a return with an order the customer kept whole can be neither sent nor confirmed (the same check is made when it is saved)
  const noWhole = (x: ReturnType<typeof buildOp>, h: OpHdr) => { const all = type === 'RTN' ? (h.refs ?? []).filter((ref) => keptWhole(returnOrder(h, ref, (y) => d.orderMap.get(y) ?? d.archivedOrders.get(y))?.lines ?? [], h.marks?.[ref], h.extras?.[ref])) : []; const bare = h.mk && !isAdminUser() ? noPhoto(h).filter((y) => !(askedMk[y] && !askedMk[y].photo)) : [];
    const why = [...(all.length ? [KEPT_WHOLE(all.map((y) => returnCode(h, y)))] : []), ...(bare.length ? [`لازم صورة للأوردر: ${[...new Set(bare.map((y) => returnCode(h, y)))].join('، ')} (الشيت لسه ما سجّلوش مرتجع)`] : [])]; return why.length ? { ...x, ok: false, err: [...why, ...x.err] } : x; };
  const r = noWhole(buildOp(type, { ...hdr, hasPhoto: !!photo }, lines, d.snap.balances, date, d.today, name), hdr);
  // an order the late sheet never said left goes out and comes back together: what is shown is what really changes
  const withExits = (h: OpHdr, moves: typeof r.moves) => { const cut = stockFrom(d.snap.archivedPickups); const posted = new Set((d.snap.mkposts ?? []).map((p) => p.id));
    return [...(h.refs ?? []).flatMap((ref) => { const x = h.mk?.[ref]?.out; return x && !posted.has(ref) && !(cut && x.date < cut) ? x.pieces.map((p) => ({ ...p, from: 'READY' as const, to: 'EXT_CH' as const, note: '' })) : []; }), ...moves]; };
  const eff = effects(withExits(hdr, r.moves), d.snap.balances).filter((x) => x.ch.length);
  const total = r.moves.reduce((a, m) => a + m.qty, 0) / (type === 'SWP' ? 2 : 1);
  // a ticket for each order of a customer return that came back with a problem, opened as soon as the return is counted (and
  // by the approver for the orders they choose). An order that already has an open ticket keeps that one. Tickets move no stock.
  const ordOfRef = (ref: string) => returnOrder(hdr, ref, (x) => d.orderMap.get(x) ?? d.archivedOrders.get(x));
  const openTickets = async (h: OpHdr, refs: string[], at: { by: string; when?: string; link?: string; note?: string }, any = false) => {
    const got: Record<string, string> = {}; const bad: string[] = [];
    if (!serverEdition) return { got, bad };
    // an Amazon / noon order whose lines came back apart gets one ticket, with what is wrong in all of them
    const seen = new Set<string>();
    for (const ref of refs) {
      if (h.tickets?.[ref] || seen.has(ref)) continue;
      const o = ordOfRef(ref); if (!o) continue;
      const mine = !!h.mk?.[ref]; const group = mine ? refs.filter((r) => h.mk?.[r] && returnCode(h, r) === returnCode(h, ref)) : [ref]; group.forEach((r) => seen.add(r));
      const all = group.length > 1 ? mergeLines(h, group) : { lines: o.lines, marks: h.marks?.[ref], extras: h.extras?.[ref] };
      const code = returnCode(h, ref); const t = returnTicket(mine ? { ...o, lines: all.lines, ref: code, waybill: undefined } : o, all.marks, all.extras, name, at); if (!t.problem && !any) continue;
      try {
        const res = await opsApi<{ ticket: Ticket }>('POST', '/api/tickets', { action: 'create', force: false, t: { type: t.type, section: mine ? 'market' : 'return', refs: code, title: t.title, follow: 'warehouse', text: t.text, files: [] } });
        for (const r of group) got[r] = res.ticket.no;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'duplicate') for (const r of group) got[r] = String((e.data.dup as Ticket | undefined)?.no ?? '');
        else bad.push(`${code}: ${(e as Error).message}`);
      }
    }
    for (const k of Object.keys(got)) if (!got[k]) delete got[k];
    return { got, bad };
  };
  const returnLink = (id: string) => `${location.origin}/operations?op=RTN&draft=${encodeURIComponent(id)}`;
  const confirm = async () => {
    setBusy(true);
    if (type === 'RTN') {   // the approver counts and confirms at once: the problem orders get their tickets first
      const { got, bad } = await openTickets(hdr, hdr.refs ?? [], { by: actor(), when: new Date().toISOString() });
      if (Object.keys(got).length) { hdr.tickets = { ...(hdr.tickets ?? {}), ...got }; setHdr({ ...hdr }); }
      if (bad.length) alert(`مقدرتش أفتح تذكرة لـ:\n${bad.join('\n')}`);
    }
    const res = await act(() => repo.postOp({ type, date, hdr, lines, photo, sheets: type === 'RTN' ? sheetFiles : undefined }), (x) => `اتأكدت ${x.doc} (${fmt(x.pieces)} قطعة)`);
    if (res) auto.finish();
    if (res && draftKey.current) await repo.deleteDraft(draftKey.current);
    if (res && type === 'RTN') closeInbox(`${res.doc} · ${fmt((hdr.refs ?? []).length)} أوردر مرتجع`);
    setBusy(false); if (res) onDone(res.doc);
  };
  // a customer return: the warehouse sorts it and sends it; stock moves only once someone who approves returns confirms it
  const isRtn = type === 'RTN'; const approver = approvesReturns();
  const review = isRtn && draftId ? ((d.snap.drafts ?? []).find((x) => x.id === draftId)?.hdr.review as ReturnReview | undefined) : undefined;
  const [rnote, setRnote] = useState(''); const [editing, setEditing] = useState(false);
  // a size swap (on the server) is a request of one side approved by the other: the warehouse approves the manager's, the
  // manager the warehouse's. Whoever opens the other side's pending request answers it; the sender can edit and send again.
  const isSwp = type === 'SWP' && swapNeedsApproval(); const mySide = swapSide(); const swapOther = mySide === 'mgr' ? 'المخزن' : 'المدير'; const toOther = mySide === 'mgr' ? 'للمخزن' : 'للمدير';
  const swapReview = isSwp && draftId ? ((d.snap.drafts ?? []).find((x) => x.id === draftId)?.hdr.review as ReturnReview | undefined) : undefined;
  const swapApprover = !!swapReview && swapReview.state === 'pending' && !!swapReview.side && swapReview.side !== mySide;
  const sendSwap = async () => {
    setBusy(true);
    const id = await act(() => repo.submitSwap({ id: draftKey.current, date, hdr, lines, note: rnote, side: mySide }), `اتبعت طلب التبديل؛ ${swapOther} هيوافق عليه`);
    setBusy(false); if (id) { auto.finish(); setRnote(''); onSent(); }
  };
  const answerSwap = async (ok: boolean) => {
    if (!ok && !rnote.trim()) { alert('اكتب سبب الرجوع عشان صاحب الطلب يعرف يعدّل إيه.'); return; }
    setBusy(true);
    const res = await act(() => repo.reviewSwap({ id: draftId!, ok, note: rnote, side: mySide }), (x) => (ok ? `اتوافق واتأكد ${x?.doc ?? ''} (${fmt(x?.pieces ?? 0)} قطعة)` : 'رجع لصاحب الطلب يعدّله'));
    setBusy(false);
    if (res !== undefined) onAnswered(draftId!);
  };
  const send = async () => {
    setBusy(true); const two = splitReturn(hdr).length > 1;
    // counted: every order that came back with a problem gets its ticket now, with the details, before the approver even looks
    const key = draftKey.current ?? newDraftId();
    const { got, bad } = await openTickets(hdr, hdr.refs ?? [], { by: actor(), when: new Date().toISOString(), link: returnLink(key), note: rnote });
    const h: OpHdr = Object.keys(got).length ? { ...hdr, tickets: { ...(hdr.tickets ?? {}), ...got } } : hdr;
    if (bad.length) alert(`مقدرتش أفتح تذكرة لـ:\n${bad.join('\n')}`);
    const id = await act(() => repo.submitReturn({ id: key, date, hdr: h, lines, sheets: sheetFiles, note: rnote }), Object.keys(got).length ? `اتبعت المرتجع لمدير المخزن يوافق عليه، واتفتح ${fmt(Object.keys(got).length)} تذكرة للأوردرات اللي فيها مشكلة` : two ? 'اتبعت لمدير المخزن يوافق: مرتجع لفيندور ومرتجع لأمازون ونون' : 'اتبعت المرتجع لمدير المخزن يوافق عليه');
    if (id) closeInbox(`مرتجع ${fmt((hdr.refs ?? []).length)} أوردر اتبعت للموافقة`);
    setBusy(false); if (id) { auto.finish(); setRnote(''); onSent(); }
  };
  // the approver's answer on some orders only: the rest of the return keeps waiting (one order with a problem doesn't hold up the others)
  // (the card starts with all of them chosen: one answer for the return, or take off the ones to leave waiting)
  const [picked, setPicked] = useState<Set<string>>(() => new Set(card ? ((draft?.hdr as OpHdr | undefined)?.refs ?? []) : []));
  const partial = isRtn && approver && review?.state === 'pending' && !!draftId;
  const partOf = (keep: string[]) => {
    const only = <T,>(m: Record<string, T> | undefined) => Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => keep.includes(k)));
    const marks = only(hdr.marks) as ReturnMarks; const extras = only(hdr.extras) as ReturnExtras;
    const orders = keep.map(ordOfRef).filter((o): o is NonNullable<typeof o> => !!o);
    return { hdr: { ...hdr, refs: keep, ...(hdr.mk ? { mk: only(hdr.mk) } : {}), marks, extras, tickets: only(hdr.tickets) } as OpHdr, lines: returnLines(orders, marks, extras) };
  };
  const pickRefs = (hdr.refs ?? []).filter((r) => picked.has(r)); const mine = partOf(pickRefs);
  const rPick = noWhole(buildOp('RTN', { ...mine.hdr, counted: true, hasPhoto: false }, mine.lines, d.snap.balances, d.today, d.today, name), mine.hdr);
  const pickPieces = rPick.moves.reduce((a, m) => a + m.qty, 0);
  const answerPart = async (ok: boolean) => {
    if (!ok && !rnote.trim()) { alert('اكتب سبب الرجوع في خانة الملاحظة عشان المخزن يعرف يعدّل إيه في الأوردرات دي.'); return; }
    setBusy(true);
    // the approver's own corrections are saved first, then the answer on the chosen orders
    const saved = await act(() => repo.saveDraft({ id: draftId, type, date, hdr: { ...hdr, review } as Record<string, unknown>, lines: lines as unknown as Record<string, unknown>[] }), 'اتحفظ');
    const n = pickRefs.length; const all = n === (hdr.refs ?? []).length;
    const res = saved ? await act(() => repo.reviewReturnPart({ id: draftId!, refs: pickRefs, ok, note: rnote }), (x) => (ok ? `اتوافق على ${fmt(n)} أوردر واتأكد ${x?.doc ?? ''} (${fmt(x?.pieces ?? 0)} قطعة)` : `${fmt(n)} أوردر رجعوا للمخزن يعدّلهم`)) : undefined;
    setBusy(false); if (res === undefined) return;
    if (all) { onAnswered(draftId!); return; }
    // the form shows what is still waiting
    const rest = partOf((hdr.refs ?? []).filter((r) => !picked.has(r)));
    setHdr(rest.hdr); set(() => rest.lines); setPicked(new Set()); setRnote('');
  };
  // tickets: one for each chosen order (a ticket holds 20 orders at most), followed on the tickets page; an order that has an open ticket already gets that one
  const ticketPart = async () => {
    setBusy(true);
    const { got, bad } = await openTickets(hdr, pickRefs, { by: review?.by ?? actor(), when: review?.notes.find((n) => n.kind === 'send')?.at, link: draftId ? returnLink(draftId) : undefined, note: rnote }, true);
    const tickets = { ...(hdr.tickets ?? {}), ...Object.fromEntries(Object.entries(got).filter(([, v]) => v)) };
    const nh = { ...hdr, tickets }; setHdr(nh);
    await act(() => repo.saveDraft({ id: draftId, type, date, hdr: { ...nh, review } as Record<string, unknown>, lines: lines as unknown as Record<string, unknown>[] }), `اتفتح ${fmt(Object.keys(got).length)} تذكرة، والأوردرات دي فاضلة مستنية في المرتجع`);
    if (bad.length) alert(`مقدرتش أفتح تذكرة لـ:\n${bad.join('\n')}`);
    setBusy(false); setPicked(new Set());
  };
  const addNote = async () => { if (await act(() => repo.noteReturn(draftId!, rnote), 'اتكتبت الملاحظة') !== undefined) setRnote(''); };
  const saveDraft = async () => { const id = await act(() => repo.saveDraft({ id: draftKey.current, type, date, hdr: (review ? { ...hdr, review } : hdr) as Record<string, unknown>, lines: lines as unknown as Record<string, unknown>[] }), 'اتحفظت المسودة'); if (id) { draftKey.current = id; setDraftId(id); auto.saved(); } };
  // left before it is confirmed: kept as a draft by itself. Not a request already waiting for an answer (its changes are sent, never slipped in)
  const auto = useAutoDraft({ on: !card && review?.state !== 'pending' && !swapReview, busy, now: { type, date, hdr: review ? ({ ...hdr, review } as OpHdr) : hdr, lines }, id: draftKey, onSaved: setDraftId, opened: !draft && !!(take?.length || inbox) });
  const mineEmpty = !draft && !draftId && !draftSize(type, hdr as Record<string, unknown>, lines);
  const waiting = mineEmpty && !card && !take?.length && !inbox ? [...(d.snap.drafts ?? [])].reverse().filter((x) => x.type === type && !x.hdr.review) : [];
  if (card) {
    const sent = isSwp && swapReview?.state === 'pending' && !swapApprover && !editing;   // the user's own request: what was sent, until they ask to change it
    const shown = partial ? rPick : r; const list = partial ? effects(withExits(mine.hdr, rPick.moves), d.snap.balances).filter((x) => x.ch.length) : eff; const said = isRtn ? review : swapReview;
    const body = <>
      <RequestNotes notes={said?.notes} />
      {shown.err.map((e) => <Alert key={e} tone="crit">{e}</Alert>)}
      {shown.warn.map((w) => <Alert key={w} tone="warn">{w}</Alert>)}
      {isRtn ? <ReturnLines d={d} hdr={hdr} setHdr={setHdr} lines={lines} set={set} onSheet={(f) => setSheetFiles((x) => [...x, f])} pick={partial ? { on: picked, set: setPicked } : undefined} brief={partial} draftId={draftId} />
        : swapApprover || sent ? <SwapSteps d={d} lines={lines} eff={eff} /> : <SwapLines d={d} lines={lines} set={set} />}
      {!swapApprover && !sent && list.length > 0 && <details className="group rounded-xl border border-line bg-surface">
        <summary className="flex cursor-pointer items-center gap-2 p-3 text-sm marker:content-none"><ChevronDown className="size-4 text-muted transition group-open:rotate-180" /><b>الأثر على المخزون</b><span className="text-muted">{fmt(list.length)} صنف</span></summary>
        <div className="grid gap-2 border-t border-line p-3 sm:grid-cols-2"><EffectList eff={list} name={name} /></div>
      </details>}
    </>;
    const foot = swapApprover
      ? <AnswerBar ok={`موافقة (${fmt(total)} قطعة)`} okDisabled={!r.ok} back={swapReview!.side === 'mgr' ? 'رجّعه للمدير' : 'رجّعه للمخزن'} busy={busy} note={rnote} setNote={setRnote} onAnswer={(ok) => void answerSwap(ok)} />
      : partial
        ? <AnswerBar key={(hdr.refs ?? []).join()} ok={pickRefs.length ? `موافقة على ${fmt(pickRefs.length)} أوردر (${fmt(pickPieces)} قطعة)` : 'اختار أوردر الأول'} okDisabled={!pickRefs.length || !rPick.ok} backDisabled={!pickRefs.length} back="رجّعه للمخزن" busy={busy} note={rnote} setNote={setRnote} onAnswer={(ok) => void answerPart(ok)} onNote={() => void addNote()}
          extra={serverEdition && pickRefs.length > 0 && <Button size="sm" variant="ghost" title="تذكرة لكل أوردر مختار، والمرتجع بيفضل مستني" disabled={busy} onClick={() => void ticketPart()}>افتح تذكرة للمختارين</Button>} />
        : sent ? <div className="flex flex-wrap items-center justify-between gap-2"><Pill tone="warn">مستني موافقة {swapOther}</Pill><Button onClick={() => setEditing(true)}><Pencil className="size-4" /> عدّل الطلب</Button></div>
        : <div className="grid gap-3">
          {r.checks.some((c) => !c.ok) && <p className="text-sm text-crit">ناقص: {r.checks.filter((c) => !c.ok).map((c) => c.t).join('، ')}</p>}
          <NoteBox value={rnote} onChange={setRnote} placeholder="ملاحظة (اختياري)" className="w-full" />
          <div className="flex gap-2">
            <Button variant="primary" className="h-11 flex-1" disabled={!r.ok || busy} onClick={() => void (isRtn ? send() : sendSwap())}>{said?.state === 'rejected' ? 'ابعته تاني للموافقة' : 'ابعت التعديل للموافقة'}</Button>
            <Button className="h-11" onClick={saveDraft} disabled={busy}><Save className="size-4" /> حفظ</Button>
          </div>
        </div>;
    return card(body, foot);
  }
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" onClick={onBack}><ArrowLeft className="size-4 rotate-180" /> كل العمليات</Button>
        <span className={cn('grid size-9 place-items-center rounded-xl', GROUP_TONE[meta.grp])}><I className="size-4.5" /></span>
        <div><b className="text-lg">{meta.ar}</b><p className="text-xs text-muted">{meta.desc}</p></div>
        {draftId && <Pill tone="warn">مسودة</Pill>}
        {type === 'CNT' && <Button variant="ghost" className="ms-auto print:hidden" onClick={() => nav('/operations?tab=counts')}><FileText className="size-4" /> تقرير الجرد</Button>}
      </div>
      {waiting.length > 0 && <Alert tone="info"><span className="flex flex-wrap items-center gap-x-3 gap-y-2"><span className="min-w-40 flex-1">فيه مسودة ما خلصتش: {draftLine(waiting[0])}{waiting.length > 1 ? `، و${fmt(waiting.length - 1)} كمان في العمليات` : ''}</span>
        <Button size="sm" variant="primary" onClick={() => nav(`/operations?op=${type}&draft=${encodeURIComponent(waiting[0].id)}`)}>كمّلها</Button>
        <Button size="sm" variant="ghost" onClick={() => void act(() => repo.deleteDraft(waiting[0].id), 'تمت أرشفة المسودة؛ يمكن استرجاعها من السجل')}>امسحها</Button></span></Alert>}
      {type === 'RTN' && hdr.editOf && <Alert tone="info">بتعدّل المرتجع {hdr.editOf}: اتفتح للتعديل (القطع رجعت زي ما كانت). عدّل اللي محتاجه وأكّد، وبيتسجل مرتجع جديد بداله.</Alert>}
      {!draft && prefill?.length ? <Alert tone="info">{type === 'CNT' ? `جاي من التنبيه: ${fmt(prefill.length)} صنف محتاج جرد، ظاهرين تحت في «أصناف التنبيه». اعدّهم واكشف الفروق قبل التأكيد.` : `جاي من التنبيه: اتملى ${fmt(lines.length)} صنف بكل قطعهم${type === 'LOS' ? '، والكل متعلّم «لقيناه». غيّر اللي اتشطب' : ''}. راجع الكميات قبل التأكيد.`}</Alert> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid content-start gap-4">
          <Card title="البيانات"><div className="grid gap-3 sm:grid-cols-3">
            <Field label="التاريخ"><DateField value={date} max={d.today} onChange={setDate} /></Field>
            {type === 'RCV' && <>
              <Field label="رقم الإذن / الورقة"><input value={hdr.ref ?? ''} onChange={(e) => setHdr({ ...hdr, ref: e.target.value })} /></Field>
              <Field label="إجمالي القطع المكتوب في الورقة"><input type="number" min={0} value={hdr.declared ?? ''} onChange={(e) => setHdr({ ...hdr, declared: e.target.value === '' ? null : +e.target.value })} /></Field></>}
            {(type === 'SHP' || type === 'SRT') && <>
              <Field label="اسم المحل (إجباري)"><input list="shops" value={hdr.shop ?? ''} onChange={(e) => setHdr({ ...hdr, shop: e.target.value })} /><datalist id="shops">{(d.snap.shops ?? []).map((s) => <option key={s} value={s} />)}</datalist></Field>
              <Field label="ملاحظة"><input value={hdr.note ?? ''} onChange={(e) => setHdr({ ...hdr, note: e.target.value })} /></Field></>}
            {type === 'CLN' && <>
              <div className="grid gap-1.5 sm:col-span-3"><b className="text-sm">القطع فين دلوقتي؟</b><StateTiles d={d} label="من حالة" value={hdr.from} locs={LOCS} onChange={(v) => { if (v === hdr.from) return; setHdr({ ...hdr, from: v, to: v === hdr.to ? (v === 'READY' ? 'DIRTY' : 'READY') : hdr.to }); set(() => []); }} /></div>
              <div className="grid gap-1.5 sm:col-span-3"><b className="text-sm">هتروح فين؟</b><StateTiles d={d} label="إلى حالة" value={hdr.to} locs={LOCS.filter((l) => l !== hdr.from)} onChange={(to) => setHdr({ ...hdr, to })} /></div>
              <Field label="السبب" className="sm:col-span-3"><input value={hdr.reason ?? ''} onChange={(e) => setHdr({ ...hdr, reason: e.target.value })} placeholder="بقعة، خيط، غسيل..." /></Field></>}
            {type === 'FSD' && <div className="sm:col-span-2"><Field label="نوع الإرسال"><Seg value={hdr.kind ?? 'wash'} onChange={(kind) => { setHdr({ ...hdr, kind }); set(() => []); }} options={[['wash', `هالك نظافة: غسيل وهيرجع (${fmt(locTotal(d.snap.balances, 'DIRTY'))})`], ['scrap', `هالك نهائي: تسليم (${fmt(locTotal(d.snap.balances, 'SCRAP'))})`]]} /></Field></div>}
          </div>
            {type === 'RCV' && <div className="mt-3"><PhotoInput file={photo} onChange={setPhoto} label="صورة الورقة الموقّعة من الطرفين" /></div>}
          </Card>
          {type === 'LOS' && <Card title="الأوردرات اللي فيها قطع مفقودة" hint="اضغط على القطعة الناقصة تختارها">
            <LostOrders d={d} picked={Object.fromEntries(lines.map((l) => [l.sku, l.q]))}
              onToggle={(s, add) => set((l) => add ? addLine(l, s, 1, { res: 'FOUND' }, from ? qty(d.snap.balances, s, from) : undefined) : l.flatMap((x) => (x.sku !== s ? [x] : x.q > 1 ? [{ ...x, q: x.q - 1 }] : [])))} />
          </Card>}
          <Card title={type === 'RTN' ? 'المرتجعات بالبوليصة أو رقم الأوردر' : type === 'CNT' ? 'ورقة الجرد' : type === 'SWP' ? 'التبديلات' : 'الأصناف'}>
            {type === 'RTN' ? <ReturnLines d={d} hdr={hdr} setHdr={setHdr} lines={lines} set={set} onSheet={(f) => setSheetFiles((x) => [...x, f])} pick={partial ? { on: picked, set: setPicked } : undefined} inbox={inbox} take={take} draftId={draftId} />
              : type === 'CNT' ? <CountSheet d={d} hdr={hdr} setHdr={setHdr} focus={prefill} />
              : type === 'SWP' ? (swapApprover ? <SwapView d={d} lines={lines} /> : <SwapLines d={d} lines={lines} set={set} />)
              : from && from !== 'READY' ? <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
                <section className="grid grid-cols-[minmax(0,1fr)] gap-2"><h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold"><i className={cn('size-2.5 rounded-full', LOC_COLOR[from])} />الموجود دلوقتي في «{LOC_AR[from]}»: <span><span className="num">{fmt(locTotal(d.snap.balances, from))}</span> قطعة</span></h3>
                  <StatePieces d={d} loc={from} picked={new Map(lines.map((l) => [l.sku, l.q + (l.rej ?? 0)]))} onAdd={(items) => set((ls) => items.reduce((a, x) => addLine(a, x.sku, x.q, type === 'LOS' ? { res: 'FOUND' } : type === 'FRC' ? { rej: 0 } : {}, qty(d.snap.balances, x.sku, from)), ls))} />
                  <details className="group"><summary className="cursor-pointer text-sm font-medium text-accent">أو اختار صنف واكتب عدده</summary><div className="pt-2"><VariantPicker d={d} from={from} onAdd={(s, q) => set((l) => addLine(l, s, q, type === 'LOS' ? { res: 'FOUND' } : type === 'FRC' ? { rej: 0 } : {}, qty(d.snap.balances, s, from)))} /></div></details>
                </section>
                {lines.length > 0 && <section className="grid grid-cols-[minmax(0,1fr)] gap-2"><h3 className="text-sm font-semibold">اللي في العملية دي ({fmt(lines.reduce((a, l) => a + l.q + (l.rej ?? 0), 0))} قطعة)</h3><SimpleLines d={d} type={type} lines={lines} set={set} from={from} /></section>}
              </div>
              : <div className="grid gap-3"><VariantPicker d={d} from={from} onAdd={(s, q) => set((l) => addLine(l, s, q, type === 'LOS' ? { res: 'FOUND' } : type === 'FRC' ? { rej: 0 } : type === 'SRT' ? { to: 'READY' } : {}, from && !MAY_GO_NEGATIVE.has(type) ? qty(d.snap.balances, s, from) : undefined))} /><SimpleLines d={d} type={type} lines={lines} set={set} from={from} /></div>}
          </Card>
        </div>
        <div className="grid h-fit gap-4 lg:sticky lg:top-4">
          <Card title="الأثر على المخزون" hint="اللي هيتغيّر بعد التأكيد">
            {!eff.length ? <p className="text-sm text-muted">مفيش تغيير لسه.</p> : (
              <div className="grid max-h-64 gap-2 overflow-auto text-sm"><EffectList eff={eff} name={name} /></div>)}
            {type === 'SHP' || type === 'SRT' || type === 'RCV' || type === 'RTN' ? <p className="mt-2 text-xs text-muted">إجمالي {fmt(total)} قطعة</p> : null}
          </Card>
          <Card title="قبل التأكيد">
            <div className="grid gap-1.5 text-sm">{r.checks.map((c) => <div key={c.t} className="flex items-start gap-2"><span className={c.ok ? 'text-good' : 'text-crit'}>{c.ok ? '✓' : '●'}</span><span>{c.t}</span></div>)}</div>
            {r.err.map((e) => <Alert key={e} tone="crit" className="mt-2">{e}</Alert>)}
            {r.warn.map((w) => <Alert key={w} tone="warn" className="mt-2">{w}</Alert>)}
            {isSwp ? <div className="mt-4 grid gap-2">
              {swapReview && <div className="flex flex-wrap items-center gap-2">{swapReview.state === 'pending' ? <Pill tone="warn">مستني موافقة {swapReview.side === 'mgr' ? 'المخزن' : 'المدير'}</Pill> : <Pill tone="crit">رجع للتعديل</Pill>}<span className="text-xs text-muted">طلبه {swapReview.by}</span></div>}
              {swapReview && swapReview.notes.some((n) => n.text) && <ul className="grid max-h-40 gap-1 overflow-auto text-xs">{swapReview.notes.filter((n) => n.text).map((n, i) => <li key={i}><b>{n.by}</b>{n.kind === 'reject' ? ' (رجّعه)' : ''}: {n.text}</li>)}</ul>}
              <NoteBox value={rnote} onChange={setRnote} placeholder={swapApprover ? 'ملاحظة (لازم لو هترجّعه)' : `ملاحظة ${toOther} (اختياري)`} className="w-full" />
              {swapApprover ? <>
                <Button variant="primary" className="w-full" disabled={!r.ok || busy} onClick={() => void answerSwap(true)}>وافق وسجّل التبديل ({fmt(total)} قطعة)</Button>
                <Button className="w-full" disabled={busy} onClick={() => void answerSwap(false)}>رجّعه {swapReview!.side === 'mgr' ? 'للمدير' : 'للمخزن'} يعدّل</Button>
              </> : <Button variant="primary" className="w-full" disabled={!r.ok || busy} onClick={() => void sendSwap()}>{swapReview?.state === 'pending' ? 'ابعت التعديل للموافقة' : swapReview ? 'ابعته تاني للموافقة' : `ابعت ${toOther} يوافق`} ({fmt(total)} قطعة)</Button>}
              {!swapApprover && <Button className="w-full" onClick={saveDraft} disabled={busy}><Save className="size-4" /> حفظ كمسودة</Button>}
              <p className="text-xs text-muted">{swapApprover ? 'لما توافق، القطع بتتبدّل في المخزون على طول، بالظبط زي الطلب.' : `التبديل مش بيحرّك المخزون غير لما ${swapOther} يوافق عليه.`}</p>
            </div> : <>
            {isRtn && <ReturnReviewBox review={review} approver={approver} note={rnote} setNote={setRnote} onNote={draftId && review ? addNote : undefined} />}
            {!isRtn || (approver && !review) ? <Button variant="primary" className="mt-4 w-full" disabled={!r.ok || busy} onClick={confirm}>تأكيد وتسجيل {fmt(total)} قطعة</Button>
              : approver ? <div className="mt-4 grid gap-2">
                {partial && <div className="grid gap-2 rounded-xl border border-line bg-lav p-3">
                  <p className="text-sm font-semibold">{pickRefs.length ? <>اخترت <b className="num">{fmt(pickRefs.length)}</b> أوردر · <b className="num">{fmt(pickPieces)}</b> قطعة</> : 'علّم أوردرات من القايمة (أو «اختار: كله سليم») عشان توافق عليهم لوحدهم'}</p>
                  {pickRefs.length > 0 && <>
                    {rPick.err.map((e) => <Alert key={e} tone="crit">{e}</Alert>)}
                    <Button variant="primary" className="w-full" disabled={!rPick.ok || busy} onClick={() => void answerPart(true)}>وافق على المختارين ({fmt(pickPieces)} قطعة)</Button>
                    <Button className="w-full" disabled={busy} onClick={() => void answerPart(false)}>رجّع المختارين للمخزن يعدّل</Button>
                    {serverEdition && <Button className="w-full" disabled={busy} onClick={() => void ticketPart()}>افتح تذكرة للمختارين</Button>}
                    <p className="text-xs text-muted">الباقي بيفضل مستني موافقة. اللي يرجع للمخزن بيبقى مرتجع لوحده بالملاحظة. الأوردر اللي عليه تذكرة تقدر توافق عليه وقطعه تدخل المخزن، والتذكرة بتفضل مفتوحة لحد ما تقفلها.</p>
                  </>}
                </div>}
                {review?.state === 'rejected' && <p className="text-sm text-muted">رجع للمخزن يعدّله؛ لما يبعته تاني هتقدر توافق عليه.</p>}
              </div>
              : <Button variant="primary" className="mt-4 w-full" disabled={!r.ok || busy} onClick={send}>{review ? 'ابعته تاني للموافقة' : 'ابعت لمدير المخزن يوافق'} ({fmt(total)} قطعة)</Button>}
            {isRtn && returnKind(hdr) === 'both' && <p className="mt-2 text-xs text-muted">هيتسجلوا مستندين: واحد لأوردرات فيندور وواحد لأمازون ونون.</p>}
            {!(isRtn && approver && review) && <Button className="mt-2 w-full" onClick={saveDraft} disabled={busy}><Save className="size-4" /> حفظ كمسودة</Button>}
            </>}
          </Card>
        </div>
      </div>
      <OpHistory d={d} type={isRtn ? ['RTN', 'MKR'] : type} label={meta.ar} onOpen={onOpen} />
    </div>
  );
}

/* ------------------------------------------------------------------ doc details, delivery note */
/** A confirmed customer return can be opened again to correct it (a wrong mark, an exchange, an extra piece): it is undone and comes back as a draft. */
function ReturnActions({ d, doc, onEdit }: { d: Derived; doc: Doc; onEdit: (draftId: string) => void }) {
  const act = useAct(); const [ask, setAsk] = useState(false); const [busy, setBusy] = useState(false);
  if (doc.status !== 'done' || !approvesReturns()) return null;   // undoing a confirmed return moves stock: the approver's
  return (
    <div className="grid gap-3 rounded-xl border border-line bg-lav p-3">
      {!ask
        ? <div><Button onClick={() => setAsk(true)}><Pencil className="size-4" /> تعديل المرتجع</Button></div>
        : <div className="grid gap-2"><p className="text-sm">هيتفتح {doc.no} للتعديل: القطع اللي دخلت المخزون بترجع زي ما كانت، والأوردرات تبقى متاحة تاني، وتفتح لك الفورم بنفس البيانات تعدّلها وتأكّدها. المستند ده هيتعلّم «معكوس» وبيفضل في السجل.</p>
          <div className="flex gap-2"><Button variant="primary" disabled={busy} onClick={async () => { setBusy(true); const r = await act(() => repo.reopenReturn(doc.no), 'اتفتح المرتجع للتعديل'); setBusy(false); if (r) onEdit(r.draft); }}>أيوه، افتحه للتعديل</Button><Button onClick={() => setAsk(false)}>لأ</Button></div></div>}
    </div>
  );
}

/** A receipt recorded by mistake is undone: its pieces go back out on its own day and it stays in the ledger as «معكوس». */
function ReceiveActions({ d, doc }: { d: Derived; doc: Doc }) {
  const act = useAct(); const [ask, setAsk] = useState(false); const [busy, setBusy] = useState(false);
  if (doc.status !== 'done' || (d.snap.deliveries ?? []).some((x) => x.recv?.doc === doc.no && x.fixes?.length)) return null;   // corrected with the factory's agreement: another objection, not a reversal
  return (
    <div className="grid gap-3 rounded-xl border border-line bg-lav p-3">
      {!ask
        ? <div><Button onClick={() => setAsk(true)}><Undo2 className="size-4" /> عكس الاستلام</Button></div>
        : <div className="grid gap-2"><p className="text-sm">هيتعكس {doc.no}: القطع اللي دخلت بيه هتخرج من الجاهز بنفس تاريخه، فرصيد اليوم ده يرجع زي ما كان. المستند هيتعلّم «معكوس» وبيفضل في السجل، ومينفعش يرجع تاني.</p>
          <div className="flex gap-2"><Button variant="primary" disabled={busy} onClick={async () => { setBusy(true); const r = await act(() => repo.reverseReceive(doc.no), 'اتعكس الاستلام'); setBusy(false); if (r) setAsk(false); }}>أيوه، اعكسه</Button><Button onClick={() => setAsk(false)}>لأ</Button></div></div>}
    </div>
  );
}

function Docs({ d, onOpen }: { d: Derived; onOpen: (no: string) => void }) {
  const [t, setT] = useState('all'); const [q, setQ] = useState('');
  const types = [...new Set(d.snap.docs.map((x) => x.type))];
  const movesOf = useMemo(() => { const m = new Map<string, Move[]>(); for (const x of d.snap.moves) (m.get(x.doc) ?? m.set(x.doc, []).get(x.doc)!).push(x); return m; }, [d.snap.moves]);
  const docs = [...d.snap.docs].reverse().filter((x) => (t === 'all' || x.type === t) && (!q || `${x.no} ${x.by} ${x.hdr.shop ?? ''} ${x.hdr.ref ?? ''} ${(x.hdr.refs as string[] | undefined)?.join(' ') ?? ''} ${q ? refsText(refsOf(d.snap, x.no)) : ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative"><Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="رقم، محل، أوردر، بوليصة، شخص" className="ps-8" /></div>
        <Chip pressed={t === 'all'} onClick={() => setT('all')}>الكل</Chip>{types.map((x) => <Chip key={x} pressed={t === x} onClick={() => setT(x)}>{TYPE_AR[x] ?? x}</Chip>)}
      </div>
      {!docs.length ? <Card><Empty>مفيش عمليات مطابقة.</Empty></Card> : (
        <TableWrap><table className="text-sm"><thead><tr><th className={th}>الرقم</th><th className={th}>النوع</th><th className={th}>الأوردر / البوليصة</th><th className={th}>التاريخ</th><th className={th}>بواسطة</th><th className={th}>القطع</th><th className={th}>الحالة</th></tr></thead>
          <tbody>{docs.map((x) => { const I = ICON[x.type] ?? FileText; return (
            <tr key={x.no} className="cursor-pointer hover:bg-lav" onClick={() => onOpen(x.no)}>
              <td className={td + ' font-mono font-semibold'}>{x.no}</td><td className={td}><span className="inline-flex items-center gap-1.5"><I className="size-4 text-muted" />{TYPE_AR[x.type] ?? x.type}</span></td>
              <td className={td}><RefsCell refs={refsOf(d.snap, x.no)} /></td><td className={td}>{dmy(x.date)}</td><td className={td}>{x.by}</td><td className={td + ' font-mono'}>{fmt(docPieces(x, movesOf.get(x.no) ?? []))}</td>
              <td className={td}>{x.type === 'SHP' ? <Pill tone={SUPPLY_TONE[supplyState(x)]}>{SUPPLY_AR[supplyState(x)]}</Pill> : x.status !== 'done' ? <Pill>معكوس</Pill> : <Pill tone="good">مؤكد</Pill>}</td></tr>); })}</tbody></table></TableWrap>)}
    </div>
  );
}

function Shops({ d, onOpen }: { d: Derived; onOpen: (no: string) => void }) {
  const [shop, setShop] = useState('all'); const [st, setSt] = useState<'all' | 'pending' | 'done' | 'ret'>('all');
  const all = d.snap.docs.filter((x) => x.type === 'SHP' && x.status === 'done');
  const rets = d.snap.docs.filter((x) => x.type === 'SRT' && x.status === 'done');
  const lost = d.snap.docs.filter((x) => x.type === 'SHP' && supplyState(x) === 'none');   // answered «ما وصلش»: in the list, not in the numbers
  const rows = [...all, ...lost, ...rets].sort((a, b) => (b.date + b.no).localeCompare(a.date + a.no)).filter((x) => (shop === 'all' || x.hdr.shop === shop) && (st === 'all' || (x.type === 'SHP' && (st === 'done' ? !!x.hdr.delivered : st === 'pending' && supplyState(x) === 'wait')) || (x.type === 'SRT' && st === 'ret')));
  const shops = [...new Set([...all, ...rets].map((x) => String(x.hdr.shop)))];
  const pcs = (x: Doc) => (supplyState(x) === 'none' ? x.lines : suppliedLines(x)).reduce((a, l) => a + l.qty, 0);   // none arrived: what was sent
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <Card><p className="text-xs text-muted">توريدات</p><b className="num text-2xl">{fmt(all.length)}</b></Card>
        <Card><p className="text-xs text-muted">قطع اتوردت</p><b className="num text-2xl">{fmt(all.reduce((a, x) => a + pcs(x), 0))}</b></Card>
        <Card><p className="text-xs text-muted">رجع من المحل</p><b className="num text-2xl">{fmt(rets.reduce((a, x) => a + pcs(x), 0))}</b></Card>
        <Card><p className="text-xs text-muted">مستني تأكيد التسليم</p><b className="num text-2xl text-warn">{fmt(all.filter((x) => !x.hdr.delivered).length)}</b></Card>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={shop} onChange={(e) => setShop(e.target.value)} className="w-auto"><option value="all">كل المحلات</option>{shops.map((s) => <option key={s}>{s}</option>)}</select>
        <Seg value={st} onChange={setSt} options={[['all', 'الكل'], ['pending', 'مستني التسليم'], ['done', 'اتسلم'], ['ret', 'مرتجع']]} />
      </div>
      {!rows.length ? <Card><Empty>مفيش توريدات للمحل لسه. ابدأ من «توريد للمحل».</Empty></Card> : (
        <TableWrap><table className="text-sm"><thead><tr><th className={th}>الإذن</th><th className={th}>المحل</th><th className={th}>التاريخ</th><th className={th}>القطع</th><th className={th}>الحالة</th><th className={th} /></tr></thead>
          <tbody>{rows.map((x) => (
            <tr key={x.no} className="cursor-pointer hover:bg-lav" onClick={() => onOpen(x.no)}><td className={td + ' font-mono font-semibold'}>{x.no}</td><td className={td}>{String(x.hdr.shop)}</td><td className={td}>{dmy(x.date)}</td><td className={td + ' font-mono'}>{fmt(pcs(x))}</td>
              <td className={td}>{x.type === 'SRT' ? <Pill tone="info">مرتجع من المحل</Pill> : <Pill tone={SUPPLY_TONE[supplyState(x)]}>{SUPPLY_AR[supplyState(x)]}</Pill>}</td>
              <td className={td}><div className="flex gap-1"><Button size="sm" variant="ghost" aria-label="طباعة الإذن" onClick={(e) => { e.stopPropagation(); printDeliveryNote(x, d.skuMap, d.modelMap); }}><Printer className="size-4" /></Button><Button size="sm" onClick={(e) => { e.stopPropagation(); onOpen(x.no); }}>{x.type === 'SHP' && supplyState(x) === 'wait' && confirmsShopSupply(x.by, actor()) ? 'راجع واستلم' : 'تفاصيل'}</Button></div></td></tr>))}</tbody></table></TableWrap>)}
    </div>
  );
}

/* ------------------------------------------------------------------ page */
export default function Operations() {
  const { d, isLoading, error } = useDerived(); usePreloadAll(d);
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') ?? 'new') as 'new' | 'docs' | 'shops' | 'holds' | 'counts';
  const op = sp.get('op') as OpType | null; const draftId = sp.get('draft'); const open = sp.get('doc'); const skusP = sp.get('skus') ?? '';
  // «افتح» on a returns sheet in the WhatsApp inbox: /operations?op=RTN&inbox=<id>
  const inboxId = Number(sp.get('inbox')) || 0; const inboxQ = useInbox(inboxVisible() && op === 'RTN' && !!inboxId);
  const inboxItem = inboxId ? (inboxQ.data ?? []).find((x) => x.id === inboxId && x.slot === 'returns' && (x.status === 'new' || x.status === 'busy')) : undefined;
  // «وصل» on the Amazon / noon page: /operations?op=RTN&mk=<line>,<line> (in the same form; mk=1, an older address: nothing chosen yet)
  const mkP = op === 'RTN' ? sp.get('mk') : null;
  // from a stock state's own sheet: /operations?op=CLN&from=DIRTY&to=READY, /operations?op=FSD&kind=scrap
  const locP = (k: string) => LOCS.find((l) => l === sp.get(k));
  const startP: Partial<OpHdr> | undefined = op === 'CLN' && locP('from') && locP('to') && sp.get('from') !== sp.get('to') ? { from: locP('from'), to: locP('to') } : op === 'FSD' && sp.get('kind') === 'scrap' ? { kind: 'scrap' } : undefined;
  // leaving the form (or picking another operation) drops the items an alert sent with it
  const nav = useNavigate();
  useEffect(() => { if (op === 'RCV' && !draftId) nav('/deliveries'); }, [op, draftId, nav]);   // a receipt is answered on a factory delivery, never written here
  const go = (p: Record<string, string | null>) => { const n = new URLSearchParams(sp); if ('op' in p) { n.delete('skus'); n.delete('inbox'); for (const k of ['mk', 'from', 'to', 'kind']) n.delete(k); } for (const k in p) { const v = p[k]; if (v == null) n.delete(k); else n.set(k, v); } setSp(n); };
  // confirmed, sent or answered: the same operation's page stays, with an empty form for the next one
  const [round, setRound] = useState(0);
  const again = (more: Record<string, string | null> = {}) => { setRound((n) => n + 1); go({ op, draft: null, ...more }); };
  useUnsavedDrafts(!!d);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const draft = draftId ? (d.snap.drafts ?? []).find((x) => x.id === draftId) ?? null : null;
  // only items that exist (an old or hand-made address can hold anything)
  const known = new Set([...d.snap.skus, ...(d.snap.archivedSkus ?? [])].map((s) => s.id));
  const prefill = skusP ? [...new Set(skusP.split(','))].filter((s) => known.has(s)) : [];
  const openDoc = open ? d.snap.docs.find((x) => x.no === open) : undefined;
  const pendingShop = d.snap.docs.filter((x) => x.type === 'SHP' && x.status === 'done' && !x.hdr.delivered).length;
  return (
    <>
      <PageHead title="العمليات" sub="أي حركة بتغيّر المخزون بتتسجل هنا. الشحن بالإسكان من صفحة الأوردرات." />
      <Tabs value={tab} onChange={(t) => go({ tab: t === 'new' ? null : t, op: null, draft: null, new: null })} tabs={[['new', 'عملية جديدة'], ['docs', `آخر العمليات (${d.snap.docs.length})`], ['shops', `توريدات المحل${pendingShop ? ` · ${pendingShop}` : ''}`], ['counts', 'تقرير الجرد']]} />
      {tab === 'new' && (op && OPS.some((o) => o.type === op) && (op !== 'SWP' || canSwap())
        ? <OpForm key={`${op}-${draftId ?? ''}-${skusP}-${inboxItem?.id ?? ''}-${mkP ?? ''}-${JSON.stringify(startP ?? '')}-${round}`} d={d} type={op} draft={draft} prefill={prefill} inbox={op === 'RTN' && !draft ? inboxItem : undefined} start={startP} take={mkP && !draft ? mkP.split(',').filter((x) => x !== '1') : undefined} onBack={() => go({ op: null, draft: null })} onSent={() => again()} onAnswered={() => again()} onDone={(no) => again(op === 'SHP' ? { doc: no } : {})} onOpen={(no) => go({ doc: no })} />
        : <Launcher d={d} onPick={(t) => t === 'RCV' ? nav('/deliveries') : go({ op: t, draft: null })} onDraft={(x) => go({ op: x.type, draft: x.id })} onHold={() => go({ tab: 'holds', new: null })} />)}
      {tab === 'docs' && <Docs d={d} onOpen={(no) => go({ doc: no })} />}
      {tab === 'counts' && <CountReport d={d} />}
      {tab === 'holds' && <Button variant="ghost" className="mb-2 print:hidden" onClick={() => go({ tab: null, new: null })}><ArrowLeft className="size-4 rotate-180" /> كل العمليات</Button>}
      {tab === 'holds' && <Holds d={d} openNew={sp.get('new') === 'yes'} onOpenNew={(v) => go({ new: v ? 'yes' : null })} />}
      {tab === 'shops' && <Shops d={d} onOpen={(no) => go({ doc: no })} />}
      {openDoc && (openDoc.type === 'SHP' || openDoc.type === 'SRT' ? <ShopDetails key={openDoc.no} d={d} doc={openDoc} onClose={() => go({ doc: null })} onOpen={(no) => go({ doc: no })} />
        : <DocDetails key={openDoc.no} d={d} doc={openDoc} onClose={() => go({ doc: null })} onOpen={(no) => go({ doc: no })}
          actions={openDoc.type === 'RCV' ? <ReceiveActions d={d} doc={openDoc} /> : (openDoc.type === 'RTN' || openDoc.type === 'MKR') && <ReturnActions d={d} doc={openDoc} onEdit={(id) => go({ doc: null, tab: null, op: 'RTN', draft: id })} />} />)}
    </>
  );
}
