import { pcs } from '@/femini/domain/delivery';
import { useMemo, type ReactNode } from 'react';
import { dmy } from '@/femini/domain/dates';
import { ArrowLeft, Store } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import type { Doc } from '@/femini/domain/types';
import { movesPieces } from '@/femini/domain/ledger';
import { LOC_AR, TYPE_AR, channelName } from '@/femini/domain/constants';
import { DocLog } from './DocLog';
import { refsOf } from '@/femini/domain/docRefs';
import { OrderRefs } from './OrderRefs';
import { flowText } from '@/femini/domain/docLog';
import { SUPPLY_AR, SUPPLY_TONE, shopReceipt, supplyState } from '@/femini/domain/shop';
import { Thumb } from './Thumb';
import { Photo } from './shared';
import { Alert, Pill, Sheet } from './ui';
import { cn, fmt } from '@/femini/cn';

interface Piece { sku: string; qty: number; from: string; to: string }
const loc = (l: string) => LOC_AR[l] ?? (l || '—');

/** What one operation moved: from its ledger rows, else what it kept in its header, else its lines. */
function piecesOf(d: Derived, doc: Doc): Piece[] {
  const got = doc.type === 'SHP' ? shopReceipt(doc) : null;   // answered: what arrived (none arrived: what was sent)
  if (got && got.kind !== 'none') return got.lines.map((l) => ({ sku: l.sku, qty: l.q, from: 'READY', to: 'EXT_SHOP' }));
  const rows = d.snap.moves.filter((m) => m.doc === doc.no);
  if (rows.length) return rows.map((m) => ({ sku: m.sku, qty: m.qty, from: m.from, to: m.to }));
  const kept = doc.hdr.moves as Piece[] | undefined;
  return kept?.length ? kept : doc.lines.map((l) => ({ ...l, from: '', to: '' }));
}

/** The facts worth reading first for this kind of operation. */
function facts(d: Derived, doc: Doc, pieces: number, varieties: number): [string, ReactNode][] {
  const h = doc.hdr; const s = (k: string) => (h[k] == null || h[k] === '' ? null : String(h[k]));
  const list = (k: string) => (Array.isArray(h[k]) ? (h[k] as unknown[]).length : 0);
  const out: [string, ReactNode][] = [['التاريخ', <span className="num">{dmy(doc.date)}</span>], ['سجّلها', doc.by || '—'], ['القطع', <b className="num">{fmt(pieces)}</b>], ['الأصناف', <span className="num">{fmt(varieties)}</span>]];
  if (s('shop')) out.push(['المحل', s('shop')]);
  if (doc.type === 'SHP') out.push(['التسليم', <Pill tone={SUPPLY_TONE[supplyState(doc)]}>{SUPPLY_AR[supplyState(doc)]}</Pill>]);
  if (s('ref')) out.push(['رقم الإذن', <span className="num">{s('ref')}</span>]);
  if (h.declared != null && h.declared !== '') out.push(['المكتوب في الورقة', <span className={cn('num', Number(h.declared) !== pieces && 'font-semibold text-warn')}>{fmt(Number(h.declared))}{Number(h.declared) !== pieces ? ` (فرق ${fmt(pieces - Number(h.declared))})` : ''}</span>]);
  if (s('channel')) out.push(['القناة', channelName(s('channel')!)]);
  const ret = doc.type === 'RTN' || doc.type === 'MKR';   // an Amazon / noon return is the same operation
  if (ret && list('refs')) out.push([doc.type === 'MKR' ? 'الأوردرات' : 'البوالص', <span className="num">{fmt(list('refs'))}</span>]);
  const kept = ret ? refsOf(d.snap, doc.no).reduce((a, r) => a + (r.marks?.mp ?? 0), 0) : 0;
  if (kept) out.push(['تسليم جزئي (مع العميل)', <span className="num">{fmt(kept)}</span>]);
  if (ret && Array.isArray(h.sheets) && h.sheets.length) out.push(['الشيت', <span className="break-all text-sm">{(h.sheets as string[]).join('، ')}</span>]);
  if (ret && s('editOf')) out.push(['تعديل على', <span className="num">{s('editOf')}</span>]);
  if (ret && s('sortedBy')) out.push(['فرزه', `${s('sortedBy')}${s('sortedOn') ? ` · ${dmy(s('sortedOn')!)}` : ''}`]);
  if (doc.type === 'SWP' && s('requestedBy')) out.push(['طلبه', `${s('requestedBy')}${s('requestedOn') ? ` · ${dmy(s('requestedOn')!)}` : ''}`]);
  if ((ret || doc.type === 'SWP') && s('approvedBy')) out.push(['وافق عليه', s('approvedBy')]);
  if ((ret || doc.type === 'SWP') && Array.isArray(h.reviewNotes)) { const ns = (h.reviewNotes as { by: string; text: string }[]).filter((n) => n.text); if (ns.length) out.push(['الملاحظات', <span className="grid gap-0.5 text-sm">{ns.map((n, i) => <span key={i}><b>{n.by}:</b> {n.text}</span>)}</span>]); }
  if (doc.type === 'SCN' && list('refs')) out.push(['الأوردرات', <span className="num">{fmt(list('refs'))}</span>]);
  if (s('emp')) out.push(['الموظف', s('emp')]);
  if (doc.type === 'FSD') out.push(['نوع الإرسال', h.kind === 'scrap' ? 'تسليم هالك' : 'غسيل (هيرجع)']);
  if (s('reason')) out.push(['السبب', s('reason')]);
  if (s('note')) out.push(['ملاحظة', s('note')]);
  return out;
}

const order = (have: Set<string>, all: string[]) => [...have].sort((a, b) => (all.indexOf(a) + 1 || 99) - (all.indexOf(b) + 1 || 99) || a.localeCompare(b));

const pieceWord = (n: number) => (n > 2 && n < 11 ? 'قطع' : 'قطعة');

/** The top of a shop supply or return, like the approval cards: who sent it and when, then the shop and how much. What else the operation holds follows in plain lines. */
function ShopTop({ d, doc, pieces, sent, varieties, models, link }: { d: Derived; doc: Doc; pieces: number; sent: number; varieties: number; models: number; link?: ReactNode }) {
  const shown = ['التاريخ', 'سجّلها', 'القطع', 'الأصناف', 'المحل', 'التسليم']; const rest = facts(d, doc, pieces, varieties).filter(([k]) => !shown.includes(k));
  return (
    <section aria-label="الملخص" className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><p className="text-sm text-muted">من <b className="text-ink">{doc.by || '—'}</b> · <span className="num">{dmy(doc.date)}</span></p>{link && <span className="ms-auto">{link}</span>}</div>
      {rest.length > 0 && <dl className="grid gap-1 border-s-2 border-line2 ps-3 text-sm">{rest.map(([k, v]) => <div key={k} className="flex min-w-0 gap-1.5"><dt className="shrink-0 text-muted">{k}:</dt><dd className="min-w-0 break-words">{v}</dd></div>)}</dl>}
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-line text-muted"><Store className="size-5" /></span>
        <div className="min-w-0"><b className="block break-words text-lg leading-snug">{String(doc.hdr.shop ?? '') || 'المحل'} · <span className="whitespace-nowrap"><span className="num">{fmt(pieces)}</span>{pieces !== sent && <> من <span className="num">{fmt(sent)}</span></>} {pieceWord(pieces !== sent ? sent : pieces)}</span></b>
          <span className="text-sm text-muted"><span className="num">{fmt(models)}</span> {models > 2 && models < 11 ? 'موديلات' : 'موديل'} · <span className="num">{fmt(varieties)}</span> {varieties > 2 && varieties < 11 ? 'أصناف' : 'صنف'}</span></div>
      </div>
    </section>
  );
}

/** what was sent, when what arrived is another number: the cells that differ stand out; with `set` the counts are typed in place */
export interface Arrived { sent: Map<string, number>; came: Map<string, number>; set?: (sku: string, q: number) => void }

/** one count to type; an empty box is none */
function CountCell({ q, sent, label, onChange }: { q: number; sent: number; label: string; onChange: (q: number) => void }) {
  return <input type="number" inputMode="numeric" min={0} value={q || (sent ? q : '')} placeholder="·" aria-label={label} title={q !== sent ? `اتبعت ${sent}` : undefined} onFocus={(e) => e.target.select()}
    onChange={(e) => onChange(Math.min(9999, Math.max(0, Math.floor(+e.target.value || 0))))}
    className={cn('num h-9 w-full max-w-20 min-w-0 rounded-lg px-0 text-center text-sm [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none', q !== sent && 'border-warn bg-warn-bg font-bold text-warn')} />;
}

/** colours down, sizes across, the count in each cell: how a clothes order is read */
function Grid({ m, sizes, skuAt, arrived }: { m: { cells: Map<string, number>; base: Map<string, number>; colors: Set<string> }; sizes: string[]; skuAt: (color: string, size: string) => string | undefined; arrived?: Arrived }) {
  // the biggest colour first, by what was sent: a row must not jump while its count is typed
  const weight = (c: string) => sizes.reduce((x, z) => x + (m.base.get(`${c}|${z}`) ?? 0), 0);
  const colors = [...m.colors].sort((a, b) => weight(b) - weight(a)); const set = arrived?.set;
  const row = (c: string) => sizes.reduce((x, z) => x + (m.cells.get(`${c}|${z}`) ?? 0), 0);
  // a CSS grid, not a <table>: the app's table styles (full width, sticky heads) don't fit a small matrix.
  // the size columns share the width and shrink with the screen, so the totals stay in sight on a phone; it scrolls only when even that is too little.
  // plain numbers on white with a thin line between the colours: a tint behind every count drowned the counts
  return <div className="overflow-x-auto"><div role="table" aria-label="الألوان والمقاسات" className="grid text-xs sm:text-sm" style={{ gridTemplateColumns: `fit-content(7rem) repeat(${sizes.length}, minmax(${set ? '2rem' : '1.6rem'}, 1fr)) auto` }}>
    <span role="columnheader" className="pe-2 pb-2 text-muted sm:pe-4">اللون</span>{sizes.map((z) => <span key={z} role="columnheader" className="num pb-2 text-center text-muted">{z}</span>)}<span role="columnheader" className="ps-2 pb-2 text-center text-muted sm:ps-4">الإجمالي</span>
    {colors.map((c) => <div key={c} role="row" className={cn('contents *:border-t *:border-line', set ? '*:flex *:items-center *:py-1' : '*:py-2')}>
      <span role="rowheader" className="pe-2 font-medium sm:pe-4">{c}</span>
      {sizes.map((z) => {
        const v = m.cells.get(`${c}|${z}`) ?? 0; const sku = arrived && skuAt(c, z); const sent = sku ? arrived.sent.get(sku) ?? 0 : v;
        if (set) return <span key={z} role="cell" className="justify-center px-0.5">{sku ? <CountCell q={v} sent={sent} label={`${c} ${z}: وصل كام`} onChange={(q) => set(sku, q)} /> : <span className="text-muted/40">·</span>}</span>;
        return <span key={z} role="cell" title={v !== sent ? `اتبعت ${sent}` : undefined} className={cn('num text-center', v !== sent ? 'font-bold text-warn' : v ? 'text-ink' : 'text-muted/40')}>{v || (v !== sent ? '0' : '·')}</span>; })}
      <span role="cell" className="num justify-center ps-2 text-center font-bold sm:ps-4">{fmt(row(c))}</span>
    </div>)}
  </div></div>;
}

export function DocDetails({ d, doc, onClose, onOpen, actions, footer, link, card, arrived, answer }: { d: Derived; doc: Doc; onClose: () => void; onOpen: (no: string) => void; actions?: ReactNode; /** stays at the bottom while the rest scrolls */ footer?: ReactNode; /** a shop supply's way to its full page */ link?: ReactNode; /** a shop supply opened from the home page: a card in the middle; anywhere else the panel at the side */ card?: boolean; /** a shop supply's count, while it is typed */ arrived?: Arrived; /** what goes with answering it, under the pieces */ answer?: ReactNode }) {
  const all = useMemo(() => {
    const got = shopReceipt(doc); const sent = new Map<string, number>(); for (const l of doc.lines) sent.set(l.sku, (sent.get(l.sku) ?? 0) + l.qty);
    const diff: Arrived | undefined = arrived ?? (doc.type === 'SHP' && got?.kind === 'partial' ? { sent, came: new Map(got.lines.map((l) => [l.sku, l.q])) } : undefined);
    // every item sent or arrived, with what arrived of it (0 when none did)
    return { diff, pieces: diff ? [...new Set([...diff.sent.keys(), ...diff.came.keys()])].map((sku) => ({ sku, qty: diff.came.get(sku) ?? 0, from: 'READY', to: 'EXT_SHOP' })) : piecesOf(d, doc) };
  }, [d, doc, arrived]);
  const { pieces, diff } = all;
  const total = movesPieces(doc.type, pieces);
  // the flow: how many pieces went from where to where
  const flows = useMemo(() => {
    const m = new Map<string, number>(); for (const p of pieces) m.set(`${p.from}>${p.to}`, (m.get(`${p.from}>${p.to}`) ?? 0) + p.qty);
    return [...m].map(([k, q]) => { const [from, to] = k.split('>'); return { from, to, q }; }).filter((f) => f.from || f.to);
  }, [pieces]);
  // the pieces by model, then colour · size
  const models = useMemo(() => {
    const by = new Map<string, { code: string; total: number; weight: number; rows: Piece[]; items: Map<string, number>; cells: Map<string, number>; base: Map<string, number>; colors: Set<string>; sizes: Set<string> }>();
    for (const p of pieces) {
      const k = d.skuMap.get(p.sku); const code = k?.model ?? p.sku;
      const g = by.get(code) ?? { code, total: 0, weight: 0, rows: [] as Piece[], items: new Map(), cells: new Map(), base: new Map(), colors: new Set<string>(), sizes: new Set<string>() };
      const was = diff ? diff.sent.get(p.sku) ?? 0 : p.qty; g.weight += was;
      if (k) { g.base.set(`${k.color}|${k.size}`, (g.base.get(`${k.color}|${k.size}`) ?? 0) + was); g.colors.add(k.color); g.sizes.add(k.size); g.cells.set(`${k.color}|${k.size}`, (g.cells.get(`${k.color}|${k.size}`) ?? 0) + p.qty); }
      const label = (k ? `${k.color} · ${k.size}` : p.sku) + (flows.length > 1 && p.to ? ` → ${loc(p.to)}` : '');
      g.rows.push(p); g.items.set(label, (g.items.get(label) ?? 0) + p.qty); by.set(code, g);
    }
    for (const g of by.values()) g.total = movesPieces(doc.type, g.rows);
    return [...by.values()].sort((a, b) => b.weight - a.weight);
  }, [pieces, diff, doc.type, d.skuMap, flows.length]);
  const byName = useMemo(() => new Map(diff ? d.snap.skus.map((k) => [`${k.model}|${k.color}|${k.size}`, k.id]) : []), [diff, d.snap.skus]);
  const skuAt = (model: string) => (color: string, size: string) => byName.get(`${model}|${color}|${size}`);
  const sentTotal = diff ? [...diff.sent.values()].reduce((a, q) => a + q, 0) : total;
  const mended = doc.type === 'RCV' ? (d.snap.deliveries ?? []).find((x) => x.recv?.doc === doc.no && x.fixes?.length) : undefined;
  const reversed = doc.status === 'reversed'; const shop = !!card && (doc.type === 'SHP' || doc.type === 'SRT'); const varieties = new Set(pieces.filter((p) => p.qty).map((p) => p.sku)).size; const state = doc.type === 'SHP' ? supplyState(doc) : null;
  return (
    <Sheet onClose={onClose} wide={!shop} card={shop} footer={footer} title={<span className="flex flex-wrap items-center gap-2">{TYPE_AR[doc.type] ?? doc.type}<span className="num text-base font-normal text-muted">{doc.no}</span>{state ? <Pill tone={SUPPLY_TONE[state]}>{SUPPLY_AR[state]}</Pill> : reversed ? <Pill>معكوسة</Pill> : <Pill tone="good">مؤكدة</Pill>}</span>}>
      {state === 'none' ? <Alert tone="crit">التوريد ده ما وصلش المحل، والقطع رجعت للجاهز.{shopReceipt(doc)?.note ? ` السبب: ${shopReceipt(doc)!.note}` : ''}</Alert>
        : reversed && <Alert>العملية دي اتعكست: القطع رجعت مكانها. التفاصيل في السجل تحت.</Alert>}

      {mended && <Alert tone="info">الاستلام ده اتعدّل بعد كده بموافقة المصنع. القطع تحت زي ما اتستلمت أول مرة، والمتسجل دلوقتي {fmt(pcs(mended.recv!.lines))} قطعة. التفاصيل في صفحة توريدات المصنع.</Alert>}
      {shop ? <ShopTop d={d} doc={doc} pieces={total} sent={sentTotal} varieties={varieties} models={models.length} link={link} /> : <section aria-label="الملخص" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {facts(d, doc, total, varieties).map(([k, v]) => (
          <div key={k} className="grid content-start gap-1 rounded-xl border border-line bg-surface px-3.5 py-2.5"><span className="text-xs text-muted">{k}</span><span className="min-w-0 break-words text-sm text-ink">{v}</span></div>
        ))}
      </section>}

      <OrderRefs refs={refsOf(d.snap, doc.no)} />

      {flows.length > 0 && flowText(pieces) !== '' && <section aria-label="حركة المخزون" className="grid gap-2">
        <h3 className="text-sm font-semibold">حركة المخزون</h3>
        <div className="flex flex-wrap gap-2">{flows.map((f) => (
          <span key={f.from + f.to} className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm">
            <span>{loc(f.from)}</span><ArrowLeft className="size-4 text-muted" /><span>{loc(f.to)}</span><b className="num ms-1 rounded-md bg-lav px-1.5">{fmt(f.q)}</b>
          </span>))}</div>
      </section>}

      <section aria-label="القطع" className="grid gap-2">
        <h3 className="text-sm font-semibold">القطع <span className="font-normal text-muted">· {fmt(models.length)} {models.length > 2 && models.length <= 10 ? 'موديلات' : 'موديل'}</span></h3>
        <div className="grid gap-2">{models.map((m) => (
          <div key={m.code} className="grid min-w-0 gap-3 rounded-2xl border border-line bg-surface p-3 sm:p-4">
            <div className="flex min-w-0 items-center gap-3">
              <Thumb model={d.modelMap.get(m.code)} size={44} className="shrink-0" />
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <b>{d.modelMap.get(m.code)?.name || m.code}</b><span className="num text-sm text-muted">{m.code}</span>
                <b className="text-sm whitespace-nowrap">· <span className="num">{fmt(m.total)}</span>{diff && m.weight && m.total !== m.weight ? <> من <span className="num">{fmt(m.weight)}</span></> : ''} {pieceWord(diff && m.weight ? m.weight : m.total)}{diff && !m.weight ? ' زيادة' : ''}</b>
              </div>
            </div>
            {flows.length > 1 || !m.cells.size ? <div className="flex flex-wrap gap-1.5">{[...m.items].map(([label, q]) => (
              <span key={label} className="inline-flex items-center gap-1 rounded-lg bg-lav px-2 py-1 text-xs">{label}<b className="num">×{fmt(q)}</b></span>))}</div>
              : <Grid m={m} sizes={order(m.sizes, d.snap.sizes)} skuAt={skuAt(m.code)} arrived={diff} />}
          </div>))}</div>
      </section>

      {answer}
      {doc.attachment && <section aria-label="المرفق" className="grid gap-2"><h3 className="text-sm font-semibold">المرفق</h3><Photo path={doc.attachment} className="max-h-96 w-full rounded-2xl border border-line object-contain" /></section>}
      {actions}

      {shop ? <details className="rounded-2xl border border-line bg-surface px-4 py-3"><summary className="cursor-pointer text-sm font-semibold">السجل</summary><div className="pt-2"><DocLog d={d} doc={doc} onOpen={onOpen} /></div></details>
        : <section aria-label="السجل" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold">السجل</h3>
          <DocLog d={d} doc={doc} onOpen={onOpen} />
        </section>}
    </Sheet>
  );
}
