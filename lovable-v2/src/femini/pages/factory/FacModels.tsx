/**
 * الموديلات: each model the factory makes. Pattern and cutting marker ready or not; the materials of one piece with their
 * waste; the sewing operations timed in seconds (time study): time per piece, output a day; cost per piece and margin.
 */
import { useState } from 'react';
import { Archive, FileUp, Plus, Trash2 } from 'lucide-react';
import { ImportSheet } from '@/femini/components/factory/facExcel';
import { PageHead } from '@/femini/components/PageHead';
import { Spinner } from '@/femini/components/Spinner';
import { ErrorBox } from '@/femini/components/shared';
import { Alert, Button, Empty, Field, Pill, Sheet, TableWrap, td, th } from '@/femini/components/ui';
import { cn, fmt } from '@/femini/cn';
import { runsFactory, seesFactoryMoney } from '@/femini/access';
import { dayMinutes, facSettings, isOpen, modelCost, sam, type FacBom, type FacModel, type FacOp, type FacState } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import { clientName, minutesFmt, modelLabel, money, splitList, useFac, useFacRun } from '@/femini/components/factory/kit';

export default function FacModels() {
  const { d, f, isLoading, error } = useFac();
  const [edit, setEdit] = useState<FacModel | 'new' | null>(null); const [q, setQ] = useState(''); const [imp, setImp] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !d) return <Spinner />;
  const s = facSettings(f);
  const list = f.models.filter((m) => !m.arch).filter((m) => `${m.code} ${m.name} ${clientName(f, m.cl)}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="grid gap-4">
      <PageHead title="الموديلات" sub="خامات القطعة الواحدة، عمليات الخياطة بالثواني، وجاهزية الباترون والماركر. منها بيتحسب وقت القطعة وتكلفتها.">
        {runsFactory() && <div className="flex gap-2"><Button onClick={() => setImp(true)}><FileUp className="size-4" /> من Excel</Button><Button variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" /> موديل جديد</Button></div>}
      </PageHead>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالكود أو الاسم أو العميل…" aria-label="ابحث في الموديلات" className="w-72 max-w-full" />
      {!list.length ? <Empty>{f.models.length ? 'مفيش نتايج.' : 'لسه مفيش موديلات.'}</Empty> : (
        <TableWrap>
          <table className="w-full border-collapse text-sm">
            <thead><tr><th className={th}>الموديل</th><th className={th}>العميل</th><th className={th}>الباترون</th><th className={th}>الماركر</th><th className={th}>وقت القطعة</th><th className={th}>إنتاج اليوم</th>{seesFactoryMoney() && <><th className={th}>التكلفة</th><th className={th}>السعر</th><th className={th}>الهامش</th></>}</tr></thead>
            <tbody>
              {list.map((m) => {
                const t = sam(m); const c = modelCost(m, f.mats, s);
                return (
                  <tr key={m.id} className="cursor-pointer transition hover:bg-lav/50" onClick={() => setEdit(m)}>
                    <td className={td}><b>{modelLabel(m)}</b>{m.wh && <span className="ms-2 text-xs text-info" title="مربوط بموديل في المخزن">↔ {m.wh}</span>}</td>
                    <td className={td}>{m.cl ? clientName(f, m.cl) : <span className="text-muted">أي عميل</span>}</td>
                    <td className={td}><Pill tone={m.pat ? 'good' : 'warn'}>{m.pat ? 'جاهز' : 'مش جاهز'}</Pill></td>
                    <td className={td}><Pill tone={m.mk ? 'good' : 'warn'}>{m.mk ? 'جاهز' : 'مش جاهز'}</Pill></td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{t ? `${fmt(t)} ث` : '—'}</td>
                    <td className={cn(td, 'font-mono tabular-nums')}>{t ? fmt((dayMinutes(s) * 60) / t) : '—'}</td>
                    {seesFactoryMoney() && <><td className={cn(td, 'font-mono tabular-nums')}>{money(c.tot)}</td><td className={cn(td, 'font-mono tabular-nums')}>{money(c.price)}</td><td className={cn(td, 'font-mono tabular-nums font-semibold', c.margin < 0 ? 'text-crit' : 'text-good')}>{money(c.margin)} <span className="text-xs">({c.pct}%)</span></td></>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      {edit && <ModelSheet f={f} d={d} m={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {imp && <ImportSheet f={f} what="models" onClose={() => setImp(false)} />}
    </div>
  );
}

const blankOp = (): FacOp => ({ n: '', sec: 0, rate: 0 });

function ModelSheet({ f, d, m, onClose }: { f: FacState; d: Derived; m: FacModel | null; onClose: () => void }) {
  const run = useFacRun(); const ro = !runsFactory(); const s = facSettings(f);
  const [code, setCode] = useState(m?.code ?? ''); const [name, setName] = useState(m?.name ?? ''); const [cl, setCl] = useState(m?.cl ?? '');
  const [wh, setWh] = useState(m?.wh ?? ''); const [sizes, setSizes] = useState((m?.sizes ?? []).join('، ')); const [colors, setColors] = useState((m?.colors ?? []).join('، '));
  const [pat, setPat] = useState(m?.pat ?? false); const [mk, setMk] = useState(m?.mk ?? false); const [mkNote, setMkNote] = useState(m?.mkNote ?? '');
  const [price, setPrice] = useState(String(m?.price ?? '')); const [note, setNote] = useState(m?.note ?? '');
  const [bom, setBom] = useState<FacBom[]>(m?.bom.length ? m.bom : []);
  const [ops, setOps] = useState<FacOp[]>(m?.ops.length ? m.ops : [blankOp()]);
  const mats = f.mats.filter((t) => !t.arch);
  const draft = { bom, ops, price: Number(price) || 0 };
  const c = modelCost(draft, f.mats, s); const t = sam({ ops });
  // a warehouse model fills sizes and colours from the warehouse's items
  const pickWh = (w: string) => {
    setWh(w); if (!w) return;
    const items = d.snap.skus.filter((k) => k.model === w); const ar = (x: string) => d.snap.colors.find((y) => y.code === x)?.ar ?? x;
    if (items.length) { setSizes([...new Set(items.map((k) => k.size))].join('، ')); setColors([...new Set(items.map((k) => ar(k.color)))].join('، ')); }
    if (!name) setName(d.modelMap.get(w)?.name ?? '');
    if (!code) setCode(w);
  };
  const save = async () => {
    const r = await run({ k: 'model', row: { id: m?.id, code, name, cl, wh, sizes: splitList(sizes), colors: splitList(colors), pat, mk, mkNote, price: Number(price) || 0, note, bom, ops } }, m ? 'اتحفظ الموديل' : 'اتضاف الموديل');
    if (r) onClose();
  };
  const busy = m ? f.jobs.some((j) => j.md === m.id && isOpen(j)) : false;
  return (
    <Sheet wide title={m ? modelLabel(m) : 'موديل جديد'} onClose={onClose}
      footer={ro ? undefined : <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={() => void save()}>احفظ</Button><Button variant="ghost" onClick={onClose}>إلغاء</Button>{m && <Button variant="ghost" className="ms-auto" disabled={busy} title={busy ? 'عليه أوامر مفتوحة' : ''} onClick={() => { if (confirm('تأرشف الموديل؟')) void run({ k: 'modelArch', id: m.id }, 'اتأرشف الموديل').then((r) => r && onClose()); }}><Archive className="size-4" /> أرشفة</Button>}</div>}>
      <fieldset disabled={ro} className="grid gap-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="الكود"><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="TR-01" dir="ltr" /></Field>
          <Field label="الاسم" className="sm:col-span-2"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="ترينج ميلتون" /></Field>
          <Field label="العميل (اختياري)"><select value={cl} onChange={(e) => setCl(e.target.value)}><option value="">أي عميل</option>{f.clients.filter((x) => !x.arch).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="موديل المخزن (لأوردرات المخزن)"><select value={wh} onChange={(e) => pickWh(e.target.value)}><option value="">مش مربوط</option>{d.snap.models.map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</select></Field>
          {seesFactoryMoney() && <Field label="سعر القطعة للعميل"><input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} /></Field>}
          <Field label="المقاسات (افصل بفاصلة)" className="sm:col-span-1"><input value={sizes} onChange={(e) => setSizes(e.target.value)} placeholder="S، M، L، XL" /></Field>
          <Field label="الألوان (افصل بفاصلة)" className="sm:col-span-2"><input value={colors} onChange={(e) => setColors(e.target.value)} placeholder="أسود، كحلي، رمادي" /></Field>
        </div>
        <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pat} onChange={(e) => setPat(e.target.checked)} /> الباترون جاهز</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mk} onChange={(e) => setMk(e.target.checked)} /> ماركر القص جاهز</label>
          <Field label="ملاحظة الماركر"><input value={mkNote} onChange={(e) => setMkNote(e.target.value)} placeholder="عرض القماش، عدد الطبقات…" /></Field>
        </div>
        <section className="grid gap-2">
          <div className="flex items-center gap-2"><b className="text-sm">خامات القطعة الواحدة</b>{!ro && <Button size="sm" variant="ghost" className="ms-auto" disabled={!mats.length} onClick={() => setBom([...bom, { mt: mats[0]?.id ?? '', q: 0, w: 0 }])}><Plus className="size-4" /> خامة</Button>}</div>
          {!mats.length ? <Alert tone="warn">ضيف الخامات الأول من صفحة الخامات.</Alert> : !bom.length ? <p className="text-sm text-muted">مفيش خامات. ضيف القماش والإكسسوار اللي بيدخل في القطعة.</p> : (
            <TableWrap>
              <table className="w-full border-collapse text-sm">
                <thead><tr><th className={th}>الخامة</th><th className={th}>الكمية للقطعة</th><th className={th}>الهالك %</th>{seesFactoryMoney() && <th className={th}>التكلفة</th>}<th className={th} /></tr></thead>
                <tbody>
                  {bom.map((b, i) => {
                    const t = mats.find((x) => x.id === b.mt); const set = (p: Partial<FacBom>) => setBom(bom.map((x, k) => (k === i ? { ...x, ...p } : x)));
                    return (
                      <tr key={i}>
                        <td className={td}><select value={b.mt} onChange={(e) => set({ mt: e.target.value })}>{mats.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></td>
                        <td className={td}><div className="flex items-center gap-1.5"><input type="number" min={0} step="any" value={b.q || ''} onChange={(e) => set({ q: Number(e.target.value) })} className="w-24 text-center" aria-label="الكمية" /><span className="text-xs text-muted">{t?.unit}</span></div></td>
                        <td className={td}><input type="number" min={0} step="any" value={b.w || ''} onChange={(e) => set({ w: Number(e.target.value) })} className="w-20 text-center" aria-label="الهالك" /></td>
                        {seesFactoryMoney() && <td className={cn(td, 'font-mono tabular-nums')}>{money((b.q || 0) * (1 + (b.w || 0) / 100) * (t?.cost ?? 0))}</td>}
                        <td className={td}>{!ro && <button type="button" className="text-muted hover:text-crit" onClick={() => setBom(bom.filter((_, k) => k !== i))} aria-label="شيل"><Trash2 className="size-4" /></button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
        </section>
        <section className="grid gap-2">
          <div className="flex items-center gap-2"><b className="text-sm">عمليات الخياطة (دراسة الوقت)</b><span className="num text-sm text-muted">· الإجمالي {fmt(t)} ثانية ({(t / 60).toFixed(2)} دقيقة)</span>{!ro && <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setOps([...ops, blankOp()])}><Plus className="size-4" /> عملية</Button>}</div>
          <TableWrap>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className={th}>#</th><th className={th}>العملية</th><th className={th}>الوقت (ثانية)</th>{seesFactoryMoney() && <th className={th}>أجر القطعة (اختياري)</th>}<th className={th} /></tr></thead>
              <tbody>
                {ops.map((o, i) => {
                  const set = (p: Partial<FacOp>) => setOps(ops.map((x, k) => (k === i ? { ...x, ...p } : x)));
                  return (
                    <tr key={i}>
                      <td className={cn(td, 'font-mono tabular-nums text-muted')}>{i + 1}</td>
                      <td className={td}><input value={o.n} onChange={(e) => set({ n: e.target.value })} placeholder="تقفيل جنب، استك وسط، كبس…" className="w-full min-w-40" /></td>
                      <td className={td}><input type="number" min={0} value={o.sec || ''} onChange={(e) => set({ sec: Number(e.target.value) })} className="w-24 text-center" aria-label="الثواني" /></td>
                      {seesFactoryMoney() && <td className={td}><input type="number" min={0} step="any" value={o.rate || ''} placeholder={((o.sec / 60) * s.minCost).toFixed(2)} onChange={(e) => set({ rate: Number(e.target.value) })} className="w-24 text-center" aria-label="الأجر" /></td>}
                      <td className={td}>{!ro && ops.length > 1 && <button type="button" className="text-muted hover:text-crit" onClick={() => setOps(ops.filter((_, k) => k !== i))} aria-label="شيل"><Trash2 className="size-4" /></button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <p className="text-xs text-muted">بالطاقة الحالية ({s.workers} عامل × {s.hours} ساعة × كفاءة {s.eff}% = {minutesFmt(dayMinutes(s))}) الصالة تطلّع <b className="num">{t ? fmt((dayMinutes(s) * 60) / t) : '—'}</b> قطعة في اليوم من الموديل ده. اللي مالوش أجر بيتحسب بتكلفة الدقيقة ({s.minCost} ج).</p>
        </section>
        {seesFactoryMoney() && (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-lav/40 p-3 text-sm sm:grid-cols-5">
            <Cost label="الخامات" v={c.mat} /><Cost label="المصنعية" v={c.lab} /><Cost label={`مصاريف عامة ${s.overhead}%`} v={c.ovh} /><Cost label="تكلفة القطعة" v={c.tot} strong />
            <div><div className="text-xs text-muted">الهامش</div><b className={cn('num', c.margin < 0 ? 'text-crit' : 'text-good')}>{money(c.margin)} ({c.pct}%)</b></div>
          </div>
        )}
        <Field label="ملاحظات"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </fieldset>
      {m?.log?.length ? (
        <details className="mt-4 rounded-xl border border-line p-3 text-sm">
          <summary className="cursor-pointer font-semibold">سجل التعديلات ({m.log.length})</summary>
          <ul className="mt-2 grid gap-2">{[...m.log].reverse().map((l, i) => <li key={i} className="flex gap-3 border-b border-grid pb-2"><span className="num shrink-0 text-xs text-muted" dir="ltr">{l.t.slice(0, 16).replace('T', ' ')}</span><span className="flex-1">{l.m}</span><span className="text-xs text-muted">{l.by}</span></li>)}</ul>
        </details>
      ) : null}
    </Sheet>
  );
}
const Cost = ({ label, v, strong }: { label: string; v: number; strong?: boolean }) => <div><div className="text-xs text-muted">{label}</div><b className={cn('num', strong && 'text-accent')}>{money(v)}</b></div>;
