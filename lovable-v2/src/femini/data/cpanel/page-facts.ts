// The main numbers of every page, from the functions the pages use: php-app/tests/plan.php builds the same list from the
// server's page tools (php-app/app/src/Plan/Pages.php) and compares. Only used by plan-parity.test.tsx.
import { cellInfo } from '@/femini/domain/stock';
import { qty } from '@/femini/domain/ledger';
import { addDays, cairoDay } from '@/femini/domain/dates';
import { shopFlow, shopMix, lostSettlement } from '@/femini/domain/shop';
import { deliveryStats, deliveryPieceRows } from '@/femini/domain/delivery';
import { mfgProgress, receiptsByDay } from '@/femini/domain/mfg';
import { channelCounts, expand, expectedReturns, marketDayFlow, unconfirmed, type MkPost, type Recipe } from '@/femini/domain/market';
import { dayReport, financialReport } from '@/femini/domain/reports';
import { lostOrders } from '@/femini/domain/lost';
import { warehouseDays } from '@/femini/domain/warehouseDay';
import { settleSummary } from '@/femini/domain/settle';
import { outstanding } from '@/femini/domain/holds';
import { dailyUse, supplyBalance, supplyStatus } from '@/femini/domain/supplies';
import { stagnantSkus } from '@/femini/domain/stagnant';
import { waitingItems } from '@/femini/domain/waiting';
import { comparePeriods, monthCompare } from '@/femini/insights-tools';
import { aging, clientMoney, credit, dlvQty, extraQty, facOf, facSettings, jobQty, leftQty, modelCost, mrp, statement } from '@/femini/domain/factory';
import type { Derived } from '@/femini/hooks/data';
import type { MarketData } from '@/femini/hooks/market';
import type { ShortRow } from '@/femini/hooks/market';

const r1 = (n: number) => Math.round(n * 10 + 1e-7) / 10;
const sum = (xs: number[]) => xs.reduce((a, n) => a + n, 0);
const sorted = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort((a, b) => (a[0] < b[0] ? -1 : 1)));

export function pageFacts(d: Derived, mk: MarketData | undefined, need: ShortRow[]): Record<string, unknown> {
  const s = d.snap; const T = d.today; const ago = (n: number) => addDays(T, -n); const lines = mk?.lines ?? [];
  const recipes = new Map<string, Recipe>((s.recipes ?? []).map((r) => [r.id, r])); const posts = new Map<string, MkPost>((s.mkposts ?? []).map((p) => [p.id, p]));
  const cells = s.skus.map((k) => [k.id, cellInfo(k, s.balances, d.openAll, d.rateAll, d.velocityOK, s.plan.cover)] as const);
  const flow = shopFlow(s, ago(29), T); const mix = shopMix(s, ago(29), T); const dv = deliveryStats(s.deliveries ?? []); const prog = mfgProgress(s.mfg, receiptsByDay(s.moves));
  const cc = channelCounts(lines, ago(13), T, recipes); const day = dayReport(s, T); const fin = financialReport(s); const lost = lostOrders(s.docs, [...d.archivedOrders.values(), ...s.orders], s.moves); const dec = lostSettlement(s, ago(29), T);
  const picking: Record<string, number> = {}; for (const o of d.open) for (const k of o.lines) picking[k] = (picking[k] ?? 0) + 1;
  // analytics: the last 14 days, all channels
  const pull: Record<string, number> = {}; const model: Record<string, number> = {}; const size: Record<string, number> = {}; const color: Record<string, number> = {};
  const add = (k: string, n: number) => { pull[k] = (pull[k] ?? 0) + n; const x = d.skuMap.get(k); if (!x) return; model[x.model] = (model[x.model] ?? 0) + n; size[x.size] = (size[x.size] ?? 0) + n; color[x.color] = (color[x.color] ?? 0) + n; };
  const mkp = expand(lines, recipes, (id) => d.skuMap.has(id)).pieces.filter((p) => p.state !== 'cancel'); const inn = (x: string) => x >= ago(13) && x <= T;
  for (const o of s.orders) if (o.status !== 'cancelled' && inn(d.pickupDate.get(o.pickupId) ?? '')) for (const k of o.lines) add(k, 1);
  for (const p of [...mkp, ...d.storePieces]) if (inn(p.date)) add(p.sku, p.qty);
  const last: Record<string, string> = {}; for (const p of [...mkp, ...d.storePieces]) if (!last[p.sku] || p.date > last[p.sku]) last[p.sku] = p.date;
  const cmp = comparePeriods(d, 14); const mon = monthCompare(d); const win = (w: { orders: number; shipped: number; cancelled: number; rate: number }) => [w.orders, w.shipped, w.cancelled, w.rate];
  const team: Record<string, { o: number; mk: number; p: number; days: Set<string> }> = {}; const who = (k: string) => (team[k] ??= { o: 0, mk: 0, p: 0, days: new Set() });
  for (const o of s.orders) { if (o.status !== 'shipped' || !o.shippedBy || !o.shippedAt) continue; const x = cairoDay(o.shippedAt); if (x < ago(29) || x > T) continue; const e = who(o.shippedBy); e.o++; e.p += o.lines.length; e.days.add(x); }
  for (const m of d.mkShippers(ago(29), T)) { const e = who(m.by); e.mk++; e.p += m.pieces; e.days.add(m.day); }
  const ord = new Map(s.orders.map((o) => [o.ref, { pieces: o.lines.length, value: Number(o.total) || 0 }] as const));
  const wait = waitingItems(s.drafts ?? [], s.mkposts ?? [], { approvesReturns: true, swaps: true, side: 'mgr', name: 'admin' });
  const f = facOf(s.fac); const live = f.jobs.filter((j) => !j.arch); const jobs = live.filter((j) => !j.cx); const st = facSettings(f);
  return {
    stock: sorted(Object.fromEntries(cells.map(([k, c]) => [k, [c.ready, c.demand, r1(c.velocity), c.cover === null ? null : Math.floor(c.cover), c.level || (c.surplus ? 'surplus' : 'ok')]]))),
    late: d.late.map((o) => o.ref), stuck: d.late.filter((o) => d.blocked.has(o.ref)).length, picking: sorted(picking),
    shop: { out: [flow.out.n, flow.out.pieces, flow.out.value], back: [flow.back.n, flow.back.pieces, flow.back.value], at: [flow.atShop.pieces, flow.atShop.value], items: sorted(Object.fromEntries([...mix.bySku].map(([k, x]) => [k, [x.out, x.back]]))) },
    deliveries: { all: [dv.n, dv.sent, dv.waitingN, dv.waiting, dv.got, dv.missing, dv.extra, dv.diffN], items: sorted(Object.fromEntries(deliveryPieceRows(s.deliveries ?? []).map((x) => [x.sku, [x.v.sent, x.v.got, x.v.diff]]))) },
    production: { orders: sorted(Object.fromEntries(Object.entries(prog.sum).map(([k, x]) => [k, [x.asked, x.got, x.left]]))), owed: sorted(prog.owed) },
    market: { counts: Object.fromEntries((['AMAZON', 'NOON'] as const).map((c) => [c, [cc[c].orders, cc[c].pieces, cc[c].unknown, cc[c].priced ? cc[c].sales : null]])), today: marketDayFlow(lines, recipes, T), codes: unconfirmed(lines, recipes).length, returns: expectedReturns(lines, mk?.refunds ?? [], posts).length,
      demand: sorted(Object.fromEntries(need.map((r) => [r.sku, [r.amazon, r.noon, r.shop, r.store, r1(r.rate), r.ready, r.pending, r.cover === null ? null : Math.floor(r.cover), r.need]]))) },
    home: { moves: [day.summary.shipped, day.summary.returned, day.summary.received, day.summary.mkShipped, day.summary.mkReturned], end: [day.summary.ready, day.summary.damaged], neg: cells.filter(([, c]) => c.ready < 0).map(([k]) => k),
      low: s.skus.filter((k, i) => cells[i][1].level === 'warn' && (d.velocityOK || (d.pullAll[k.model] ?? 0) > 0 || cells[i][1].demand > 0)).map((k) => k.id), todo: wait.todo.length, mine: wait.mine.length },
    insights: { pieces: sum(Object.values(pull)), items: sorted(pull), model: sorted(model), size: sorted(size), color: sorted(color), now: win(cmp.cur), before: win(cmp.prev), month: [mon.cur, mon.prev, mon.prevMonth].map(win),
      idle: stagnantSkus(s.skus, s.balances, s.orders, d.pickupDate, T, 14, last).map((x) => x.sku).sort(), low3: cells.filter(([, c]) => c.ready > 0 && c.velocity > 0 && c.ready / c.velocity < 3).map(([k]) => k).sort(), out: cells.filter(([, c]) => c.ready <= 0 && c.demand > 0).map(([k]) => k).sort() },
    value: Object.fromEntries((['ready', 'dirty', 'factory', 'scrap', 'lost'] as const).map((k) => [k.toUpperCase(), [fin[k].units, fin[k].known, fin[k].missing]])),
    lost: { orders: lost.map((x) => `${x.doc} ${x.ref} ${x.items.filter((i) => i.missing).length}`).sort(), decided: [dec.comp.pieces, dec.comp.value, dec.off.pieces, dec.off.value] },
    team: sorted(Object.fromEntries(Object.entries(team).map(([k, x]) => [k, [x.o, x.mk, x.p, x.days.size]]))),
    collections: Object.fromEntries(warehouseDays(s, ago(89), T).map((x) => [x.day, [x.orders, x.pieces, x.collected, x.returned, x.pending, x.collectedPieces, x.returnedPieces, x.pendingPieces, x.pendingValue, x.due, x.closedOn]])),
    settlements: Object.fromEntries((s.settles ?? []).map((x) => { const z = settleSummary(x, (r) => ord.get(r)); return [x.id, [x.totals.due, z.all.money, ...(['collect', 'return', 'partial'] as const).flatMap((k) => [z[k].n, z[k].pieces, z[k].money, z[k].value])]]; })),
    holds: Object.fromEntries((s.holds ?? []).map((h) => [h.no, sorted(outstanding(h))])),
    supplies: Object.fromEntries(s.supplies.map((x) => { const b = supplyBalance(s.supplyLog, x.id), u = dailyUse(s.supplyLog, x.id, T); return [x.id, [b, r1(u), supplyStatus(x, b, u)]]; })),
    factory: {
      sales: [jobs.length, sum(jobs.map(jobQty)), sum(jobs.map((j) => jobQty(j) * j.price)), sum(jobs.map(dlvQty)), sum(jobs.map((j) => dlvQty(j) * j.price)), sum(jobs.map(extraQty))], left: Object.fromEntries(live.map((j) => [j.id, j.cx ? 0 : leftQty(j)])), money: clientMoney(f, T),
      clients: Object.fromEntries(f.clients.filter((c) => !c.arch).map((c) => { const x = statement(f, c.id); return [c.id, [x.dr, x.cr, x.bal, x.openValue, x.open.length, aging(f, c.id, T).buckets, credit(f, c.id).over, x.rows.map((r) => r.bal)]]; })),
      materials: mrp(f).map((r) => [r.mat.name, r.bal, r.req, r.short, r.low]), stockValue: Math.round(sum(mrp(f).map((r) => Math.max(0, r.bal) * r.mat.cost)) * 100) / 100,
      models: f.models.filter((m) => !m.arch).map((m) => { const c = modelCost(m, f.mats, st); return [m.name, c.mat, c.lab, c.margin].map((x) => (typeof x === 'number' ? Math.round(x * 100 + 1e-7) / 100 : x)); }),
    },
  };
}
