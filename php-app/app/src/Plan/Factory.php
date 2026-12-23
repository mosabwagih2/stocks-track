<?php
declare(strict_types=1);

namespace Femini\Plan;

use Femini\Http\HttpError;

/**
 * The factory's four open pages (sales, materials, models, clients) as plain data for an AI assistant. Only for accounts
 * with «صفحة التصنيع» (mrp): the state has none of these rows for anyone else. Same rules as domain/factory.ts of the app.
 * Phones of clients and suppliers are never given.
 */
final class Factory
{
    private const STAGES = ['new' => 'جديد', 'pattern' => 'الباترون', 'marker' => 'الماركر', 'cut' => 'القص', 'sew' => 'صالة الإنتاج', 'finish' => 'التشطيب والتغليف', 'ready' => 'جاهز للتسليم', 'done' => 'اتسلّم'];
    private const KINDS = ['fabric' => 'قماش', 'acc' => 'إكسسوار', 'pack' => 'تغليف'];
    private const MOVES = ['rcv' => 'استلام', 'iss' => 'صرف لأمر', 'ret' => 'مرتجع من أمر', 'adj' => 'جرد / تسوية'];
    private const PAYS = ['pay' => 'دفعة', 'open' => 'رصيد افتتاحي', 'disc' => 'خصم'];
    private const BUCKETS = ['notDue', 'days1to30', 'days31to60', 'days61to90', 'over90'];

    /** @var array<string,array> */
    private array $clients;
    /** @var array<string,array> */
    private array $models;
    /** @var array<string,array> */
    private array $mats;
    /** @var array<int,array> */
    private array $jobs;
    /** @var array<int,array> */
    private array $pays;
    /** @var array<int,array> */
    private array $moves;

    /** @param array<string,mixed> $raw the state's rows */
    public function __construct(array $raw, private readonly string $today)
    {
        $this->clients = array_column($raw['fcl'] ?? [], null, 'id');
        $this->models = array_column($raw['fmd'] ?? [], null, 'id');
        $this->mats = array_column($raw['fmt'] ?? [], null, 'id');
        $this->jobs = $raw['fjb'] ?? [];
        $this->pays = $raw['fpy'] ?? [];
        $this->moves = $raw['fmv'] ?? [];
        $this->minute = Js::num($raw['fst']['minCost'] ?? 1.5);
    }

    private readonly float $minute;

    private static function r2(float|int $n): float
    {
        return floor($n * 100 + 0.5) / 100;
    }

    private static function qty(array $j): int|float
    {
        return array_sum($j['grid'] ?? []);
    }

    private static function sent(array $j): int|float
    {
        return array_sum(array_column($j['dlv'] ?? [], 'q'));
    }

    private static function open(array $j): bool
    {
        return empty($j['arch']) && empty($j['cx']) && $j['st'] !== 'done';
    }

    /** @return array{left:array<string,int|float>,extra:int|float} per colour|size: extra pieces of one do not make up for another */
    private static function rest(array $j): array
    {
        $d = $left = [];
        foreach ($j['dlv'] ?? [] as $x) {
            foreach ($x['grid'] ?? [] as $k => $q) {
                $d[$k] = ($d[$k] ?? 0) + $q;
            }
        }
        foreach ($j['grid'] ?? [] as $k => $q) {
            if ($q > ($d[$k] ?? 0)) {
                $left[$k] = $q - ($d[$k] ?? 0);
            }
        }
        $extra = 0;
        foreach ($d as $k => $q) {
            $extra += max(0, $q - ($j['grid'][$k] ?? 0));
        }
        return ['left' => $left, 'extra' => $extra];
    }

    private function client(string $id): string
    {
        return (string)($this->clients[$id]['name'] ?? '');
    }

    private function model(string $id): string
    {
        $m = $this->models[$id] ?? null;
        return $m ? (($m['code'] ?? '') !== '' ? $m['code'] . ' · ' : '') . $m['name'] : '';
    }

    private static function no(array $j): string
    {
        return 'ش-' . str_pad((string)$j['no'], 4, '0', STR_PAD_LEFT);
    }

    /** the client's account: deliveries at the order's price, less payments and discounts */
    private function statement(string $cl): array
    {
        $rows = [];
        $openValue = 0;
        foreach ($this->jobs as $j) {
            if ($j['cl'] !== $cl) {
                continue;
            }
            foreach (empty($j['arch']) ? $j['dlv'] ?? [] : [] as $d) {
                $rows[] = ['day' => $d['date'], 't' => $d['t'], 'what' => 'تسليم ' . self::no($j) . ' · ' . $this->model($j['md']) . " · {$d['q']} قطعة", 'owed' => self::r2($d['q'] * $j['price']), 'paid' => 0];
            }
            $openValue += self::open($j) ? array_sum(self::rest($j)['left']) * $j['price'] : 0;
        }
        foreach ($this->pays as $p) {
            if ($p['cl'] === $cl && empty($p['arch'])) {
                $rows[] = ['day' => $p['date'], 't' => $p['t'], 'what' => (self::PAYS[$p['k']] ?? $p['k']) . (($p['note'] ?? '') !== '' ? ' · ' . $p['note'] : ''), 'owed' => $p['k'] === 'open' ? $p['amt'] : 0, 'paid' => $p['k'] === 'open' ? 0 : $p['amt']];
            }
        }
        usort($rows, static fn($a, $b) => strcmp($a['day'], $b['day']) ?: strcmp((string)$a['t'], (string)$b['t']));
        $bal = 0;
        foreach ($rows as &$r) {
            $r['balance'] = $bal = self::r2($bal + $r['owed'] - $r['paid']);
            unset($r['t']);
        }
        unset($r);
        return ['rows' => $rows, 'owed' => self::r2(array_sum(array_column($rows, 'owed'))), 'paid' => self::r2(array_sum(array_column($rows, 'paid'))), 'balance' => $bal, 'openOrdersValue' => self::r2($openValue)];
    }

    /** what a client owes by how late it is: the payments cover the oldest first */
    private function aging(string $cl, array $st): array
    {
        $terms = max(0, (int)($this->clients[$cl]['terms'] ?? 0));
        $paid = 0;
        foreach ($this->pays as $p) {
            $paid += $p['cl'] === $cl && empty($p['arch']) && $p['k'] !== 'open' ? $p['amt'] : 0;
        }
        $b = [0, 0, 0, 0, 0];
        foreach ($st['rows'] as $r) {
            if ($r['owed'] <= 0) {
                continue;
            }
            $x = min($r['owed'], $paid);
            $paid = self::r2($paid - $x);
            $left = self::r2($r['owed'] - $x);
            $late = Js::dayDiff(Js::addDays($r['day'], $terms), $this->today);
            $b[$late <= 0 ? 0 : ($late <= 30 ? 1 : ($late <= 60 ? 2 : ($late <= 90 ? 3 : 4)))] += max(0, $left);
        }
        $b = array_map([self::class, 'r2'], $b);
        return ['buckets' => array_combine(self::BUCKETS, $b), 'overdue' => self::r2(array_sum(array_slice($b, 1)))];
    }

    public function sales(string $client = ''): array
    {
        $ids = [];
        foreach ($this->clients as $id => $c) {
            if ($client === '' || (string)$id === $client || mb_stripos((string)$c['name'], $client) !== false) {
                $ids[(string)$id] = true;
            }
        }
        if ($client !== '' && !$ids) {
            throw new HttpError(404, 'not_found', 'مفيش عميل بالاسم ده.');
        }
        $jobs = array_values(array_filter($this->jobs, static fn($j) => empty($j['arch']) && ($client === '' || isset($ids[$j['cl']]))));
        usort($jobs, static fn($a, $b) => strcmp($b['date'], $a['date']) ?: $b['no'] <=> $a['no']);
        $t = ['orders' => 0, 'orderedPieces' => 0, 'orderedValue' => 0, 'deliveredPieces' => 0, 'deliveredValue' => 0, 'extraPieces' => 0];
        $orders = $dlv = $samples = [];
        foreach ($jobs as $j) {
            $q = self::qty($j);
            $s = self::sent($j);
            $rest = self::rest($j);
            if (empty($j['cx'])) {
                $t['orders']++;
                $t['orderedPieces'] += $q;
                $t['orderedValue'] += $q * $j['price'];
                $t['deliveredPieces'] += $s;
                $t['deliveredValue'] += $s * $j['price'];
                $t['extraPieces'] += $rest['extra'];
            }
            $orders[] = ['id' => $j['id'], 'number' => self::no($j), 'client' => $this->client($j['cl']), 'model' => $this->model($j['md']), 'kind' => $j['kind'], 'day' => $j['date'], 'due' => $j['due'] ?: null, 'stage' => self::STAGES[$j['st']] ?? $j['st'], 'price' => $j['price'], 'pieces' => $q, 'value' => $q * $j['price'],
                'delivered' => $s, 'extra' => $rest['extra'], 'left' => empty($j['cx']) ? array_sum($rest['left']) : 0, 'leftByColorSize' => (object)(empty($j['cx']) ? $rest['left'] : []), 'cut' => $j['cut'] ?? 0, 'sewn' => $j['sewn'] ?? 0, 'finished' => $j['fin'] ?? 0, 'note' => (string)($j['note'] ?? ''), 'cancelled' => empty($j['cx']) ? null : ['day' => $j['cx']['date'], 'reason' => $j['cx']['reason']]];
            foreach ($j['dlv'] ?? [] as $x) {
                $dlv[] = ['day' => $x['date'], 'client' => $this->client($j['cl']), 'order' => self::no($j), 'model' => $this->model($j['md']), 'pieces' => $x['q'], 'value' => $x['q'] * $j['price'], 'byColorSize' => (object)$x['grid'], 'by' => (string)($x['by'] ?? ''), 'note' => (string)($x['note'] ?? '')];
            }
            if ($j['kind'] === 'sample' && empty($j['cx'])) {
                $made = (bool)array_filter($this->jobs, static fn($x) => ($x['from'] ?? '') === $j['id']);
                if ((empty($j['appr']) && !empty($j['dlv'])) || (!empty($j['appr']['ok']) && !$made)) {
                    $samples[] = ['number' => self::no($j), 'client' => $this->client($j['cl']), 'model' => $this->model($j['md']), 'state' => empty($j['appr']) ? 'مستنية رد العميل' : 'العميل وافق ولسه ما بقتش أوردر', 'clientNote' => (string)($j['appr']['note'] ?? '')];
                }
            }
        }
        usort($dlv, static fn($a, $b) => strcmp($b['day'], $a['day']));
        $c = ['collected' => 0, 'payments' => 0, 'discounts' => 0, 'openingBalances' => 0, 'left' => 0, 'paidAhead' => 0, 'overdue' => 0];
        foreach ($this->pays as $p) {
            if (empty($p['arch']) && isset($ids[$p['cl']])) {
                $c[['pay' => 'collected', 'disc' => 'discounts', 'open' => 'openingBalances'][$p['k']]] += $p['amt'];
                $c['payments'] += $p['k'] === 'pay' ? 1 : 0;
            }
        }
        foreach (array_keys($ids) as $id) {
            $st = $this->statement((string)$id);
            $c[$st['balance'] > 0 ? 'left' : 'paidAhead'] += abs($st['balance']);
            $c['overdue'] += $this->aging((string)$id, $st)['overdue'];
        }
        return ['totals' => $t, 'money' => $c, 'orders' => $orders, 'deliveries' => $dlv, 'samples' => $samples];
    }

    public function clients(string $id = ''): array
    {
        $out = [];
        foreach ($this->clients as $k => $c) {
            if (!empty($c['arch']) || ($id !== '' && (string)$k !== $id)) {
                continue;
            }
            $st = $this->statement((string)$k);
            $limit = max(0, (float)($c['limit'] ?? 0));
            $used = self::r2(max(0, $st['balance']) + $st['openOrdersValue']);
            $out[] = ['id' => (string)$k, 'name' => $c['name'], 'note' => (string)($c['note'] ?? ''), 'isTheWarehouse' => !empty($c['own']), 'openOrders' => count(array_filter($this->jobs, static fn($j) => $j['cl'] === (string)$k && self::open($j))), 'owed' => $st['owed'], 'paid' => $st['paid'], 'balance' => $st['balance'], 'openOrdersValue' => $st['openOrdersValue'],
                'paymentDays' => (int)($c['terms'] ?? 0), 'byLateness' => $this->aging((string)$k, $st), 'creditLimit' => $limit ?: null, 'overLimit' => $limit > 0 && $used > $limit] + ($id !== '' ? ['statement' => $st['rows']] : []);
        }
        if ($id !== '' && !$out) {
            throw new HttpError(404, 'not_found', 'مفيش عميل بالرقم ده.');
        }
        return ['clients' => $out, 'owedByClients' => array_sum(array_map(static fn($c) => max(0, $c['balance']), $out)), 'openOrdersValue' => array_sum(array_column($out, 'openOrdersValue'))];
    }

    public function materials(): array
    {
        $bal = $given = $need = [];
        $month = 0;
        foreach ($this->moves as $v) {
            $bal[$v['mt']] = ($bal[$v['mt']] ?? 0) + $v['q'];
            if ($v['k'] === 'iss' || $v['k'] === 'ret') {
                $given[$v['jb']][$v['mt']] = ($given[$v['jb']][$v['mt']] ?? 0) - $v['q'];
            }
            $month += substr($v['date'], 0, 7) === substr($this->today, 0, 7) ? 1 : 0;
        }
        foreach ($this->jobs as $j) {
            if (!self::open($j) || $j['st'] === 'ready') {
                continue;
            }
            foreach ($this->models[$j['md']]['bom'] ?? [] as $b) {
                $left = self::r2(max(0, self::r2(self::qty($j) * $b['q'] * (1 + $b['w'] / 100)) - self::r2($given[$j['id']][$b['mt']] ?? 0)));
                $need[$b['mt']] = self::r2(($need[$b['mt']] ?? 0) + $left);
            }
        }
        $rows = [];
        foreach ($this->mats as $id => $t) {
            if (!empty($t['arch'])) {
                continue;
            }
            $b = self::r2($bal[$id] ?? 0);
            $n = $need[$id] ?? 0;
            $rows[] = ['name' => $t['name'], 'kind' => self::KINDS[$t['kind']] ?? $t['kind'], 'unit' => $t['unit'], 'balance' => $b, 'neededForOrders' => $n, 'short' => self::r2(max(0, $n - $b)), 'minimum' => $t['min'], 'belowMinimum' => $t['min'] > 0 && $b < $t['min'], 'cost' => $t['cost'], 'supplier' => (string)($t['sup'] ?? '')];
        }
        $moves = array_reverse($this->moves);
        usort($moves, static fn($a, $b) => strcmp($b['date'], $a['date']));
        return ['stockValue' => self::r2(array_sum(array_map(static fn($r) => max(0, $r['balance']) * $r['cost'], $rows))), 'shortOrLow' => count(array_filter($rows, static fn($r) => $r['short'] > 0 || $r['belowMinimum'])), 'movesThisMonth' => $month, 'materials' => $rows,
            'moves' => array_map(fn($v) => ['day' => $v['date'], 'material' => (string)($this->mats[$v['mt']]['name'] ?? ''), 'kind' => self::MOVES[$v['k']] ?? $v['k'], 'quantity' => $v['q'], 'note' => (string)($v['note'] ?? ''), 'by' => (string)($v['by'] ?? '')], $moves)];
    }

    public function models(): array
    {
        $out = [];
        foreach ($this->models as $m) {
            if (!empty($m['arch'])) {
                continue;
            }
            $mat = $lab = 0;
            $bom = [];
            foreach ($m['bom'] ?? [] as $b) {
                $t = $this->mats[$b['mt']] ?? null;
                $c = $t ? $b['q'] * (1 + $b['w'] / 100) * $t['cost'] : 0;
                $mat += $c;
                $bom[] = ['material' => (string)($t['name'] ?? ''), 'perPiece' => $b['q'], 'unit' => (string)($t['unit'] ?? ''), 'wastePercent' => $b['w'], 'cost' => self::r2($c)];
            }
            foreach ($m['ops'] ?? [] as $o) {
                $lab += ($o['rate'] ?? 0) > 0 ? $o['rate'] : ($o['sec'] ?? 0) / 60 * $this->minute;
            }
            $price = $m['price'] ?? 0;
            $out[] = ['model' => $this->model($m['id']), 'client' => ($m['cl'] ?? '') !== '' ? $this->client($m['cl']) : null, 'warehouseModel' => ($m['wh'] ?? '') ?: null, 'patternReady' => !empty($m['pat']), 'markerReady' => !empty($m['mk']), 'sizes' => $m['sizes'] ?? [], 'colors' => $m['colors'] ?? [], 'materials' => $bom,
                'operations' => array_map(static fn($o) => ['name' => $o['n'], 'seconds' => $o['sec'], 'rate' => $o['rate']], $m['ops'] ?? []), 'materialCost' => self::r2($mat), 'laborCost' => self::r2($lab), 'cost' => self::r2($mat + $lab), 'price' => $price, 'margin' => self::r2($price - $mat - $lab), 'marginPercent' => $price > 0 ? Js::round(($price - $mat - $lab) / $price * 100) : 0, 'note' => (string)($m['note'] ?? '')];
        }
        return $out;
    }
}
