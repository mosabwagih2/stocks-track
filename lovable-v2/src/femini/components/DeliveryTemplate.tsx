import { saveBook } from '@/femini/i18n';
import { useState } from 'react';
import { Download, Send } from 'lucide-react';
import { useAct, type Derived } from '@/femini/hooks/data';
import { repo } from '@/femini/data';
import { Alert, Button, Chip, Sheet, TableWrap, th, td } from '@/femini/components/ui';
import { FileDrop } from '@/femini/components/FileDrop';
import { fmt } from '@/femini/cn';
import { skuLabel } from '@/femini/domain/orders';
import { LINES, type Line } from '@/femini/domain/lines';
import { readTemplate, templateRows, TEMPLATE_HEAD, type TemplateRead } from '@/femini/domain/deliveryTemplate';

/**
 * The factory's second way to send a delivery (beside writing it here): download an Excel template of the chosen model
 * lines (برا، بانتي، … or all), fill the quantities, upload it. What it holds is shown as the delivery would be, and is
 * sent only after two confirmations. Rows left empty are skipped.
 */
export function DeliveryTemplate({ d, onClose }: { d: Derived; onClose: () => void }) {
  const act = useAct();
  const [pick, setPick] = useState<Line[]>([...LINES]);
  const [file, setFile] = useState(''); const [read, setRead] = useState<TemplateRead | null>(null); const [err, setErr] = useState('');
  const [step, setStep] = useState<0 | 1>(0); const [busy, setBusy] = useState(false);
  const all = pick.length === LINES.length;
  const toggle = (l: Line) => setPick((p) => (p.includes(l) ? p.filter((x) => x !== l) : [...p, l]));
  const rows = templateRows(d.snap.skus, pick, d.snap.sizes);

  const download = async () => {
    const X = await import('xlsx');
    const ws = X.utils.aoa_to_sheet([[`تمبليت توريد المصنع · ${all ? 'كل الموديلات' : pick.join('، ')}`], ['اكتب الكمية قدام كل صنف بعته، وسيب الباقي فاضي. متغيّرش عمود «كود الصنف».'], [], [...TEMPLATE_HEAD], ...rows]);
    ws['!cols'] = [24, 12, 14, 10, 10].map((wch) => ({ wch }));
    const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
    X.utils.book_append_sheet(wb, ws, 'التوريد');
    saveBook(X, wb, `تمبليت-توريد-${all ? 'الكل' : pick.join('-')}-${d.today}.xlsx`);
  };
  const upload = async (f: File) => {
    setErr(''); setRead(null); setStep(0); setFile(f.name);
    try {
      const X = await import('xlsx'); const wb = X.read(await f.arrayBuffer(), { type: 'array' });
      const aoa = X.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
      const r = readTemplate(aoa, d.snap.skus);
      if (r.noHead) { setErr('الملف ده مش التمبليت: مفيهوش عمودين «كود الصنف» و«الكمية». نزّل التمبليت من هنا واملاه.'); return; }
      setRead(r);
    } catch (e) { setErr(`مقدرتش أقرا الملف: ${(e as Error).message}`); }
  };
  const total = read?.lines.reduce((a, l) => a + l.q, 0) ?? 0;
  const blocked = !read || !read.lines.length || read.unknown.length > 0 || read.bad.length > 0;
  const send = async () => {
    if (!read) return;
    setBusy(true);
    const id = await act(() => repo.sendDelivery({ lines: read.lines, note: `من شيت Excel: ${file}` }), (x) => `اتبعت التوريد ${x}؛ المخزن هيستلمه`);
    setBusy(false); if (id) onClose();
  };

  return (
    <Sheet title="توريد من شيت Excel" onClose={onClose} wide>
      <section className="grid gap-3 rounded-2xl border border-line p-4">
        <h3 className="font-semibold">1. نزّل التمبليت</h3>
        <p className="text-sm text-muted">اختار الموديلات اللي هتبعت منها. الشيت هيبقى فيه سطر لكل موديل ولون ومقاس، وقدامه خانة الكمية فاضية.</p>
        <div className="flex flex-wrap gap-2">
          <Chip pressed={all} onClick={() => setPick(all ? [] : [...LINES])}>كل الموديلات</Chip>
          {LINES.map((l) => <Chip key={l} pressed={!all && pick.includes(l)} onClick={() => (all ? setPick([l]) : toggle(l))}>{l}</Chip>)}
        </div>
        <div><Button disabled={!rows.length} onClick={() => void download()}><Download className="size-4" /> نزّل التمبليت ({fmt(rows.length)} صنف)</Button></div>
      </section>

      <section className="mt-4 grid gap-3 rounded-2xl border border-line p-4">
        <h3 className="font-semibold">2. ارفع الشيت بعد ما تملاه</h3>
        <FileDrop accept=".xlsx,.xls,.csv" onFile={(f) => void upload(f)} fileName={file} hint="التمبليت بعد ما تكتب الكميات" />
        {err && <Alert tone="crit">{err}</Alert>}
        {read && read.unknown.length > 0 && <Alert tone="crit">أكواد مش في الكتالوج (اتغيّرت في الشيت؟): <span className="font-mono">{read.unknown.slice(0, 12).join('، ')}</span></Alert>}
        {read && read.bad.length > 0 && <Alert tone="crit">كميات مش أرقام صحيحة: {read.bad.slice(0, 8).join('، ')}</Alert>}
        {read && !read.lines.length && !read.unknown.length && !read.bad.length && <Alert tone="warn">الشيت مفيهوش ولا كمية. اكتب الكمية قدام الأصناف اللي بعتها.</Alert>}
        {read && read.lines.length > 0 && <>
          <p className="text-sm">ده التوريد زي ما هيتبعت: <b className="num">{fmt(read.lines.length)}</b> صنف · <b className="num">{fmt(total)}</b> قطعة. السطور الفاضية اتجاهلت.</p>
          <TableWrap maxHeight="45vh"><table className="w-full text-sm">
            <thead><tr><th className={th}>الصنف</th><th className={th}>العدد</th></tr></thead>
            <tbody>{read.lines.map((l) => <tr key={l.sku}><td className={td}>{skuLabel(d.skuMap, l.sku)}</td><td className={`${td} num`}>{fmt(l.q)}</td></tr>)}</tbody>
          </table></TableWrap>
          {step === 0
            ? <Button variant="primary" disabled={blocked || busy} onClick={() => setStep(1)}>راجعت التفاصيل، كمّل (تأكيد 1 من 2)</Button>
            : <div className="grid gap-2">
                <Alert tone="warn">تأكيد أخير: هيتبعت توريد بـ {fmt(total)} قطعة للمخزن يستلمه.</Alert>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" disabled={blocked || busy} onClick={() => void send()}><Send className="size-4" /> ابعت التوريد ({fmt(total)} قطعة) · تأكيد 2 من 2</Button>
                  <Button disabled={busy} onClick={() => setStep(0)}>رجوع</Button>
                </div>
              </div>}
        </>}
      </section>
    </Sheet>
  );
}
