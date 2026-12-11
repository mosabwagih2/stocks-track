import { useEffect, useState } from 'react';
import { Button, Card, Field } from './ui';
import { repo } from '@/femini/data';
import { useAct, useDerived } from '@/femini/hooks/data';

/**
 * Shortage planning: a piece counts as short when its ready stock lasts fewer than `cover` days at the pull of every channel
 * (set it to the factory's lead time), and the amount to make covers `target` days. Used by the stock colours, Today's
 * "about to run out" and Analytics › أمازون ونون › القطع اللي هتنقص.
 */
export function PlanCard() {
  const { d } = useDerived(); const act = useAct();
  const [cover, setCover] = useState(''); const [target, setTarget] = useState('');
  useEffect(() => { if (d) { setCover(String(d.snap.plan.cover)); setTarget(String(d.snap.plan.target)); } }, [d?.snap.plan.cover, d?.snap.plan.target]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const same = Number(cover) === d.snap.plan.cover && Number(target) === d.snap.plan.target;
  return (
    <Card title="النواقص والتصنيع" hint="بيتحسب بسحب فيندور وأمازون ونون مع بعض">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="القطعة تبقى ناقصة لو تكفي أقل من (يوم)"><input type="number" min={1} max={180} value={cover} onChange={(e) => setCover(e.target.value)} /></Field>
        <Field label="الكمية المطلوبة تكفّي (يوم)"><input type="number" min={1} max={365} value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
      </div>
      <p className="mt-2 text-xs text-muted">حط في الأولى مدة التصنيع (المصنع بياخد كام يوم لحد ما القطعة توصل)، عشان التنبيه ييجي قبل ما القطعة تخلص. بيأثر على ألوان المخزون، و«على وشك النفاد» في صفحة اليوم، و«القطع اللي هتنقص» في أمازون ونون.</p>
      <Button className="mt-3" variant="primary" disabled={same || !cover || !target} onClick={() => act(() => repo.setPlan(Number(cover), Number(target)), 'اتحفظت أيام النواقص')}>حفظ</Button>
    </Card>
  );
}
