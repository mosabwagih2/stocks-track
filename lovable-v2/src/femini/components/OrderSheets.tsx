import { say, typedWord } from '@/femini/i18n';
import { swapsFromScan } from '@/femini/access';
import { nextPickupLabel, usedPickupSheet } from '@/femini/domain/sheetNames';
import { DateField } from '@/femini/components/DateField';
import { FileDrop } from './FileDrop';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Sheet, Button, Pill, Alert, Field, Kpi, TableWrap, th, td } from './ui';
import { OrderPill, Photo, PhotoInput } from './shared';
import { Thumb } from './Thumb';
import type { Derived } from '@/femini/hooks/data';
import { useAct } from '@/femini/hooks/data';
import { repo } from '@/femini/data';
import { findByCode, need, skuLabel } from '@/femini/domain/orders';
import { matchScans, fileDay, parseCsv, parseScan, scanTitle, type ScanMatch, type ScanRow } from '@/femini/domain/scan';
import { parsePickupRows, renamedOf, resolveModel, type ParsedOrder } from '@/femini/domain/pickup';
import { qty } from '@/femini/domain/ledger';
import { CHANNELS, channelName, sortColors } from '@/femini/domain/constants';
import { fmt } from '@/femini/cn';
import { addDays, cairoDay, timeCairo, dmy } from '@/femini/domain/dates';
import { useAccountName } from '@/femini/data/account';
import { Link, useNavigate } from '@/femini/router';
import { EditCatalogSheet, NewModelSheet } from './CatalogSheets';
import { EXACT_CODE, normalizeModelCode } from './catalog-validation';

export function OrderSheet({ d, orderRef, onClose, onCancel }: { d: Derived; orderRef: string; onClose: () => void; onCancel: (code: string) => void }) {
  const act = useAct();
  const o = d.orderMap.get(orderRef);
  if (!o) return null;
  const relink = () => act(() => repo.remapUnmapped(), (n) => (n ? `اتربط ${n} صنف بالكتالوج` : 'لسه مفيش صنف مطابق في الكتالوج'));
  const n = need(o); const pk = d.snap.pickups.find((p) => p.id === o.pickupId);
  return (
    <Sheet title={`بوليصة ${o.ref}`} onClose={onClose}>
      <div className="flex flex-wrap items-center gap-2"><OrderPill o={o} d={d} /><span className="text-muted">{channelName(pk?.channel ?? '')} · {pk?.label} · بيك أب يوم <span className="font-mono">{dmy(pk?.date) || '—'}</span></span></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Kpi label="رقم الأوردر" value={<span className="text-lg">{o.waybill}</span>} /><Kpi label="عدد القطع" value={<span className="text-lg">{fmt(o.lines.length)}</span>} sub={`${fmt(Object.keys(n).length)} صنف`} /><Kpi label="المحافظة / النوع" value={<span className="font-sans text-lg">{o.gov} · {o.type === 'exchange' ? 'استبدال' : 'جديد'}</span>} /></div>
      <TableWrap>
        <table className="text-sm"><thead><tr><th className={th}>الصنف</th><th className={th}>في الأوردر</th><th className={th}>جاهز حاليًا</th></tr></thead>
          <tbody>{Object.keys(n).map((s) => { const r = qty(d.snap.balances, s, 'READY'); return (
            <tr key={s}><td className={td}><Thumb model={d.modelMap.get(d.skuMap.get(s)?.model ?? '')} size={36} className="me-1.5" />{skuLabel(d.skuMap, s)}</td><td className={td + ' font-mono'}>{n[s]}</td><td className={td}>{r < n[s] && o.status === 'open' ? <Pill tone="crit">{r}</Pill> : <span className="font-mono">{fmt(r)}</span>}</td></tr>); })}</tbody></table>
      </TableWrap>
      {o.unmapped.length > 0 && <Alert tone="warn">
        <b>أصناف مش متعرّفة، والأوردر مش هيتشحن غير لما تتربط:</b>
        {o.status === 'open' ? <LinkLines d={d} lines={o.unmapped} /> : <ul className="mt-1 list-disc ps-5 font-mono text-xs">{o.unmapped.map((u, i) => <li key={i}>{lineText(u)}</li>)}</ul>}
        <p className="mt-1 text-xs">الزرار بيفتح الكتالوج بالكود واللون والمقاس زي ما في البيك أب، وبعد الحفظ الأوردر بيتربط لوحده.</p>
        {o.status === 'open' && <Button size="sm" className="mt-2" onClick={relink}>اربط بالكتالوج</Button>}
      </Alert>}
      {o.status === 'shipped' && <Alert tone="good">شُحن بواسطة {o.shippedBy}{o.shippedAt ? ` الساعة ${timeCairo(o.shippedAt)}` : ''} · {o.shipDoc}</Alert>}
      {o.status === 'cancelled' && o.cancel && (
        <>
          <Alert tone="warn">أُلغي {cairoDay(o.cancel.at)} بواسطة {o.cancel.by}{o.cancel.reason ? ` · ${o.cancel.reason}` : ''}{o.cancel.returned ? ` · أُعيدت القطع إلى المخزون (${o.cancel.doc})` : o.cancel.was === 'shipped' ? ' · كان مشحونًا ولم تُعد القطع' : ''}</Alert>
          <Photo path={o.cancel.attachment} zoom className="max-h-[70vh] w-full rounded-xl border border-line object-contain" />
          <RestoreOrder code={o.ref} onDone={onClose} />
        </>
      )}
      {o.status !== 'cancelled' && <div><Button variant="danger" size="sm" onClick={() => onCancel(o.ref)}>{o.status === 'shipped' ? 'طلب إلغاء بعد الشحن' : 'إلغاء الأوردر (بصورة البوليصة)'}</Button></div>}
    </Sheet>
  );
}

/** Bringing a cancelled order back: asked twice, the second time by typing the word. */
function RestoreOrder({ code, onDone }: { code: string; onDone: () => void }) {
  const act = useAct(); const [step, setStep] = useState(0); const [word, setWord] = useState('');
  if (step === 0) return <div><Button variant="danger" onClick={() => setStep(1)}>استعادة الأوردر</Button></div>;
  return (
    <div className="grid gap-3 rounded-xl border border-warn-line bg-warn-bg p-3">
      {step === 1 ? <>
        <p className="text-sm"><b>متأكد إنك عايز ترجّع {code}؟</b> هيرجع للأوردرات بحالته قبل الإلغاء.</p>
        <div className="flex gap-2"><Button variant="danger" onClick={() => setStep(2)}>أيوه، كمّل</Button><Button onClick={() => setStep(0)}>لأ</Button></div>
      </> : <>
        <Field label="للتأكيد اكتب كلمة «استعادة»"><input value={word} onChange={(e) => setWord(e.target.value)} autoFocus autoComplete="off" /></Field>
        <div className="flex gap-2">
          <Button variant="danger" disabled={!typedWord(word, 'استعادة')} onClick={async () => { const r = await act(() => repo.restoreOrder(code).then(() => true), 'تمت استعادة الأوردر'); if (r) onDone(); }}>استعادة {code}</Button>
          <Button onClick={() => { setStep(0); setWord(''); }}>إلغاء</Button>
        </div>
      </>}
    </div>
  );
}

/** `photo0` / `reason0`: what came with a cancel request from WhatsApp; `onDone` hears the order once it is really cancelled. */
export function CancelSheet({ d, initial, onClose, photo0, reason0, onDone }: { d: Derived; initial: string; onClose: () => void; photo0?: File; reason0?: string; onDone?: (ref: string) => void }) {
  const act = useAct();
  const [code, setCode] = useState(initial); const [reason, setReason] = useState(reason0 ?? ''); const [photo, setPhoto] = useState<File | null>(photo0 ?? null); const [ret, setRet] = useState(true); const [busy, setBusy] = useState(false);
  const o = useMemo(() => findByCode(d.snap.orders, code), [d.snap.orders, code]);
  const can = !!o && o.status !== 'cancelled' && !!photo && !busy;
  return (
    <Sheet title="إلغاء أوردر" onClose={onClose}>
      <Alert>استخدم هذا الإجراء عند طلب إلغاء أوردر. سجّل كود البوليصة وأرفق صورتها مشطوبة، وسيُحذف الأوردر من قائمة الأوردرات ومن الطلب.</Alert>
      <Field label="البوليصة أو رقم الأوردر"><input dir="ltr" className="font-mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="mk3450 أو 23772996" autoComplete="off" /></Field>
      {!code.trim() ? <p className="text-muted">اكتب البوليصة (مثل mk3450) أو رقم الأوردر (مثل 23772996).</p>
        : !o ? <Alert tone="crit">مفيش أوردر بالبوليصة أو الرقم ده. اتأكد من المكتوب على الورقة.</Alert>
        : (
          <div className="grid gap-2 rounded-xl border border-line bg-lav p-3">
            <div className="flex items-center justify-between"><b className="font-mono">{o.ref}</b><OrderPill o={o} d={d} /></div>
            <span className="text-[13px] text-muted">أوردر {o.waybill} · {o.gov} · {o.lines.length} قطعة</span>
            {o.status === 'cancelled' && <Alert tone="warn">هذا الأوردر ملغى مسبقًا.</Alert>}
            {o.status === 'shipped' && <Alert tone="warn"><b>هذا الأوردر شُحن بالفعل</b> وخُصم من المخزون.<label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={ret} onChange={(e) => setRet(e.target.checked)} /> إعادة القطع ({o.lines.length}) إلى المخزون الجاهز</label></Alert>}
          </div>
        )}
      <PhotoInput file={photo} onChange={setPhoto} label="صورة البوليصة (المشطوبة)" />
      <Field label="السبب (اختياري)"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثال: ألغى العميل الطلب من فيندور" /></Field>
      <Button variant="danger" disabled={!can} onClick={async () => { setBusy(true); const r = await act(() => repo.cancelOrder({ code, reason, returnStock: ret, photo: photo! }), (x) => `تم إلغاء الأوردر ${x.ref} وإزالته من الأوردرات`); setBusy(false); if (r) { onDone?.(r.ref); onClose(); } }}>تأكيد إلغاء الأوردر</Button>
      <p className="text-xs text-muted">يلزم كود صحيح وصورة. يظهر الأوردر الملغى في فلتر «ملغي» ويمكن استعادته.</p>
    </Sheet>
  );
}

type Mode = 'scan' | 'pickup';
/** `file`: a sheet handed over (from the WhatsApp inbox), read at once; `onDone` hears what it became once it is saved. */
export function UploadSheet({ d, mode: m0, onClose, manualRefs, date, file, onDone }: { d: Derived; mode: Mode; onClose: () => void; manualRefs?: string[]; date?: string; file?: File; onDone?: (result: string) => void }) {
  const act = useAct();
  // the day the pickup was requested / the orders left: today, or a past day for a forgotten upload
  const day0 = date && date <= d.today ? date : d.today; const [day, setDay] = useState(day0);
  const dayText = day === d.today ? 'تاريخ اليوم' : `بتاريخ ${dmy(day)}`;
  const account = useAccountName();
  const [mode, setMode] = useState<Mode>(manualRefs ? 'scan' : m0);
  const [fname, setFname] = useState(''); const [err, setErr] = useState(''); const [emp, setEmp] = useState(() => localStorage.getItem('femini-last-emp') ?? '');
  const [original, setOriginal] = useState<File | null>(null);
  const [rows, setRows] = useState<ScanRow[] | null>(null);
  const [title, setTitle] = useState<ReturnType<typeof scanTitle> | null>(null);   // the typed scan sheet names its day and its number of orders
  // the day a scan file says it is for: its name first, else what is written in the sheet. It is only suggested: a day the person
  // picks wins, before the file or after it. Another file starts over, so it never goes on the last one's day.
  const [said, setSaid] = useState<{ day: string; by: 'name' | 'sheet' } | null>(null); const manual = useRef(false);
  const dropTitle = () => { if (fname && mode === 'scan') manual.current = false; if (!manual.current) setDay(day0); setSaid(null); setTitle(null); };
  const scan = useMemo<ScanMatch | null>(() => (manualRefs ? { scans: manualRefs.length, matched: manualRefs.filter((r) => !d.orderMap.get(r)?.unmapped.length), duplicates: [], already: [], unknown: [], unmapped: manualRefs.filter((r) => d.orderMap.get(r)?.unmapped.length) } : rows ? matchScans(rows, [...d.snap.orders, ...d.archivedOrders.values()]) : null), [manualRefs, rows, d]);   // orders of hidden (archived) pickups are found too, as a return finds them
  const setScan = (x: null) => setRows(x);
  const nav = useNavigate();
  // the rows are kept and matched to the catalog on every change of it: saving a missing model (the «ربط الصنف» buttons)
  // re-matches the pickup right here, with no need to choose the file again
  const [pickupRows, setPickupRows] = useState<unknown[][] | null>(null);
  const pickup = useMemo(() => {
    if (!pickupRows) return null;
    try { return parsePickupRows(pickupRows, d.snap.skus, new Set([...d.snap.orders.map((o) => o.ref), ...d.archivedOrders.keys()])); } catch { return null; }   // orders of archived pickups count as already uploaded
  }, [pickupRows, d.snap.skus, d.snap.orders, d.archivedOrders]);
  // the same sheet (by its file name) cannot go in twice, whether its pickup is live or archived
  const usedSheet = mode === 'pickup' && fname ? usedPickupSheet(fname, d.snap.pickups, d.snap.archivedPickups) : null;
  const [channel, setChannel] = useState('VENDOOR'); const [busy, setBusy] = useState(false);
  const ordOf = (r: string) => d.orderMap.get(r) ?? d.archivedOrders.get(r);
  const pcs = (refs: string[]) => refs.reduce((a, r) => a + (ordOf(r)?.lines.length ?? 0), 0);
  // an order of a pickup archived by «بداية جديدة» was still on the shelf at that day's count: it leaves (and is taken out of
  // the stock) on that day or after it only. A sheet dated before it would take out pieces that had left before the count.
  const beforeCount = useMemo(() => {
    if (!scan || manualRefs) return [] as { ref: string; from: string }[];
    const from = new Map<string, string>();
    for (const a of d.snap.archivedPickups) { const m = /(\d{4}-\d{2}-\d{2})/.exec(a.fresh ?? ''); if (m) for (const o of a.orders) from.set(o.ref, m[1]); }
    return scan.matched.filter((r) => !d.orderMap.has(r) && (from.get(r) ?? '') > day).map((r) => ({ ref: r, from: from.get(r)! }));
  }, [scan, manualRefs, d, day]);
  const neg = useMemo(() => {
    if (!scan) return [] as { sku: string; ready: number; need: number }[];
    const a: Record<string, number> = {}; for (const r of scan.matched) for (const s of ordOf(r)?.lines ?? []) a[s] = (a[s] ?? 0) + 1;
    return Object.keys(a).map((s) => ({ sku: s, ready: qty(d.snap.balances, s, 'READY'), need: a[s] })).filter((x) => x.ready < x.need);
  }, [scan, d]);

  async function onFile(f: File) {
    setErr(''); setFname(f.name); setOriginal(f); setScan(null); setPickupRows(null); dropTitle();
    try {
      if (mode === 'scan') {
        let rows: string[][];
        if (/\.csv$/i.test(f.name)) rows = parseCsv(await f.text());
        else { const X = await import('xlsx'); const wb = X.read(await f.arrayBuffer(), { type: 'array' }); rows = X.utils.sheet_to_json<string[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }); }
        const scans: ScanRow[] = parseScan(rows); const nm = scans.find((s) => s.name)?.name; if (nm && !emp) setEmp(nm);
        const t = scanTitle(rows); setTitle(t); const named = fileDay(f.name); const at = named ?? t.day;
        if (at) { setSaid({ day: at, by: named ? 'name' : 'sheet' }); if (at <= d.today && !manual.current) setDay(at); }
        setRows(scans);
      } else {
        const X = await import('xlsx'); const wb = X.read(await f.arrayBuffer(), { type: 'array' });
        const rows = X.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
        parsePickupRows(rows, d.snap.skus, new Set(d.snap.orders.map((o) => o.ref)));   // a file in the wrong format throws here: shown as the error
        setPickupRows(rows);
      }
    } catch (e) { setErr(String((e as Error).message ?? e)); }
  }
  const handed = useRef(false);
  useEffect(() => { if (file && !handed.current) { handed.current = true; void onFile(file); } });   // once, with the mode it came with

  return (
    <Sheet title={manualRefs ? 'تسجيل يدوي للشحن' : mode === 'scan' ? 'رفع ملف الإسكان' : 'رفع بيك أب'} onClose={onClose}>
      {!manualRefs && (
        <>
          <div className="inline-flex w-fit overflow-hidden rounded-xl border border-line2 bg-surface" role="group">
            {([['pickup', 'بيك أب (المطلوب)'], ['scan', 'سكان (الخارج فعلًا)']] as [Mode, string][]).map(([v, l], i) => (
              <button key={v} type="button" aria-pressed={mode === v} onClick={() => { setMode(v); setScan(null); setPickupRows(null); dropTitle(); setErr(''); setFname(''); }} className={`px-3.5 py-1.5 text-[13px] font-medium ${i ? 'border-s border-line2' : ''} ${mode === v ? 'bg-accent text-on-accent' : 'hover:bg-lav'}`}>{l}</button>
            ))}
          </div>
          <FileDrop accept=".xlsx,.xls,.csv" onFile={onFile} fileName={fname} hint={mode === 'scan' ? 'تصدير QRbot (CSV)، أو «شيت سكان» (Excel فيه عمود الكود)' : 'ملف Excel من فيندور (كود الاوردر العشوائي، المنتجات المطلوبة...)'} />
          {mode === 'pickup' && <Field label="القناة"><select value={channel} onChange={(e) => setChannel(e.target.value)}>{CHANNELS.map((c) => <option key={c.id} value={c.id}>{c.name}{c.supported ? '' : ' (التنسيق غير متاح بعد)'}</option>)}</select></Field>}
        </>
      )}
      {manualRefs && <Alert>تسجيل يدوي لأوردرات محددة من القائمة، دون ملف.</Alert>}
      <Field label={mode === 'pickup' ? 'تاريخ البيك أب (اليوم اللي اتطلب فيه)' : 'تاريخ الشحن (اليوم اللي القطع خرجت فيه)'}>
        <DateField value={day} max={d.today} onChange={(x) => { manual.current = true; setDay(x); }} className="w-48" />
      </Field>
      {day !== d.today && <p className="-mt-2 text-xs text-muted">هيتسجل على يوم {dmy(day)} زي ما يكون اتعمل فيه. ينفع أي يوم قديم طالما مش مقفول.</p>}
      {err && <Alert tone="crit">{err}</Alert>}

      {mode === 'scan' && scan && (
        <>
          {account
            ? <Field label="الموظف (من الحساب المسجّل)"><input value={account} readOnly className="bg-lav" /></Field>
            : <Field label="اسم الموظف (الذي سجّل الإسكان)"><input list="emps" value={emp} onChange={(e) => setEmp(e.target.value)} placeholder="مثال: عبدالله" /><span className="text-xs text-muted">سجّل دخول من الإعدادات عشان الاسم يتاخد من حسابك.</span></Field>}
          <datalist id="emps">{[...new Set(d.snap.orders.map((o) => o.shippedBy).filter(Boolean) as string[])].map((e) => <option key={e} value={e} />)}</datalist>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="سكان في الملف" value={scan.scans} /><Kpi label={say('أوردر جديد', 'New orders')} value={scan.matched.length} sub={`${fmt(pcs(scan.matched))} قطعة ستُخصم`} tone="good" />
            <Kpi label="سُجّل مسبقًا" value={scan.already.length} tone={scan.already.length ? 'warn' : undefined} /><Kpi label="كود غير معروف" value={scan.unknown.length} tone={scan.unknown.length ? 'crit' : undefined} />
          </div>
          {said && (said.day > d.today
            ? <Alert tone="warn">التاريخ المكتوب في {said.by === 'name' ? 'اسم الملف' : 'الشيت'} ({dmy(said.day)}) لسه ماجاش، فالتاريخ فضل زي ما هو. راجعه.</Alert>
            : said.day === day
              ? <Alert>التاريخ ({dmy(said.day)}) مقترح من {said.by === 'name' ? 'اسم الملف' : 'الشيت نفسه'}. تقدر تغيّره من فوق.</Alert>
              : <Alert>{said.by === 'name' ? 'اسم الملف' : 'الشيت'} بتاريخ {dmy(said.day)}، وإنت اخترت {dmy(day)}. هيتسجل باللي اخترته. <Button size="sm" onClick={() => setDay(said.day)}>استخدم {dmy(said.day)}</Button></Alert>)}
          {said?.by === 'name' && title?.day && title.day !== said.day && <Alert tone="warn">اسم الملف بتاريخ {dmy(said.day)}، والمكتوب جوه الشيت {dmy(title.day)}. اتأكد من التاريخ.</Alert>}
          {title?.orders != null && title.orders !== scan.scans && <Alert tone="warn">الشيت مكتوب فيه {title.orders} أوردر، واللي اتقرا منه {scan.scans}. راجع الملف قبل التأكيد.</Alert>}
          {scan.duplicates.length > 0 && <Alert tone="warn">{scan.duplicates.length} سكان مكرر في الملف نفسه (تم تجاهله).</Alert>}
          {scan.already.length > 0 && <Alert tone="warn">{scan.already.length} أوردر سُجّل مسبقًا{scan.already[0].by ? ` (مثلًا بواسطة ${scan.already[0].by})` : ''} ولن يُخصم مرة أخرى.</Alert>}
          {scan.unknown.length > 0 && <Alert tone="crit">أكواد غير موجودة في أي بيك أب: <span className="font-mono">{scan.unknown.slice(0, 12).join('، ')}</span>{scan.unknown.length > 12 ? ' ...' : ''}<br />ارفع البيك أب الخاص بها أولًا.</Alert>}
          {(rows ?? []).some((r) => r.note) && <Alert tone="warn"><b>ملاحظات مكتوبة في الشيت، راجعها قبل التأكيد:</b>
            {(rows ?? []).filter((r) => r.note).map((r, i) => <span key={i} className="block"><bdi className="font-mono">{r.code}</bdi>: {r.note}</span>)}</Alert>}
          {scan.unmapped.length > 0 && <Alert tone="warn"><b>{scan.unmapped.length} أوردر فيه صنف مش مربوط بالكتالوج</b>، ومش هيتشحن غير لما يتربط. اربطه من هنا:
            <LinkLines d={d} lines={scan.unmapped.flatMap((r) => ordOf(r)?.unmapped ?? [])} /></Alert>}
          {neg.length > 0 && <Alert tone="crit"><b>الرصيد لا يسمح</b>. الشيت ده مش هيتسجل، لأن مفيش صنف ينفع رصيده يبقى بالسالب. {swapsFromScan() ? 'اعمل طلب «تبديل مقاس»، ولما الطرف التاني يوافق عليه ارفع الشيت تاني.' : 'دي القطع اللي موقفاه، بلّغ المدير يعدّل المقاسات وبعدين ارفع الشيت تاني.'}
            <ul className="mt-1 list-disc ps-5">{neg.map((x) => <li key={x.sku}>{skuLabel(d.skuMap, x.sku)}: الجاهز {x.ready} والمطلوب يخرج {x.need}</li>)}</ul>
            {swapsFromScan() && <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={() => { onClose(); nav('/operations?op=SWP'); }}>تبديل مقاس</Button></div>}</Alert>}
          {beforeCount.length > 0 && <Alert tone="crit"><b>{beforeCount.length} أوردر من بيك أب قديم</b> (اتأرشف مع «بداية جديدة» يوم {dmy(beforeCount[0].from)}) وتاريخ الشيت قبل الجرد، يعني قطعه خرجت قبل ما تتعدّ. غيّر تاريخ الشيت ليوم {dmy(beforeCount[0].from)} أو بعده: <span className="font-mono">{beforeCount.slice(0, 12).map((x) => x.ref).join('، ')}</span></Alert>}
          <Button variant="primary" disabled={!scan.matched.length || neg.length > 0 || beforeCount.length > 0 || !(account ?? emp).trim() || busy} onClick={async () => {
            setBusy(true); if (!account) localStorage.setItem('femini-last-emp', emp.trim());
            const r = await act(() => repo.shipOrders({ refs: scan.matched, employee: (account ?? emp).trim(), source: manualRefs ? 'تسجيل يدوي' : fname, file: manualRefs ? null : original, date: day }), (x) => `تم شحن ${x.shipped} أوردر وخصمها من المخزون`);
            setBusy(false); if (r) { onDone?.(`${r.doc} · ${r.shipped} أوردر اتشحن`); onClose(); }
          }}>تأكيد وخصم {fmt(pcs(scan.matched))} قطعة من المخزون ({dayText})</Button>
        </>
      )}
      {mode === 'pickup' && pickup && (
        <>
          <div className="grid grid-cols-3 gap-3"><Kpi label={say('أوردر جديد', 'New orders')} value={pickup.orders.length} sub={`${fmt(pickup.orders.reduce((a, o) => a + o.lines.length, 0))} قطعة`} tone="good" /><Kpi label="مكرر (موجود)" value={pickup.duplicates.length} tone={pickup.duplicates.length ? 'warn' : undefined} /><Kpi label="أوردرات فيها أصناف غير مرتبطة" value={pickup.orders.filter((o) => o.unmapped.length).length} sub={`${new Set(pickup.orders.flatMap((o) => o.unmapped).map(lineText)).size} صنف مختلف`} tone={pickup.orders.some((o) => o.unmapped.length) ? 'crit' : 'good'} /></div>
          {pickup.orders.some((o) => o.unmapped.length) && <Alert tone="warn">
            <b>فيه أصناف في البيك أب مش مربوطة بالكتالوج.</b> اربطها من هنا قبل الاستيراد، وبعد الحفظ البيك أب بيتطابق من تاني لوحده. ولو استوردت من غير ربط، الأوردرات دي بتتعلّم «كود غير مربوط» وبتتربط لما تضيف الصنف.
            <LinkLines d={d} lines={pickup.orders.flatMap((o) => o.unmapped)} />
          </Alert>}
          <Alert>البيك أب لا يخصم من المخزون، ويُحتسب طلبًا فقط إلى أن تُشحن الأوردرات. لا تُحفظ بيانات العملاء.</Alert>
          {usedSheet && <Alert tone="crit">الشيت ده اترفع قبل كده: <b>{usedSheet.label}</b> بتاريخ {dmy(usedSheet.date)}{usedSheet.archived ? ' (مؤرشف)' : ''}. مينفعش يترفع مرتين.</Alert>}
          {!pickup.orders.length && pickup.duplicates.length > 0 && <Alert tone="crit">كل أوردرات الشيت ده موجودة قبل كده (في بيك أب حالي أو مؤرشف).</Alert>}
          <Button variant="primary" disabled={!pickup.orders.length || !!usedSheet || busy} onClick={async () => {
            setBusy(true); const label = nextPickupLabel(d.snap.pickups, d.snap.archivedPickups);
            const r = await act(() => repo.importPickup({ label, date: day, channel, source: fname, orders: pickup.orders, file: original }), (x) => `تم استيراد ${x.imported} أوردر. لم يُخصم أي رصيد بعد.`);
            setBusy(false); if (r) { onDone?.(`بيك أب ${label} · ${r.imported} أوردر`); onClose(); }
          }}>استيراد {pickup.orders.length} أوردر ({dayText})</Button>
        </>
      )}
      <p className="text-xs text-muted">يُحفظ الملف الأصلي مع البيانات المستخرجة منه. <Link className="text-accent" to="/files">الملفات</Link></p>
    </Sheet>
  );
}

/** an unlinked pickup line as Vendoor wrote it: code · size · colour × qty */
const lineText = (u: unknown) => (Array.isArray(u) ? (u.length === 4 ? `${u[0]} · ${u[1]} · ${u[2]} × ${u[3]}` : String(u[0])) : String(u));

/**
 * The pickup lines that are not in the catalog, one row per model, each with one «ربط الصنف» button that opens the catalog
 * already filled in with the pickup's own naming: a new model gets its code and every colour and size the pickup used (pick
 * the type, check the colours, save); a model that exists gets the missing colour x size ticked. Saving links every waiting
 * order by itself.
 */
function LinkLines({ d, lines }: { d: Derived; lines: unknown[] }) {
  type Link = { model: string; add: { color: string; size: string }[] } | { model: null; code: string; exact: boolean; colors: string[]; sizes: string[] };
  const [link, setLink] = useState<Link | null>(null);
  // the pickup writes the model as "BR2", "FC-BR2" or "Women A6": the catalog's own code, when it has one
  const toLink = (u: unknown[]) => { const code = String(u[0]).trim(); const bare = normalizeModelCode(code.replace(/^(FC-|Women\s+)/i, '')); const model = resolveModel(d.modelMap.keys(), code, {}, renamedOf(d.snap.skus)); return { model, code: bare, size: String(u[1]).trim(), color: String(u[2]).trim() }; };
  const by = new Map<string, { model: string | null; code: string; n: number; variants: Map<string, { color: string; size: string }> }>();
  const loose = new Map<string, number>();   // lines the parser could not even read
  for (const u of lines) {
    if (!(Array.isArray(u) && u.length === 4)) { const t = lineText(u); loose.set(t, (loose.get(t) ?? 0) + 1); continue; }
    const l = toLink(u); const raw = String(u[0]).trim(); const k = l.model ?? raw;
    const g = by.get(k) ?? { model: l.model, code: l.model ?? raw, n: 0, variants: new Map() };
    g.n += Number(u[3]) || 1; g.variants.set(`${l.color}|${l.size}`, { color: l.color, size: l.size }); by.set(k, g);
  }
  return (
    <>
      <ul className="mt-2 grid gap-2 text-sm">
        {[...by.values()].map((g) => {
          const vs = [...g.variants.values()]; const colors = sortColors([...new Set(vs.map((v) => v.color))]); const sizes = [...new Set(vs.map((v) => v.size))];
          return (
            <li key={g.model ?? g.code} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <b className="font-mono">{g.code}</b> <span className="text-xs text-muted">{g.model ? `موجود في الكتالوج وناقصه ${vs.length} لون/مقاس` : 'مش في الكتالوج'}</span>
                <span className="block text-xs text-muted">{colors.join('، ')} · {sizes.join('، ')} · {g.n} قطعة</span>
              </span>
              <Button size="sm" variant="primary" onClick={() => setLink(g.model ? { model: g.model, add: vs } : EXACT_CODE.test(g.code) ? { model: null, code: g.code, exact: true, colors, sizes } : { model: null, code: normalizeModelCode(g.code).replace(/^\d+$/, ''), exact: false, colors, sizes })}>ربط الصنف</Button>
            </li>
          );
        })}
        {[...loose].map(([t, n]) => <li key={t} className="font-mono text-xs">{t}{n > 1 ? ` × ${n}` : ''} <span className="font-sans text-muted">(سطر مش مفهوم، صحّحه في الملف)</span></li>)}
      </ul>
      <p className="mt-2 text-xs">الزرار بيفتح الكتالوج بالكود والألوان والمقاسات زي ما في الملف: اختار النوع وراجع الألوان واحفظ، والأوردرات بتتربط لوحدها.</p>
      {link && ('add' in link
        // saving the catalog links every waiting order by itself
        ? <EditCatalogSheet d={d} initial={link.model} addVariants={link.add} onClose={() => setLink(null)} />
        : <NewModelSheet d={d} prefill={{ code: link.code, exact: link.exact, colors: link.colors, sizes: link.sizes }} onCreated={() => {}} onClose={() => setLink(null)} />)}
    </>
  );
}
