<?php
declare(strict_types=1);

namespace Femini\Plan;

/**
 * The planner (صفحة التخطيط) computed on the server, number for number as the page computes it (lovable-v2 domain/planner.ts and
 * hooks/planner.ts: the reasons behind each rule are written there). Change one side and tests/plan.php and
 * plan-parity.test.ts say so. Reads only; pure.
 */
final class Planner
{
    private const WINDOW = 28;
    private const HORIZON = 60;
    private const WIDE = [['lo' => 0, 'hi' => 2], ['lo' => 0.5, 'hi' => 1.6], ['lo' => 0.7, 'hi' => 1.4]];
    private const CHANNELS = ['vendoor', 'amazon', 'noon', 'store'];

    /** null when nothing was asked yet */
    public readonly ?array $base;
    /** pieces of open production orders not received and not on their way */
    public readonly int $orders;
    public readonly array $levels;
    /** where Amazon / noon come from: sheet | recorded | none */
    public readonly string $market;
    public readonly array $settings;

    /** @param array{lead?:int|float,target?:int|float,growth?:int|float,models?:array<string,int|float>,cap?:int|float,skipOrders?:bool} $settings missing ones take the page's defaults */
    public function __construct(public readonly State $state, array $settings = [])
    {
        $this->settings = $settings + ['lead' => $state->plan['cover'], 'target' => $state->plan['target'], 'growth' => 0, 'models' => [], 'cap' => 0, 'skipOrders' => false];
        $market = array_merge($state->market()['pieces'], Sheet::recorded($state->raw['mkpost'] ?? [], $state->lines));
        $this->market = $state->lines ? 'sheet' : ($market ? 'recorded' : 'none');
        $owed = $state->production('MFG-' . $state->today)['owed'];
        $base = $this->read($market, $owed);
        $orders = 0;
        foreach ($base['items'] ?? [] as $x) {
            $orders += $x['owed'] - $x['sent'];
        }
        $this->orders = $orders;
        $skip = $base !== null && $this->settings['skipOrders'];
        if ($skip) {
            foreach ($base['items'] as &$x) {
                $x['owed'] = $x['sent'];
            }
            unset($x);
        }
        $this->base = $base;
        $this->levels = $state->levels($skip ? [] : $owed);
    }

    // ---------------------------------------------------------------- history

    /** @return array{0:array<int,array{0:string,1:string,2:int,3:string}>,1:array<int,array{0:string,1:string,2:?string,3:?string}>} what was asked [item, day, pieces, channel], and what left [item, day, day back, the day the customer kept it when the rest came back] */
    private function history(array $market): array
    {
        $s = $this->state;
        $events = $ships = $seen = $docDay = $backOn = [];
        foreach ($s->docs as $no => $d) {
            if ($d['status'] === 'reversed') {
                continue;
            }
            $docDay[$no] = (string)($d['date'] ?? '');
            if ($d['type'] === 'RTN' && is_array($d['hdr']['refs'] ?? null)) {
                foreach ($d['hdr']['refs'] as $ref) {
                    $backOn[(string)$ref] ??= (string)($d['date'] ?? '');
                }
            }
        }
        $marks = $s->returnMarks();
        $add = static function (array $o, string $day) use (&$events, &$ships, &$seen, $docDay, $backOn, $marks): void {
            if (isset($seen[$o['ref']])) {
                return;
            }
            $seen[$o['ref']] = true;
            if ($o['status'] !== 'cancelled' && State::isDay($day)) {
                foreach ($o['lines'] as $sku) {
                    $events[] = [$sku, $day, 1, 'vendoor'];
                }
            }
            if ($o['status'] !== 'shipped' || $o['shippedDay'] === null) {
                return;
            }
            $back = $o['returned'] ? ($docDay[$o['returned']['doc']] ?? $o['returned']['day']) : ($backOn[$o['ref']] ?? null);
            $kept = $back ? State::kept($o['lines'], $marks[$o['ref']] ?? []) : [];   // a partial delivery: these stay with the customer
            foreach ($o['lines'] as $sku) {
                if (!empty($kept[$sku])) {
                    $kept[$sku]--;
                    $ships[] = [$sku, $o['shippedDay'], null, $back];
                } else {
                    $ships[] = [$sku, $o['shippedDay'], $back, null];
                }
            }
        };
        foreach ($s->orders as $o) {
            $add($o, $s->pickups[$o['pickup']]['date'] ?? '');
        }
        foreach ($s->raw['archPk'] ?? [] as $a) {
            if (!empty($a['fresh'])) {
                foreach ($a['orders'] ?? [] as $o) {
                    $add(State::order($o), (string)($a['p']['date'] ?? ''));
                }
            }
        }
        foreach ($s->store as $p) {
            if (State::isDay($p['date'])) {
                $events[] = [$p['sku'], $p['date'], $p['qty'], 'store'];
            }
        }
        foreach ($market as $p) {
            if ($p['state'] !== 'cancel' && State::isDay($p['date'])) {
                $events[] = [$p['sku'], $p['date'], $p['qty'], $p['ch'] === 'NOON' ? 'noon' : 'amazon'];
            }
        }
        return [$events, $ships];
    }

    /** pieces per key per day index. @param callable(array):?string $key null leaves the event out */
    private static function series(array $events, string $from, string $to, callable $key): array
    {
        $n = Js::dayDiff($from, $to) + 1;
        $out = [];
        foreach ($events as $e) {
            if ($e[1] < $from || $e[1] > $to || ($k = $key($e)) === null) {
                continue;
            }
            $out[$k] ??= array_fill(0, $n, 0);
            $out[$k][Js::dayDiff($from, $e[1])] += $e[2];
        }
        return $out;
    }

    private static function sum(array $a, int $i, int $j): int|float
    {
        $t = 0;
        for ($k = max(0, $i), $j = min(count($a), $j); $k < $j; $k++) {
            $t += $a[$k];
        }
        return $t;
    }

    private static function rateAt(array $a, int $t): float
    {
        return $t <= 0 ? 0.0 : (self::sum($a, $t - 14, $t) / min(14, $t) + self::sum($a, $t - self::WINDOW, $t) / min(self::WINDOW, $t)) / 2;
    }

    private static function bucket(float $perDay): int
    {
        return $perDay * 7 < 5 ? 0 : ($perDay * 7 < 20 ? 1 : 2);
    }

    private static function backtest(array $events, string $first, string $end, callable $modelOf): array
    {
        $n = Js::dayDiff($first, $end) + 1;
        $by = ['item' => self::series($events, $first, $end, static fn($e) => $e[0]), 'model' => self::series($events, $first, $end, $modelOf), 'all' => self::series($events, $first, $end, static fn() => '*')];
        $tot = ['item' => [0, 0], 'model' => [0, 0], 'all' => [0, 0]];
        $ratios = [[], [], []];
        $weeks = 0;
        for ($t = $n - 7; $t >= 14 && $weeks < 8; $t -= 7) {
            $weeks++;
            foreach ($by as $k => $rows) {
                $e = $act = 0;
                foreach ($rows as $r) {
                    $f = self::rateAt($r, $t) * 7;
                    $a = self::sum($r, $t, $t + 7);
                    $e += abs($f - $a);
                    $act += $a;
                    if ($k === 'item' && $f >= 0.5) {
                        $ratios[self::bucket($f / 7)][] = $a / $f;
                    }
                }
                $tot[$k][0] += $e;
                $tot[$k][1] += $act;
            }
        }
        $bands = [];
        foreach ($ratios as $i => $r) {
            sort($r);
            $q = static fn(float $x) => $r[min(count($r) - 1, (int)floor($x * count($r)))];
            $bands[] = count($r) >= 20 ? ['lo' => $q(0.1), 'hi' => max(1, $q(0.9))] : self::WIDE[$i];
        }
        return ['weeks' => $weeks, 'bands' => $bands] + array_map(static fn($x) => $x[1] ? $x[0] / $x[1] : 0, $tot);
    }

    /** share of shipped pieces that are back by each age in days */
    private static function curve(array $ships, string $asOf, int $max = 45): array
    {
        $back = array_fill(0, $max + 1, 0);
        $risk = array_fill(0, $max + 2, 0);
        foreach ($ships as [, $day, $b, $kept]) {
            $age = Js::dayDiff($day, $asOf);
            if ($age < 0) {
                continue;
            }
            $b = $b !== null && $b !== '' && $b <= $asOf ? max(0, Js::dayDiff($day, $b)) : null;
            $risk[$kept !== null && $kept <= $asOf ? $max : min($max, $b ?? $age)]++;
            if ($b !== null && $b <= $max) {
                $back[$b]++;
            }
        }
        for ($a = $max - 1; $a >= 0; $a--) {
            $risk[$a] += $risk[$a + 1];
        }
        $g = [];
        $left = 1.0;
        for ($a = 0; $a <= $max; $a++) {
            if ($risk[$a] >= 30) {
                $left *= 1 - $back[$a] / $risk[$a];
            }
            $g[] = 1 - $left;
        }
        return $g;
    }

    private function read(array $market, array $owed): ?array
    {
        $s = $this->state;
        $today = $s->today;
        $fold = $s->fold();
        [$asked, $ships] = $this->history($market);
        $events = $size = [];
        foreach ($asked as $e) {
            if ($e[1] <= $today && isset($s->skus[$e[0]])) {
                $e[0] = $fold[$e[0]] ?? $e[0];
                $events[] = $e;
                $size[$e[3]] ??= [0, $e[1]];
                $size[$e[3]][0] += $e[2];
                $size[$e[3]][1] = min($size[$e[3]][1], $e[1]);
            }
        }
        if (!$events) {
            return null;
        }
        uasort($size, static fn($a, $b) => $b[0] <=> $a[0]);
        $start = reset($size)[1];   // the history starts with the biggest channel's
        $events = array_values(array_filter($events, static fn($e) => $e[1] >= $start));
        $days = array_column($events, 1);
        $end = max($days);
        $first = min($days);
        $from = max($first, Js::addDays($end, -(self::WINDOW - 1)));
        $n = Js::dayDiff($from, $end) + 1;
        $asOf = $end;
        foreach ($ships as [, $day, $b, $kept]) {
            $t = $b ?? $kept ?? $day;
            if ($t <= $today && $t > $asOf) {
                $asOf = $t;
            }
        }
        $curve = self::curve($ships, $asOf);
        $out = [];
        foreach ($ships as [$sku, $day, $b, $kept]) {
            if ($day > $asOf || ($b !== null && $b !== '' && $b <= $asOf) || ($kept !== null && $kept <= $asOf)) {
                continue;
            }
            $age = Js::dayDiff($day, $asOf);
            if ($age < count($curve)) {
                $k = $fold[$sku] ?? $sku;
                $out[$k] ??= array_fill(0, count($curve), 0);
                $out[$k][$age]++;
            }
        }
        $all = self::series($events, $from, $end, static fn($e) => $e[0]);
        $back = self::series($events, $from, $end, static fn($e) => $e[3] === 'vendoor' ? $e[0] : null);
        $byCh = self::series($events, $from, $end, static fn($e) => $e[3]);
        $last = [];
        foreach ($events as $e) {
            $last[$e[3]] = max($last[$e[3]] ?? '', $e[1]);
        }
        $channels = [];
        foreach (self::CHANNELS as $ch) {
            if (isset($last[$ch])) {
                $channels[] = ['ch' => $ch, 'rate' => self::rateAt($byCh[$ch] ?? [], $n), 'last' => $last[$ch]];
            }
        }
        $folded = static function (array $o) use ($fold): array {
            $r = [];
            foreach ($o as $k => $v) {
                $k = $fold[$k] ?? $k;
                $r[$k] = ($r[$k] ?? 0) + $v;
            }
            return $r;
        };
        $open = $folded($s->derived()['openAll']);
        $owed = $folded($owed);
        $sent = $folded($s->sent());
        $items = [];
        foreach ($s->skus as $id => $k) {
            if (isset($fold[$id])) {
                continue;
            }
            $items[$id] = [
                'sku' => $k['id'], 'model' => $k['model'], 'ready' => $s->qty($k['id'], 'READY'), 'open' => $open[$id] ?? 0, 'owed' => max($owed[$id] ?? 0, $sent[$id] ?? 0), 'sent' => $sent[$id] ?? 0,
                'rate' => isset($all[$id]) ? self::rateAt($all[$id], $n) : 0.0, 'rateBack' => isset($back[$id]) ? self::rateAt($back[$id], $n) : 0.0, 'out' => $out[$id] ?? [],
            ];
        }
        return ['today' => $today, 'end' => $end, 'stale' => Js::dayDiff($end, $today), 'historyDays' => Js::dayDiff($first, $end) + 1, 'curve' => $curve, 'channels' => $channels,
            'test' => self::backtest($events, $first, $end, static fn($e) => $s->skus[$e[0]]['model'] ?? $e[0]), 'events' => $events, 'items' => $items];
    }

    // ---------------------------------------------------------------- the plan

    /** pieces of an item expected back within 1…60 days */
    private function backPath(array $it, float $rate): array
    {
        $curve = $this->base['curve'];
        $last = count($curve) - 1;
        $share = $it['rate'] > 0 ? $rate * $it['rateBack'] / $it['rate'] : 0;
        $r = [0];
        $future = 0;
        for ($h = 1; $h <= self::HORIZON; $h++) {
            $t = 0;
            foreach ($it['out'] as $a => $n) {
                if ($n) {
                    $t += $n * ($curve[min($last, $a + $h)] - $curve[$a]) / max(1e-9, 1 - $curve[$a]);
                }
            }
            $future += $share * $curve[min($last, $h - 1)];
            $r[] = $t + $future;
        }
        return $r;
    }

    public function lead(): int
    {
        return min(30, max(0, Js::round($this->settings['lead'])));
    }

    private function rateFor(array $it): float
    {
        return max(0, $it['rate'] * (1 + $this->settings['growth'] / 100) * (1 + ($this->settings['models'][$it['model']] ?? 0) / 100));
    }

    /** @return array{0:float,1:array,2:array,3:int,4:int} rate, band, pieces back, on hand (after open orders), what comes later */
    private function view(array $it): array
    {
        $rate = $this->rateFor($it);
        return [$rate, $this->base['test']['bands'][self::bucket($rate)], $this->backPath($it, $rate), $it['ready'] - $it['open'] + $it['sent'], $it['owed'] - $it['sent']];
    }

    /** what stays on the shelf day by day without a new order: expected, and if more (low) or less (high) is asked */
    public function projection(string $sku, int $days = 45): array
    {
        $it = $this->base['items'][$sku] ?? null;
        if ($it === null) {
            return [];
        }
        [$rate, $band, $back, $pos, $later] = $this->view($it);
        $lead = $this->lead();
        $out = [];
        for ($h = 0; $h <= min($days, self::HORIZON); $h++) {
            $at = static fn(float $r) => max(0, Js::round($pos + ($h > $lead ? $later : 0) - $r * $h + $back[$h]));
            $out[] = ['day' => Js::addDays($this->base['today'], $h), 'mid' => $at($rate), 'low' => $at($rate * $band['hi']), 'high' => $at($rate * $band['lo'])];
        }
        return $out;
    }

    /** @return array{rows:array<int,array<string,mixed>>,total:int,lasts:int,wanted:int} */
    public function plan(): array
    {
        $lead = $this->lead();
        $H = self::HORIZON;
        $target = min($H - $lead, max(1, Js::round($this->settings['target'])));
        $cap = $this->settings['cap'];
        $calc = [];
        foreach ($this->base['items'] ?? [] as $it) {
            [$rate, $band, $back, $pos, $later] = $this->view($it);
            $first = static function (float $r) use ($rate, $lead, $later, $pos, $back, $H): ?int {
                for ($h = 0; $rate > 0 && $h <= $H; $h++) {
                    if ($pos + ($h > $lead ? $later : 0) - $r * $h + $back[$h] < 0) {
                        return $h;
                    }
                }
                return null;
            };
            $out = $first($rate);
            $early = $first($rate * $band['hi']);
            $surplus = max(0, (int)floor(min($it['ready'], $pos + $back[$H] - $rate * $band['hi'] * $H)));
            $wants = static fn(int $days): int => max(0, (int)ceil($rate * $band['hi'] * ($lead + $days) - $back[min($H, $lead + $days)] - $pos - $later - 1e-9));
            $state = match (true) {
                $it['ready'] < 0 => 'check',
                $rate <= 0 => $pos + $later < 0 ? 'order' : ($it['ready'] > 0 ? 'idle' : 'ok'),
                $out !== null && $out <= $lead => 'late',
                $early !== null && $early <= $lead + 1 && $wants($target) > 0 => 'order',
                $surplus > 0 => 'over',
                default => 'ok',
            };
            $need = in_array($state, ['late', 'order'], true) ? $wants : static fn(int $days): int => 0;
            $calc[] = [$need, [
                'sku' => $it['sku'], 'model' => $it['model'], 'state' => $state, 'ready' => $it['ready'], 'open' => $it['open'], 'owed' => $it['owed'], 'rate' => $rate, 'band' => $band,
                'back' => Js::round($back[$lead + $target]), 'out' => $out, 'outEarly' => $early, 'qty' => 0, 'missing' => $state === 'late' ? max(0, Js::round($rate * $lead - $back[$lead] - $pos)) : 0,
                'surplus' => $state === 'over' ? $surplus : ($state === 'idle' ? $it['ready'] : 0),
            ]];
        }
        $total = static fn(int $t): int => array_sum(array_map(static fn($c) => $c[0]($t), $calc));
        $wanted = $total($target);
        $lasts = $target;
        while ($cap > 0 && $lasts > 0 && $total($lasts) > $cap) {   // a limit shortens what every item gets alike
            $lasts--;
        }
        $rows = array_map(static fn($c) => ['qty' => $c[0]($lasts)] + $c[1], $calc);
        usort($rows, static fn($x, $y) => $y['missing'] <=> $x['missing'] ?: $y['qty'] <=> $x['qty'] ?: $y['rate'] <=> $x['rate'] ?: Js::cmp($x['sku'], $y['sku']));
        if ($cap > 0) {
            $left = $cap;
            foreach ($rows as &$r) {
                $r['qty'] = min($r['qty'], $left);
                $left -= $r['qty'];
            }
            unset($r);
        }
        return ['rows' => $rows, 'total' => array_sum(array_column($rows, 'qty')), 'lasts' => $lasts, 'wanted' => $wanted];
    }

    /** the levels rule (the same amount for every item) beside the plan */
    public function compare(array $rows): array
    {
        $by = array_column($rows, null, 'sku');
        $o = ['total' => 0, 'items' => 0, 'slow' => 0, 'slowItems' => 0, 'under' => 0, 'diff' => []];
        $cur = [];
        foreach ($this->levels as $l) {
            $r = $by[$l['sku']] ?? null;
            if ($r !== null && $r['state'] === 'check') {
                continue;   // items to count first are in neither
            }
            $cur[$l['sku']] = $l['qty'];
            $o['total'] += $l['qty'];
            $o['items']++;
            if ($r !== null && ($r['rate'] <= 0 || ($r['ready'] - $r['open'] + $r['owed'] + $l['qty']) / $r['rate'] > 60)) {
                $o['slow'] += $l['qty'];
                $o['slowItems']++;
            }
        }
        foreach ($rows as $r) {
            $c = $cur[$r['sku']] ?? 0;
            if ($r['state'] !== 'check' && $c !== $r['qty']) {
                $o['under'] += max(0, $r['qty'] - $c);
                $o['diff'][] = ['sku' => $r['sku'], 'levels' => $c, 'planner' => $r['qty']];
            }
        }
        usort($o['diff'], static fn($a, $b) => abs($b['levels'] - $b['planner']) <=> abs($a['levels'] - $a['planner']));
        return $o;
    }

    /** the last 7 days against a usual week (the 3 weeks before). @param string $by model | size | color */
    public function shifts(string $by): array
    {
        $b = $this->base;
        if ($b === null || $b['historyDays'] < 28) {
            return [];
        }
        $cur = Js::addDays($b['end'], -6);
        $from = Js::addDays($b['end'], -27);
        $m = [];
        foreach ($b['events'] as $e) {
            if ($e[1] < $from || $e[1] > $b['end']) {
                continue;
            }
            $k = $this->state->skus[$e[0]][$by];
            $m[$k] ??= [0, 0];
            $e[1] >= $cur ? $m[$k][0] += $e[2] : $m[$k][1] += $e[2] / 3;
        }
        $usual = max(0.15, $b['test']['model']);
        $out = [];
        foreach ($m as $k => [$now, $before]) {
            $d = $now - $before;
            $out[] = ['key' => (string)$k, 'now' => $now, 'before' => Js::round($before), 'diff' => Js::round($d), 'pct' => $before >= 1 ? Js::round($d / $before * 100) : null, 'real' => abs($d) >= 20 && abs($d) > $before * $usual * 1.5];
        }
        usort($out, static fn($x, $y) => abs($y['diff']) <=> abs($x['diff']));
        return $out;
    }
}
