import { useNavigate } from '@/femini/router';
import type { Derived } from '@/femini/hooks/data';
import { useAct } from '@/femini/hooks/data';
import { canPostMarket } from '@/femini/hooks/market';
import { canSwap, seesShortDetail } from '@/femini/access';
import { repo } from '@/femini/data';
import { qty } from '@/femini/domain/ledger';
import { skuLabel } from '@/femini/domain/orders';
import { MK_NAME, sumPieces, type MkPost } from '@/femini/domain/market';
import { dmy } from '@/femini/domain/dates';
import { fmt } from '@/femini/cn';
import { Alert, Button } from './ui';

/** the lines of a waiting post that the shelf still does not hold, with what is there now */
export function stillShort(d: Derived, p: MkPost) {
  return sumPieces([p.pieces]).map((x) => ({ ...x, ready: qty(d.snap.balances, x.sku, 'READY') })).filter((x) => x.ready < x.qty);
}

/**
 * Amazon / noon lines the sheet says left while the stock did not allow it («الرصيد لا يسمح»): nothing was taken out. Each one
 * stays open here until the employee fixes the sizes (size swap / count) and confirms it by hand; it never posts by itself,
 * even after a receipt brings the pieces. Who may not see the details (access.ts `seesShortDetail`) sees only the order.
 */
export function MarketShort({ d }: { d: Derived }) {
  const act = useAct(); const nav = useNavigate();
  const rows = (d.snap.mkposts ?? []).filter((p) => p.wait).sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) return null;
  const detail = seesShortDetail(); const post = canPostMarket(); const swap = canSwap();
  return (
    <Alert tone="crit">
      <b>{fmt(rows.length)} سطر أمازون ونون خرج والرصيد لا يسمح</b>، فما اتخصمش من المخزن. كل سطر هيفضل مفتوح هنا لحد ما تعدّل المقاسات وتأكّد خروجه بإيدك، حتى لو دخل توريد بالقطع الناقصة.
      <ul className="mt-2 grid gap-2">{rows.map((p) => {
        const short = stillShort(d, p);
        return <li key={p.id} className="rounded-xl border border-line bg-surface p-2 text-ink">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{MK_NAME[p.ch]} · أوردر <bdi dir="ltr" className="font-mono">{p.order}</bdi> · يوم {dmy(p.date)}{detail ? <> · <bdi dir="ltr" className="font-mono">{p.code}</bdi></> : null}</span>
            {post && <Button size="sm" variant="primary" disabled={short.length > 0} onClick={() => act(() => repo.confirmMarketWaiting({ id: p.id }), (x) => `اتسجل خروج الأوردر ${p.order} (${x.doc})`)}>
              {short.length ? 'الرصيد لسه لا يسمح' : 'تأكيد الخروج وخصمه'}</Button>}
          </div>
          {detail
            ? <ul className="mt-1 list-disc ps-5 text-xs">{sumPieces([p.pieces]).map((x) => { const r = qty(d.snap.balances, x.sku, 'READY'); return <li key={x.sku} className={r < x.qty ? 'text-crit' : 'text-good'}>{skuLabel(d.skuMap, x.sku)}: الجاهز {fmt(r)} والمطلوب {fmt(x.qty)}</li>; })}</ul>
            : short.length > 0 && <p className="mt-1 text-xs text-crit">الرصيد لا يسمح</p>}
        </li>;
      })}</ul>
      {swap && <div className="mt-2"><Button size="sm" onClick={() => nav('/operations?op=SWP')}>تبديل مقاس</Button></div>}
    </Alert>
  );
}
