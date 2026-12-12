import { useEffect, useState } from 'react';
import { Button, Card, Field } from './ui';
import { repo } from '@/femini/data';
import { useAct, useDerived } from '@/femini/hooks/data';

/**
 * Shortage planning: a piece counts as short when its ready stock lasts fewer than `cover` days at the pull of every channel
 * (set it to the factory's lead time), and the amount to make covers `target` days. Used by the stock colours, Today's
 * "about to run out" and Analytics › أمازون ونون › القطع اللي هتنقص.
 */
export function PlanCard({ mfg = false }: { /** on the production page: worded for the factory order, and it says the order is made again */ mfg?: boolean }) {
  const { d } = useDerived(); const act = useAct();
  const [cover, setCover] = useState(''); const [target, setTarget] = useState('');
  useEffect(() => { if (d) { setCover(String(d.snap.plan.cover)); setTarget(String(d.snap.plan.target)); } }, [d?.snap.plan.cover, d?.snap.plan.target]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const same = Number(cover) === d.snap.plan.cover && Number(target) === d.snap.plan.target;
  const bad = !!cover && !!target && Number(target) < Number(cover);
  return (
    <Card title={mfg ? 'أيام أوردر التصنيع' : 'النواقص والتصنيع'} hint="بيتحسب بسحب فيندور والمحل وأمازون ونون مع بعض">
      <div className={mfg ? 'flex flex-wrap items-end gap-3' : 'grid gap-3 sm:grid-cols-2'}>
        <Field label={mfg ? 'المخزون يكفي (يوم)' : 'الكمية المطلوبة تكفّي (يوم)'}><input type="number" min={1} max={365} value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
        <Field label={mfg ? 'اطلب القطعة لو تكفي أقل من (يوم)' : 'القطعة تبقى ناقصة لو تكفي أقل من (يوم)'}><input type="number" min={1} max={180} value={cover} onChange={(e) => setCover(e.target.value)} /></Field>
        {mfg && <Button variant="primary" disabled={same || !cover || !target || bad} onClick={() => act(() => repo.setPlan(Number(cover), Number(target)), 'اتحفظت أيام التصنيع')}>حفظ</Button>}
      </div>
      {bad && <p className="mt-2 text-xs text-crit">أيام «يكفي» لازم تبقى أكتر من أو قد أيام «اطلب لو تكفي أقل من».</p>}
      <p className="mt-2 text-xs text-muted">{mfg
        ? 'أوردر التصنيع بيطلب لكل صنف كمية تخلّي اللي فاضل منه يكفي الأيام دي بسرعة السحب. لو غيّرتها، أوردر النهارده بيتحسب تاني لوحده لحد ما المصنع يبدأ. نفس الأيام دي في الإعدادات ‹ النواقص والتصنيع، وبتأثر كمان على ألوان المخزون و«على وشك النفاد».'
        : 'حط في التانية مدة التصنيع (المصنع بياخد كام يوم لحد ما القطعة توصل)، عشان التنبيه ييجي قبل ما القطعة تخلص. بيأثر على ألوان المخزون، و«على وشك النفاد» في صفحة اليوم، و«القطع اللي هتنقص» في أمازون ونون، وأوردر التصنيع.'}</p>
      {!mfg && <Button className="mt-3" variant="primary" disabled={same || !cover || !target || bad} onClick={() => act(() => repo.setPlan(Number(cover), Number(target)), 'اتحفظت أيام النواقص')}>حفظ</Button>}
    </Card>
  );
}
