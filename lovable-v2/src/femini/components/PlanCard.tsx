import { useEffect, useState } from 'react';
import { Button, Card, Field } from './ui';
import { repo } from '@/femini/data';
import { useAct, useDerived } from '@/femini/hooks/data';
import { levelsError } from '@/femini/domain/mfg';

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
  const why = c === null || t === null ? 'اكتب عدد أيام صحيح في الخانتين (أرقام 1، 2، 3…).' : c > 180 ? 'الحد الأدنى أقصاه 180 يوم.' : t < c ? `حد الاستكفاء (${t}) لازم يبقى أكبر من الحد الأدنى (${c}) أو قده.` : '';
  const bad = !!why;
  const save = () => act(() => repo.setPlan(c!, t!), mfg ? 'اتحفظت أيام التصنيع' : 'اتحفظت أيام النواقص');
  // the worked example: 4 a day, and what is left lasts the minimum (or a day under it), so it is ordered
  const exDays = c !== null && t !== null && t > c ? c : Math.max(0, (c ?? 1) - 1);   // right at the minimum, unless that leaves nothing to order
  const ex = c !== null && t !== null && !bad ? { left: 4 * exDays, qty: 4 * t - 4 * exDays } : null;
  return (
    <Card title={mfg ? 'أيام أوردر التصنيع' : 'النواقص والتصنيع'} hint="السحب = فيندور + المحل + أمازون ونون">
      <div className={mfg ? 'flex flex-wrap items-end gap-3' : 'grid gap-3 sm:grid-cols-2'}>
        <Field label="الحد الأدنى للقطعة (بالأيام)"><input type="text" inputMode="numeric" dir="ltr" value={cover} onChange={(e) => setCover(e.target.value)} /></Field>
        <Field label="حد الاستكفاء للقطعة (بالأيام)"><input type="text" inputMode="numeric" dir="ltr" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
        {mfg && <Button variant="primary" disabled={same || bad} onClick={save}>حفظ</Button>}
      </div>
      {bad ? <p key={why} className="shake mt-2 text-xs text-crit">{why}</p> : !same ? <p className="mt-2 text-xs text-warn">لسه ما اتحفظش: اضغط «حفظ».</p> : null}
      <div className="mt-3 grid gap-1.5 rounded-xl bg-lav p-3 text-sm leading-relaxed text-ink">
        <span>• <b>الحد الأدنى</b>: لو القطعة فاضل منها {c ?? '…'} يوم سحب أو أقل، {mfg ? 'تتطلب من المصنع' : 'تبقى ناقصة وتتطلب من المصنع'}.</span>
        <span>• <b>حد الاستكفاء</b>: لما تتطلب، نطلب منها لحد ما تكفي {t ?? '…'} يوم.</span>
        {ex && <span className="text-xs text-muted">مثال: بيتسحب منها 4 في اليوم وفاضل {ex.left} (تكفي {exDays} يوم) ← نطلب <b className="num text-ink">{ex.qty}</b> عشان تكفي {t} يوم.</span>}
      </div>
      <p className="mt-2 text-xs text-muted">{mfg
        ? 'التغيير بيعيد حساب أوردر النهارده لو المصنع لسه ما بدأش.'
        : 'الحد الأدنى بيحدد كمان ألوان المخزون و«على وشك النفاد».'}</p>
      {!mfg && <Button className="mt-3" variant="primary" disabled={same || bad} onClick={save}>حفظ</Button>}
    </Card>
  );
}

/**
 * The production order's stock levels (pieces): what is left for an item at the minimum or under is made first (urgent, red),
 * up to the maximum it is made too (orange), and the order brings it up to the goal.
 */
export function LevelsCard() {
  const { d } = useDerived(); const act = useAct();
  const [v, setV] = useState({ min: '', max: '', goal: '' });
  const lv = d?.snap.plan.lv;
  useEffect(() => { if (lv) setV({ min: String(lv.min), max: String(lv.max), goal: String(lv.goal) }); }, [lv?.min, lv?.max, lv?.goal]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!d || !lv) return null;
  const num = (s: string) => { const t = s.trim().replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 0x660)); return /^\d{1,6}$/.test(t) ? Number(t) : NaN; };
  const x = { min: num(v.min), max: num(v.max), goal: num(v.goal) };
  const why = Number.isNaN(x.min) || Number.isNaN(x.max) || Number.isNaN(x.goal) ? 'اكتب أرقام قطع صحيحة في الخانات التلاتة.' : levelsError(x);
  const same = x.min === lv.min && x.max === lv.max && x.goal === lv.goal;
  const f = (k: 'min' | 'max' | 'goal', label: string) => <Field label={label}><input type="text" inputMode="numeric" dir="ltr" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>;
  return (
    <Card title="حدود أوردر التصنيع (بالقطع)">
      <div className="flex flex-wrap items-end gap-3">
        {f('min', 'الحد الأدنى')}{f('max', 'الحد الأقصى')}{f('goal', 'الهدف')}
        <Button variant="primary" disabled={same || !!why} onClick={() => act(() => repo.setLevels(x), 'اتحفظت الحدود')}>حفظ</Button>
      </div>
      {why ? <p key={why} className="shake mt-2 text-xs text-crit">{why}</p> : !same ? <p className="mt-2 text-xs text-warn">لسه ما اتحفظش: اضغط «حفظ».</p> : null}
      <div className="mt-3 grid gap-1.5 rounded-xl bg-lav p-3 text-sm leading-relaxed">
        <span><i className="me-1.5 inline-block size-2.5 rounded-full bg-crit" />فاضل منها <b>{Number.isNaN(x.min) ? '…' : x.min}</b> أو أقل: <b className="text-crit">تصنيع مستعجل</b></span>
        <span><i className="me-1.5 inline-block size-2.5 rounded-full bg-warn" />فاضل منها لحد <b>{Number.isNaN(x.max) ? '…' : x.max}</b>: <b className="text-warn">تصنيع</b></span>
        <span className="text-xs text-muted">بنطلب منها لحد ما توصل <b className="text-ink">{Number.isNaN(x.goal) ? '…' : x.goal}</b> قطعة. «فاضل» = الجاهز − اللي على أوردرات + اللي لسه عند المصنع.</span>
      </div>
      <p className="mt-2 text-xs text-muted">التغيير بيعيد حساب أوردر النهارده لو المصنع لسه ما بدأش.</p>
    </Card>
  );
}
