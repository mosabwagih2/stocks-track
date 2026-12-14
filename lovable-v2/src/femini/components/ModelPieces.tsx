import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { Derived } from '@/femini/hooks/data';
import { colorCmp } from '@/femini/domain/constants';
import { fmt } from '@/femini/cn';
import { Empty, Sheet, TableWrap, th, td } from './ui';
import { Thumb } from './Thumb';

/** a column of numbers per item (pieces sent, received, left…) */
export interface PieceCol { key: string; label: string; tone?: 'good' | 'warn' | 'crit'; /** a difference: + before what is over */ signed?: boolean }
export interface PieceRow { sku: string; v: Record<string, number> }

/** the items grouped by model, each model's totals, the biggest (by `sortBy`) first; rows where every column is 0 are dropped */
export function piecesByModel(d: Pick<Derived, 'skuMap' | 'snap'>, rows: PieceRow[], cols: PieceCol[], sortBy: string) {
  const zi = (z: string) => { const i = d.snap.sizes.indexOf(z); return i < 0 ? 99 : i; };
  const colorAr = (c: string) => d.snap.colors.find((x) => x.code === c)?.ar ?? c;
  const m = new Map<string, { model: string; items: (PieceRow & { color: string; size: string })[]; tot: Record<string, number> }>();
  for (const r of rows) {
    if (!cols.some((c) => r.v[c.key])) continue;
    const k = d.skuMap.get(r.sku); const model = k?.model ?? r.sku.split('-')[0];
    const g = m.get(model) ?? m.set(model, { model, items: [], tot: {} }).get(model)!;
    const at = g.items.find((x) => x.sku === r.sku);
    if (at) for (const c of cols) at.v[c.key] = (at.v[c.key] ?? 0) + (r.v[c.key] ?? 0);
    else g.items.push({ sku: r.sku, v: { ...r.v }, color: colorAr(k?.color ?? '?'), size: k?.size ?? '?' });
    for (const c of cols) g.tot[c.key] = (g.tot[c.key] ?? 0) + (r.v[c.key] ?? 0);
  }
  const out = [...m.values()];
  for (const g of out) g.items.sort((a, b) => colorCmp(a.color, b.color) || a.color.localeCompare(b.color, 'ar') || zi(a.size) - zi(b.size));
  return out.sort((a, b) => Math.abs(b.tot[sortBy] ?? 0) - Math.abs(a.tot[sortBy] ?? 0) || a.model.localeCompare(b.model, 'en', { numeric: true }));
}

const toneCls = (t?: PieceCol['tone']) => (t === 'good' ? 'text-good' : t === 'warn' ? 'text-warn' : t === 'crit' ? 'text-crit' : '');
const num = (n: number | undefined, signed?: boolean) => (!n ? '·' : <bdi dir="ltr">{signed && n > 0 ? `+${fmt(n)}` : fmt(n)}</bdi>);

/**
 * What a card's number is made of: one line a model with its totals (the biggest first), opened to its colours and sizes.
 * A search narrows the models (by code, name, colour or size).
 */
export function PiecesSheet({ d, title, sub, rows, cols, sortBy, onClose }: {
  d: Derived; title: ReactNode; sub?: ReactNode; rows: PieceRow[]; cols: PieceCol[]; sortBy?: string; onClose: () => void;
}) {
  const groups = useMemo(() => piecesByModel(d, rows, cols, sortBy ?? cols[0].key), [d, rows, cols, sortBy]);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const key = q.trim().toLowerCase();
  const shown = key ? groups.filter((g) => g.model.toLowerCase().includes(key) || (d.modelMap.get(g.model)?.name ?? '').toLowerCase().includes(key) || g.items.some((x) => `${x.sku} ${x.color} ${x.size}`.toLowerCase().includes(key))) : groups;
  const total = (k: string) => shown.reduce((a, g) => a + (g.tot[k] ?? 0), 0);
  return (
    <Sheet wide title={title} onClose={onClose}>
      <div className="grid gap-3">
        {sub && <p className="text-sm text-muted">{sub}</p>}
        <div className="flex flex-wrap gap-2">{cols.map((c) => <span key={c.key} className="rounded-xl bg-lav px-3 py-1.5 text-sm">{c.label} <b className={`num ${toneCls(c.tone)}`}>{num(total(c.key), c.signed)}</b></span>)}<span className="rounded-xl px-3 py-1.5 text-sm text-muted">{fmt(shown.length)} موديل</span></div>
        {groups.length > 4 && <label className="flex items-center gap-2 rounded-xl border border-line px-3 py-2">
          <Search className="size-4 text-muted" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بموديل أو لون أو مقاس" aria-label="ابحث في الموديلات" className="w-full border-0 bg-transparent p-0 outline-none focus:ring-0" />
        </label>}
        {!shown.length ? <Empty>{groups.length ? 'مفيش موديل بالبحث ده.' : 'مفيش قطع.'}</Empty> : <TableWrap><table className="w-full text-sm">
          <thead><tr><th className={th}>الموديل</th>{cols.map((c) => <th key={c.key} className={th + ' text-center'}>{c.label}</th>)}<th className={th} /></tr></thead>
          <tbody>{shown.map((g) => { const on = open === g.model || (!!key && shown.length <= 3); const m = d.modelMap.get(g.model); return [
            <tr key={g.model} className="cursor-pointer border-t border-line hover:bg-lav" onClick={() => setOpen(on ? null : g.model)}>
              <td className={td}><span className="flex items-center gap-2"><Thumb model={m} size={32} /><b className="font-mono">{g.model}</b>{m?.name && m.name !== g.model && <span className="text-xs text-muted">{m.name}</span>}</span></td>
              {cols.map((c) => <td key={c.key} className={`${td} tabular-nums text-center font-semibold ${toneCls(c.tone)}`}>{num(g.tot[c.key], c.signed)}</td>)}
              <td className={td + ' w-8'}><ChevronDown className={`size-4 text-muted transition ${on ? 'rotate-180' : ''}`} /></td>
            </tr>,
            ...(on ? g.items.map((x) => <tr key={x.sku} className="bg-lav/40 text-[13px]">
              <td className={td + ' ps-12'}>{x.color} · <span className="font-mono">{x.size}</span></td>
              {cols.map((c) => <td key={c.key} className={`${td} tabular-nums text-center ${toneCls(c.tone)}`}>{num(x.v[c.key], c.signed)}</td>)}<td className={td} />
            </tr>) : []),
          ]; })}</tbody>
          <tfoot><tr className="border-t-2 border-ink/20 font-bold"><td className={td}>الإجمالي</td>{cols.map((c) => <td key={c.key} className={`${td} tabular-nums text-center`}>{num(total(c.key), c.signed)}</td>)}<td className={td} /></tr></tfoot>
        </table></TableWrap>}
        <p className="text-xs text-muted">دوس على أي موديل تشوف ألوانه ومقاساته.</p>
      </div>
    </Sheet>
  );
}
