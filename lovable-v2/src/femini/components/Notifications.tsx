import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bell } from 'lucide-react';
import { useDerived } from '@/femini/hooks/data';
import { useNavigate } from '@/femini/router';
import { comparePeriods, riskAlerts } from '@/femini/insights-tools';
import { useAllRates } from '@/femini/hooks/market';
import { cn } from '@/femini/cn';
import { Pill } from './ui';
import { serverEdition } from '@/femini/data';
import { useServer } from '@/femini/hooks/ops';
import { fmtDateTime, opsApi, type NoticeList } from '@/femini/data/cpanel/ops';
import { facAlerts, facOf } from '@/femini/domain/factory';
import { seesFactoryMoney } from '@/femini/access';

interface BellAlert { level: 'crit' | 'warn' | 'info'; title: string; body: string; cta: string; to: string }
type Notice = NoticeList['list'][number];

/** The bell of the part that is open: the warehouse and the factory each have their own alerts, never mixed. */
export function Notifications({ factory }: { factory: boolean }) { return factory ? <FactoryBell /> : <WarehouseBell />; }

function FactoryBell() {
  const { d } = useDerived();
  const alerts = useMemo(() => (d ? facAlerts(facOf(d.snap.fac), d.today, seesFactoryMoney()) : []), [d]);
  return <BellPanel title="تنبيهات المصنع" none="مفيش تنبيهات في المصنع دلوقتي." alerts={alerts} />;
}

/** The important alerts (same as Insights › risks, last 14 days), one click away on every page. */
function WarehouseBell() {
  const { d } = useDerived();
  const rates = useAllRates(d);
  const alerts = useMemo(() => (d ? riskAlerts(d, comparePeriods(d, 14), rates ?? undefined) : []), [d, rates]);
  // server edition: notices from the server too (tickets, late check ins, failed backup …), checked every minute
  const srv = useServer<NoticeList>(serverEdition ? '/api/notices' : null, 60000);
  const notices = srv.data?.list ?? [];
  const unread = srv.data?.unread ?? 0;
  const markSeen = () => { if (unread) void opsApi<NoticeList>('POST', '/api/notices', {}).then(() => srv.set({ list: notices, unread: 0 }))   /* keep the new ones highlighted until the next check */.catch(() => {}); };
  return <BellPanel title="تنبيهات المخزن" none="مفيش تنبيهات دلوقتي. المخزون والأوردرات تمام." alerts={alerts} notices={notices} unread={unread} onOpen={markSeen} />;
}

function BellPanel({ title, none, alerts, notices = [], unread = 0, onOpen }: { title: string; /** when there is nothing */ none: string; alerts: BellAlert[]; notices?: Notice[]; unread?: number; onOpen?: () => void }) {
  const nav = useNavigate(); const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  const urgent = alerts.filter((a) => a.level === 'crit').length;
  const important = alerts.filter((a) => a.level !== 'info').length + unread;
  // a new notice: the bell swings once and its dot sends a ring out (not on the first load, never in a loop)
  const prev = useRef<number | null>(null); const [ring, setRing] = useState(0);
  useEffect(() => { if (prev.current !== null && important > prev.current) setRing((n) => n + 1); prev.current = important; }, [important]);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('mousedown', out); addEventListener('keydown', esc);
    return () => { removeEventListener('mousedown', out); removeEventListener('keydown', esc); };
  }, [open]);
  const tone = { crit: 'border-crit-line bg-crit-bg', warn: 'border-warn-line bg-warn-bg', info: 'border-line bg-surface' };
  const lbl = { crit: 'عاجل', warn: 'انتبه', info: 'للعلم' };
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((x) => { if (!x) onOpen?.(); return !x; })} aria-expanded={open} aria-label={important ? `${title}: ${important}` : title}
        className="relative grid size-10 place-items-center rounded-xl border border-line bg-surface text-ink transition hover:bg-lav">
        <Bell key={`b${ring}`} className={cn('size-5', ring > 0 && 'bell-swing')} strokeWidth={1.8} />
        {important > 0 && <span key={`d${ring}`} className={cn(ring > 0 && 'ring-out', 'absolute -end-1 -top-1 min-w-5 rounded-full px-1 py-0.5 text-center font-mono text-[10px] leading-none font-semibold text-on-accent', urgent ? 'bg-crit' : 'bg-warn')}>{important}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label={title} className="absolute end-0 top-full z-40 mt-2 w-[min(92vw,380px)] rounded-2xl border border-line bg-surface p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between px-1"><b className="font-display">{title}</b><span className="text-xs text-muted">{alerts.length ? `${urgent} عاجل · ${alerts.length} إجمالي` : ''}</span></div>
          {notices.length > 0 && (
            <div className="mb-3 grid max-h-[32vh] gap-1.5 overflow-y-auto border-b border-line pb-3">
              {notices.slice(0, 15).map((n) => (
                <button key={n.id} type="button" onClick={() => { setOpen(false); if (n.url) nav(n.url); }}
                  className={cn('grid gap-0.5 rounded-xl border px-2.5 py-2 text-start transition hover:bg-lav', n.seen ? 'border-line' : 'border-accent/40 bg-accent-soft')}>
                  <span className="flex items-center gap-2"><b className="text-sm text-ink">{n.title}</b><span className="ms-auto num text-[11px] text-muted">{fmtDateTime(n.at)}</span></span>
                  {n.body && <span className="text-xs text-muted">{n.body}</span>}
                </button>))}
            </div>
          )}
          {!alerts.length ? <p className="px-1 py-3 text-sm text-muted">{none}</p> : (
            <div className="grid max-h-[60vh] gap-2 overflow-y-auto">{alerts.map((a, i) => (
              <button key={i} type="button" onClick={() => { setOpen(false); nav(a.to); }} className={cn('grid grid-cols-[auto_1fr] items-start gap-2.5 rounded-xl border p-2.5 text-start transition hover:brightness-[0.98]', tone[a.level])}>
                <AlertTriangle className={cn('mt-0.5 size-4', a.level === 'crit' ? 'text-crit' : a.level === 'warn' ? 'text-warn' : 'text-muted')} />
                <span className="min-w-0"><span className="flex flex-wrap items-center gap-1.5"><b className="text-sm text-ink">{a.title}</b><Pill tone={a.level === 'info' ? 'info' : a.level}>{lbl[a.level]}</Pill></span>
                  <span className="mt-0.5 block text-xs text-muted">{a.body}</span>
                  <span className="mt-1 block text-xs font-semibold text-accent">{a.cta} ←</span></span>
              </button>))}</div>
          )}
        </div>
      )}
    </div>
  );
}
