import { useEffect, useState } from 'react';
import { Button, Card, Field } from './ui';
import { repo } from '@/femini/data';
import { useAct, useDerived } from '@/femini/hooks/data';

/**
 * Shortage planning: a piece counts as short when its ready stock lasts fewer than `cover` days at the pull of every channel
 * (set it to the factory's lead time), and the amount to make covers `target` days. Used by the stock colours, Today's
 * "about to run out" and Analytics › أمازون ونون › القطع اللي هتنقص.
 */
/** a whole number of days from what was typed: Arabic-Indic digits (٠١٢…, ۰۱۲…) count as digits; anything else is null */
export function days(v: string): number | null {
  const s = v.trim().replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (x) => String(x.charCodeAt(0) - 0x6f0));
  if (!/^\d{1,3}$/.test(s)) return null; const n = Number(s); return n >= 1 && n <= 365 ? n : null;
}

export function PlanCard({ mfg = false }: { /** on the production page: worded for the factory order, and it says the order is made again */ mfg?: boolean }) {
  const { d } = useDerived(); const act = useAct();
  const [cover, setCover] = useState(''); const [target, setTarget] = useState('');
  useEffect(() => { if (d) { setCover(String(d.snap.plan.cover)); setTarget(String(d.snap.plan.target)); } }, [d?.snap.plan.cover, d?.snap.plan.target]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const c = days(cover), t = days(target);
  const same = c === d.snap.plan.cover && t === d.snap.plan.target;
  // why save is not possible yet, said out loud (a greyed button alone reads as broken)
  const why = c === null || t === null ? 'اكتب عدد أيام صحيح في الخانتين (أرقام 1، 2، 3… أو ١، ٢، ٣…).' : c > 180 ? '«اطلب لو تكفي أقل من» أقصاه 180 يوم.' : t < c ? `«يكفي» (${t}) لازم يبقى أكتر من أو قد «اطلب لو تكفي أقل من» (${c}).` : '';
  const bad = !!why;
  const save = () => act(() => repo.setPlan(c!, t!), mfg ? 'اتحفظت أيام التصنيع' : 'اتحفظت أيام النواقص');
  return (
    <Card title={mfg ? 'أيام أوردر التصنيع' : 'النواقص والتصنيع'} hint="بيتحسب بسحب فيندور والمحل وأمازون ونون مع بعض">
      <div className={mfg ? 'flex flex-wrap items-end gap-3' : 'grid gap-3 sm:grid-cols-2'}>
        <Field label={mfg ? 'المخزون يكفي (يوم)' : 'الكمية المطلوبة تكفّي (يوم)'}><input type="text" inputMode="numeric" dir="ltr" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
        <Field label={mfg ? 'اطلب القطعة لو تكفي أقل من (يوم)' : 'القطعة تبقى ناقصة لو تكفي أقل من (يوم)'}><input type="text" inputMode="numeric" dir="ltr" value={cover} onChange={(e) => setCover(e.target.value)} /></Field>
        {mfg && <Button variant="primary" disabled={same || bad} onClick={save}>حفظ</Button>}
      </div>
      {bad ? <p className="mt-2 text-xs text-crit">{why}</p> : same ? <p className="mt-2 text-xs text-muted">المحفوظ دلوقتي: يكفي {d.snap.plan.target} يوم، واطلب لو تكفي أقل من {d.snap.plan.cover} يوم.</p> : <p className="mt-2 text-xs text-warn">لسه ما اتحفظش: اضغط «حفظ».</p>}
      <div className="mt-3 grid gap-1 rounded-xl bg-lav p-3 text-xs leading-relaxed text-ink">
        <b>الفرق بين الخانتين</b>
        <span>• <b>اطلب لو تكفي أقل من</b>: إمتى الصنف يدخل الأوردر. الصنف ما بيتطلبش غير لو اللي فاضل منه (جاهز − أوردرات مفتوحة + اللي لسه عند المصنع) يكفي أقل من الأيام دي.</span>
        <span>• <b>{mfg ? 'المخزون يكفي' : 'الكمية تكفّي'}</b>: الكمية اللي بتتطلب لما يدخل. بتتطلب كمية تخلّي اللي فاضل يكفي الأيام دي.</span>
        {c !== null && t !== null && !bad && <span className="text-muted">مثال: صنف بيتسحب 4 في اليوم وفاضل منه 10 (يكفي يومين ونص). {10 / 4 < c ? <>يومين ونص أقل من {c} ← بيتطلب، والكمية = 4 × {t} − 10 = <b className="num text-ink">{4 * t - 10}</b> قطعة.</> : <>يومين ونص مش أقل من {c} ← مش بيتطلب.</>} لو الرقمين زي بعض، الصنف بيتطلب أول ما يقل عن الأيام دي وبيرجع لها بالظبط.</span>}
      </div>
      <p className="mt-2 text-xs text-muted">{mfg
        ? 'أوردر التصنيع بيطلب لكل صنف كمية تخلّي اللي فاضل منه يكفي الأيام دي بسرعة السحب. لو غيّرتها، أوردر النهارده بيتحسب تاني لوحده لحد ما المصنع يبدأ. نفس الأيام دي في الإعدادات ‹ النواقص والتصنيع، وبتأثر كمان على ألوان المخزون و«على وشك النفاد».'
        : 'حط في التانية مدة التصنيع (المصنع بياخد كام يوم لحد ما القطعة توصل)، عشان التنبيه ييجي قبل ما القطعة تخلص. بيأثر على ألوان المخزون، و«على وشك النفاد» في صفحة اليوم، و«القطع اللي هتنقص» في أمازون ونون، وأوردر التصنيع.'}</p>
      {!mfg && <Button className="mt-3" variant="primary" disabled={same || bad} onClick={save}>حفظ</Button>}
    </Card>
  );
}
