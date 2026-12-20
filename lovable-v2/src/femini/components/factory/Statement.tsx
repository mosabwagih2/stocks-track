/**
 * كشف الحساب: a client's, supplier's or worker's account for the whole time or any period: the balance brought forward,
 * each movement with the balance after it, the totals and the balance at the end; printed (A4) or to Excel.
 */
import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { Button, Empty, Field, Seg, TableWrap, td, th } from '@/femini/components/ui';
import { cn } from '@/femini/cn';
import { forPeriod, type StatementRow } from '@/femini/domain/factory';
import { printStatement } from './print';
import { money } from './kit';

export type Preset = 'all' | 'month' | 'last' | 'year' | 'custom';
/** the days a period preset covers on a day ('' = no limit) */
export function presetRange(p: Preset, today: string, custom: { from: string; to: string }): { from: string; to: string } {
  const y = today.slice(0, 4), m = today.slice(0, 7);
  if (p === 'month') return { from: `${m}-01`, to: today };
  if (p === 'last') { const d = new Date(`${m}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); const lm = d.toISOString().slice(0, 7); const end = new Date(`${m}-01T12:00:00Z`); end.setUTCDate(0); return { from: `${lm}-01`, to: end.toISOString().slice(0, 10) }; }
  if (p === 'year') return { from: `${y}-01-01`, to: today };
  if (p === 'custom') return custom;
  return { from: '', to: '' };
}
export const PRESETS: [Preset, string][] = [['all', 'كل الفترة'], ['month', 'الشهر ده'], ['last', 'الشهر اللي فات'], ['year', 'السنة دي'], ['custom', 'فترة معينة']];

/** pick a period: a preset, or two days */
export function PeriodPicker({ today, value, onChange }: { today: string; value: { p: Preset; from: string; to: string }; onChange: (v: { p: Preset; from: string; to: string }) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Seg value={value.p} onChange={(p) => onChange({ ...value, p, ...(p === 'custom' && !value.from ? { from: `${today.slice(0, 7)}-01`, to: today } : {}) })} options={PRESETS} label="الفترة" />
      {value.p === 'custom' && <>
        <Field label="من"><input type="date" value={value.from} max={value.to || today} onChange={(e) => onChange({ ...value, from: e.target.value })} /></Field>
        <Field label="لحد"><input type="date" value={value.to} min={value.from} max={today} onChange={(e) => onChange({ ...value, to: e.target.value })} /></Field>
      </>}
    </div>
  );
}

export function StatementView({ title, party, phone, rows, today, labels, period }: {
  title: string; party: string; phone?: string; rows: StatementRow[]; today: string; labels: { dr: string; cr: string; bal: string };
  /** the period it opens on (default: all of it) */ period?: { p: Preset; from: string; to: string };
}) {
  const [per, setPer] = useState<{ p: Preset; from: string; to: string }>(period ?? { p: 'all', from: '', to: '' });
  const { from, to } = presetRange(per.p, today, per);
  const s = forPeriod(rows, from, to);
  const data = { title, party, phone, from, to, ...s, labels };
  const excel = async () => {
    const X = await import('xlsx'); const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
    const ws = X.utils.aoa_to_sheet([[`${title} · ${party}`], [from || to ? `من ${from || 'الأول'} لحد ${to || today}` : 'كل الفترة'], [],
      ['التاريخ', 'البيان', labels.dr, labels.cr, 'الرصيد'], ['', 'رصيد أول الفترة', null, null, s.open],
      ...s.rows.map((r) => [r.date, r.desc, r.dr || null, r.cr || null, r.bal]), ['', 'الإجمالي', s.dr, s.cr, s.close]]);
    ws['!cols'] = [{ wch: 12 }, { wch: 50 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
    X.utils.book_append_sheet(wb, ws, 'كشف حساب'); X.writeFile(wb, `كشف-حساب-${party}-${from || 'الكل'}-${to || today}.xlsx`);
  };
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <b className="text-sm">كشف الحساب</b>
        <div className="flex gap-2"><Button size="sm" onClick={() => printStatement(data)}><Printer className="size-4" /> اطبع</Button><Button size="sm" onClick={() => void excel()}><Download className="size-4" /> Excel</Button></div>
      </div>
      <PeriodPicker today={today} value={per} onChange={setPer} />
      {!rows.length ? <Empty>مفيش حركات لسه.</Empty> : (
        <TableWrap maxHeight="45vh">
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>التاريخ</th><th className={th}>البيان</th><th className={th}>{labels.dr}</th><th className={th}>{labels.cr}</th><th className={th}>الرصيد</th></tr></thead>
            <tbody>
              {(from || s.open !== 0) && <tr className="bg-lav/60"><td className={td} /><td className={cn(td, 'font-semibold')}>رصيد أول الفترة</td><td className={td} /><td className={td} /><td className={cn(td, 'font-mono tabular-nums font-semibold')}>{money(s.open)}</td></tr>}
              {s.rows.map((r, i) => (
                <tr key={i}>
                  <td className={cn(td, 'font-mono tabular-nums')}>{r.date}</td>
                  <td className={td}>{r.desc}</td>
                  <td className={cn(td, 'font-mono tabular-nums')}>{r.dr ? money(r.dr) : ''}</td>
                  <td className={cn(td, 'font-mono tabular-nums text-good')}>{r.cr ? money(r.cr) : ''}</td>
                  <td className={cn(td, 'font-mono tabular-nums font-semibold')}>{money(r.bal)}</td>
                </tr>
              ))}
              {!s.rows.length && <tr><td className={cn(td, 'text-muted')} colSpan={5}>مفيش حركات في الفترة دي.</td></tr>}
              <tr className="bg-lav/60 font-semibold"><td className={td} /><td className={td}>إجمالي الفترة · {s.rows.length} حركة</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.dr)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.cr)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.close)}</td></tr>
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
