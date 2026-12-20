/**
 * The factory's sales pieces (CRM), shared by المبيعات and the client's sheet: a quotation (new / changed, its sheet: send it,
 * print it, the client took it → work orders by colour × size, or refused it), a follow-up with a client, the aging of what a
 * client owes.
 */
import { useState } from 'react';
import { Check, Plus, Printer, Send, X } from 'lucide-react';
import { Alert, Button, Field, Pill, Sheet, TableWrap, td, th } from '@/femini/components/ui';
import { cn } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { ACT_KIND_AR, AGE_BUCKETS, aging, credit, jobNo, qtNo, qtOpen, qtValue, QT_STATE_AR, type ActKind, type FacQuote, type FacState, type QtState } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { printQuote } from './print';
import { clientName, GridTable, modelLabel, modelOf, money, useFacRun } from './kit';

export const QT_TONE: Record<QtState, 'neutral' | 'info' | 'good' | 'crit'> = { draft: 'neutral', sent: 'info', won: 'good', lost: 'crit' };

/** a new quotation, or a draft / sent one changed */
export function QuoteForm({ f, d, q, cl: cl0, onClose, onMade }: { f: FacState; d: Derived; q?: FacQuote; cl?: string; onClose: () => void; onMade: (id: string) => void }) {
  const run = useFacRun(); const clients = f.clients.filter((c) => !c.arch);
  const [cl, setCl] = useState(q?.cl ?? cl0 ?? clients[0]?.id ?? ''); const [valid, setValid] = useState(q?.valid ?? ''); const [note, setNote] = useState(q?.note ?? '');
  const [lines, setLines] = useState(q ? q.lines.map((l) => ({ md: l.md, q: String(l.q), price: String(l.price), note: l.note })) : [{ md: '', q: '', price: '', note: '' }]);
  const models = f.models.filter((m) => !m.arch && (!m.cl || m.cl === cl));
  const set = (i: number, k: 'md' | 'q' | 'price' | 'note', v: string) => setLines(lines.map((l, j) => { if (j !== i) return l; const n = { ...l, [k]: v }; if (k === 'md') n.price = String(modelOf(f, v)?.price ?? ''); return n; }));
  const total = lines.reduce((a, l) => a + (Number(l.q) || 0) * (Number(l.price) || 0), 0);
  const save = async () => { const r = await run({ k: 'quote', row: { id: q?.id, cl, valid, note, lines: lines.filter((l) => l.md).map((l) => ({ md: l.md, q: Number(l.q), price: Number(l.price), note: l.note })) } }, q ? 'اتعدّل عرض السعر' : 'اتعمل عرض سعر (مسودة)'); if (r?.id) onMade(r.id); };
  return (
    <Sheet wide title={q ? `تعديل ${qtNo(q)}` : 'عرض سعر جديد'} onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" disabled={!cl || !lines.some((l) => l.md && Number(l.q) > 0)} onClick={() => void save()}>احفظ</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      {!clients.length ? <Alert tone="warn">ضيف عميل الأول من صفحة العملاء.</Alert> : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="العميل"><select value={cl} onChange={(e) => setCl(e.target.value)}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field label="صالح لحد"><input type="date" min={d.today} value={valid} onChange={(e) => setValid(e.target.value)} /></Field>
            <Field label="ملاحظات وشروط"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="الدفع، ميعاد التسليم…" /></Field>
          </div>
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>الموديل</th><th className={th}>الكمية</th><th className={th}>سعر القطعة</th><th className={th}>ملاحظة</th><th className={th}>القيمة</th><th className={th} /></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className={td}><select value={l.md} onChange={(e) => set(i, 'md', e.target.value)} aria-label="الموديل"><option value="">اختار…</option>{models.map((m) => <option key={m.id} value={m.id}>{modelLabel(m)}</option>)}</select></td>
                    <td className={td}><input type="number" min={0} value={l.q} onChange={(e) => set(i, 'q', e.target.value)} className="w-24 text-center" aria-label="الكمية" /></td>
                    <td className={td}><input type="number" min={0} step="any" value={l.price} onChange={(e) => set(i, 'price', e.target.value)} className="w-24 text-center" aria-label="سعر القطعة" /></td>
                    <td className={td}><input value={l.note} onChange={(e) => set(i, 'note', e.target.value)} aria-label="ملاحظة" className="w-40" /></td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{money((Number(l.q) || 0) * (Number(l.price) || 0))}</td>
                    <td className={td}><Button size="sm" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="شيل السطر">×</Button></td>
                  </tr>
                ))}
                <tr className="bg-lav/60"><td className={cn(td, 'font-semibold')} colSpan={4}>الإجمالي</td><td className={cn(td, 'font-mono tabular-nums font-bold')} colSpan={2}>{money(total)}</td></tr>
              </tbody>
            </table>
          </TableWrap>
          <div><Button variant="ghost" onClick={() => setLines([...lines, { md: '', q: '', price: '', note: '' }])}><Plus className="size-4" /> موديل</Button></div>
        </div>
      )}
    </Sheet>
  );
}

/** one quotation: its lines, send / print / edit, the client's answer (work orders, or why not), its log */
export function QuoteSheet({ f, d, id, onClose, onJob }: { f: FacState; d: Derived; id: string; onClose: () => void; onJob?: (id: string) => void }) {
  const run = useFacRun(); const q = f.qts.find((x) => x.id === id);
  const [edit, setEdit] = useState(false); const [win, setWin] = useState(false);
  const [grids, setGrids] = useState<Record<number, Record<string, number>>>({}); const [due, setDue] = useState('');
  if (!q) return null;
  if (edit) return <QuoteForm f={f} d={d} q={q} onClose={() => setEdit(false)} onMade={() => setEdit(false)} />;
  const can = runsFactory() && qtOpen(q); const money$ = seesFactoryMoney(); const expired = qtOpen(q) && !!q.valid && q.valid < d.today;
  const take = async () => { const r = await run({ k: 'quoteWin', id: q.id, due, grids }, `${qtNo(q)}: اتفتحت أوامر الشغل`); if (r) setWin(false); };
  return (
    <Sheet wide onClose={onClose} title={<span className="flex flex-wrap items-center gap-2"><b className="font-mono" dir="ltr">{qtNo(q)}</b> {clientName(f, q.cl)} <Pill tone={QT_TONE[q.st]}>{QT_STATE_AR[q.st]}</Pill></span>}>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">اتعمل {q.date}</span>{q.valid && <span className={cn(expired ? 'font-semibold text-crit' : 'text-muted')}>· صالح لحد {q.valid}{expired ? ' (خلص)' : ''}</span>}
          <span className="ms-auto flex flex-wrap gap-2">
            <Button size="sm" onClick={() => printQuote(f, q)}><Printer className="size-4" /> اطبع</Button>
            {can && q.st === 'draft' && <Button size="sm" onClick={() => void run({ k: 'quoteState', id: q.id, st: 'sent' }, 'اتعلّم إنه اتبعت للعميل')}><Send className="size-4" /> اتبعت للعميل</Button>}
            {can && <Button size="sm" onClick={() => setEdit(true)}>عدّل</Button>}
            {can && <Button size="sm" variant="primary" onClick={() => setWin(!win)}><Check className="size-4" /> العميل وافق</Button>}
            {can && <Button size="sm" variant="danger" onClick={() => { const why = prompt('العميل رفض ليه؟ (السعر، الميعاد، راح لمصنع تاني…)'); if (why !== null) void run({ k: 'quoteState', id: q.id, st: 'lost', why }, `${qtNo(q)}: اترفض`); }}><X className="size-4" /> رفض</Button>}
          </span>
        </div>
        {q.st === 'lost' && q.why && <Alert tone="crit">العميل رفض: {q.why}</Alert>}
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>الموديل</th><th className={th}>الكمية</th>{money$ && <><th className={th}>سعر القطعة</th><th className={th}>القيمة</th></>}<th className={th}>ملاحظة</th></tr></thead>
            <tbody>
              {q.lines.map((l, i) => <tr key={i}><td className={cn(td, 'font-semibold')}>{modelLabel(modelOf(f, l.md))}</td><td className={cn(td, 'font-mono tabular-nums')}>{l.q}</td>{money$ && <><td className={cn(td, 'font-mono tabular-nums')}>{money(l.price)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(l.q * l.price)}</td></>}<td className={cn(td, 'text-xs')}>{l.note}</td></tr>)}
              {money$ && <tr className="bg-lav/60"><td className={cn(td, 'font-semibold')} colSpan={3}>الإجمالي</td><td className={cn(td, 'font-mono tabular-nums font-bold')} colSpan={2}>{money(qtValue(q))}</td></tr>}
            </tbody>
          </table>
        </TableWrap>
        {win && can && (
          <div className="grid gap-3 rounded-xl border border-accent/40 bg-lav/30 p-3">
            <b className="text-sm">العميل وافق: اكتب الكميات لون × مقاس لكل موديل، ويتفتح أمر شغل لكل واحد بسعر العرض</b>
            {q.lines.map((l, i) => { const m = modelOf(f, l.md); const sum = Object.values(grids[i] ?? {}).reduce((a, n) => a + n, 0); return (
              <div key={i} className="grid gap-2">
                <span className="text-sm">{modelLabel(m)} <span className={cn('num text-xs', sum && sum !== l.q ? 'text-warn' : 'text-muted')}>({sum} من {l.q} في العرض)</span></span>
                <GridTable colors={m?.colors ?? []} sizes={m?.sizes ?? []} value={grids[i] ?? {}} onChange={(g) => setGrids({ ...grids, [i]: g })} />
              </div>
            ); })}
            <div className="flex flex-wrap items-end gap-3">
              <Field label="تاريخ تسليم العميل"><input type="date" min={d.today} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
              <Button variant="primary" disabled={!Object.values(grids).some((g) => Object.values(g).some((n) => n > 0))} onClick={() => void take()}>افتح أوامر الشغل</Button>
            </div>
          </div>
        )}
        {q.jobs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">أوامر الشغل اللي اتفتحت منه:
            {q.jobs.map((jid) => { const j = f.jobs.find((x) => x.id === jid); return j ? <Button key={jid} size="sm" variant="ghost" onClick={() => onJob?.(jid)}><span className="font-mono" dir="ltr">{jobNo(j)}</span></Button> : null; })}
          </div>
        )}
        <ul className="grid gap-2 text-sm">{[...q.log].reverse().map((l, i) => <li key={i} className="flex gap-3 border-b border-grid pb-2"><span className="num shrink-0 text-xs text-muted" dir="ltr">{l.t.slice(0, 16).replace('T', ' ')}</span><span className="flex-1">{l.m}</span><span className="text-xs text-muted">{l.by}</span></li>)}</ul>
      </div>
    </Sheet>
  );
}

/** a follow-up with a client: what happened, and when to follow up next */
export function ActForm({ f, d, cl: cl0, onClose }: { f: FacState; d: Derived; cl?: string; onClose: () => void }) {
  const run = useFacRun(); const clients = f.clients.filter((c) => !c.arch);
  const [cl, setCl] = useState(cl0 ?? clients[0]?.id ?? ''); const [k, setK] = useState<ActKind>('call'); const [note, setNote] = useState('');
  const [date, setDate] = useState(d.today); const [next, setNext] = useState('');
  const save = async () => { if (await run({ k: 'act', row: { cl, k, note, date, next } }, 'اتسجلت المتابعة')) onClose(); };
  return (
    <Sheet title="متابعة مع عميل" onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" disabled={!cl || !note.trim()} onClick={() => void save()}>سجّل</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      <div className="grid gap-3">
        <Field label="العميل"><select value={cl} disabled={!!cl0} onChange={(e) => setCl(e.target.value)}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="النوع"><select value={k} onChange={(e) => setK(e.target.value as ActKind)}>{(Object.keys(ACT_KIND_AR) as ActKind[]).map((x) => <option key={x} value={x}>{ACT_KIND_AR[x]}</option>)}</select></Field>
          <Field label="التاريخ"><input type="date" max={d.today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="حصل إيه"><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="كلمته على العينة، طلب تعديل في السعر…" /></Field>
        <Field label="أتابع معاه تاني يوم (سيبه فاضي لو مفيش)"><input type="date" min={date} value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <p className="text-xs text-muted">المتابعة الجديدة بتقفل المتابعات اللي كان ميعادها جه مع نفس العميل.</p>
      </div>
    </Sheet>
  );
}

/** what a client owes by how late it is, and its credit limit */
export function AgingBox({ f, d, cl }: { f: FacState; d: Derived; cl: string }) {
  const a = aging(f, cl, d.today); const c = credit(f, cl);
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {AGE_BUCKETS.map((b, i) => (
          <div key={b} className={cn('rounded-xl border px-3 py-2', a.buckets[i] > 0 && i >= 2 ? 'border-crit-line bg-crit-bg' : a.buckets[i] > 0 && i === 1 ? 'border-warn-line bg-warn-bg' : 'border-line bg-surface')}>
            <div className="text-xs text-muted">{b}</div><div className="num mt-0.5 font-semibold">{money(a.buckets[i])}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">
        مدة السداد: {a.terms ? `${a.terms} يوم من التسليم` : 'عند التسليم'}.
        {c.limit ? <> حد الائتمان {money(c.limit)}، مستخدم منه {money(c.used)} (الرصيد + الأوامر اللي لسه ما اتسلمتش){c.over ? <b className="text-crit"> · عدّى الحد</b> : <> · فاضل {money(c.room)}</>}.</> : ' مفيش حد ائتمان.'}
      </p>
    </div>
  );
}
