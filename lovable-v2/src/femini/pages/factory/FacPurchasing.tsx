/**
 * المشتريات: what to buy (the buy list: short for the open work orders or under the minimum, less what is on order), purchase
 * orders (draft → sent → part received → received), receiving against them into the materials' stock at their price, and the
 * suppliers with their accounts (what was received from them less what was paid).
 */
import { useState } from 'react';
import { PackageCheck, Plus, Send, ShoppingCart } from 'lucide-react';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Alert, Button, Card, Empty, Field, Kpi, Pill, Sheet, Tabs, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { buyPlan, supPerf, onOrder, PAY_KIND_AR, PO_STATE_AR, poNo, poOpen, poValue, supStatement, SUP_PAY_AR, type FacPo, type FacState, type PayKind, type PoState } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { matOf, money, qtyFmt, useFac, useFacRun } from '@/femini/components/factory/kit';

type Tab = 'buy' | 'po' | 'sup';
const PO_TONE: Record<PoState, 'neutral' | 'info' | 'warn' | 'good' | 'crit'> = { draft: 'neutral', sent: 'info', part: 'warn', done: 'good', cx: 'crit' };
const supName = (f: FacState, id: string) => f.sups.find((x) => x.id === id)?.name ?? '—';

export default function FacPurchasing() {
  const { d, f, isLoading, error } = useFac();
  const [tab, setTab] = useState<Tab>('buy'); const [po, setPo] = useState<string | null>(null); const [newPo, setNewPo] = useState<{ sup: string; lines: { mt: string; q: number; price: number }[] } | null>(null);
  const [sup, setSup] = useState<string | null>(null); const [newSup, setNewSup] = useState(false);
  const [newDue, setNewDue] = useState('');
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const list = buyPlan(f, d.today); const lateBuy = list.reduce((a, g) => a + g.lines.filter((l) => l.late).length, 0); const open = f.pos.filter(poOpen); const money$ = seesFactoryMoney();
  const owe = f.sups.filter((x) => !x.arch).reduce((a, x) => a + Math.max(0, supStatement(f, x.id).bal), 0);
  return (
    <div className="grid gap-4">
      <PageHead title="المشتريات" sub="إيه اللي لازم يتشرى، أوامر الشراء والاستلام عليها، والموردين وحساباتهم.">
        {runsFactory() && <div className="flex gap-2"><Button onClick={() => setNewSup(true)}><Plus className="size-4" /> مورد</Button><Button variant="primary" onClick={() => setNewPo({ sup: f.sups.find((x) => !x.arch)?.id ?? '', lines: [] })}><Plus className="size-4" /> أمر شراء</Button></div>}
      </PageHead>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="خامات لازم تتشرى" value={fmt(list.reduce((a, g) => a + g.lines.length, 0))} sub={lateBuy ? `${fmt(lateBuy)} ميعاد طلبها فات` : undefined} tone={list.length ? 'crit' : 'good'} onClick={() => setTab('buy')} />
        <Kpi label="أوامر شراء مفتوحة" value={fmt(open.length)} sub={money$ ? money(open.reduce((a, p) => a + poValue(p), 0)) : undefined} onClick={() => setTab('po')} />
        <Kpi label="متأخرة على المورد" value={fmt(open.filter((p) => p.due && p.due < d.today).length)} tone={open.some((p) => p.due && p.due < d.today) ? 'warn' : undefined} />
        {money$ && <Kpi label="علينا للموردين" value={money(owe)} onClick={() => setTab('sup')} />}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['buy', 'لازم يتشرى'], ['po', `أوامر الشراء (${f.pos.filter((p) => !p.arch).length})`], ['sup', `الموردين (${f.sups.filter((x) => !x.arch).length})`]]} />
      {tab === 'buy' && (
        !list.length ? <Empty>مفيش خامات ناقصة: الرصيد واللي جاي في أوامر الشراء مكفّي الأوامر المفتوحة والحد الأدنى.</Empty> : (
          <div className="grid gap-3">
            {list.map((g) => (
              <Card key={g.sup || 'none'} title={g.sup ? supName(f, g.sup) : 'خامات من غير مورد'} hint={g.sup ? undefined : 'اختار لكل خامة موردها من صفحة الخامات علشان تتجمع في أمر شراء واحد'}
                action={runsFactory() && <Button size="sm" variant="primary" onClick={() => { setNewDue(g.lines.map((l) => l.needBy).sort()[0] ?? ''); setNewPo({ sup: g.sup || (f.sups.find((x) => !x.arch)?.id ?? ''), lines: g.lines.map((l) => ({ mt: l.mat.id, q: l.q, price: l.price })) }); }}><ShoppingCart className="size-4" /> اعمل أمر شراء</Button>}>
                <TableWrap>
                  <table className="w-full border-collapse text-sm">
                    <thead><tr><th className={th}>الخامة</th><th className={th}>السبب</th><th className={th}>في أوامر شراء</th><th className={th}>لازم يتشرى</th><th className={th}>اطلبها قبل</th>{money$ && <th className={th}>التكلفة التقريبية</th>}</tr></thead>
                    <tbody>{g.lines.map((l) => (
                      <tr key={l.mat.id}><td className={td}><b>{l.mat.name}</b> <span className="text-xs text-muted">({l.mat.unit})</span></td><td className={cn(td, 'text-xs')}>{l.why}</td><td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(onOrder(f, l.mat.id))}</td><td className={cn(td, 'font-mono tabular-nums font-semibold text-crit')}>{qtyFmt(l.q)}</td><td className={cn(td, 'font-mono tabular-nums', l.late && 'font-semibold text-crit')}>{l.orderBy}{l.late && ' (فات)'}<span className="block text-xs font-normal text-muted">{l.lead ? `مهلة ${l.lead} يوم · ` : 'مفيش مهلة متسجلة · '}لازم توصل {l.needBy}</span></td>{money$ && <td className={cn(td, 'font-mono tabular-nums')}>{money(l.q * l.price)}</td>}</tr>
                    ))}</tbody>
                  </table>
                </TableWrap>
              </Card>
            ))}
          </div>
        )
      )}
      {tab === 'po' && (
        !f.pos.length ? <Empty>لسه مفيش أوامر شراء.</Empty> : (
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>الأمر</th><th className={th}>المورد</th><th className={th}>التاريخ</th><th className={th}>الاستلام المتوقع</th><th className={th}>الحالة</th><th className={th}>اتستلم</th>{money$ && <th className={th}>القيمة</th>}</tr></thead>
              <tbody>{[...f.pos].filter((p) => !p.arch).sort((a, b) => b.no - a.no).map((p) => {
                const got = p.lines.reduce((a, l) => a + Math.min(l.got, l.q), 0), all = p.lines.reduce((a, l) => a + l.q, 0);
                return (
                  <tr key={p.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setPo(p.id)}>
                    <td className={cn(td, 'font-mono font-semibold')} dir="ltr">{poNo(p)}</td><td className={td}>{supName(f, p.sup)}</td><td className={cn(td, 'font-mono tabular-nums')}>{p.date}</td>
                    <td className={cn(td, 'font-mono tabular-nums', poOpen(p) && p.due && p.due < d.today && 'font-semibold text-crit')}>{p.due || '—'}</td>
                    <td className={td}><Pill tone={PO_TONE[p.st]}>{PO_STATE_AR[p.st]}</Pill></td>
                    <td className={cn(td, 'font-mono tabular-nums text-xs')}>{all ? `${Math.round((got / all) * 100)}%` : '—'}</td>
                    {money$ && <td className={cn(td, 'font-mono tabular-nums')}>{money(poValue(p))}</td>}
                  </tr>
                );
              })}</tbody>
            </table>
          </TableWrap>
        )
      )}
      {tab === 'sup' && (
        !f.sups.some((x) => !x.arch) ? <Empty>لسه مفيش موردين. ضيف أول مورد من زرار «مورد» فوق.</Empty> : (
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>المورد</th><th className={th}>التليفون</th><th className={th}>أوامر مفتوحة</th><th className={th}>في الميعاد</th><th className={th}>بيورّد في</th>{money$ && <><th className={th}>اتستلم منه</th><th className={th}>اتدفع</th><th className={th}>علينا</th></>}</tr></thead>
              <tbody>{f.sups.filter((x) => !x.arch).map((x) => { const s = supStatement(f, x.id); return (
                <tr key={x.id} className="cursor-pointer hover:bg-lav/50" onClick={() => setSup(x.id)}>
                  <td className={cn(td, 'font-semibold')}>{x.name}</td><td className={cn(td, 'font-mono')} dir="ltr">{x.phone || '—'}</td><td className={cn(td, 'font-mono tabular-nums')}>{s.open.length}</td>
                  <PerfCells f={f} sup={x.id} today={d.today} />
                  {money$ && <><td className={cn(td, 'font-mono tabular-nums')}>{money(s.dr)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(s.cr)}</td><td className={cn(td, 'font-mono tabular-nums font-semibold', s.bal > 0 && 'text-warn')}>{money(s.bal)}</td></>}
                </tr>
              ); })}</tbody>
            </table>
          </TableWrap>
        )
      )}
      {po && <PoSheet f={f} d={d} id={po} onClose={() => setPo(null)} />}
      {newPo && <PoForm f={f} init={newPo} due={newDue} onClose={() => setNewPo(null)} onMade={(id) => { setNewPo(null); setTab('po'); setPo(id); }} />}
      {(sup || newSup) && <SupSheet f={f} d={d} id={sup} onClose={() => { setSup(null); setNewSup(false); }} />}
    </div>
  );
}

/** a new purchase order, or a draft / sent one changed */
function PoForm({ f, init, po, due: due0, onClose, onMade }: { f: FacState; init: { sup: string; lines: { mt: string; q: number; price: number }[] }; po?: FacPo; due?: string; onClose: () => void; onMade: (id: string) => void }) {
  const run = useFacRun(); const mats = f.mats.filter((t) => !t.arch);
  const [sup, setSup] = useState(init.sup); const [due, setDue] = useState(po?.due ?? due0 ?? ''); const [note, setNote] = useState(po?.note ?? '');
  const [lines, setLines] = useState(init.lines.length ? init.lines.map((l) => ({ mt: l.mt, q: String(l.q), price: String(l.price) })) : [{ mt: '', q: '', price: '' }]);
  const set = (i: number, k: 'mt' | 'q' | 'price', v: string) => setLines(lines.map((l, j) => { if (j !== i) return l; const n = { ...l, [k]: v }; if (k === 'mt' && !l.price) n.price = String(f.mats.find((t) => t.id === v)?.cost ?? ''); return n; }));
  const total = lines.reduce((a, l) => a + (Number(l.q) || 0) * (Number(l.price) || 0), 0);
  const save = async () => { const r = await run({ k: 'po', row: { id: po?.id, sup, due, note, lines: lines.filter((l) => l.mt).map((l) => ({ mt: l.mt, q: Number(l.q), price: Number(l.price) })) } }, po ? 'اتعدّل أمر الشراء' : 'اتعمل أمر شراء (مسودة)'); if (r?.id) onMade(r.id); };
  return (
    <Sheet wide title={po ? `تعديل ${poNo(po)}` : 'أمر شراء جديد'} onClose={onClose} footer={<div className="flex gap-2"><Button variant="primary" disabled={!sup || !lines.some((l) => l.mt && Number(l.q) > 0)} onClick={() => void save()}>احفظ</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button></div>}>
      {!f.sups.some((x) => !x.arch) ? <Alert tone="warn">ضيف مورد الأول.</Alert> : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="المورد"><select value={sup} onChange={(e) => setSup(e.target.value)}><option value="">اختار…</option>{f.sups.filter((x) => !x.arch).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
            <Field label="الاستلام المتوقع"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
            <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>الخامة</th><th className={th}>الكمية</th><th className={th}>سعر الوحدة</th><th className={th}>القيمة</th><th className={th} /></tr></thead>
              <tbody>{lines.map((l, i) => { const t = matOf(f, l.mt); return (
                <tr key={i}>
                  <td className={td}><select value={l.mt} onChange={(e) => set(i, 'mt', e.target.value)} aria-label="الخامة"><option value="">اختار…</option>{mats.map((t2) => <option key={t2.id} value={t2.id}>{t2.name} ({t2.unit})</option>)}</select></td>
                  <td className={td}><input type="number" min={0} step="any" value={l.q} onChange={(e) => set(i, 'q', e.target.value)} className="w-24 text-center" aria-label="الكمية" /> <span className="text-xs text-muted">{t?.unit}</span></td>
                  <td className={td}><input type="number" min={0} step="any" value={l.price} onChange={(e) => set(i, 'price', e.target.value)} className="w-24 text-center" aria-label="السعر" /></td>
                  <td className={cn(td, 'font-mono tabular-nums')}>{money((Number(l.q) || 0) * (Number(l.price) || 0))}</td>
                  <td className={td}><Button size="sm" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="شيل السطر">×</Button></td>
                </tr>
              ); })}
                <tr className="bg-lav/60"><td className={cn(td, 'font-semibold')} colSpan={3}>الإجمالي</td><td className={cn(td, 'font-mono tabular-nums font-bold')} colSpan={2}>{money(total)}</td></tr>
              </tbody>
            </table>
          </TableWrap>
          <div><Button variant="ghost" onClick={() => setLines([...lines, { mt: '', q: '', price: '' }])}><Plus className="size-4" /> سطر</Button></div>
        </div>
      )}
    </Sheet>
  );
}

/** one purchase order: its lines and what came of each, receiving, sending it, closing or cancelling it, its log */
function PoSheet({ f, d, id, onClose }: { f: FacState; d: Derived; id: string; onClose: () => void }) {
  const run = useFacRun(); const p = f.pos.find((x) => x.id === id);
  const [q, setQ] = useState<Record<string, string>>({}); const [date, setDate] = useState(d.today); const [note, setNote] = useState(''); const [edit, setEdit] = useState(false);
  const [lots, setLots] = useState<Record<string, string>>({});
  if (!p) return null;
  const can = runsFactory(); const recv = can && (p.st === 'draft' || p.st === 'sent' || p.st === 'part'); const money$ = seesFactoryMoney();
  if (edit) return <PoForm f={f} po={p} init={{ sup: p.sup, lines: p.lines }} onClose={() => setEdit(false)} onMade={() => setEdit(false)} />;
  const left = Object.fromEntries(p.lines.map((l) => [l.mt, Math.max(0, l.q - l.got)]));
  const save = async () => { const r = await run({ k: 'poRecv', id: p.id, q: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Number(v)])), date, note, lots }, `اتسجل استلام ${poNo(p)}`); if (r) { setQ({}); setNote(''); setLots({}); } };
  return (
    <Sheet wide onClose={onClose} title={<span className="flex flex-wrap items-center gap-2"><b className="font-mono" dir="ltr">{poNo(p)}</b> {supName(f, p.sup)} <Pill tone={PO_TONE[p.st]}>{PO_STATE_AR[p.st]}</Pill></span>}>
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="text-muted">اتعمل {p.date}</span>{p.due && <span className={cn(poOpen(p) && p.due < d.today ? 'text-crit' : 'text-muted')}>· الاستلام المتوقع {p.due}</span>}{p.note && <span className="text-muted">· {p.note}</span>}
          {can && <span className="ms-auto flex flex-wrap gap-2">
            {p.st === 'draft' && <Button size="sm" variant="primary" onClick={() => void run({ k: 'poState', id: p.id, st: 'sent' }, 'اتعلّم إنه اتبعت للمورد')}><Send className="size-4" /> اتبعت للمورد</Button>}
            {(p.st === 'draft' || p.st === 'sent') && !p.lines.some((l) => l.got > 0) && <Button size="sm" onClick={() => setEdit(true)}>عدّل</Button>}
            {p.st === 'part' && <Button size="sm" onClick={() => { if (confirm(`تقفل ${poNo(p)} على اللي اتستلم؟ الباقي مش هيتحسب جاي.`)) void run({ k: 'poState', id: p.id, st: 'done' }, 'اتقفل أمر الشراء'); }}>اقفله على اللي اتستلم</Button>}
            {(p.st === 'draft' || p.st === 'sent') && !p.lines.some((l) => l.got > 0) && <Button size="sm" variant="danger" onClick={() => { if (confirm(`تلغي ${poNo(p)}؟`)) void run({ k: 'poState', id: p.id, st: 'cx' }, 'اتلغى أمر الشراء'); }}>إلغاء</Button>}
          </span>}
        </div>
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>الخامة</th><th className={th}>المطلوب</th><th className={th}>اتستلم</th><th className={th}>الباقي</th>{money$ && <th className={th}>السعر</th>}{recv && <><th className={th}>وصل دلوقتي</th><th className={th}>رقم الدفعة</th></>}</tr></thead>
            <tbody>{p.lines.map((l) => { const t = matOf(f, l.mt); return (
              <tr key={l.mt}>
                <td className={td}><b>{t?.name}</b> <span className="text-xs text-muted">({t?.unit})</span></td>
                <td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(l.q)}</td><td className={cn(td, 'font-mono tabular-nums')}>{qtyFmt(l.got)}</td>
                <td className={cn(td, 'font-mono tabular-nums font-semibold', left[l.mt] > 0 && 'text-warn')}>{qtyFmt(left[l.mt])}</td>
                {money$ && <td className={cn(td, 'font-mono tabular-nums')}>{money(l.price)}</td>}
                {recv && <><td className={td}><input type="number" min={0} step="any" value={q[l.mt] ?? ''} onChange={(e) => setQ({ ...q, [l.mt]: e.target.value })} className="w-24 text-center" aria-label={`استلام ${t?.name}`} /></td>
                  <td className={td}><input value={lots[l.mt] ?? ''} onChange={(e) => setLots({ ...lots, [l.mt]: e.target.value })} className="w-28" placeholder={t?.kind === 'fabric' ? 'الصبغة' : 'اختياري'} aria-label={`دفعة ${t?.name}`} /></td></>}
              </tr>
            ); })}</tbody>
          </table>
        </TableWrap>
        {recv && (
          <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-[auto_1fr_auto]">
            <Field label="يوم الاستلام"><input type="date" value={date} max={d.today} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="رقم الفاتورة، إذن الاستلام…" /></Field>
            <div className="flex items-end gap-2">
              <Button variant="ghost" onClick={() => setQ(Object.fromEntries(Object.entries(left).filter(([, n]) => n > 0).map(([k, n]) => [k, String(n)])))}>كل الباقي</Button>
              <Button variant="primary" disabled={!Object.values(q).some((v) => Number(v) > 0)} onClick={() => void save()}><PackageCheck className="size-4" /> سجّل الاستلام</Button>
            </div>
            <p className="text-xs text-muted sm:col-span-3">الاستلام بيدخل رصيد الخامة بسعر أمر الشراء، وبيتحسب على حساب المورد. رقم الدفعة (الصبغة) بيخليك تصرف لكل أمر من دفعة واحدة علشان اللون ميفرقش.</p>
          </div>
        )}
        <ul className="grid gap-2 text-sm">{[...p.log].reverse().map((l, i) => <li key={i} className="flex gap-3 border-b border-grid pb-2"><span className="num shrink-0 text-xs text-muted" dir="ltr">{l.t.slice(0, 16).replace('T', ' ')}</span><span className="flex-1">{l.m}</span><span className="text-xs text-muted">{l.by}</span></li>)}</ul>
      </div>
    </Sheet>
  );
}

/** a supplier: name and phone, the account statement, a payment */
function SupSheet({ f, d, id, onClose }: { f: FacState; d: Derived; id: string | null; onClose: () => void }) {
  const run = useFacRun(); const x = id ? f.sups.find((y) => y.id === id) : null; const money$ = seesFactoryMoney(); const can = runsFactory();
  const [name, setName] = useState(x?.name ?? ''); const [phone, setPhone] = useState(x?.phone ?? ''); const [note, setNote] = useState(x?.note ?? ''); const [lead, setLead] = useState(String(x?.lead ?? ''));
  const [amt, setAmt] = useState(''); const [kind, setKind] = useState<PayKind>('pay'); const [pdate, setPdate] = useState(d.today); const [pnote, setPnote] = useState('');
  const s = x ? supStatement(f, x.id) : null;
  return (
    <Sheet wide title={x ? x.name : 'مورد جديد'} onClose={onClose}>
      <div className="grid gap-4">
        <fieldset disabled={!can} className="grid gap-3 sm:grid-cols-4">
          <Field label="الاسم"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="التليفون"><input value={phone} dir="ltr" onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="بيورّد في (أيام)"><input type="number" min={0} max={365} value={lead} onChange={(e) => setLead(e.target.value)} placeholder="من الطلب للاستلام" /></Field>
          <Field label="ملاحظة"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="بيورّد إيه، مواعيده…" /></Field>
          {can && <div className="flex gap-2 sm:col-span-4"><Button variant="primary" disabled={!name.trim()} onClick={async () => { const r = await run({ k: 'supplier', row: { id: x?.id, name, phone, note, lead: Number(lead) || 0 } }, x ? 'اتحفظ المورد' : 'اتضاف المورد'); if (r && !x) onClose(); }}>احفظ</Button>
            {x && <Button variant="ghost" className="ms-auto" onClick={async () => { if (confirm(`تأرشف ${x.name}؟`) && await run({ k: 'supArch', id: x.id }, 'اتأرشف المورد')) onClose(); }}>أرشفة</Button>}</div>}
        </fieldset>
        {x && <SupPerfBox f={f} sup={x.id} today={d.today} money$={money$} />}
        {x && s && money$ && (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Kpi label="اتستلم منه" value={money(s.dr)} /><Kpi label="اتدفع وخصومات" value={money(s.cr)} /><Kpi label="علينا" value={money(s.bal)} tone={s.bal > 0 ? 'warn' : 'good'} />
            </div>
            {!s.rows.length ? <Empty>لسه مفيش حركات.</Empty> : (
              <TableWrap maxHeight="18rem">
                <table className="w-full border-collapse text-sm">
                  <thead><tr><th className={th}>التاريخ</th><th className={th}>البيان</th><th className={th}>علينا</th><th className={th}>دفعنا</th><th className={th}>الرصيد</th></tr></thead>
                  <tbody>{s.rows.map((r, i) => <tr key={i}><td className={cn(td, 'font-mono tabular-nums')}>{r.date}</td><td className={cn(td, 'text-xs')}>{r.desc}</td><td className={cn(td, 'font-mono tabular-nums')}>{r.dr ? money(r.dr) : ''}</td><td className={cn(td, 'font-mono tabular-nums')}>{r.cr ? money(r.cr) : ''}</td><td className={cn(td, 'font-mono tabular-nums font-semibold')}>{money(r.bal)}</td></tr>)}</tbody>
                </table>
              </TableWrap>
            )}
            {can && (
              <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-4">
                <Field label="النوع"><select value={kind} onChange={(e) => setKind(e.target.value as PayKind)}>{(Object.keys(PAY_KIND_AR) as PayKind[]).map((k) => <option key={k} value={k}>{SUP_PAY_AR[k]}</option>)}</select></Field>
                <Field label="المبلغ"><input type="number" min={0} value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
                <Field label="التاريخ"><input type="date" value={pdate} max={d.today} onChange={(e) => setPdate(e.target.value)} /></Field>
                <Field label="ملاحظة"><input value={pnote} onChange={(e) => setPnote(e.target.value)} placeholder="كاش، تحويل، شيك…" /></Field>
                <div className="sm:col-span-4"><Button variant="primary" disabled={!(Number(amt) > 0)} onClick={async () => { if (await run({ k: 'spay', sup: x.id, amt: Number(amt), kind, date: pdate, note: pnote }, 'اتسجلت')) { setAmt(''); setPnote(''); } }}>سجّل</Button></div>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

function PerfCells({ f, sup, today }: { f: FacState; sup: string; today: string }) {
  const p = supPerf(f, sup, today);
  return (<>
    <td className={cn(td, 'font-mono tabular-nums', p.pct != null && p.pct < 70 && 'font-semibold text-crit')}>{p.pct == null ? '—' : `${p.pct}% (${p.onTime}/${p.judged})`}</td>
    <td className={cn(td, 'font-mono tabular-nums')}>{p.lead == null ? '—' : `${p.lead} يوم`}</td>
  </>);
}

/** how the supplier delivers: on time against the purchase orders' dates, the days to the first delivery, the price of each material over time */
function SupPerfBox({ f, sup, today, money$ }: { f: FacState; sup: string; today: string; money$: boolean }) {
  const p = supPerf(f, sup, today);
  if (!p.orders) return <p className="text-sm text-muted">لسه مفيش أوامر شراء اتبعتت للمورد ده، فمفيش تقييم.</p>;
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-3 gap-2">
        <Kpi label="أوامر شراء" value={fmt(p.orders)} />
        <Kpi label="في الميعاد" value={p.pct == null ? '—' : `${p.pct}%`} sub={p.judged ? `${p.onTime} من ${p.judged} ليها ميعاد` : 'مفيش أوامر بميعاد'} tone={p.pct == null ? undefined : p.pct >= 90 ? 'good' : p.pct >= 70 ? 'warn' : 'crit'} />
        <Kpi label="بيورّد في" value={p.lead == null ? '—' : `${p.lead} يوم`} sub="من ما الأمر يتبعت لأول استلام" />
      </div>
      {money$ && p.prices.length > 0 && (
        <TableWrap maxHeight="14rem">
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>الخامة</th><th className={th}>أول سعر</th><th className={th}>آخر سعر</th><th className={th}>التغيير</th><th className={th}>الاستلامات</th></tr></thead>
            <tbody>{p.prices.map((x) => { const a = x.xs[0].price, b = x.xs[x.xs.length - 1].price; const ch = a ? Math.round(((b - a) / a) * 100) : 0; return (
              <tr key={x.mat?.id ?? ''}><td className={td}>{x.mat?.name ?? '—'}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(a)} <span className="text-xs text-muted">{x.xs[0].date}</span></td><td className={cn(td, 'font-mono tabular-nums')}>{money(b)} <span className="text-xs text-muted">{x.xs[x.xs.length - 1].date}</span></td>
                <td className={cn(td, 'font-mono tabular-nums', ch > 0 ? 'text-crit' : ch < 0 ? 'text-good' : '')} dir="ltr">{ch > 0 ? '+' : ''}{ch}%</td><td className={cn(td, 'font-mono tabular-nums')}>{x.xs.length}</td></tr>
            ); })}</tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
