<?php
declare(strict_types=1);

/**
 * The planner on the server (app/src/Plan) against the page's own answers, from the same raw rows. No database.
 *   php tests/plan.php            the kept fixture (its answers are written by the app: lovable-v2 plan-parity.test.tsx)
 *   php tests/plan.php <file>     the same for another file (PARITY_OUT of that test)
 */

spl_autoload_register(static function (string $class): void {
    require dirname(__DIR__) . '/app/src/' . str_replace('\\', '/', substr($class, strlen('Femini\\'))) . '.php';
});

use Femini\Plan\Js;
use Femini\Plan\Pages;
use Femini\Plan\Planner;
use Femini\Plan\Sheet;
use Femini\Plan\State;

$pass = $fail = 0;
function ok(string $name, bool $cond, mixed $detail = null): void
{
    global $pass, $fail;
    $cond ? $pass++ : $fail++;
    echo ($cond ? 'PASS ' : 'FAIL ') . $name . ($cond ? '' : '  -> ' . json_encode($detail, JSON_UNESCAPED_UNICODE)) . "\n";
}

/** @return array<int,string> what differs (fractions may differ in their last digits) */
function near(mixed $a, mixed $b, string $at = ''): array
{
    if ((is_int($a) || is_float($a)) && (is_int($b) || is_float($b))) {
        return abs($a - $b) <= 1e-9 * max(1, abs($a)) ? [] : ["$at: $a ≠ $b"];
    }
    if (is_array($a) && is_array($b)) {
        $out = [];
        foreach (array_keys($a + $b) as $k) {
            $out = array_merge($out, near($a[$k] ?? null, $b[$k] ?? null, "$at/$k"));
        }
        return $out;
    }
    return $a === $b ? [] : ["$at: " . json_encode($a, JSON_UNESCAPED_UNICODE) . ' ≠ ' . json_encode($b, JSON_UNESCAPED_UNICODE)];
}

$raw = (string)file_get_contents($argv[1] ?? __DIR__ . '/fixtures/planner.json');
$fx = json_decode($raw, true);
$state = new State((array)json_decode($raw)->state, $fx['today'], $fx['sheets']);   // rows as objects, as Snapshot gives them
foreach ($fx['cases'] as $i => $c) {
    $p = new Planner($state, $c['settings']);
    $b = $p->base;
    $plan = $p->plan();
    $got = [
        'base' => ['items' => array_map(static fn($x) => ['out' => array_sum($x['out'])] + array_diff_key($x, ['model' => 1]), array_values($b['items']))] + array_intersect_key($b, array_flip(['end', 'stale', 'historyDays', 'curve', 'test', 'channels'])),
        'orders' => $p->orders, 'market' => $p->market, 'levels' => $p->levels, 'plan' => $plan, 'compare' => $p->compare($plan['rows']),
        'shifts' => ['model' => $p->shifts('model'), 'size' => $p->shifts('size'), 'color' => $p->shifts('color')], 'projection' => [],
    ];
    foreach ($b['items'] as $sku => $x) {
        if ($x['rate'] > 0 && count($got['projection']) < 12) {
            $got['projection'][$sku] = $p->projection((string)$sku);
        }
    }
    $what = json_encode($c['settings']);
    foreach ($c['expect'] as $part => $want) {
        $d = near($want, $got[$part]);
        ok("case $i, $part is the page's $what", $d === [], array_slice($d, 0, 5));
    }
}

// ---- the other pages: the same list of numbers as lovable-v2/src/femini/data/cpanel/page-facts.ts, taken from the page tools
$raw = json_decode($raw);
$pg = isset($fx['pages']) ? $raw->pages : json_decode((string)file_get_contents(__DIR__ . '/fixtures/pages.json'));
$rows = (array)$raw->state;
foreach ((array)$pg->extra as $k => $v) {
    $rows[$k] = is_array($v) && is_array($rows[$k] ?? null) ? array_merge($rows[$k], $v) : $v;
}
$state = new State($rows, $fx['today'], $fx['sheets']);
$all = ['money' => true, 'admin' => true, 'manager' => true, 'retok' => true, 'swap' => true, 'negdetail' => true, 'name' => 'admin'];
$pages = new Pages($state, $all);
/** the whole of a list, part after part, as an assistant reads it */
$list = static function (string $tool, array $a, string $key) use ($pages): array {
    for ($out = [], $n = 1; count($out) < $n;) {
        $l = $pages->$tool($a + ['limit' => 200, 'offset' => count($out)])[$key];
        $n = $l['total'];
        $out = array_merge($out, $l['items']);
        if (!$l['shown']) {
            break;
        }
    }
    return $out;
};
$by = static function (array $rows, string $k, array $f): array {
    $o = [];
    foreach ($rows as $r) {
        $o[(string)$r[$k]] = count($f) === 1 ? $r[$f[0]] : array_map(static fn($x) => $r[$x], $f);
    }
    ksort($o, SORT_STRING);
    return $o;
};
$ids = static function (array $rows): array { $x = array_column($rows, 'sku'); sort($x, SORT_STRING); return $x; };
$ago = static fn(int $n) => Js::addDays($fx['today'], -$n);
$late = $pages->late([]);
$shop = $pages->shop([]);
$dv = $pages->deliveries([]);
$mk = $pages->market([]);
$home = $pages->home(['limit' => 500]);
$in = $pages->insights([]);
$val = $pages->value([]);
$los = $pages->lost([]);
$fs = $pages->factory([]);
$fc = $pages->factory(['section' => 'clients']);
$fm = $pages->factory(['section' => 'materials']);
$w = static fn(array $x) => [$x['orders'], $x['shipped'], $x['cancelled'], $x['shipRatePercent']];
$got = [
    'stock' => $by($list('stock', [], 'items'), 'sku', ['READY', 'reservedForOrders', 'pullPerDay', 'lastsDays', 'level']),
    'late' => array_column($list('late', [], 'orders'), 'code'), 'stuck' => $late['stuckForStock'], 'picking' => $by($list('orders', ['section' => 'picking'], 'picking'), 'sku', ['needed']),
    'shop' => ['out' => [$shop['wentOut']['documents'], $shop['wentOut']['pieces'], $shop['wentOut']['value']], 'back' => [$shop['cameBack']['documents'], $shop['cameBack']['pieces'], $shop['cameBack']['value']], 'at' => [$shop['atShopNow']['pieces'], $shop['atShopNow']['value']], 'items' => $by($list('shop', [], 'items'), 'sku', ['out', 'back'])],
    'deliveries' => ['all' => array_values($dv['summary']), 'items' => $by($list('deliveries', [], 'items'), 'sku', ['sent', 'received', 'difference'])],
    'production' => ['orders' => $by($list('production', [], 'orders'), 'id', ['asked', 'received', 'left']), 'owed' => $by($list('production', [], 'atFactoryByItem'), 'sku', ['left'])],
    'market' => ['counts' => array_map(static fn($x) => [$x['orders'], $x['pieces'], $x['linesWithUnknownCode'], $x['sales']], $mk['channels'] ?? ['AMAZON' => $z = ['orders' => 0, 'pieces' => 0, 'linesWithUnknownCode' => 0, 'sales' => null], 'NOON' => $z]), 'today' => $mk['today'] ?? null, 'codes' => $mk['codesWaitingForPieces'] ?? 0, 'returns' => $mk['comingBack'] ?? 0,
        'demand' => isset($mk['channels']) ? $by($list('market', ['section' => 'demand'], 'items'), 'sku', ['amazon', 'noon', 'vendoor', 'store', 'perDay', 'ready', 'reserved', 'lastsDays', 'needed']) : []],
    'home' => ['moves' => array_values($home['stockMoves']), 'end' => array_values($home['stockAtEndOfDay']), 'neg' => array_column($home['belowZero'], 'sku'), 'low' => array_column($home['runningLow'], 'sku'), 'todo' => count($home['approvals']['waitingForThisAccount']), 'mine' => count($home['approvals']['sentByThisAccount'])],
    'insights' => ['pieces' => $in['pieces'], 'items' => $by($list('insights', [], 'items'), 'sku', ['pieces']), 'model' => $by($in['models'], 'name', ['pieces']), 'size' => $by($in['sizes'], 'name', ['pieces']), 'color' => $by($in['colors'], 'name', ['pieces']), 'now' => $w($in['vendoorThisPeriod']), 'before' => $w($in['vendoorPeriodBefore']),
        'month' => [$w($in['thisMonth']), $w($in['sameDaysLastMonth']), $w($in['lastMonthWhole'])], 'idle' => $ids($list('insights', [], 'notAskedFor14Days')), 'low3' => $ids($list('insights', [], 'lastsUnder3Days')), 'out' => $ids($list('insights', [], 'outOfStockWithOrdersWaiting'))],
    'value' => array_map(static fn($x) => [$x['pieces'], $x['value'], $x['modelsWithoutPrice']], $val['byState']),
    'lost' => ['orders' => (static function (array $r): array { $x = array_map(static fn($o) => "{$o['document']} {$o['order']} " . array_sum(array_column($o['missing'], 'pieces')), $r); sort($x, SORT_STRING); return $x; })($list('lost', [], 'orders')), 'decided' => [$los['decidedInPeriod']['compensated']['pieces'], $los['decidedInPeriod']['compensated']['value'], $los['decidedInPeriod']['writtenOff']['pieces'], $los['decidedInPeriod']['writtenOff']['value']]],
    'team' => $by($pages->shippingTeam([])['team'], 'name', ['vendoor', 'amazonNoon', 'pieces', 'workDays']),
    'collections' => $by(array_map(static fn($x) => ['closedOn' => (string)$x['closedOn']] + $x, $list('collections', ['from' => $ago(89)], 'days')), 'day', ['orders', 'pieces', 'collected', 'returned', 'pending', 'collectedPieces', 'returnedPieces', 'pendingPieces', 'pendingValue', 'supplyMoney', 'closedOn']),
    'settlements' => $by(array_map(static fn($x) => ['id' => $x['id'], 'v' => [$x['supplyMoney'], $x['rowsAddUpTo'] ?? $x['supplyMoney'], ...array_merge(...array_map(static fn($k) => array_values($x[$k]), ['collect', 'return', 'partial']))]], $list('collections', ['section' => 'settlements'], 'settlements')), 'id', ['v']),
    'holds' => $by(array_map(static fn($h) => ['no' => $h['number'], 'v' => array_column($h['stillOut'], 'pieces', 'sku')], $list('holds', [], 'holds')), 'no', ['v']),
    'supplies' => $by($list('supplies', [], 'supplies'), 'id', ['balance', 'usePerDay', 'status']),
    'factory' => ['sales' => array_values($fs['totals']), 'left' => $by($list('factory', [], 'orders'), 'id', ['left']), 'money' => ['paid' => $fs['money']['collected'], 'pays' => $fs['money']['payments'], 'disc' => $fs['money']['discounts'], 'open' => $fs['money']['openingBalances'], 'left' => $fs['money']['left'], 'ahead' => $fs['money']['paidAhead'], 'overdue' => $fs['money']['overdue']],
        'clients' => $by(array_map(static fn($c) => $c + ['buckets' => array_values($c['byLateness']['buckets']), 'balances' => array_column($pages->factory(['section' => 'clients', 'client' => $c['id']])['clients'][0]['statement'], 'balance')], $fc['clients']), 'id', ['owed', 'paid', 'balance', 'openOrdersValue', 'openOrders', 'buckets', 'overLimit', 'balances']),
        'materials' => array_map(static fn($m) => [$m['name'], $m['balance'], $m['neededForOrders'], $m['short'], $m['belowMinimum']], $fm['materials']['items']), 'stockValue' => $fm['stockValue'],
        'models' => array_map(static fn($m) => [preg_replace('/^.* · /u', '', $m['model']), $m['materialCost'], $m['laborCost'], $m['margin']], $pages->factory(['section' => 'models'])['models']['items'])],
];
foreach (json_decode(json_encode($pg->expect), true) as $part => $want) {
    $d = near($want, $got[$part]);
    ok("the $part tool gives the page's numbers", $d === [], array_slice($d, 0, 6));
}
// ---- what must never come out: phones, and what was written on a settlement sheet; money without «money»
$say = static function (Pages $p): string {
    $o = '';
    foreach ([['planner', ['section' => 'all']], ['stock', []], ['stock', ['section' => 'models']], ['supplies', []], ['late', []], ['orders', ['section' => 'list']], ['documents', []], ['holds', []], ['shop', []], ['deliveries', []], ['production', []], ['market', []], ['home', []], ['insights', []], ['lost', []], ['archive', []], ['collections', ['section' => 'settlements']], ['collections', ['section' => 'settlement', 'id' => 'STL-0001']],
        ['collections', ['section' => 'day', 'day' => null]], ['factory', []], ['factory', ['section' => 'clients', 'client' => 'c1']], ['factory', ['section' => 'materials']], ['factory', ['section' => 'models']], ['settingsPage', []]] as [$f, $a]) {
        try {
            $o .= $f . json_encode($p->$f($a), JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        } catch (\Femini\Http\HttpError) {
        }
    }
    return $o;
};
ok('no phone, and no note of a settlement sheet, in any answer', !preg_match('/01099999999|سر-/u', $x = $say($pages)) && strlen($x) > 20000);
$poor = $say(new Pages($state, ['money' => false, 'admin' => false, 'manager' => false, 'retok' => false, 'swap' => false, 'negdetail' => false, 'name' => 'x']));
$poor = (string)preg_replace('/factory\{.*$/su', '', $poor);
ok('no price or value without «money»', !preg_match('/"(supplyPrice|value|readyValue|atSupplyPrice|sales|total)":(?!\{|\d+,"shown")/', $poor, $hit), $hit ?? null);

$mv = static fn(int $id, string $sku, int $q, string $from, string $to, string $type, string $doc) => (object)['id' => $id, 't' => '2026-12-15T10:00:00Z', 'date' => '2026-12-15', 'sku' => $sku, 'q' => $q, 'from' => $from, 'to' => $to, 'type' => $type, 'doc' => $doc, 'by' => 'x', 'note' => ''];
$dc = static fn(string $id, string $type) => (object)['id' => $id, 'no' => $id, 'type' => $type, 'status' => 'done', 'date' => '2026-12-15', 'by' => 'x', 'hdr' => (object)['pieces' => 34], 'lines' => []];
$swapDay = new Pages(new State(['orders' => [], 'pickups' => [], 'docs' => [$dc('SWP-0001', 'SWP'), $dc('CNT-0001', 'CNT')], 'moves' => [
    $mv(1, 'BR1-BLK-M', 17, 'READY', 'EXT_ADJ', 'SWP', 'SWP-0001'), $mv(2, 'BR1-BLK-L', 17, 'EXT_ADJ', 'READY', 'SWP', 'SWP-0001'),
    $mv(3, 'BR1-BLK-M', 3, 'EXT_ADJ', 'READY', 'CNT', 'CNT-0001'), $mv(4, 'BR1-BLK-L', 2, 'READY', 'EXT_ADJ', 'CNT', 'CNT-0001')]], '2026-12-23'), ['money' => false, 'admin' => false, 'manager' => false, 'retok' => false, 'swap' => false, 'negdetail' => false, 'name' => 'x']);
$pcsOf = json_decode((string)json_encode($swapDay->documents(['from' => '2026-12-15', 'to' => '2026-12-15'])), true);
$pcsOf = array_column($pcsOf['documents']['items'], 'pieces', 'number');
ksort($pcsOf);
ok('a size swap counts each piece once, a count both ways', $pcsOf === ['CNT-0001' => 5, 'SWP-0001' => 17], $pcsOf);

ok('halves round up, also below zero', [Js::round(2.5), Js::round(-2.5), Js::round(-0.4)] === [3, -2, 0]);
ok('item codes sort as in the browser', Js::cmp('BR2-BLK-L', 'BR12-BLK-L', true) < 0 && Js::cmp('BR2-BLK-L', 'BR12-BLK-L') > 0 && Js::cmp('BR2-BLK-2XL', 'BR2-BLK-L') < 0);
ok('a day is the Cairo day, summer time included', [Js::cairoDay(strtotime('2026-10-28T21:30:00Z') * 1000), Js::cairoDay(strtotime('2026-11-05T21:30:00Z') * 1000)] === ['2026-10-29', '2026-11-05']);
ok('a sheet that lost a column is refused, as on the page', (static function () { try { Sheet::lines(['amazon' => [['sku'], ['A']]]); return false; } catch (\RuntimeException) { return true; } })());
$none = new Planner(new State(['moves' => [], 'orders' => [], 'pickups' => [], 'docs' => []], '2026-12-23'));
foreach ([[['mfg', 'fdsend'], true], [['mrp'], true], [['mfg', 'mrp'], true], [['*'], false], [['scan', 'mfg'], false], [[], false]] as [$perms, $only]) {
    ok('factory account only: ' . (implode('+', $perms) ?: 'no permissions') . ' => ' . ($only ? 'yes' : 'no'), \Femini\Ops\AiPages::factoryOnly(['perms' => $perms]) === $only);
}
ok('nothing recorded yet: an empty plan, no error', $none->base === null && $none->plan()['total'] === 0 && $none->shifts('model') === []);
// a renamed model (cat.ren): shown by its present code, its items and price found by the first one, a code that is only a number included
$ren = new State(['moves' => [], 'orders' => [], 'pickups' => [], 'docs' => [], 'costs' => ['BR1' => ['cost' => 70]], 'cat' => ['ren' => ['BR1' => '7', 'BR2' => 'New-B'], 'names' => ['BR1' => 'برا']]], '2026-12-23');
$br1 = array_filter($ren->skus, static fn($k) => str_starts_with($k['id'], 'BR1-'));
ok('a renamed model has its present code on every item', $br1 && array_unique(array_column($br1, 'model')) === ['7'] && isset($ren->models['New-B']) && !isset($ren->models['BR2']), array_keys($ren->models));
ok('and keeps its name and price', ($ren->models['7'] ?? '') === 'برا' && $ren->cost('7') === 70.0 && $ren->shown('BR1') === '7' && $ren->shown('BR3') === 'BR3');
echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
