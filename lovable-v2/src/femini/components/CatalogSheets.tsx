import { useMemo, useState } from 'react';
import { Check, LoaderCircle, Plus, Save, X } from 'lucide-react';
import { Alert, Button, Chip, Field, Pill, Sheet, TableWrap, th, td, Empty } from './ui';
import { Thumb } from './Thumb';
import { useAct } from '@/femini/hooks/data';
import type { Derived } from '@/femini/hooks/data';
import { repo } from '@/femini/data';
import { totalOwned } from '@/femini/domain/ledger';
import { cn, fmt } from '@/femini/cn';
import { friendlyError } from '@/femini/data/errors';
import { normalizeModelCode, renameError, theirColorsOf, validateNewModel, modelCodeOf } from './catalog-validation';
import { AddColor, ColorDot, PickDot } from './ColorDot';
import { swatchOf } from './swatch';
import { colorsOf, UNKNOWN_DOT } from '@/femini/domain/colors';
import { lineOf } from '@/femini/domain/lines';

/** Colour square: pick a colour by its code/shade, kept for the dot of the colour being added. */
const addTo = (a: string[], v: string) => (a.includes(v) ? a : [...a, v]);
const toggle = (a: string[], v: string) => (a.includes(v) ? a.filter((x) => x !== v) : [...a, v]);

/** + New model */
export function NewModelSheet({ d, onClose, onCreated, prefill }: { d: Derived; onClose: () => void; onCreated: (code: string) => void; prefill?: { code: string; /** keep the code exactly as the pickup writes it */ exact?: boolean; color?: string; size?: string; colors?: string[]; sizes?: string[] } }) {
  const act = useAct();
  const [code, setCode] = useState(prefill?.code ?? ''); const [name, setName] = useState(''); const [min, setMin] = useState('');
  const [tried, setTried] = useState(false); const [saving, setSaving] = useState(false); const [saveError, setSaveError] = useState('');
  const known = useMemo(() => [...new Set(d.snap.colors.map((c) => c.ar).concat(d.snap.skus.map((s) => s.color)))], [d]);
  const pc = prefill?.colors ?? (prefill?.color ? [prefill.color] : []); const ps = prefill?.sizes ?? (prefill?.size ? [prefill.size] : []);   // what the pickup used for this model
  const [colors, setColors] = useState<string[]>(pc); const [sizes, setSizes] = useState<string[]>(ps);
  const [extraC, setExtraC] = useState<string[]>(pc.filter((c) => !known.includes(c))); const [extraS, setExtraS] = useState<string[]>(ps.filter((z) => !d.snap.sizes.includes(z)));const [hex, setHex] = useState<Record<string, string>>({}); const [ns, setNs] = useState('');
  const allC = [...known, ...extraC.filter((c) => !known.includes(c))]; const allS = [...d.snap.sizes, ...extraS.filter((z) => !d.snap.sizes.includes(z))];
  const exact = !!prefill?.exact;
  const codeU = modelCodeOf(code, exact);
  const exists = exact ? [...d.snap.models.map((m) => m.code), ...d.snap.archivedSkus.map((s) => s.model)].some((c) => c.toUpperCase() === codeU.toUpperCase()) : d.modelMap.has(codeU) || d.snap.archivedSkus.some((s) => s.model === codeU) || [...d.snap.skus, ...d.snap.archivedSkus].some((s) => s.was === codeU);
  const n = colors.length * sizes.length;
  const errors = validateNewModel({ code, name, min, colors, sizes }, exists, exact);
  const close = () => { if (!saving) onClose(); };
  const save = async () => {
    setTried(true); setSaveError('');
    if (saving || Object.keys(errors).length) return;
    setSaving(true);
    try {
      const r = await act(async () => {
        try { return await repo.catalogNewModel({ code: codeU, name: name.trim(), colors, sizes, minAlert: Number(min) || 0, exact, hex }); }
        catch (e) { setSaveError(friendlyError(e)); throw e; }
      }, (x) => `تمت إضافة الموديل ${x.model} بنجاح (${x.skus} صنف)`);
      if (r) { onCreated(r.model); onClose(); }
    } finally { setSaving(false); }
  };
  return (
    <Sheet title="موديل جديد" onClose={close} footer={<div className="grid gap-3">
      {saveError && <div role="alert"><Alert tone="crit">{saveError}</Alert></div>}
      <div className="flex items-center gap-2"><Button className="h-11 flex-1" variant="primary" disabled={saving} onClick={save}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}{saving ? 'جارٍ الحفظ…' : 'حفظ الموديل'}</Button><Button className="h-11" disabled={saving} onClick={close}><X className="size-4" />إلغاء</Button></div>
    </div>}>
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
        <div dir="ltr" className="grid h-16 min-w-16 max-w-40 shrink-0 place-items-center break-all rounded-xl bg-accent-soft px-2 text-center font-mono text-sm font-semibold text-accent">{codeU || <Plus className="size-6" />}</div>
        <div className="min-w-0 flex-1"><h3 className="break-words font-display font-semibold">{name.trim() || 'موديل جديد'}</h3><p className="mt-1 text-xs text-muted">{colors.length} ألوان · {sizes.length} مقاسات · {n} صنف</p></div><Pill>رصيد صفر</Pill>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="كود الموديل"><input id="new-model-code" data-autofocus autoComplete="off" aria-label="كود الموديل" aria-invalid={tried && !!errors.code} aria-describedby={tried && errors.code ? 'new-code-error' : undefined} dir="ltr" className="font-mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="PAN6 / A / 1" />{tried && errors.code && <small id="new-code-error" className="text-crit">{errors.code}</small>}</Field>
        <Field label="النوع / الاسم"><input aria-label="النوع / الاسم" aria-invalid={tried && !!errors.name} list="mnames" value={name} onChange={(e) => setName(e.target.value)} placeholder="بانتي" />{tried && errors.name && <small className="text-crit">{errors.name}</small>}</Field>
        <datalist id="mnames">{[...new Set(d.snap.models.map((m) => m.name))].map((x) => <option key={x} value={x} />)}</datalist>
      </div>
      <div><div className="mb-1.5 text-xs font-medium text-muted">الألوان</div>
        {tried && errors.colors && <p className="mb-2 text-xs text-crit" role="alert">{errors.colors}</p>}
        <div className="flex flex-wrap gap-1.5">{allC.map((c) => <Chip key={c} pressed={colors.includes(c)} onClick={() => setColors((a) => toggle(a, c))}><ColorDot c={c} hex={hex[c]} />{c}</Chip>)}</div>
        <div className="mt-2 max-w-md"><AddColor known={allC} onAdd={(v, h) => { if (h) setHex((x) => ({ ...x, [v]: h })); setExtraC((a) => addTo(a, v)); setColors((a) => addTo(a, v)); }} /></div></div>
      <div><div className="mb-1.5 text-xs font-medium text-muted">المقاسات</div>
        {tried && errors.sizes && <p className="mb-2 text-xs text-crit" role="alert">{errors.sizes}</p>}
        <div className="flex flex-wrap gap-1.5">{allS.map((z) => <Chip key={z} pressed={sizes.includes(z)} onClick={() => setSizes((a) => toggle(a, z))}>{z}</Chip>)}</div>
        <div className="mt-2 flex gap-2"><input dir="ltr" value={ns} onChange={(e) => setNs(e.target.value)} placeholder="مقاس جديد (5XL)" className="max-w-40" /><Button size="sm" onClick={() => { const v = ns.trim().toUpperCase(); if (v) { setExtraS((a) => addTo(a, v)); setSizes((a) => addTo(a, v)); setNs(''); } }}><Plus className="size-3.5" /> مقاس</Button></div></div>
      <Field label="حد أدنى للتنبيه (اختياري)"><input aria-label="حد أدنى للتنبيه (اختياري)" aria-invalid={tried && !!errors.min} type="number" min={0} step={1} value={min} onChange={(e) => setMin(e.target.value)} className="w-full text-start" />{tried && errors.min && <small className="text-crit">{errors.min}</small>}</Field>
      <Alert tone={n ? 'neutral' : 'warn'}>{n ? <>سيتم إضافة <b>{n}</b> صنف جديد برصيد صفر.</> : 'اختر لونًا ومقاسًا على الأقل.'}</Alert>
      <p className="text-xs text-muted">يبدأ الصنف برصيد صفر. سجّل الرصيد من «توريدات المصنع».</p>
    </Sheet>
  );
}

/** Edit: rename a model, toggle its color x size variants on/off, add colors/sizes, or remove the whole model. */
export function EditCatalogSheet({ d, initial, onClose, addVariant, addVariants }: { d: Derived; initial: string; onClose: () => void; addVariant?: { color: string; size: string }; addVariants?: { color: string; size: string }[] }) {
  const adds = addVariants ?? (addVariant ? [addVariant] : []);   // colour x size the pickup uses and the model lacks
  const act = useAct();
  const [saving, setSaving] = useState(false); const [tried, setTried] = useState(false); const [saveError, setSaveError] = useState('');
  const [model, setModel] = useState(initial); const [code, setCode] = useState(initial); const [hex, setHex] = useState<Record<string, string>>({});
  const models = d.modelOrder;
  const m = d.modelMap.get(model); const ms = useMemo(() => d.snap.skus.filter((s) => s.model === model), [d, model]);
  const [name, setName] = useState(m?.name ?? ''); const [want, setWant] = useState<Record<string, boolean>>(() => ({ ...Object.fromEntries(ms.map((s) => [`${s.color}|${s.size}`, true])), ...Object.fromEntries(adds.map((v) => [`${v.color}|${v.size}`, true])) }));
  const [extraC, setExtraC] = useState<string[]>([...new Set(adds.filter((v) => !ms.some((s) => s.color === v.color)).map((v) => v.color))]); const [extraS, setExtraS] = useState<string[]>([...new Set(adds.filter((v) => !ms.some((s) => s.size === v.size)).map((v) => v.size))]); const [ns, setNs] = useState(''); const [confirmRm, setConfirmRm] = useState(false);
  // Vendoor's names for the colours, as typed beside each of ours
  const typedOf = (list: typeof ms) => Object.fromEntries(list.filter((s) => s.vc?.length).map((s) => [s.color, s.vc!.join('، ')]));
  const [theirs, setTheirs] = useState<Record<string, string>>(() => typedOf(ms));
  const [names, setNames] = useState<Record<string, string>>({}); const called = (c: string) => (names[c] ?? c).trim();   // a colour's new name, by its present one
  const pick = (code: string) => { const x = d.snap.skus.filter((s) => s.model === code); setTheirs(typedOf(x)); setNames({}); setModel(code); setCode(code); setHex({}); setName(d.modelMap.get(code)?.name ?? ''); setWant(Object.fromEntries(x.map((s) => [`${s.color}|${s.size}`, true]))); setExtraC([]); setExtraS([]); setConfirmRm(false); setTried(false); setSaveError(''); };
  const own = [...new Set(ms.map((s) => s.color))]; const asked = [...new Set(adds.map((v) => v.color))].filter((c) => model === initial && !own.includes(c));   // colours of the pickup this model does not have
  const read = (t: Record<string, string>) => theirColorsOf(Object.fromEntries(Object.entries(t).map(([c, v]) => [called(c), v])), own.map(called));
  const { map: theirMap, error: theirError } = read(theirs); const theirDirty = JSON.stringify(Object.entries(theirMap).sort()) !== JSON.stringify(Object.entries(read(typedOf(ms)).map).sort());
  const renamed = Object.fromEntries(own.filter((c) => called(c) !== c).map((c) => [c, called(c)])); const recolored = Object.keys(renamed).length > 0;
  const taken = [...own.map(called), ...extraC]; const twice = own.map(called).find((c) => c && taken.indexOf(c) !== taken.lastIndexOf(c)); const nameError = own.some((c) => !called(c)) ? 'اكتب اسم اللون.' : twice ? `«${twice}» اسم للونين في نفس الموديل` : '';
  const nameIt = (v: string, c: string) => setTheirs((t) => { const x = Object.fromEntries(Object.entries(t).map(([k, s]) => [k, s.split(/[,،]/).map((y) => y.trim()).filter((y) => y && y !== v).join('، ')])); if (c) x[c] = [x[c], v].filter(Boolean).join('، '); return x; });
  const colors = own.concat([...new Set(extraC)].filter((c) => !own.includes(c) && !Object.hasOwn(theirMap, c))); const sizes = [...new Set(d.snap.sizes.filter((z) => ms.some((s) => s.size === z)).concat(extraS))].sort((a, b) => d.snap.sizes.indexOf(a) - d.snap.sizes.indexOf(b));
  const by = new Map(ms.map((s) => [`${s.color}|${s.size}`, s])); const busy = (id: string) => totalOwned(d.snap.balances, id) !== 0 || (d.openAll[id] ?? 0) !== 0;
  const add: { color: string; size: string }[] = []; const remove: string[] = []; let locked = 0;
  for (const c of colors) for (const z of sizes) { const s = by.get(`${c}|${z}`); const on = !!want[`${c}|${z}`]; if (s) { if (busy(s.id)) locked++; else if (!on) remove.push(s.id); } else if (on) add.push({ color: c, size: z }); }
  const nameChanged = name.trim() !== (m?.name ?? ''); const to = code.trim(); const recoded = to !== model; const first = ms[0]?.was;
  const codeError = recoded ? renameError(to, [...d.snap.skus, ...d.snap.archivedSkus].filter((s) => s.model !== model).flatMap((s) => [s.model, s.was ?? s.model]), first) : '';
  const picked = Object.keys(hex).filter((c) => hex[c] !== swatchOf(c)); const dirty = add.length || remove.length || nameChanged || recoded || picked.length || theirDirty || recolored;
  const known = useMemo(() => [...new Set(d.snap.colors.map((c) => c.ar).concat(d.snap.skus.map((s) => s.color)))], [d]);
  const blockers = ms.filter((s) => busy(s.id)); const bTot = blockers.reduce((a, s) => a + totalOwned(d.snap.balances, s.id), 0); const bDem = blockers.reduce((a, s) => a + (d.openAll[s.id] ?? 0), 0);
  if (!m) return null;
  const close = () => { if (!saving) onClose(); };
  const save = async () => {
    setTried(true); setSaveError('');
    if (!name.trim() || codeError || theirError || nameError || !dirty || saving) return;
    setSaving(true);
    try {
      const r = await act(async () => {
        try { return await repo.catalogEditModel({ code: model, newCode: to, name: name.trim(), add, remove, hex, ...(recolored ? { renameColors: renamed } : {}), ...(theirDirty ? { theirColors: theirMap } : {}) }); }
        catch (e) { setSaveError(friendlyError(e)); throw e; }
      }, (x) => (x.model === model ? `تم حفظ تعديلات الموديل ${model} بنجاح` : `الموديل ${model} بقى اسمه ${x.model} في كل الصفحات`));
      if (r) onClose();
    } finally { setSaving(false); }
  };
  return (
    <Sheet title={`تعديل الموديل ${model}`} onClose={close} footer={<div className="grid gap-3">
      {saveError && <div role="alert"><Alert tone="crit">{saveError}</Alert></div>}
      <div className="flex items-center gap-2"><Button className="h-11 flex-1" variant="primary" disabled={!dirty || saving} onClick={save}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}{saving ? 'جارٍ الحفظ…' : 'حفظ التعديلات'}</Button><Button className="h-11" disabled={saving} onClick={close}><X className="size-4" />إلغاء</Button></div>
    </div>}>
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card"><Thumb model={m} size={80} /><div className="min-w-0 flex-1"><h3 className="break-words font-display font-semibold">{model} · {m.name}</h3><p className="mt-1 text-xs text-muted">{ms.length} صنف · {colors.length} ألوان · {sizes.length} مقاسات</p></div><Check className="size-4 shrink-0 text-good" /></div>
      <Field label="الموديل"><select aria-label="الموديل" disabled={saving} value={model} onChange={(e) => pick(e.target.value)}>{models.map((c) => <option key={c} value={c}>{c} · {d.modelMap.get(c)?.name}</option>)}</select></Field>
      <Field label="كود الموديل"><input aria-label="كود الموديل" aria-invalid={!!codeError} aria-describedby={codeError ? 'edit-code-error' : undefined} dir="ltr" className="font-mono" autoComplete="off" disabled={saving} value={code} onChange={(e) => setCode(e.target.value)} />{codeError && <small id="edit-code-error" role="alert" className="text-crit">{codeError}</small>}</Field>
      {recoded && !codeError && <Alert>«<bdi>{model}</bdi>» هيبقى «<bdi>{to}</bdi>» في كل الصفحات: المخزون والأوردرات والسجل والتقارير، القديم والجديد. الأرصدة والحركات مش بتتأثر، والبيك أب اللي مكتوب فيه «<bdi>{first ?? model}</bdi>» أو «<bdi>{to}</bdi>» هيتربط بيه.{lineOf(to) !== lineOf(model) && <b className="mt-1 block">خد بالك: القسم بيتعرف من أول الكود، فالموديل هينتقل من «{lineOf(model)}» لـ «{lineOf(to)}» في الفلاتر والتقارير.</b>}</Alert>}
      <Field label="النوع / الاسم"><input aria-label="النوع / الاسم" aria-invalid={tried && !name.trim()} value={name} onChange={(e) => setName(e.target.value)} />{tried && !name.trim() && <small role="alert" className="text-crit">أدخل اسم الموديل قبل الحفظ.</small>}</Field>
      {asked.length > 0 && <Alert tone="warn"><b>البيك أب فيه لون مش موجود في الموديل.</b> لو هو لون عندك بس فيندور مسمّيه اسم تاني، اختاره، والرصيد يفضل زي ما هو:
        <div className="mt-2 grid gap-2">{asked.map((v) => <label key={v} className="flex flex-wrap items-center gap-2"><b>{v}</b><select aria-label={`«${v}» هو أنهي لون عندك`} className="min-w-0 flex-1" disabled={saving} value={own.find((c) => called(c) === theirMap[v]) ?? ''} onChange={(e) => nameIt(v, e.target.value)}><option value="">لون جديد</option>{own.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>)}</div></Alert>}
      <div className="min-w-0"><div className="mb-1.5 text-xs font-medium text-muted">الأصناف (لون × مقاس). اضغط الخانة للإضافة أو الإزالة.</div>
        <div className="overflow-x-auto rounded-xl border border-line p-2"><table className="border-separate border-spacing-1 w-auto"><thead><tr><th />{sizes.map((z) => <th key={z} className="px-1 text-center text-xs text-muted">{z}</th>)}</tr></thead>
          <tbody>{colors.map((c) => (
            <tr key={c}><td className="whitespace-nowrap pe-2 ps-1 font-medium"><span className="inline-flex items-center gap-2"><PickDot className="size-5" background={hex[c] ?? swatchOf(c)} start={hex[c] ?? colorsOf(c)[0] ?? UNKNOWN_DOT} label={`غيّر لون دايرة ${c}`} onPick={(h) => setHex((x) => ({ ...x, [c]: h }))} />{c}</span></td>
              {sizes.map((z) => {
                const s = by.get(`${c}|${z}`); const on = !!want[`${c}|${z}`];
                if (s && busy(s.id)) return <td key={z}><span title={`لا يمكن إزالته: رصيد ${totalOwned(d.snap.balances, s.id)} · طلب ${d.openAll[s.id] ?? 0}`} className="relative grid h-11 min-w-14 cursor-not-allowed place-items-center rounded-[10px] border border-line bg-lav font-mono text-sm text-muted">{fmt(totalOwned(d.snap.balances, s.id))}<small className="absolute inset-x-0 bottom-0.5 text-center font-sans text-[9px]">محجوز</small></span></td>;
                const tone = on ? (s ? 'bg-good-bg border-good-line text-good' : 'bg-info-bg border-info-line text-info') : s ? 'bg-crit-bg border-crit-line text-crit' : 'bg-grid border-transparent text-muted opacity-75';
                return <td key={z}><button type="button" aria-pressed={on} aria-label={`${c} ${z}`} onClick={() => setWant((w) => ({ ...w, [`${c}|${z}`]: !on }))} className={cn('relative grid h-11 min-w-14 place-items-center rounded-[10px] border text-base', tone)}>{on ? (s ? '✓' : '+') : s ? '−' : ''}<small className="absolute inset-x-0 bottom-0.5 text-center text-[9px]">{on ? (s ? 'موجود' : 'جديد') : s ? 'سيُزال' : ''}</small></button></td>;
              })}</tr>))}</tbody></table></div></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <AddColor known={known} onAdd={(v, h) => { if (h) setHex((x) => ({ ...x, [v]: h })); if (colors.includes(v)) return; setExtraC((a) => [...a, v]); setWant((w) => { const x = { ...w }; for (const z of sizes) x[`${v}|${z}`] = true; return x; }); }} />
        <div className="flex min-w-0 gap-2"><input className="min-w-0 flex-1" dir="ltr" list="cats" value={ns} onChange={(e) => setNs(e.target.value)} placeholder="مقاس جديد" /><datalist id="cats">{d.snap.sizes.filter((z) => !sizes.includes(z)).map((z) => <option key={z} value={z} />)}</datalist>
          <Button size="sm" onClick={() => { const v = ns.trim().toUpperCase(); if (!v || sizes.includes(v)) return; setExtraS((a) => [...a, v]); setWant((w) => { const x = { ...w }; for (const c of colors) x[`${c}|${v}`] = true; return x; }); setNs(''); }}>+ مقاس</Button></div>
      </div>
      <details key={model} open={ms.some((s) => s.vc?.length) || undefined} className="rounded-xl border border-line p-3"><summary className="cursor-pointer text-sm font-medium">أسماء الألوان</summary>
        <p className="mt-1 text-xs text-muted">غيّر اسم اللون من الخانة الأولى: الرصيد والحركات زي ما هم. وفي التانية اكتب أي اسم تاني بيتكتب بيه في الشيتات (أكتر من اسم؟ افصل بينهم بفاصلة).</p>
        <div className="mt-2 grid gap-2">{own.map((c) => <div key={c} className="grid grid-cols-[auto_1fr_1fr] items-center gap-2 text-sm"><ColorDot c={called(c) || c} hex={hex[c]} /><input aria-label={`اسم اللون ${c}`} disabled={saving} value={names[c] ?? c} onChange={(e) => setNames((t) => ({ ...t, [c]: e.target.value }))} /><input aria-label={`أسماء تانية للون ${c}`} disabled={saving} value={theirs[c] ?? ''} onChange={(e) => setTheirs((t) => ({ ...t, [c]: e.target.value }))} placeholder="أسماء تانية" /></div>)}</div>
        {(nameError || theirError) && <small role="alert" className="text-crit">{nameError || theirError}</small>}</details>
      <div className="flex flex-wrap gap-4 text-xs text-muted"><span><i className="me-1.5 inline-block size-2.5 rounded-full bg-ready" />موجود</span><span><i className="me-1.5 inline-block size-2.5 rounded-full bg-factory" />جديد</span><span><i className="me-1.5 inline-block size-2.5 rounded-full bg-scrap" />سيُزال</span><span>محجوز = عليه رصيد أو طلب</span></div>
      <Alert>{dirty ? <>التعديلات: {add.length ? <b>+{add.length} صنف جديد </b> : null}{remove.length ? <b>−{remove.length} صنف سيُزال </b> : null}{[recoded && 'تغيير الكود', nameChanged && 'تغيير الاسم', picked.length > 0 && 'تغيير لون الدايرة', (theirDirty || recolored) && 'أسماء الألوان'].filter(Boolean).join(' · ')}</> : 'لا توجد تعديلات بعد.'}</Alert>
      <div><Button variant="danger" disabled={saving} onClick={() => setConfirmRm(true)}>أرشفة الموديل</Button></div>
      {confirmRm && (blockers.length
        ? <Alert tone="warn"><b>مينفعش يتأرشف دلوقتي.</b> عليه {bTot ? <>رصيد <b>{fmt(bTot)}</b> قطعة</> : null}{bTot && bDem ? ' و' : ''}{bDem ? <>طلب مفتوح <b>{fmt(bDem)}</b></> : null}. صفّر الرصيد (بجرد أو شطب أو تسليم للمصنع) وأنهِ الأوردرات المفتوحة أولًا.</Alert>
        : <Alert tone="crit"><b>{model}</b> هيتأرشف بكل أصنافه ({ms.length}) ويختفي من المخزون والاختيارات. حركاته القديمة بتفضل في السجل، وتقدر ترجّعه من «المؤرشف». متأكد؟
          <div className="mt-2 flex gap-2"><Button variant="danger" size="sm" onClick={async () => { const r = await act(() => repo.catalogRemoveModel(model), (x) => `اتأرشف الموديل ${model} (${x} صنف)`); if (r !== undefined) onClose(); }}>أيوه، أرشفه</Button><Button size="sm" onClick={() => setConfirmRm(false)}>لا</Button></div></Alert>)}
    </Sheet>
  );
}

/** Removed models/variants, grouped by model, with restore. */
export function ArchivedList({ d }: { d: Derived }) {
  const act = useAct();
  const by = new Map<string, typeof d.snap.archivedSkus>(); for (const s of d.snap.archivedSkus) by.set(s.model, [...(by.get(s.model) ?? []), s]);
  if (!by.size) return <Empty>لا توجد موديلات أو أصناف مؤرشفة.</Empty>;
  return (
    <div className="grid gap-3">{[...by.entries()].map(([model, list]) => {
      const gone = !d.modelMap.has(model); const mo = d.modelMap.get(model) ?? d.snap.archivedModels?.find((x) => x.code === model);
      return (
        <div key={model} className="rounded-xl border border-line bg-surface p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-3"><Thumb model={mo ?? { code: model, image: null }} size={64} /><div><h3 className="font-display font-semibold">{model} <span className="text-sm font-normal text-muted">{mo?.name ?? ''}</span>{gone && <Pill tone="lost">الموديل كله مُزال</Pill>}</h3>
            {(() => { const who = [...new Set(list.map((s) => d.snap.archivedSkuBy[s.id]).filter(Boolean))]; return <p className="text-xs text-muted">{who.length ? `أرشفه ${who.join('، ')}` : 'أرشفه: مش متسجّل (قبل التحديث)'}</p>; })()}</div></div>
            <Button size="sm" variant="primary" onClick={() => act(() => repo.catalogRestore({ model }), (n) => `تمت استعادة ${n} صنف من ${model}`)}>{gone ? 'استعادة الموديل كله' : 'استعادة الكل'}</Button></div>
          <TableWrap><table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th} /></tr></thead><tbody>{list.map((s) => <tr key={s.id}><td className={td}><ColorDot c={s.color} /> {s.color} · {s.size}</td><td className={td}><Button size="sm" onClick={() => act(() => repo.catalogRestore({ model, sku: s.id }), 'تمت الاستعادة')}>استعادة</Button></td></tr>)}</tbody></table></TableWrap>
        </div>);
    })}</div>
  );
}
