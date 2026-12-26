import { say } from '@/femini/i18n';
import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, Pencil, Save } from 'lucide-react';
import { Alert, Button, Card, Field, Kpi, Sheet } from '@/femini/components/ui';
import { useToast } from '@/femini/components/toast';
import { useNavigate } from '@/femini/router';
import { useDerived } from '@/femini/hooks/data';
import { useAllRates } from '@/femini/hooks/market';
import { useServer } from '@/femini/hooks/ops';
import { change, comparePeriods, monthCompare, riskAlerts } from '@/femini/insights-tools';
import { isAdminUser, opsApi, type Overview } from '@/femini/data/cpanel/ops';
import { cn } from '@/femini/cn';

/** the month figures that can carry a target */
const TARGETS: { key: 'ordersMonth' | 'shippedMonth' | 'shipRate' | 'cancelPct'; label: string; unit: string; lowerIsBetter?: boolean }[] = [
  { key: 'ordersMonth', label: 'أوردرات الشهر', unit: 'أوردر' },
  { key: 'shippedMonth', label: 'اتشحن الشهر', unit: 'أوردر' },
  { key: 'shipRate', label: 'نسبة الشحن من المطلوب', unit: '%' },
  { key: 'cancelPct', label: 'نسبة الإلغاء', unit: '%', lowerIsBetter: true },
];

/** the unit as it is shown: asked for while drawing, so it follows the language */
const unitOf = (t: { unit: string }) => (t.unit === '%' ? '%' : say('أوردر', 'orders'));

function Delta({ cur, prev, lowerIsBetter }: { cur: number; prev: number; lowerIsBetter?: boolean }) {
  const c = change(cur, prev);
  if (c === null) return <span className="text-xs text-muted">مفيش مقارنة</span>;
  const good = lowerIsBetter ? c <= 0 : c >= 0;
  return <span className={cn('text-xs font-semibold', good ? 'text-good' : 'text-crit')}>{c > 0 ? '▲' : c < 0 ? '▼' : '='} {Math.abs(c)}% عن نفس الأيام الشهر اللي فات ({prev})</span>;
}

/**
 * Server edition, top of the Insights summary: what is waiting for someone to act (stock risks, idle tickets, team not
 * checked in, a failed backup or a database update) and this month against the same days of last month, with the targets.
 */
export function OpsSummary() {
  const { d } = useDerived();
  const nav = useNavigate();
  const toast = useToast();
  const { data: ov, reload } = useServer<Overview>('/api/overview', 120000);
  const rates = useAllRates(d);
  const alerts = useMemo(() => (d ? riskAlerts(d, comparePeriods(d, 14), rates ?? undefined).filter((a) => a.level !== 'info') : []), [d, rates]);
  const m = useMemo(() => (d ? monthCompare(d) : null), [d]);
  const [editT, setEditT] = useState(false);
  const admin = isAdminUser();
  const val = (k: (typeof TARGETS)[number]['key'], w: NonNullable<typeof m>['cur']) =>
    k === 'ordersMonth' ? w.orders : k === 'shippedMonth' ? w.shipped : k === 'shipRate' ? w.rate : (w.orders + w.cancelled ? Math.round((w.cancelled / (w.orders + w.cancelled)) * 100) : 0);
  const waiting: { tone: 'crit' | 'warn' | 'info'; title: string; body: string; to: string }[] = [];
  for (const a of alerts) waiting.push({ tone: a.level === 'crit' ? 'crit' : 'warn', title: a.title, body: a.body, to: a.to });
  if (ov?.tickets.stale) waiting.push({ tone: 'warn', title: `${ov.tickets.stale} تذكرة بقالها 3 أيام من غير تحديث`, body: `أقدم تذكرة مفتوحة من ${ov.tickets.oldestDays} يوم.`, to: '/tickets' });
  if (ov?.team && ov.team.tracked && ov.team.in < ov.team.tracked) waiting.push({ tone: 'info', title: `${ov.team.tracked - ov.team.in} من الفريق لسه ما سجلوش حضور`, body: ov.team.late ? `${ov.team.late} اتأخروا النهارده.` : 'لحد دلوقتي.', to: '/team?tab=report' });
  if (ov?.admin?.pending.length) waiting.push({ tone: 'crit', title: 'فيه تحديث لقاعدة البيانات لسه ما اتطبقش', body: ov.admin.pending.join('، '), to: '/settings?tab=data' });
  if (ov?.admin && ov.admin.backup.last && !ov.admin.backup.last.ok) waiting.push({ tone: 'crit', title: 'آخر نسخة احتياطية فشلت', body: ov.admin.backup.last.error ?? '', to: '/settings?tab=data' });
  return (
    <>
      {waiting.length > 0 && (
        <div className="grid gap-2 print:hidden">{waiting.map((w, i) => (
          <button key={i} type="button" onClick={() => nav(w.to)} className={cn('grid grid-cols-[auto_1fr_auto] items-start gap-2.5 rounded-xl border p-3 text-start hover:brightness-[0.98]', w.tone === 'crit' ? 'border-crit-line bg-crit-bg' : w.tone === 'warn' ? 'border-warn-line bg-warn-bg' : 'border-line bg-lav')}>
            <AlertTriangle className={cn('mt-0.5 size-4', w.tone === 'crit' ? 'text-crit' : w.tone === 'warn' ? 'text-warn' : 'text-muted')} />
            <span className="min-w-0"><b className="text-sm">{w.title}</b><span className="mt-0.5 block text-xs text-muted">{w.body}</span></span>
            <ChevronLeft className="mt-0.5 size-4 text-muted" />
          </button>))}
        </div>
      )}
      {m && (
        <Card title="الشهر ده" hint={`من ${m.cur.from} لحد النهارده · قدام نفس الأيام من الشهر اللي فات`} action={admin ? <Button size="sm" variant="ghost" className="print:hidden" onClick={() => setEditT(true)}><Pencil className="size-3.5" /> الأهداف</Button> : undefined}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{TARGETS.map((t) => {
            const cur = val(t.key, m.cur); const prev = val(t.key, m.prev); const target = ov?.targets[t.key];
            const progress = target ? Math.min(100, Math.round((cur / target) * 100)) : null;
            return (
              <Kpi key={t.key} label={t.label} value={`${cur}${t.unit === '%' ? '%' : ''}`} sub={<Delta cur={cur} prev={prev} lowerIsBetter={t.lowerIsBetter} />}>
                {target ? (
                  <div className="mt-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-lav"><i className={cn('block h-full rounded-full', t.lowerIsBetter ? (cur <= target ? 'bg-good' : 'bg-crit') : (progress! >= 100 ? 'bg-good' : 'bg-accent'))} style={{ width: `${t.lowerIsBetter ? 100 : progress}%` }} /></div>
                    <span className="mt-1 block text-[11px] text-muted">الهدف {target}{t.unit === '%' ? '%' : ` ${unitOf(t)}`}{!t.lowerIsBetter && t.unit !== '%' ? ` · ${progress}%` : ''}</span>
                  </div>
                ) : null}
              </Kpi>
            );
          })}</div>
          <p className="mt-3 text-xs text-muted">الشهر اللي فات كله: {m.prevMonth.orders} أوردر، اتشحن {m.prevMonth.shipped}، اتلغى {m.prevMonth.cancelled}.</p>
        </Card>
      )}
      {editT && ov && <TargetsSheet targets={ov.targets} onClose={() => setEditT(false)} onSaved={async () => { setEditT(false); toast('اتحفظت الأهداف'); await reload(); }} />}
    </>
  );
}

function TargetsSheet({ targets, onClose, onSaved }: { targets: Record<string, number>; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(TARGETS.map((t) => [t.key, targets[t.key] ? String(targets[t.key]) : ''])));
  const [err, setErr] = useState('');
  const save = async () => {
    const clean = Object.fromEntries(Object.entries(v).filter(([, x]) => x.trim() !== '' && Number(x) > 0).map(([k, x]) => [k, Number(x)]));
    try { await opsApi('POST', '/api/overview/targets', { targets: clean }); onSaved(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Sheet title="أهداف الشهر" onClose={onClose} footer={<Button variant="primary" onClick={save}><Save className="size-4" /> احفظ</Button>}>
      <div className="grid gap-3">{TARGETS.map((t) => (
        <Field key={t.key} label={`${t.label} (${unitOf(t)})${t.lowerIsBetter ? ' · الحد الأقصى' : ''}`}>
          <input type="number" min={0} value={v[t.key]} onChange={(e) => setV({ ...v, [t.key]: e.target.value })} placeholder="من غير هدف" />
        </Field>))}
        <p className="text-xs text-muted">الهدف للشهر كله. فاضي = من غير هدف.</p>
        {err && <Alert tone="crit">{err}</Alert>}
      </div>
    </Sheet>
  );
}
