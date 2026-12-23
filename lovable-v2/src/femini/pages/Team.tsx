import { useEffect, useMemo, useState } from 'react';
import { MK_NAME, type MkShipped } from '@/femini/domain/market';
import { Crosshair, Fingerprint, LogIn, LogOut, MapPin, Save, Smartphone, Trash2 } from 'lucide-react';
import { ATT_CHANGED } from '@/femini/components/WorkplacePing';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Field, Kpi, Pill, Seg, TableWrap, Tabs, Sheet, th, td } from '@/femini/components/ui';
import { useToast } from '@/femini/components/toast';
import { useNavigate, useSearchParams } from '@/femini/router';
import { useServer } from '@/femini/hooks/ops';
import {
  ApiError, bioAssert, bioRegister, bioSupported, can, fmtDateTime, fmtDur, getLocation, me, opsApi,
  type ActivitySession, type AtPlace, type AttDay, type Place, type AttendanceData, type AttSettings, type BioDevice, type Plan, type SeenDevice,
} from '@/femini/data/cpanel/ops';
import { useDerived } from '@/femini/hooks/data';
import { cairoDay, cairoToday as cairoDayNow } from '@/femini/domain/dates';
import type { Order } from '@/femini/domain/types';

const DAYS = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const cairoToday = () => cairoDayNow();
const monthStart = (d: string) => d.slice(0, 8) + '01';
const mins = (m: number | null | undefined) => (m ? fmtDur(m * 60) : '—');

/** Server edition: attendance (check in / out, with fingerprint where required) and, for managers, the team and the activity log. */
export default function Team() {
  const [sp, setSp] = useSearchParams();
  const manager = can('team');
  const nav = useNavigate();
  const tab = (sp.get('tab') as 'att' | 'orders' | 'report' | 'devices' | 'activity' | 'settings') ?? 'att';
  useEffect(() => { if (tab === 'activity') nav('/activity'); }, [tab, nav]);   // the activity log has its own page in the side menu now
  const go = (t: string) => { const p = new URLSearchParams(sp); p.set('tab', t); setSp(p, { replace: true }); };
  return (
    <>
      <PageHead title="الحضور والفريق" sub={manager ? 'الحضور، أوردرات الفريق، والأجهزة' : 'سجّل حضورك وانصرافك وشوف أيامك'} />
      {manager && <Tabs value={tab} onChange={go} tabs={[['att', 'حضوري'], ['orders', 'أوردرات الفريق'], ['report', 'تقرير الحضور'], ['devices', 'الأجهزة'], ['settings', 'المواعيد والبصمة']]} />}
      {tab === 'att' || !manager ? <MyAttendance /> : tab === 'orders' ? <TeamOrders /> : tab === 'report' ? <TeamReport /> : tab === 'devices' ? <Devices /> : <AttendanceSettings />}
    </>
  );
}

function MyAttendance() {
  const toast = useToast();
  const today = cairoToday();
  const { data, error, reload } = useServer<AttendanceData>(`/api/attendance?from=${monthStart(today)}&to=${today}`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (error) return <Alert tone="crit">{error}</Alert>;
  if (!data) return <Card><p className="text-sm text-muted">بيحمّل…</p></Card>;
  const m = data.me;
  const punch = async (action: 'in' | 'out') => {
    setBusy(true); setErr('');
    try {
      // a registered phone signs with the fingerprint; where it is optional, a cancelled fingerprint still checks in
      const bio = m.hasDevice ? await bioAssert().catch((e) => { if (m.bio) throw e; return undefined; }) : undefined;
      // where a workplace is set, the location goes with it ("block" refuses without it; "note" goes through anyway)
      const loc = m.place && m.place !== 'off' ? await getLocation().catch((e) => { if (m.place === 'block') throw e; return undefined; }) : undefined;
      const r = await opsApi<{ msg: string }>('POST', '/api/attendance', { action, bio, ...(loc ? { loc } : {}) });
      toast(r.msg); window.dispatchEvent(new Event(ATT_CHANGED)); await reload();
    } catch (e) {
      setErr(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const register = async () => {
    setBusy(true); setErr('');
    try { await bioRegister(); toast('اتسجّلت البصمة على الموبايل ده'); await reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const removePhone = async (id: string) => {
    if (!confirm('تشيل الموبايل ده من البصمة؟')) return;
    setBusy(true); setErr('');
    try { await opsApi('POST', '/api/attendance', { action: 'bioRemove', id }); toast('اتشال الموبايل'); await reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const myId = me()?.id ?? '';
  const mine = data.days.filter((d) => d.user === myId);
  const total = data.totals.find((t) => t.user === myId);
  return (
    <div className="grid gap-5">
      {!m.tracked ? <Alert>حسابك مش ضمن الحضور والانصراف. لو المفروض يكون، كلّم المدير.</Alert> : (
        <Card title="النهارده" hint={`ميعادك ${m.plan.start} – ${m.plan.end}${m.plan.off.length ? ` · إجازة ${m.plan.off.map((d) => DAYS[d]).join('، ')}` : ''}`}>
          <div className="flex flex-wrap items-center gap-3">
            <div className="grid gap-1 text-sm">
              <span>حضور: <b className="num">{m.today?.in ?? '—'}</b>{m.today?.late ? <Pill tone="warn">متأخر {m.today.late} د</Pill> : null}{m.today?.inBio ? <Fingerprint className="ms-1 inline size-4 text-good" aria-label="بالبصمة" /> : null}</span>
              <span>انصراف: <b className="num">{m.today?.out ?? '—'}</b>{m.today?.early ? <Pill tone="warn">بدري {m.today.early} د</Pill> : null}</span>
            </div>
            <div className="ms-auto flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || !!m.today?.in || (m.bio && !m.hasDevice)} onClick={() => punch('in')}><LogIn className="size-4" /> سجّل حضور</Button>
              <Button disabled={busy || !m.open} onClick={() => punch('out')}><LogOut className="size-4" /> سجّل انصراف</Button>
            </div>
          </div>
          {m.bio && <p className="mt-3 text-xs text-muted"><Fingerprint className="inline size-3.5" /> الحضور عندك بالبصمة أو Face ID من موبايلك المسجّل.</p>}
          {m.place && m.place !== 'off' && <p className="mt-1 text-xs text-muted"><MapPin className="inline size-3.5" /> الحضور والانصراف {m.place === 'block' ? 'من مكان الشغل بس' : 'بيتسجّل معاه مكانك'}، فهيطلب الموقع (GPS). وطول ما إنت مسجّل حضور والبرنامج مفتوح، بيتأكد كل كام دقيقة إنك في المكان.</p>}
          {(m.bio || bioSupported() || !!data.devices?.length) && (
            <div className="mt-3 grid gap-2 rounded-xl border border-line bg-lav p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Smartphone className="size-4" /> {!m.hasDevice ? (m.bio ? 'لازم تسجّل موبايلك للبصمة مرة واحدة الأول.' : 'تقدر تسجّل موبايلك للبصمة (اختياري).') : 'موبايلاتك المسجّلة للبصمة:'}
                {bioSupported() && <Button size="sm" className="ms-auto" disabled={busy} onClick={register}>{m.hasDevice ? 'ضيف الموبايل ده' : 'سجّل الموبايل ده'}</Button>}
              </div>
              {!!data.devices?.length && (
                <ul className="grid gap-1">{data.devices.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center gap-2 text-xs"><b className="text-sm">{x.device || 'موبايل'}</b><span className="text-muted">آخر بصمة {x.used ? fmtDateTime(x.used) : '—'}</span>
                    <Button size="sm" variant="ghost" className="ms-auto" disabled={busy} onClick={() => removePhone(x.id)}><Trash2 className="size-3.5" /> شيل</Button></li>))}
                </ul>
              )}
            </div>
          )}
          {err && <Alert tone="crit" className="mt-3">{err}</Alert>}
        </Card>
      )}
      {total && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="أيام حضور الشهر ده" value={total.days} />
          <Kpi label="أيام تأخير" value={total.late} sub={total.lateMin ? `إجمالي ${mins(total.lateMin)}` : undefined} tone={total.late ? 'warn' : undefined} />
          <Kpi label="غياب" value={total.absent} tone={total.absent ? 'crit' : undefined} />
          <Kpi label="ساعات الشغل" value={mins(total.worked)} />
        </div>
      )}
      <DaysTable days={mine} absent={data.absent.filter((a) => a.user === myId)} showName={false} />
    </div>
  );
}

/** Where a check in / out was made, against the workplace (only when the workplace check was on). */
function Where({ at }: { at?: AtPlace | null }) {
  if (!at) return null;
  return at.far ? <Pill tone="crit">بعيد {at.dist >= 1000 ? `${(at.dist / 1000).toFixed(1)} كم` : `${at.dist} م`}</Pill>
    : <MapPin className="inline size-3.5 text-good" aria-label={`من مكان الشغل (${at.dist} م)`} />;
}

function DaysTable({ days, absent, showName, onFix }: { days: AttDay[]; absent: { user: string; name: string; day: string }[]; showName: boolean; onFix?: (d: AttDay | { user: string; name: string; day: string }) => void }) {
  const rows = [...days.map((d) => ({ ...d, abs: false as const })), ...absent.map((a) => ({ ...a, abs: true as const }))].sort((a, b) => (b.day + b.name).localeCompare(a.day + a.name));
  if (!rows.length) return <Card><Empty>مفيش أيام في الفترة دي.</Empty></Card>;
  return (
    <TableWrap>
      <table className="w-full text-sm">
        <thead><tr><th className={th}>اليوم</th>{showName && <th className={th}>الاسم</th>}<th className={th}>حضور</th><th className={th}>انصراف</th><th className={th}>الشغل</th><th className={th}>ملاحظات</th>{onFix && <th className={th} />}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.user + r.day}>
            <td className={td}><span className="num">{r.day}</span> <span className="text-xs text-muted">{DAYS[new Date(r.day + 'T12:00:00Z').getUTCDay()]}</span></td>
            {showName && <td className={td}>{r.name}</td>}
            {r.abs ? <td className={td} colSpan={3}><Pill tone="crit">غياب</Pill></td> : (<>
              <td className={td}><span className="num">{r.in ?? '—'}</span> {r.late ? <Pill tone="warn">+{r.late} د</Pill> : null} {r.inBio ? <Fingerprint className="inline size-3.5 text-good" aria-label="بالبصمة" /> : null} <Where at={r.inAt} /></td>
              <td className={td}><span className="num">{r.out ?? '—'}</span> {r.early ? <Pill tone="warn">−{r.early} د</Pill> : null} <Where at={r.outAt} /></td>
              <td className={td}>{mins(r.worked)}</td>
            </>)}
            <td className={td + ' text-xs text-muted'}>{r.abs ? '' : <>{r.plan === 'إجازة' ? 'يوم إجازة · ' : ''}{r.fixed ? 'اتعدّل يدوي' : ''}{r.note ? ` · ${r.note}` : ''}</>}</td>
            {onFix && <td className={td}><Button size="sm" variant="ghost" onClick={() => onFix(r)}>تعديل</Button></td>}
          </tr>))}
        </tbody>
      </table>
    </TableWrap>
  );
}

function TeamReport() {
  const today = cairoToday();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [who, setWho] = useState('');
  const { data, error, reload } = useServer<AttendanceData>(`/api/attendance?from=${from}&to=${to}`);
  const [fix, setFix] = useState<{ user: string; name: string; day: string; in?: string | null; out?: string | null; note?: string } | null>(null);
  const days = (data?.days ?? []).filter((d) => !who || d.user === who);
  const absent = (data?.absent ?? []).filter((d) => !who || d.user === who);
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="من"><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="إلى"><input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="الموظف"><select value={who} onChange={(e) => setWho(e.target.value)}><option value="">الكل</option>{data?.totals.map((t) => <option key={t.user} value={t.user}>{t.name}</option>)}</select></Field>
      </div>
      {error && <Alert tone="crit">{error}</Alert>}
      {data && (
        <TableWrap>
          <table className="w-full text-sm">
            <thead><tr><th className={th}>الاسم</th><th className={th}>المواعيد</th><th className={th}>حضور</th><th className={th}>تأخير</th><th className={th}>خروج بدري</th><th className={th}>غياب</th><th className={th}>الساعات</th><th className={th}>بالبصمة</th></tr></thead>
            <tbody>{data.totals.map((t) => (
              <tr key={t.user} className={who === t.user ? 'bg-accent-soft' : ''} onClick={() => setWho(who === t.user ? '' : t.user)}>
                <td className={td}><b>{t.name}</b></td><td className={td + ' font-mono tabular-nums text-xs'}>{t.plan.start}–{t.plan.end}</td>
                <td className={td + ' font-mono tabular-nums'}>{t.days}</td><td className={td}>{t.late ? <Pill tone="warn">{t.late} · {mins(t.lateMin)}</Pill> : '0'}</td>
                <td className={td + ' font-mono tabular-nums'}>{t.early}</td><td className={td}>{t.absent ? <Pill tone="crit">{t.absent}</Pill> : '0'}</td>
                <td className={td}>{mins(t.worked)}</td><td className={td + ' font-mono tabular-nums'}>{t.bio}</td>
              </tr>))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {data && <DaysTable days={days} absent={absent} showName onFix={(r) => setFix(r as typeof fix)} />}
      {fix && <FixSheet row={fix} onClose={() => setFix(null)} onDone={async () => { setFix(null); await reload(); }} />}
    </div>
  );
}

function FixSheet({ row, onClose, onDone }: { row: { user: string; name: string; day: string; in?: string | null; out?: string | null; note?: string }; onClose: () => void; onDone: () => void }) {
  const [inT, setIn] = useState(row.in ?? ''); const [outT, setOut] = useState(row.out ?? ''); const [note, setNote] = useState('');
  const [err, setErr] = useState(''); const toast = useToast();
  const save = async () => {
    try { await opsApi('POST', '/api/attendance', { action: 'fix', user: row.user, day: row.day, in: inT, out: outT, note }); toast('اتعدّل اليوم'); onDone(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Sheet title={`تعديل ${row.name} · ${row.day}`} onClose={onClose} footer={<Button variant="primary" disabled={!note.trim()} onClick={save}><Save className="size-4" /> احفظ</Button>}>
      <div className="grid gap-3">
        <Field label="حضور (فاضي = مفيش)"><input type="time" value={inT} onChange={(e) => setIn(e.target.value)} /></Field>
        <Field label="انصراف (فاضي = مفيش)"><input type="time" value={outT} onChange={(e) => setOut(e.target.value)} /></Field>
        <Field label="السبب (لازم)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلًا: نسي يسجّل، مأمورية برا" /></Field>
        <p className="text-xs text-muted">كل تعديل بيتسجل باسمك مع القيم القديمة.</p>
        {err && <Alert tone="crit">{err}</Alert>}
      </div>
    </Sheet>
  );
}

/** Its own page in the side menu: who opened the app, when, from which device, for how long, and what they did. */
export function Activity() {
  if (!can('team')) return <Card><Empty>سجل النشاط للأدمن والمدير بس.</Empty></Card>;
  return <><PageHead title="سجل النشاط" sub="كل واحد فتح السيستم إمتى، من أنهي جهاز، قعد قد إيه، وعمل إيه." /><ActivityLog /></>;
}

function ActivityLog() {
  const today = cairoToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [who, setWho] = useState('');
  const { data, error } = useServer<{ sessions: ActivitySession[]; online?: { user: string; name: string; device: string; seen: string }[]; users: { id: string; name: string }[] }>(`/api/activity?events=1&from=${from}&to=${to}${who ? `&user=${who}` : ''}`);
  const [open, setOpen] = useState<ActivitySession | null>(null);
  const byUser = useMemo(() => {
    const m = new Map<string, { name: string; n: number; active: number; last: string }>();
    for (const s of data?.sessions ?? []) {
      const x = m.get(s.user) ?? { name: s.name, n: 0, active: 0, last: '' };
      x.n++; x.active += s.active; if (s.last > x.last) x.last = s.last; m.set(s.user, x);
    }
    return [...m.entries()].sort((a, b) => b[1].active - a[1].active);
  }, [data]);
  const EV: Record<string, string> = { page: 'فتح', save: 'حفظ', search: 'بحث', print: 'طباعة' };
  const show = (k: string, v: string) => (k === 'page' ? pageName(v) : v);
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="من"><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="إلى"><input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="الحساب"><select value={who} onChange={(e) => setWho(e.target.value)}><option value="">الكل</option>{data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      </div>
      {error && <Alert tone="crit">{error}</Alert>}
      {data?.online && data.online.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">فاتحين السيستم دلوقتي:</span>{data.online.map((o) => <Pill key={o.user + o.device} tone="good" title={o.device}>{o.name} · {o.device}</Pill>)}</div>}
      {byUser.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{byUser.map(([id, u]) => <Kpi key={id} label={u.name} value={fmtDur(u.active)} sub={`${u.n} مرة · آخر نشاط ${fmtDateTime(u.last)}`} onClick={() => setWho(who === id ? '' : id)} />)}</div>
      )}
      {data && !data.sessions.length ? <Card><Empty>مفيش نشاط في الفترة دي.</Empty></Card> : data && (
        <TableWrap>
          <table className="w-full text-sm">
            <thead><tr><th className={th}>الحساب</th><th className={th}>من</th><th className={th}>آخر نشاط</th><th className={th}>وقت فعلي على الشاشة</th><th className={th}>الجهاز</th><th className={th}>الحركات</th></tr></thead>
            <tbody>{data.sessions.map((s) => (
              <tr key={s.sid} className="cursor-pointer hover:bg-lav" onClick={() => setOpen(s)}>
                <td className={td}><b>{s.name}</b></td><td className={td + ' font-mono tabular-nums'}>{fmtDateTime(s.start)}</td><td className={td + ' font-mono tabular-nums'}>{fmtDateTime(s.last)}</td>
                <td className={td}>{fmtDur(s.active)}</td><td className={td + ' text-xs'}>{s.device}<span className="text-muted"> · {s.ip}</span></td><td className={td + ' font-mono tabular-nums'}>{s.n}</td>
              </tr>))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {open && (
        <Sheet title={`${open.name} · ${fmtDateTime(open.start)}`} onClose={() => setOpen(null)}>
          <ol className="grid gap-1.5 text-sm">{(open.events ?? []).map(([k, v], i) => <li key={i} className="flex gap-2"><Pill>{EV[k] ?? k}</Pill><span className="min-w-0 break-words">{show(k, v)}</span></li>)}</ol>
        </Sheet>
      )}
    </div>
  );
}

function PlanFields({ plan, onChange }: { plan: Plan; onChange: (p: Plan) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="بداية الشغل"><input type="time" value={plan.start} onChange={(e) => onChange({ ...plan, start: e.target.value })} /></Field>
      <Field label="نهاية الشغل"><input type="time" value={plan.end} onChange={(e) => onChange({ ...plan, end: e.target.value })} /></Field>
      <Field label="سماح التأخير (دقايق)"><input type="number" min={0} max={120} value={plan.grace} onChange={(e) => onChange({ ...plan, grace: Number(e.target.value) || 0 })} /></Field>
      <div className="sm:col-span-3">
        <span className="text-xs font-medium text-muted">أيام الإجازة</span>
        <div className="mt-1.5 flex flex-wrap gap-1.5">{DAYS.map((d, i) => (
          <button key={i} type="button" aria-pressed={plan.off.includes(i)} onClick={() => onChange({ ...plan, off: plan.off.includes(i) ? plan.off.filter((x) => x !== i) : [...plan.off, i].sort() })}
            className={`rounded-full border px-3 py-1 text-[13px] ${plan.off.includes(i) ? 'border-accent bg-accent text-on-accent' : 'border-line2 bg-surface'}`}>{d}</button>))}
        </div>
      </div>
    </div>
  );
}

function AttendanceSettings() {
  const today = cairoToday();
  const { data, reload } = useServer<AttendanceData & { settings: AttSettings }>(`/api/attendance?from=${today}&to=${today}`);
  const users = useServer<{ people: { id: string; name: string }[] }>('/api/tickets');
  const [s, setS] = useState<AttSettings | null>(null);
  const [err, setErr] = useState(''); const toast = useToast();
  const cur = s ?? data?.settings ?? null;
  if (!cur || !users.data) return <Card><p className="text-sm text-muted">بيحمّل…</p></Card>;
  const people = users.data.people;
  const set = (p: Partial<AttSettings>) => setS({ ...cur, ...p });
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const save = async () => {
    setErr('');
    try { await opsApi('POST', '/api/attendance', { action: 'settings', settings: cur }); toast('اتحفظت مواعيد الحضور'); setS(null); await reload(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="grid gap-5">
      <Card title="مين بيسجّل حضور" hint={cur.people.length ? `${cur.people.length} شخص` : 'الكل'}>
        <p className="mb-2 text-xs text-muted">لو ما اخترتش حد، كل الحسابات بتسجّل حضور.</p>
        <div className="flex flex-wrap gap-1.5">{people.map((p) => (
          <button key={p.id} type="button" aria-pressed={cur.people.includes(p.id)} onClick={() => set({ people: toggle(cur.people, p.id) })}
            className={`rounded-full border px-3 py-1 text-[13px] ${cur.people.includes(p.id) ? 'border-accent bg-accent text-on-accent' : 'border-line2 bg-surface'}`}>{p.name}</button>))}
        </div>
      </Card>
      <Card title="مواعيد الشغل لكل الناس"><PlanFields plan={cur.def} onChange={(def) => set({ def })} /></Card>
      <Card title="مواعيد خاصة لموظفين معيّنين" hint="بتغطّي على المواعيد العامة">
        <div className="grid gap-4">
          {Object.entries(cur.per).map(([uid, plan]) => (
            <div key={uid} className="rounded-xl border border-line p-3">
              <div className="mb-2 flex items-center gap-2"><b>{people.find((p) => p.id === uid)?.name ?? uid}</b>
                <Button size="sm" variant="danger" className="ms-auto" onClick={() => { const per = { ...cur.per }; delete per[uid]; set({ per }); }}><Trash2 className="size-3.5" /> شيل</Button></div>
              <PlanFields plan={plan} onChange={(p) => set({ per: { ...cur.per, [uid]: p } })} />
            </div>))}
          <Field label="ضيف موظف بمواعيد خاصة">
            <select value="" onChange={(e) => e.target.value && set({ per: { ...cur.per, [e.target.value]: { ...cur.def } } })}>
              <option value="">اختار…</option>{people.filter((p) => !cur.per[p.id]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </div>
      </Card>
      <Card title="البصمة / Face ID">
        <Seg value={cur.bio.mode} onChange={(mode) => set({ bio: { ...cur.bio, mode } })} options={[['off', 'اختيارية'], ['all', 'إجباري للكل'], ['some', 'إجباري لناس معيّنة']]} />
        <ul className="mt-3 grid gap-1 text-xs text-muted">
          <li><b>اختيارية:</b> أي حد يسجّل بالزرار عادي، واللي سجّل موبايله بيتسجل له بالبصمة.</li>
          <li><b>إجباري للكل:</b> محدش يسجّل حضور إلا بالبصمة من موبايل من موبايلاته المسجّلة (تليجرام مش هيسجّل حضور).</li>
          <li><b>إجباري لناس معيّنة:</b> نفس الإجباري بس للناس اللي تختارهم، والباقي اختياري.</li>
        </ul>
        {cur.bio.mode === 'some' && (
          <div className="mt-3 flex flex-wrap gap-1.5">{people.map((p) => (
            <button key={p.id} type="button" aria-pressed={cur.bio.users.includes(p.id)} onClick={() => set({ bio: { ...cur.bio, users: toggle(cur.bio.users, p.id) } })}
              className={`rounded-full border px-3 py-1 text-[13px] ${cur.bio.users.includes(p.id) ? 'border-accent bg-accent text-on-accent' : 'border-line2 bg-surface'}`}>{p.name}</button>))}
          </div>
        )}
        <p className="mt-3 text-xs text-muted">كل واحد يقدر يسجّل لحد 5 موبايلات. الموبايلات المسجّلة وكل الأجهزة اللي فتحوا منها في تبويب «الأجهزة».</p>
      </Card>
      <PlaceCard place={cur.place ?? { lat: null, lng: null, radius: 150, mode: 'off' }} onChange={(place) => set({ place })} />
      {err && <Alert tone="crit">{err}</Alert>}
      <div><Button variant="primary" disabled={!s} onClick={save}><Save className="size-4" /> احفظ الإعدادات</Button></div>
    </div>
  );
}

/** The workplace: a point and a radius, and what happens when someone checks in / out from far away. */
function PlaceCard({ place, onChange }: { place: Place; onChange: (p: Place) => void }) {
  const [text, setText] = useState(place.lat != null ? `${place.lat}, ${place.lng}` : '');
  const [msg, setMsg] = useState('');
  const parse = (v: string) => {
    setText(v);
    const m = v.match(/(-?\d{1,2}\.\d+)\s*[,،\s]\s*(-?\d{1,3}\.\d+)/);
    onChange({ ...place, lat: m ? Number(m[1]) : null, lng: m ? Number(m[2]) : null });
  };
  const here = async () => {
    setMsg('بيجيب مكانك…');
    try {
      const l = await getLocation();
      setText(`${l.lat.toFixed(6)}, ${l.lng.toFixed(6)}`);
      onChange({ ...place, lat: Number(l.lat.toFixed(6)), lng: Number(l.lng.toFixed(6)) });
      setMsg(l.acc > 50 ? `اتحدد بدقة حوالي ${l.acc} متر. الأحسن تعملها وإنت جوه المخزن والـGPS شغّال.` : `اتحدد بدقة ${l.acc} متر.`);
    } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <Card title="مكان الشغل" hint={place.lat != null ? `نص قطر ${place.radius} متر` : 'مش متحدد'}>
      <Seg value={place.mode} onChange={(mode) => onChange({ ...place, mode })} options={[['off', 'مقفول'], ['note', 'سجّل المكان ونبّهني'], ['block', 'من المكان بس']]} />
      <ul className="mt-3 grid gap-1 text-xs text-muted">
        <li><b>سجّل المكان ونبّهني:</b> الحضور والانصراف بيتسجلوا من أي مكان، بس بيتكتب جنبهم بعيد ولا لأ، ويوصلك تنبيه لو حد سجّل من بعيد.</li>
        <li><b>من المكان بس:</b> محدش يقدر يسجّل حضور أو انصراف غير وهو جوه المكان.</li>
        <li>في الحالتين: طول ما حد مسجّل حضور والبرنامج مفتوح على موبايله، بيتأكد كل 5 دقايق، ولو بعد عن المكان يوصلك «فلان بعيد عن مكان الشغل» (مرة كل نص ساعة بالكتير). لو قفل البرنامج مش بنقدر نعرف مكانه.</li>
      </ul>
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field label="الإحداثيات (انسخها من خرائط جوجل: دوس مطوّل على المكان)">
          <input dir="ltr" value={text} onChange={(e) => parse(e.target.value)} placeholder="30.044420, 31.235712" />
        </Field>
        <Field label="نص القطر (متر)">
          <input type="number" min={30} max={5000} step={10} value={place.radius} onChange={(e) => onChange({ ...place, radius: Number(e.target.value) || 150 })} />
        </Field>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={here}><Crosshair className="size-4" /> استخدم مكاني دلوقتي</Button>
        {place.lat != null && <a className="text-xs text-accent underline" href={`https://www.google.com/maps?q=${place.lat},${place.lng}`} target="_blank" rel="noreferrer">شوفه على الخريطة</a>}
        {text && place.lat == null && <span className="text-xs text-crit">الإحداثيات مش مفهومة. اكتبها كده: 30.0444, 31.2357</span>}
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </Card>
  );
}

/** Shipped orders per person (the scan upload's employee), in a chosen period, with each person's orders. */
function TeamOrders() {
  const { d } = useDerived();
  const today = cairoToday();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => {
    const m = new Map<string, { orders: Order[]; mk: MkShipped[]; pieces: number; days: Set<string> }>();
    const get = (k: string) => m.get(k) ?? m.set(k, { orders: [], mk: [], pieces: 0, days: new Set<string>() }).get(k)!;
    for (const o of d?.snap.orders ?? []) {
      if (o.status !== 'shipped' || !o.shippedBy || !o.shippedAt) continue;
      const day = cairoDay(o.shippedAt); if (day < from || day > to) continue;
      const x = get(o.shippedBy); x.orders.push(o); x.pieces += o.lines.length; x.days.add(day);
    }
    // Amazon / noon orders that left count for that day's shipper (two people, or nobody: the supervisor)
    for (const s of d?.mkShippers(from, to) ?? []) { const x = get(s.by); x.mk.push(s); x.pieces += s.pieces; x.days.add(s.day); }
    const n = (x: { orders: Order[]; mk: MkShipped[] }) => x.orders.length + x.mk.length;
    return [...m.entries()].sort((a, b) => n(b[1]) - n(a[1]));
  }, [d, from, to]);
  if (!d) return <Card><p className="text-sm text-muted">بيحمّل…</p></Card>;
  const count = (x: { orders: Order[]; mk: MkShipped[] }) => x.orders.length + x.mk.length;
  const total = rows.reduce((a, [, x]) => a + count(x), 0);
  const sel = rows.find(([k]) => k === open)?.[1];
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="من"><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="إلى"><input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></Field>
        <span className="text-sm text-muted">{total} أوردر اتشحن في الفترة دي</span>
      </div>
      {!rows.length ? <Card><Empty>مفيش أوردرات اتشحنت في الفترة دي.</Empty></Card> : (
        <TableWrap>
          <table className="w-full text-sm">
            <thead><tr>{['الموظف', 'أوردرات', ...(d.mkOn ? ['فيندور', 'أمازون ونون'] : []), 'قطع', 'أيام شغل', 'متوسط في اليوم', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(([k, x]) => (
              <tr key={k}>
                <td className={td}><b>{k}</b></td>
                <td className={td + ' font-mono tabular-nums'}>{count(x)} <span className="text-xs text-muted">({total ? Math.round((count(x) / total) * 100) : 0}%)</span></td>
                {d.mkOn && <><td className={td + ' font-mono tabular-nums'}>{x.orders.length}</td><td className={td + ' font-mono tabular-nums'}>{x.mk.length}</td></>}
                <td className={td + ' font-mono tabular-nums'}>{x.pieces}</td><td className={td + ' font-mono tabular-nums'}>{x.days.size}</td>
                <td className={td + ' font-mono tabular-nums'}>{Math.round(count(x) / Math.max(1, x.days.size))}</td>
                <td className={td}><Button size="sm" onClick={() => setOpen(k)}>الأوردرات</Button></td>
              </tr>))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <p className="text-xs text-muted">الموظف هو اللي اتسجل على ملف الإسكان. وقت الإسكان هو وقت رفع الملف مش وقت التغليف.{d.mkOn ? ' أوردرات أمازون ونون بتتحسب للي شحن فيندور يوم ما خرجت (نون بيوم الشحن، أمازون بيوم الطلب)، ولو اتنين أو محدش بتتحسب لعبدالله.' : ''}</p>
      {open && sel && (
        <Sheet title={`${open} · ${count(sel)} أوردر`} onClose={() => setOpen(null)}>
          <TableWrap>
            <table className="w-full text-sm">
              <thead><tr>{['البوليصة', 'رقم الأوردر', 'اتشحن', 'قطع'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{[...sel.orders].sort((a, b) => b.shippedAt!.localeCompare(a.shippedAt!)).map((o) => (
                <tr key={o.ref}><td className={td + ' font-mono'}>{o.ref}</td><td className={td + ' font-mono'}>{o.waybill}</td><td className={td + ' font-mono tabular-nums'}>{fmtDateTime(o.shippedAt!)}</td><td className={td + ' font-mono tabular-nums'}>{o.lines.length}</td></tr>))}
                {[...sel.mk].sort((a, b) => b.day.localeCompare(a.day)).map((s) => (
                <tr key={s.ch + s.order}><td className={td}>{MK_NAME[s.ch]}</td><td className={td + ' font-mono'}>{s.order}</td><td className={td + ' font-mono tabular-nums'}>{s.day}</td><td className={td + ' font-mono tabular-nums'}>{s.pieces || '—'}</td></tr>))}
              </tbody>
            </table>
          </TableWrap>
        </Sheet>
      )}
    </div>
  );
}

/** Managers: each person's fingerprint phones (remove any) and every phone / computer they opened the system from. */
function Devices() {
  const today = cairoToday();
  const { data, error, reload } = useServer<AttendanceData>(`/api/attendance?from=${today}&to=${today}`);
  const toast = useToast(); const [err, setErr] = useState('');
  const people = useMemo(() => {
    const m = new Map<string, { name: string; bio: BioDevice[]; seen: SeenDevice[] }>();
    for (const x of data?.devices ?? []) { const p = m.get(x.user) ?? { name: x.name ?? x.user, bio: [], seen: [] }; p.bio.push(x); m.set(x.user, p); }
    for (const x of data?.seen ?? []) { const p = m.get(x.user) ?? { name: x.name, bio: [], seen: [] }; p.seen.push(x); m.set(x.user, p); }
    return [...m.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name, 'ar'));
  }, [data]);
  const remove = async (id: string) => {
    if (!confirm('تشيل الموبايل ده من البصمة؟')) return;
    setErr('');
    try { await opsApi('POST', '/api/attendance', { action: 'bioRemove', id }); toast('اتشال الموبايل'); await reload(); } catch (e) { setErr((e as Error).message); }
  };
  if (error) return <Alert tone="crit">{error}</Alert>;
  if (!data) return <Card><p className="text-sm text-muted">بيحمّل…</p></Card>;
  if (!people.length) return <Card><Empty>محدش سجّل موبايل أو فتح السيستم لسه.</Empty></Card>;
  return (
    <div className="grid gap-4">
      {err && <Alert tone="crit">{err}</Alert>}
      <p className="text-xs text-muted">«للبصمة» = الموبايلات اللي بيسجّل منها حضور. «فتح منها» = كل جهاز دخل منه السيستم (من سجل النشاط، آخر سنة). موبايلات أندرويد بتظهر باسم الموديل لو المتصفح بيبعته.</p>
      <div className="grid items-start gap-4 lg:grid-cols-2">{people.map(([uid, p]) => (
        <Card key={uid} title={p.name} hint={`${p.bio.length} للبصمة · ${p.seen.length} جهاز فتح منه`}>
          {p.bio.length > 0 && (
            <ul className="mb-3 grid gap-1.5">{p.bio.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 text-sm"><Fingerprint className="size-4 text-good" /><b>{x.device || 'موبايل'}</b>
                <span className="text-xs text-muted">آخر بصمة {x.used ? fmtDateTime(x.used) : '—'}</span>
                <Button size="sm" variant="ghost" className="ms-auto" onClick={() => remove(x.id)}><Trash2 className="size-3.5" /> شيل</Button></li>))}
            </ul>
          )}
          {p.seen.length > 0 ? (
            <ul className="grid gap-1.5">{p.seen.map((x, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 text-sm"><Smartphone className="size-4 text-muted" />{x.device || 'جهاز'}
                <span className="text-xs text-muted">{x.times} مرة · من {fmtDateTime(x.first)} · آخر مرة {fmtDateTime(x.last)}{x.ips > 1 ? ` · ${x.ips} شبكات` : ''}</span></li>))}
            </ul>
          ) : <p className="text-xs text-muted">ما فتحش السيستم من ساعة ما سجل النشاط اشتغل.</p>}
        </Card>))}
      </div>
    </div>
  );
}

/** A page address as its name in the menu, with its tab when it has one. Anything else in the address (codes Facebook or
 * Messenger add to a link opened from them, filters) is left out. */
const PAGE_AR: Record<string, string> = {
  '/': 'اليوم', '/stock': 'المخزون', '/orders': 'الأوردرات', '/operations': 'العمليات', '/deliveries': 'توريدات المصنع', '/market': 'أمازون ونون', '/mfg': 'التصنيع',
  '/plan': 'التخطيط', '/insights': 'التحليلات', '/files': 'الملفات', '/ledger': 'السجل', '/activity': 'سجل النشاط', '/team': 'الحضور والفريق', '/late': 'أوردرات متأخرة', '/tickets': 'التذاكر', '/settings': 'الإعدادات',
};
const TAB_AR: Record<string, string> = {
  me: 'حسابي', users: 'المستخدمين', prices: 'الأسعار والنواقص', data: 'النسخ الاحتياطية', ai: 'الذكاء الاصطناعي',
  summary: 'الملخص', market: 'أمازون ونون', collect: 'التحصيل', whday: 'تقفيل اليوم', shop: 'توريد المحل', finance: 'قيمة المخزون',
  pk: 'البيك أب', sc: 'ملفات الشحن', st: 'شيتات التسوية', list: 'الأوردرات', pick: 'قائمة التجهيز', tickets: 'التذاكر',
  docs: 'آخر العمليات', shops: 'توريد المحل', holds: 'الهولد', counts: 'تقرير الجرد', events: 'اللي حصل', sku: 'تتبّع صنف', archive: 'المؤرشف',
  att: 'حضوري', orders: 'أوردرات الفريق', report: 'تقرير الحضور', devices: 'الأجهزة', settings: 'المواعيد والبصمة',
};
export function pageName(v: string): string {
  let path = v, tab = '';
  try { const u = new URL(v, 'https://x'); path = u.pathname.replace(/\/+$/, '') || '/'; tab = u.searchParams.get('tab') ?? ''; } catch { return v; }
  const name = PAGE_AR[path]; if (!name) return path;
  return TAB_AR[tab] ? `${name} › ${TAB_AR[tab]}` : name;
}

