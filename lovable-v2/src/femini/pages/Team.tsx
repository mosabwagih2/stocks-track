import { useMemo, useState } from 'react';
import { Fingerprint, LogIn, LogOut, Save, Smartphone, Trash2 } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Alert, Button, Card, Empty, Field, Kpi, Pill, Seg, TableWrap, Tabs, Sheet, th, td } from '@/femini/components/ui';
import { useToast } from '@/femini/components/toast';
import { useSearchParams } from '@/femini/router';
import { useServer } from '@/femini/hooks/ops';
import {
  ApiError, bioAssert, bioRegister, bioSupported, can, fmtDateTime, fmtDur, me, opsApi,
  type ActivitySession, type AttDay, type AttendanceData, type AttSettings, type Plan,
} from '@/femini/data/cpanel/ops';

const DAYS = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const cairoToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const monthStart = (d: string) => d.slice(0, 8) + '01';
const mins = (m: number | null | undefined) => (m ? fmtDur(m * 60) : '—');

/** Server edition: attendance (check in / out, with fingerprint where required) and, for managers, the team and the activity log. */
export default function Team() {
  const [sp, setSp] = useSearchParams();
  const manager = can('team');
  const tab = (sp.get('tab') as 'att' | 'report' | 'activity' | 'settings') ?? 'att';
  const go = (t: string) => { const p = new URLSearchParams(sp); p.set('tab', t); setSp(p, { replace: true }); };
  return (
    <>
      <PageHead title="الحضور والفريق" sub={manager ? 'الحضور والانصراف، تقرير الفريق، وسجل النشاط' : 'سجّل حضورك وانصرافك وشوف أيامك'} />
      {manager && <Tabs value={tab} onChange={go} tabs={[['att', 'حضوري'], ['report', 'تقرير الفريق'], ['activity', 'سجل النشاط'], ['settings', 'المواعيد والبصمة']]} />}
      {tab === 'att' || !manager ? <MyAttendance /> : tab === 'report' ? <TeamReport /> : tab === 'activity' ? <ActivityLog /> : <AttendanceSettings />}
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
      const r = await opsApi<{ msg: string }>('POST', '/api/attendance', { action, bio });
      toast(r.msg); await reload();
    } catch (e) {
      setErr(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const register = async () => {
    setBusy(true); setErr('');
    try { await bioRegister(); toast('اتسجّلت البصمة على الموبايل ده'); await reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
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
          {!m.hasDevice && (m.bio || bioSupported()) && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-lav p-3 text-sm">
              <Smartphone className="size-4" /> {m.bio ? 'لازم تسجّل موبايلك للبصمة مرة واحدة الأول.' : 'تقدر تسجّل موبايلك للبصمة (اختياري).'}
              <Button size="sm" className="ms-auto" disabled={busy || !bioSupported()} onClick={register}>سجّل الموبايل ده</Button>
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
              <td className={td}><span className="num">{r.in ?? '—'}</span> {r.late ? <Pill tone="warn">+{r.late} د</Pill> : null} {r.inBio ? <Fingerprint className="inline size-3.5 text-good" aria-label="بالبصمة" /> : null}</td>
              <td className={td}><span className="num">{r.out ?? '—'}</span> {r.early ? <Pill tone="warn">−{r.early} د</Pill> : null}</td>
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
                <td className={td}><b>{t.name}</b></td><td className={td + ' num text-xs'}>{t.plan.start}–{t.plan.end}</td>
                <td className={td + ' num'}>{t.days}</td><td className={td}>{t.late ? <Pill tone="warn">{t.late} · {mins(t.lateMin)}</Pill> : '0'}</td>
                <td className={td + ' num'}>{t.early}</td><td className={td}>{t.absent ? <Pill tone="crit">{t.absent}</Pill> : '0'}</td>
                <td className={td}>{mins(t.worked)}</td><td className={td + ' num'}>{t.bio}</td>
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

function ActivityLog() {
  const today = cairoToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [who, setWho] = useState('');
  const { data, error } = useServer<{ sessions: ActivitySession[]; users: { id: string; name: string }[] }>(`/api/activity?events=1&from=${from}&to=${to}${who ? `&user=${who}` : ''}`);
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
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="من"><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="إلى"><input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="الحساب"><select value={who} onChange={(e) => setWho(e.target.value)}><option value="">الكل</option>{data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      </div>
      {error && <Alert tone="crit">{error}</Alert>}
      {byUser.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{byUser.map(([id, u]) => <Kpi key={id} label={u.name} value={fmtDur(u.active)} sub={`${u.n} مرة · آخر نشاط ${fmtDateTime(u.last)}`} onClick={() => setWho(who === id ? '' : id)} />)}</div>
      )}
      {data && !data.sessions.length ? <Card><Empty>مفيش نشاط في الفترة دي.</Empty></Card> : data && (
        <TableWrap>
          <table className="w-full text-sm">
            <thead><tr><th className={th}>الحساب</th><th className={th}>من</th><th className={th}>آخر نشاط</th><th className={th}>وقت فعلي على الشاشة</th><th className={th}>الجهاز</th><th className={th}>الحركات</th></tr></thead>
            <tbody>{data.sessions.map((s) => (
              <tr key={s.sid} className="cursor-pointer hover:bg-lav" onClick={() => setOpen(s)}>
                <td className={td}><b>{s.name}</b></td><td className={td + ' num'}>{fmtDateTime(s.start)}</td><td className={td + ' num'}>{fmtDateTime(s.last)}</td>
                <td className={td}>{fmtDur(s.active)}</td><td className={td + ' text-xs'}>{s.device}<span className="text-muted"> · {s.ip}</span></td><td className={td + ' num'}>{s.n}</td>
              </tr>))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {open && (
        <Sheet title={`${open.name} · ${fmtDateTime(open.start)}`} onClose={() => setOpen(null)}>
          <ol className="grid gap-1.5 text-sm">{(open.events ?? []).map(([k, v], i) => <li key={i} className="flex gap-2"><Pill>{EV[k] ?? k}</Pill><span className="min-w-0 break-words">{v}</span></li>)}</ol>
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
  const resetDevice = async (uid: string) => { await opsApi('POST', '/api/attendance', { action: 'bioReset', user: uid }); toast('اتشال الموبايل، يقدر يسجّل موبايل جديد'); await reload(); };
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
          <li><b>إجباري للكل:</b> محدش يسجّل حضور إلا بالبصمة من موبايله المسجّل (تليجرام مش هيسجّل حضور).</li>
          <li><b>إجباري لناس معيّنة:</b> نفس الإجباري بس للناس اللي تختارهم، والباقي اختياري.</li>
        </ul>
        {cur.bio.mode === 'some' && (
          <div className="mt-3 flex flex-wrap gap-1.5">{people.map((p) => (
            <button key={p.id} type="button" aria-pressed={cur.bio.users.includes(p.id)} onClick={() => set({ bio: { ...cur.bio, users: toggle(cur.bio.users, p.id) } })}
              className={`rounded-full border px-3 py-1 text-[13px] ${cur.bio.users.includes(p.id) ? 'border-accent bg-accent text-on-accent' : 'border-line2 bg-surface'}`}>{p.name}</button>))}
          </div>
        )}
        {!!data?.devices?.length && (
          <div className="mt-4"><span className="text-xs font-medium text-muted">الموبايلات المسجّلة</span>
            <ul className="mt-1 grid gap-1 text-sm">{data.devices.map((d) => (
              <li key={d.user} className="flex items-center gap-2"><Smartphone className="size-4 text-muted" />{d.name} · <span className="text-xs text-muted">{d.device}</span>
                <Button size="sm" variant="ghost" className="ms-auto" onClick={() => resetDevice(d.user)}>شيل (موبايل جديد)</Button></li>))}
            </ul>
          </div>
        )}
      </Card>
      {err && <Alert tone="crit">{err}</Alert>}
      <div><Button variant="primary" disabled={!s} onClick={save}><Save className="size-4" /> احفظ الإعدادات</Button></div>
    </div>
  );
}
