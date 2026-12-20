/**
 * الحسابات: the factory's money for a period, a line a movement (the ledger): deliveries to clients and what was collected,
 * materials received and what was paid to suppliers, freight and the orders' expenses, the workers' pay earned and paid;
 * the totals by kind, cash in and out; everyone's balance with their full statement; all of it to Excel for the accounts.
 */
import { useState } from 'react';
import { Download } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Alert, Button, Card, Empty, Kpi, Sheet, Tabs, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { seesFactoryMoney } from '@/femini/access';
import { forPeriod, ledger, LEDGER_KIND, statement, supStatement, workerStatement, type FacState, type LedgerKind, type StatementRow } from '@/femini/domain/factory';
import { PeriodPicker, presetRange, StatementView, type Preset } from '@/femini/components/factory/Statement';
import { money, useFac } from '@/femini/components/factory/kit';

type Who = 'cl' | 'sup' | 'wk';
interface Party { who: Who; id: string; name: string; phone: string; rows: StatementRow[] }
const WHO: Record<Who, { title: string; labels: { dr: string; cr: string; bal: string } }> = {
  cl: { title: 'كشف حساب عميل', labels: { dr: 'عليه', cr: 'له', bal: 'الباقي عليه' } },
  sup: { title: 'كشف حساب مورد', labels: { dr: 'علينا', cr: 'دفعنا', bal: 'الباقي علينا' } },
  wk: { title: 'كشف حساب عامل', labels: { dr: 'له', cr: 'أخد', bal: 'الباقي له' } },
};

export function parties(f: FacState): Party[] {
  return [
    ...f.clients.filter((x) => !x.arch).map((x) => ({ who: 'cl' as const, id: x.id, name: x.name, phone: x.phone, rows: statement(f, x.id).rows })),
    ...f.sups.filter((x) => !x.arch).map((x) => ({ who: 'sup' as const, id: x.id, name: x.name, phone: x.phone, rows: supStatement(f, x.id).rows })),
    ...f.wks.filter((x) => !x.arch).map((x) => ({ who: 'wk' as const, id: x.id, name: x.name, phone: x.phone, rows: workerStatement(f, x.id).rows })),
  ];
}

/** the ledger, its summary and everyone's balances for the period, as a workbook */
export async function accountsExcel(f: FacState, from: string, to: string, today: string) {
  const X = await import('xlsx'); const l = ledger(f, from, to);
  const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
  const add = (name: string, aoa: (string | number | null)[][], widths: number[]) => { const ws = X.utils.aoa_to_sheet(aoa); ws['!cols'] = widths.map((wch) => ({ wch })); X.utils.book_append_sheet(wb, ws, name); };
  const period = from || to ? `من ${from || 'الأول'} لحد ${to || today}` : 'كل الفترة';
  add('دفتر الحسابات', [['دفتر حسابات المصنع', period], [], ['التاريخ', 'النوع', 'الطرف', 'البيان', 'المرجع', 'فلوس داخلة', 'فلوس خارجة', 'مش نقدي (مستحق/خصم)'],
    ...l.rows.map((r) => { const c = LEDGER_KIND[r.k].cash; return [r.date, LEDGER_KIND[r.k].ar, r.party, r.desc, r.ref, c === 'in' ? r.amt : null, c === 'out' ? r.amt : null, c ? null : r.amt]; }),
    ['', 'الإجمالي', '', '', '', l.cashIn, l.cashOut, null]], [12, 22, 20, 44, 10, 13, 13, 16]);
  add('الملخص', [['ملخص الفترة', period], [], ['البند', 'عدد الحركات', 'الإجمالي', 'نقدي؟'],
    ...(Object.keys(LEDGER_KIND) as LedgerKind[]).filter((k) => l.byKind[k]).map((k) => [LEDGER_KIND[k].ar, l.rows.filter((r) => r.k === k).length, l.byKind[k], LEDGER_KIND[k].cash === 'in' ? 'داخل' : LEDGER_KIND[k].cash === 'out' ? 'خارج' : 'لا']),
    [], ['فلوس دخلت', null, l.cashIn], ['فلوس طلعت', null, l.cashOut], ['الصافي النقدي', null, l.net], [],
    ['مبيعات الفترة (بعد الخصم)', null, l.sales], ['مصروفات الفترة (خامات ونقل ومصاريف وأجور)', null, l.costs], ['الفرق', null, l.result]], [40, 12, 14, 8]);
  const ps = parties(f);
  add('الأرصدة', [['الأرصدة', period], [], ['النوع', 'الاسم', 'أول الفترة', 'زاد', 'اتدفع/اتخصم', 'آخر الفترة'],
    ...ps.map((p) => { const s = forPeriod(p.rows, from, to); return [p.who === 'cl' ? 'عميل (عليه)' : p.who === 'sup' ? 'مورد (علينا)' : 'عامل (له)', p.name, s.open, s.dr, s.cr, s.close]; })], [14, 24, 14, 14, 14, 14]);
  X.writeFile(wb, `حسابات-المصنع-${from || 'الكل'}-${to || today}.xlsx`);
}

export default function FacAccounts() {
  const { d, f, isLoading, error } = useFac();
  const [per, setPer] = useState<{ p: Preset; from: string; to: string }>({ p: 'month', from: '', to: '' });
  const [tab, setTab] = useState<'book' | Who>('book'); const [kind, setKind] = useState<LedgerKind | ''>(''); const [q, setQ] = useState('');
  const [open, setOpen] = useState<Party | null>(null); const [busy, setBusy] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  if (!seesFactoryMoney()) return <Alert>الصفحة دي محتاجة صلاحية الفلوس.</Alert>;
  const { from, to } = presetRange(per.p, d.today, per);
  const l = ledger(f, from, to); const ps = parties(f);
  const shown = l.rows.filter((r) => (!kind || r.k === kind) && `${r.party} ${r.desc} ${r.ref}`.toLowerCase().includes(q.trim().toLowerCase()));
  const kinds = (Object.keys(LEDGER_KIND) as LedgerKind[]).filter((k) => l.byKind[k]);
  return (
    <div className="grid gap-4">
      <PageHead title="الحسابات" sub="كل حركة فلوس في المصنع في سطر: تسليمات وتحصيل، مشتريات ودفعات موردين، نقل ومصاريف، أجور وقبض. وكشف حساب كامل لأي حد ولأي فترة.">
        <Button variant="primary" disabled={busy} onClick={async () => { setBusy(true); try { await accountsExcel(f, from, to, d.today); } finally { setBusy(false); } }}><Download className="size-4" /> دفتر الحسابات Excel</Button>
      </PageHead>
      <PeriodPicker today={d.today} value={per} onChange={setPer} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="فلوس دخلت" value={money(l.cashIn)} tone="good" sub="تحصيل من العملاء" />
        <Kpi label="فلوس طلعت" value={money(l.cashOut)} tone="warn" sub="موردين، نقل، مصاريف، عمال" />
        <Kpi label="الصافي النقدي" value={money(l.net)} tone={l.net >= 0 ? 'good' : 'crit'} />
        <Kpi label="مبيعات الفترة" value={money(l.sales)} sub="اللي اتسلم للعملاء بسعره" />
        <Kpi label="مصروفات الفترة" value={money(l.costs)} sub="خامات ونقل ومصاريف وأجور" />
        <Kpi label="الفرق" value={money(l.result)} tone={l.result >= 0 ? 'good' : 'crit'} sub="مبيعات − مصروفات (تقريبي)" />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['book', `دفتر الحسابات (${l.rows.length})`], ['cl', 'العملاء'], ['sup', 'الموردين'], ['wk', 'العمال']]} />
      {tab === 'book' && (
        <div className="grid gap-3">
          {kinds.length > 0 && (
            <Card title="ملخص الفترة">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {kinds.map((k) => (
                  <button key={k} type="button" onClick={() => setKind(kind === k ? '' : k)} className={cn('flex items-center justify-between rounded-xl border px-3 py-2 text-start text-sm transition', kind === k ? 'border-accent bg-lav' : 'border-line hover:border-accent')}>
                    <span>{LEDGER_KIND[k].ar} <span className="text-xs text-muted">({l.rows.filter((r) => r.k === k).length})</span></span>
                    <b className={cn('num', LEDGER_KIND[k].cash === 'in' ? 'text-good' : LEDGER_KIND[k].cash === 'out' ? 'text-warn' : '')}>{money(l.byKind[k])}</b>
                  </button>
                ))}
              </div>
            </Card>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select value={kind} onChange={(e) => setKind(e.target.value as LedgerKind | '')} aria-label="النوع" className="w-56"><option value="">كل الأنواع</option>{kinds.map((k) => <option key={k} value={k}>{LEDGER_KIND[k].ar}</option>)}</select>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو رقم الأمر…" aria-label="ابحث في الدفتر" className="w-64 max-w-full" />
          </div>
          {!shown.length ? <Empty>مفيش حركات في الفترة دي.</Empty> : (
            <TableWrap maxHeight="60vh">
              <table className="w-full border-collapse text-sm">
                <thead><tr><th className={th}>التاريخ</th><th className={th}>النوع</th><th className={th}>الطرف</th><th className={th}>البيان</th><th className={th}>المرجع</th><th className={th}>داخل</th><th className={th}>خارج</th><th className={th}>مش نقدي</th></tr></thead>
                <tbody>{shown.map((r, i) => { const c = LEDGER_KIND[r.k].cash; return (
                  <tr key={i}>
                    <td className={cn(td, 'font-mono tabular-nums')}>{r.date}</td><td className={cn(td, 'text-xs')}>{LEDGER_KIND[r.k].ar}</td><td className={td}>{r.party}</td><td className={cn(td, 'text-xs text-muted')}>{r.desc}</td>
                    <td className={cn(td, 'font-mono text-xs')}>{r.ref}</td>
                    <td className={cn(td, 'font-mono tabular-nums text-good')}>{c === 'in' ? money(r.amt) : ''}</td><td className={cn(td, 'font-mono tabular-nums text-warn')}>{c === 'out' ? money(r.amt) : ''}</td><td className={cn(td, 'font-mono tabular-nums text-muted')}>{c ? '' : money(r.amt)}</td>
                  </tr>
                ); })}</tbody>
              </table>
            </TableWrap>
          )}
          <p className="text-xs text-muted">«مش نقدي» يعني فلوس اتحسبت بس ما اتدفعتش: تسليم لعميل لسه هيدفعه، خامات لسه هندفعها للمورد، أجور لسه هتتقبض، أو خصم.</p>
        </div>
      )}
      {tab !== 'book' && (() => {
        const list = ps.filter((p) => p.who === tab).map((p) => ({ p, s: forPeriod(p.rows, from, to) }));
        const L = WHO[tab].labels;
        return !list.length ? <Empty>مفيش حد هنا.</Empty> : (
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>الاسم</th><th className={th}>أول الفترة</th><th className={th}>{L.dr}</th><th className={th}>{L.cr}</th><th className={th}>{L.bal}</th><th className={th} /></tr></thead>
              <tbody>{list.map(({ p, s }) => (
                <tr key={p.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setOpen(p)}>
                  <td className={cn(td, 'font-semibold')}>{p.name}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.open)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.dr)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.cr)}</td>
                  <td className={cn(td, 'font-mono tabular-nums font-semibold', s.close > 0 && 'text-warn')}>{money(s.close)}</td><td className={cn(td, 'text-xs text-accent')}>كشف الحساب ←</td>
                </tr>
              ))}
                <tr className="bg-lav/60 font-semibold"><td className={td}>الإجمالي ({fmt(list.length)})</td><td className={cn(td, 'font-mono tabular-nums')}>{money(list.reduce((a, x) => a + x.s.open, 0))}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(list.reduce((a, x) => a + x.s.dr, 0))}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(list.reduce((a, x) => a + x.s.cr, 0))}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(list.reduce((a, x) => a + x.s.close, 0))}</td><td className={td} /></tr>
              </tbody>
            </table>
          </TableWrap>
        );
      })()}
      {open && (
        <Sheet wide title={`${WHO[open.who].title}: ${open.name}`} onClose={() => setOpen(null)}>
          <StatementView title={WHO[open.who].title} party={open.name} phone={open.phone} rows={open.rows} today={d.today} labels={WHO[open.who].labels} period={per} />
        </Sheet>
      )}
    </div>
  );
}
