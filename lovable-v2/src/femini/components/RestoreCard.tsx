import { typedWord, uiLocale } from '@/femini/i18n';
import { useEffect, useState } from 'react';
import { FileDrop } from './FileDrop';
import { History, Upload } from 'lucide-react';
import { Alert, Button, Card, Field, TableWrap, th, td } from './ui';
import { boot } from '@/femini/data';
import { fmt } from '@/femini/cn';

/**
 * Admin: put everything back from a full backup file (or back to the safety copy the server kept before a restore).
 * Shows what the file holds against what the server holds now, asks twice (the second time by typing the word), and reloads.
 */
interface Summary { at: number | null; source: string; rev: number | null; moves: number; orders: number; docs: number; pickups: number; holds: number; files: number; now: { moves: number; orders: number; docs: number; files: number; rev: number } }
interface Point { name: string; size: number; at: string }
const WORD = 'استرجاع';
const csrf = () => boot?.csrf ?? '';
async function send<T>(path: string, init: RequestInit): Promise<T> {
  const r = await fetch(path, { credentials: 'same-origin', ...init, headers: { 'X-CSRF-Token': csrf(), ...(init.headers ?? {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) throw new Error(String(data.message ?? `السيرفر رفض الطلب (${r.status}).`));
  return data as T;
}
/** a backup holds its photos (often 15 MB and more): it goes up in parts small enough for any server's upload limit */
const PART = 1024 * 1024;
async function sendParts(f: File, onStep: (i: number, n: number) => void): Promise<{ upload: string; n: number }> {
  const upload = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const n = Math.max(1, Math.ceil(f.size / PART));
  for (let i = 0; i < n; i++) {
    onStep(i, n);
    const fd = new FormData(); fd.append('token', upload); fd.append('i', String(i)); fd.append('n', String(n)); fd.append('part', f.slice(i * PART, (i + 1) * PART), 'part');
    let tries = 0;
    for (;;) { try { await send('/api/admin/restore/part', { method: 'POST', body: fd }); break; } catch (e) { if (++tries >= 3) throw e; await new Promise((r) => setTimeout(r, 1500 * tries)); } }
  }
  return { upload, n };
}
const when = (ms: number | null) => (ms ? new Intl.DateTimeFormat(uiLocale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo' }).format(new Date(ms)) : '—');

export function RestoreCard() {
  const [file, setFile] = useState<File | null>(null); const [sum, setSum] = useState<Summary | null>(null);
  const [step, setStep] = useState(0); const [word, setWord] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const [points, setPoints] = useState<Point[] | null>(null); const [undo, setUndo] = useState<string | null>(null); const [undoWord, setUndoWord] = useState('');
  useEffect(() => { send<{ points: Point[] }>('/api/admin/restore/points', { method: 'GET' }).then((x) => setPoints(x.points), () => setPoints([])); }, []);
  // the file is on the server once (in parts); checking and restoring both read it there
  const [up, setUp] = useState<{ upload: string; n: number } | null>(null);
  const form = (mode: 'check' | 'run', u = up!, name = file!.name) => { const fd = new FormData(); fd.append('upload', u.upload); fd.append('n', String(u.n)); fd.append('name', name); fd.append('mode', mode); if (mode === 'run') fd.append('confirm', WORD); return fd; };
  const check = async (f: File) => {
    setFile(f); setSum(null); setStep(0); setWord(''); setErr(''); setUp(null); setBusy('برفع الملف…');
    try {
      const u = await sendParts(f, (i, n) => setBusy(`برفع الملف… ${Math.round((i / n) * 100)}% (${(f.size / 1048576).toFixed(1)} MB)`));
      setUp(u); setBusy('بفحص الملف…');
      setSum((await send<{ summary: Summary }>('/api/admin/restore', { method: 'POST', body: form('check', u, f.name) })).summary);
    }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  const run = async () => {
    setErr(''); setBusy('بسترجع… متقفلش الصفحة.');
    try {
      const r = await send<{ safety: string; files: number }>('/api/admin/restore', { method: 'POST', body: form('run') });
      setBusy(`اترجعت البيانات (${r.files} ملف). نسخة الأمان: ${r.safety}. الصفحة هتتحدّث…`); setTimeout(() => location.reload(), 1500);
    } catch (e) { setErr((e as Error).message); setBusy(''); }
  };
  const runUndo = async (name: string) => {
    setErr(''); setBusy('برجّع نسخة السيرفر… متقفلش الصفحة.');
    try { await send('/api/admin/restore/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, confirm: WORD }) }); setBusy('اترجعت. الصفحة هتتحدّث…'); setTimeout(() => location.reload(), 1500); }
    catch (e) { setErr((e as Error).message); setBusy(''); }
  };
  const lost = sum ? Math.max(0, sum.now.moves - sum.moves) : 0;
  return (
    <Card title="استرجاع من نسخة احتياطية">
      <p className="text-sm text-muted">بيرجّع كل البيانات لحالة النسخة: الحركات والأوردرات والمستندات والبيك أب والكتالوج والإعدادات والملفات والصور. أي حاجة اتعملت بعد النسخة بتتشال. المستخدمين وكلمات السر مش بتتغير.</p>
      <p className="mt-1 text-xs text-muted">قبل أي استرجاع السيرفر بيحفظ نسخة أمان من الحالة الحالية، وتقدر ترجعلها من تحت.</p>
      <FileDrop accept=".json,application/json" disabled={!!busy} onFile={(f) => void check(f)} title="اسحب ملف النسخة الاحتياطية هنا أو اضغط للاختيار" hint="femini-backup-….json" />
      {err && <Alert tone="crit" className="mt-2">{err}</Alert>}
      {busy && <p className="mt-2 text-sm" aria-live="polite">{busy}</p>}
      {sum && !busy && (
        <div className="mt-3 grid gap-3">
          <TableWrap><table className="text-sm"><thead><tr><th className={th} /><th className={th}>في النسخة</th><th className={th}>على السيرفر دلوقتي</th></tr></thead>
            <tbody>
              <tr><td className={td}>التاريخ</td><td className={td}>{when(sum.at)}{sum.source ? ` · ${sum.source}` : ''}</td><td className={td}>—</td></tr>
              <tr><td className={td}>الحركات</td><td className={td + ' font-mono'}>{fmt(sum.moves)}</td><td className={td + ' font-mono'}>{fmt(sum.now.moves)}</td></tr>
              <tr><td className={td}>الأوردرات</td><td className={td + ' font-mono'}>{fmt(sum.orders)}</td><td className={td + ' font-mono'}>{fmt(sum.now.orders)}</td></tr>
              <tr><td className={td}>المستندات</td><td className={td + ' font-mono'}>{fmt(sum.docs)}</td><td className={td + ' font-mono'}>{fmt(sum.now.docs)}</td></tr>
              <tr><td className={td}>الملفات والصور</td><td className={td + ' font-mono'}>{fmt(sum.files)}</td><td className={td + ' font-mono'}>{fmt(sum.now.files)}</td></tr>
            </tbody></table></TableWrap>
          {lost > 0 && <Alert tone="warn">فيه {fmt(lost)} حركة على السيرفر بعد النسخة دي، هتتشال كلها.</Alert>}
          {step === 0 && <div><Button variant="danger" onClick={() => setStep(1)}><Upload className="size-4" /> استرجاع النسخة دي</Button></div>}
          {step === 1 && <div className="grid gap-2 rounded-xl border border-warn-line bg-warn-bg p-3">
            <p className="text-sm"><b>متأكد؟</b> كل البيانات هترجع زي النسخة بالظبط، وكل الأجهزة المفتوحة هتتحدّث.</p>
            <div className="flex gap-2"><Button variant="danger" onClick={() => setStep(2)}>أيوه، كمّل</Button><Button onClick={() => setStep(0)}>لأ</Button></div>
          </div>}
          {step === 2 && <div className="grid gap-2 rounded-xl border border-crit-line bg-crit-bg p-3">
            <Field label={`للتأكيد اكتب كلمة «${WORD}»`}><input value={word} onChange={(e) => setWord(e.target.value)} autoFocus autoComplete="off" /></Field>
            <div className="flex gap-2"><Button variant="danger" disabled={!typedWord(word, WORD)} onClick={run}>استرجاع دلوقتي</Button><Button onClick={() => { setStep(0); setWord(''); }}>إلغاء</Button></div>
          </div>}
        </div>
      )}
      {!!points?.length && (
        <details className="mt-4 rounded-xl border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold"><History className="me-1 inline size-4" />نسخ الأمان على السيرفر ({points.length})</summary>
          <p className="mt-2 text-xs text-muted">السيرفر بيحفظ نسخة لوحده 4 مرات في اليوم، كل 6 ساعات (daily-…)، ونسخة قبل كل استرجاع. لو حاجة طلعت غلط، رجّع للنسخة اللي قبلها. تقدر تنزّل أي نسخة على جهازك.</p>
          <div className="mt-2 grid gap-2">{points.map((p) => (
            <div key={p.name} className="rounded-lg border border-line p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-xs">{p.name}</span><span className="text-xs text-muted">{when(Date.parse(p.at))} · {Math.ceil(p.size / 1024)} KB</span>
                <a className="text-xs font-semibold text-accent underline" href={`/api/admin/restore/points/${encodeURIComponent(p.name)}`} download>نزّل</a>
                <Button size="sm" variant="danger" onClick={() => { setUndo(undo === p.name ? null : p.name); setUndoWord(''); }}>رجّع للنسخة دي</Button></div>
              {undo === p.name && <div className="mt-2 flex flex-wrap items-end gap-2">
                <Field label={`اكتب «${WORD}» للتأكيد`}><input value={undoWord} onChange={(e) => setUndoWord(e.target.value)} autoComplete="off" /></Field>
                <Button variant="danger" disabled={!typedWord(undoWord, WORD) || !!busy} onClick={() => runUndo(p.name)}>رجّع دلوقتي</Button>
              </div>}
            </div>))}</div>
        </details>
      )}
    </Card>
  );
}

/**
 * Admin: «بداية جديدة». Everything is archived on the server (nothing deleted: the whole old data stays as a copy that can be
 * put back from «نسخ الأمان»), the current stock becomes the opening balance, and old orders stay findable only by a customer
 * return. Shows what would happen first, asks for the word, then reloads.
 */
interface FreshPreview { moves: number; docs: number; pickups: number; orders: number; skus: number; pieces: Record<string, number> }
const FRESH_WORD = 'أرشفة';
const LOC_NAME: Record<string, string> = { READY: 'جاهز', DIRTY: 'نضافة', FACTORY: 'عند المصنع', SCRAP: 'هالك', LOST: 'مفقود' };
export function FreshStartCard() {
  const [pre, setPre] = useState<FreshPreview | null>(null); const [open, setOpen] = useState(false); const [word, setWord] = useState('');
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const look = async () => { setErr(''); setOpen(true); setWord(''); try { setPre((await send<{ preview: FreshPreview }>('/api/admin/fresh-start', { method: 'GET' })).preview); } catch (e) { setErr((e as Error).message); } };
  const run = async () => {
    setErr(''); setBusy('بأرشف… متقفلش الصفحة.');
    try {
      const r = await send<{ safety: string; opening: number }>('/api/admin/fresh-start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: FRESH_WORD }) });
      setBusy(`خلصت: الرصيد بقى رصيد افتتاحي (${fmt(r.opening)} سطر). القديم كله محفوظ في ${r.safety}. الصفحة هتتحدّث…`); setTimeout(() => location.reload(), 2000);
    } catch (e) { setErr((e as Error).message); setBusy(''); }
  };
  return (
    <Card title="بداية جديدة (أرشفة كل حاجة)">
      <p className="text-sm text-muted">السيستم يبدأ كأنه جديد: البيك أب والأوردرات والمستندات والمسودات وتقفيل الأيام والتصنيع وتوريدات المصنع والتسويات بتتأرشف، والمخزون الحالي بيفضل زي ما هو كرصيد افتتاحي النهارده.</p>
      <ul className="mt-2 list-disc ps-5 text-sm text-muted">
        <li>مفيش حاجة بتتمسح: كل القديم بيتحفظ نسخة على السيرفر، وتقدر ترجعله من «نسخ الأمان».</li>
        <li>الأوردرات القديمة مش بتظهر في أي حتة، غير لما مرتجع يجي: بيلاقي الأوردر من البيك أب المؤرشف زي ما هو.</li>
        <li>الكتالوج والإعدادات والمستخدمين والمحلات والمستلزمات والهولد المفتوح بيفضلوا.</li>
      </ul>
      {!open ? <Button className="mt-3" variant="ghost" onClick={() => void look()}>اعرض اللي هيتأرشف</Button> : (
        <div className="mt-3 grid gap-3">
          {pre && <TableWrap><table className="text-sm"><tbody>
            <tr><td className={td}>بيك أب</td><td className={td + ' font-mono'}>{fmt(pre.pickups)}</td></tr>
            <tr><td className={td}>أوردرات</td><td className={td + ' font-mono'}>{fmt(pre.orders)}</td></tr>
            <tr><td className={td}>مستندات ومسودات</td><td className={td + ' font-mono'}>{fmt(pre.docs)}</td></tr>
            <tr><td className={td}>حركات</td><td className={td + ' font-mono'}>{fmt(pre.moves)}</td></tr>
            <tr><td className={td}>الرصيد اللي هيفضل</td><td className={td}>{fmt(pre.skus)} صنف · {Object.entries(pre.pieces).map(([l, q]) => `${LOC_NAME[l] ?? l} ${fmt(q)}`).join(' · ') || 'صفر'}</td></tr>
          </tbody></table></TableWrap>}
          <Alert tone="warn">أي صفحة مفتوحة عند أي حد هتتحدّث. اتأكد إن محدش في نص عملية.</Alert>
          <Field label={`للتأكيد اكتب «${FRESH_WORD}»`}><input value={word} onChange={(e) => setWord(e.target.value)} disabled={!!busy} /></Field>
          <div className="flex gap-2"><Button disabled={!!busy || !typedWord(word, FRESH_WORD)} onClick={() => void run()}>أرشف كل حاجة وابدأ من جديد</Button><Button variant="ghost" disabled={!!busy} onClick={() => setOpen(false)}>إلغاء</Button></div>
        </div>)}
      {err && <Alert tone="crit" className="mt-2">{err}</Alert>}
      {busy && <p className="mt-2 text-sm" aria-live="polite">{busy}</p>}
    </Card>
  );
}
