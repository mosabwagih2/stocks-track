/**
 * Shared pieces of the factory pages (المصنع / MRP): the data, running a command, names, the stage pill, the colour × size
 * table. The rules themselves are in domain/factory.ts.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { BookOpen, ClipboardList, Gauge, Handshake, HardHat, Layers, Shirt, ShoppingCart, Users } from 'lucide-react';
import { SNAP_KEY, useDerived, type Derived } from '@/femini/hooks/data';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/femini/components/toast';
import { friendlyError } from '@/femini/data/errors';
import { repo } from '@/femini/data';
import { cn } from '@/femini/cn';
import { Alert, Pill, th, td } from '@/femini/components/ui';
import { clientJobNo, dlvQty, emptyFac, facOf, FAC_STAGES, jobNo, stageIdx, type FacCmd, type FacJob, type FacModel, type FacStage, type FacState } from '@/femini/domain/factory';

/**
 * Manufacturing is on hold («هوقف دلوقت التصنيع»): the factory shows only sales, materials, models and clients. The hidden pages
 * and the order's production tabs, their code and their data all stay; false brings them back.
 */
export const MFG_PAUSED: boolean = true;
const SHOWN = ['/factory/sales', '/factory/materials', '/factory/models', '/factory/clients'];
const FAC_PAGES = [
  { to: '/factory', label: 'لوحة المصنع', icon: Gauge },
  { to: '/factory/jobs', label: 'أوامر الشغل', icon: ClipboardList },
  { to: '/factory/sales', label: 'المبيعات والمتابعة', icon: Handshake },
  { to: '/factory/plan', label: 'التخطيط والاحتياجات', icon: Layers },
  { to: '/factory/workers', label: 'العمال والجودة', icon: HardHat },
  { to: '/factory/purchasing', label: 'المشتريات والموردين', icon: ShoppingCart },
  { to: '/factory/materials', label: 'الخامات', icon: BookOpen },
  { to: '/factory/models', label: 'الموديلات', icon: Shirt },
  { to: '/factory/clients', label: 'العملاء والحسابات', icon: Users },
];
export const FAC_NAV = FAC_PAGES.filter((p) => !MFG_PAUSED || SHOWN.includes(p.to));
export const FAC_HOME = MFG_PAUSED ? '/factory/sales' : '/factory';

export function useFac(): { d: Derived | null; f: FacState; isLoading: boolean; error: unknown } {
  const { d, isLoading, error } = useDerived();
  return { d, f: facOf(d?.snap.fac ?? emptyFac()), isLoading, error };
}

/**
 * runs one factory command; resolves to { id } when it went through, undefined when it failed (the error is shown). Unlike
 * useAct it writes nothing to the activity log: the factory is the admin's alone, and others with «team» read that log.
 */
export function useFacRun() {
  const qc = useQueryClient(); const toast = useToast();
  return useCallback(async (cmd: FacCmd, ok: string): Promise<{ id: string | undefined } | undefined> => {
    try {
      const id = await repo.factory(cmd);
      await qc.invalidateQueries({ queryKey: SNAP_KEY });
      toast(ok);
      return { id };
    } catch (e) {
      toast(friendlyError(e), { tone: 'err' });
      return undefined;
    }
  }, [qc, toast]);
}

export const clientName = (f: FacState, id: string) => f.clients.find((c) => c.id === id)?.name ?? '—';
export const modelLabel = (m: FacModel | undefined) => (m ? `${m.code ? `${m.code} · ` : ''}${m.name}` : '—');
export const modelOf = (f: FacState, id: string) => f.models.find((m) => m.id === id);
export const matOf = (f: FacState, id: string) => f.mats.find((m) => m.id === id);

const STAGE_TONE: Record<FacStage, 'neutral' | 'info' | 'warn' | 'good'> = { new: 'neutral', pattern: 'info', marker: 'info', cut: 'warn', sew: 'warn', finish: 'warn', ready: 'good', done: 'good' };
export function StagePill({ j }: { j: FacJob }) {
  if (j.cx) return <Pill tone="crit">ملغي</Pill>;
  return <Pill tone={STAGE_TONE[j.st]}>{FAC_STAGES[stageIdx(j.st)].label}</Pill>;
}
export const JobNo = ({ j }: { j: FacJob }) => <b className="num font-mono text-[13px]" dir="ltr">{jobNo(j)}</b>;
/** «أوردر 3»: the order's number within its client's */
export const ordLabel = (f: FacState, j: FacJob) => `${j.kind === 'sample' ? 'عينة' : 'أوردر'} ${clientJobNo(f, j)}`;
/** where the order stands with the client: nothing delivered, part of it, all of it */
export function DlvPill({ j }: { j: FacJob }) {
  if (j.cx) return <Pill tone="crit">ملغي</Pill>;
  return j.st === 'done' ? <Pill tone="good">اتورد كله</Pill> : dlvQty(j) ? <Pill tone="warn">اتورد جزء</Pill> : <Pill tone="info">لسه ما اتوردش</Pill>;
}
/** pieces typed over what is left of the order: said before saving, since they are billed */
export function ExtraNote({ grid, left, price }: { grid: Record<string, number>; left: Record<string, number>; /** shown only to who sees money */ price?: number }) {
  const n = Object.entries(grid).reduce((a, [k, q]) => a + Math.max(0, q - (left[k] ?? 0)), 0);
  return n ? <Alert tone="warn"><b className="num">{n}</b> قطعة زيادة عن الأوردر، وهتتحسب على العميل بسعر القطعة{price != null ? ` (${money(n * price)})` : ''}.</Alert> : null;
}
export const KIND_AR = { order: 'أوردر', sample: 'عينة' } as const;

/** a progress bar: done of total */
export function Bar({ value, total, tone = 'accent', className }: { value: number; total: number; tone?: 'accent' | 'good' | 'warn' | 'crit'; className?: string }) {
  const p = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  const bg = { accent: 'bg-accent', good: 'bg-good', warn: 'bg-warn', crit: 'bg-crit' }[tone];
  return <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-lav', className)} role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}><div className={cn('h-full rounded-full transition-[width]', bg)} style={{ width: `${p}%` }} /></div>;
}

/**
 * The colour × size table of a work order: editable (quantities typed per cell) or read-only, with the totals per colour, per
 * size and overall. The marked cell beside a colour's total puts one number in every size of
 * that colour (up to its limit). `max` (read-only cells or limits) shows a «/ max» under each typed cell.
 */
export function GridTable({ colors, sizes, value, onChange, max, soft, empty = '' }: { colors: string[]; sizes: string[]; value: Record<string, number>; onChange?: (v: Record<string, number>) => void; max?: Record<string, number>; /** `max` is what is left, not a limit: more is counted as extra */ soft?: boolean; empty?: ReactNode }) {
  const [every, setEvery] = useState<Record<string, string>>({});   // per colour, as typed
  const key = (c: string, z: string) => `${c}|${z}`;
  const rowSum = (c: string) => sizes.reduce((a, z) => a + (value[key(c, z)] ?? 0), 0);
  const colSum = (z: string) => colors.reduce((a, c) => a + (value[key(c, z)] ?? 0), 0);
  const all = colors.reduce((a, c) => a + rowSum(c), 0);
  const fill = (c: string, raw: string) => {
    setEvery({ ...every, [c]: raw }); const n = Math.max(0, Math.floor(+raw || 0)); const next = { ...value };
    const ordered = !!max && sizes.some((z) => key(c, z) in max);   // extra pieces of a colour the order does not have: every size
    for (const z of sizes) { const k = key(c, z); const q = soft ? (ordered && !(k in max!) ? 0 : n) : Math.min(n, max ? max[k] ?? 0 : n); if (q) next[k] = q; else delete next[k]; }
    onChange?.(next);
  };
  if (!colors.length || !sizes.length) return <p className="text-sm text-muted">{empty || 'الموديل مالوش ألوان أو مقاسات.'}</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full border-collapse text-sm">
        <thead><tr><th className={th}>اللون</th>{sizes.map((z) => <th key={z} className={cn(th, 'text-center')} dir="ltr">{z}</th>)}<th className={cn(th, 'text-center')}>الإجمالي</th></tr></thead>
        <tbody>
          {colors.map((c) => (
            <tr key={c}>
              <td className={cn(td, 'font-medium whitespace-nowrap')}>{c}</td>
              {sizes.map((z) => {
                const k = key(c, z); const v = value[k] ?? 0; const lim = max?.[k];
                return (
                  <td key={z} className={cn(td, 'text-center')}>
                    {onChange ? (
                      <div className="grid justify-items-center gap-0.5">
                        <input type="number" min={0} inputMode="numeric" value={v || ''} placeholder="0" aria-label={`${c} ${z}`} disabled={!soft && lim === 0}
                          className={cn('w-16 text-center', lim !== undefined && v > lim && (soft ? '!border-warn' : 'border-crit'))}
                          onChange={(e) => { setEvery({ ...every, [c]: '' }); const n = Math.max(0, Math.floor(+e.target.value || 0)); const next = { ...value }; if (n) next[k] = n; else delete next[k]; onChange(next); }} />
                        {soft && v > (lim ?? 0) ? <span className="num text-[11px] font-semibold text-warn">+{v - (lim ?? 0)} زيادة</span> : lim !== undefined && <span className="num text-[11px] text-muted">من {lim}</span>}
                      </div>
                    ) : <span className={cn('num', !v && 'text-muted')}>{v || '·'}</span>}
                  </td>
                );
              })}
              <td className={cn(td, 'font-mono tabular-nums text-center font-semibold')}>{rowSum(c)}
                {onChange && <input type="number" min={0} inputMode="numeric" value={every[c] ?? ''} placeholder="للكل" title={`الرقم ده يتكتب في كل مقاسات ${c}`} aria-label={`رقم لكل مقاسات ${c}`} onChange={(e) => fill(c, e.target.value)} className="mx-auto mt-1 block w-20 !border-2 !border-accent !bg-accent-soft text-center font-bold" />}</td>
            </tr>
          ))}
          <tr className="bg-lav/60">
            <td className={cn(td, 'font-semibold')}>الإجمالي</td>
            {sizes.map((z) => <td key={z} className={cn(td, 'font-mono tabular-nums text-center font-semibold')}>{colSum(z)}</td>)}
            <td className={cn(td, 'font-mono tabular-nums text-center font-bold text-accent')}>{all}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** a list typed as text, one per comma: «S, M, L» */
export const splitList = (s: string) => [...new Set(s.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean))];
export const money = (n: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n)} ج`;
/** under 1 the small digits matter (0.0001 kg of thread a piece) */
export const qtyFmt = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: Math.abs(n) < 1 ? 6 : 2 }).format(n);
/** minutes as «3 س 20 د» */
export const minutesFmt = (m: number) => { const h = Math.floor(m / 60); const r = Math.round(m % 60); return h ? `${h} س${r ? ` ${r} د` : ''}` : `${r} د`; };
