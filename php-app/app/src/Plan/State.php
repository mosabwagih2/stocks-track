<?php
declare(strict_types=1);

namespace Femini\Plan;

/**
 * The stock's data as the pages see it, from the state the server gives the browser (Sync\Snapshot::build): the catalogue
 * (built-in items + added ones, removed ones apart), balances, orders, what is open, and the pull per day of every channel.
 * The same rules as the browser app (data/cpanel/v3.ts, data/memory.ts, hooks/data.tsx). Pure: no database, no request.
 */
final class State
{
    /** pieces per day: Vendoor over 7 days, the shop and the marketplaces over 14 */
    public const VELOCITY_DAYS = 7;
    public const STORE_DAYS = 14;
    public const LOCS = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST'];

    /** @var array<string,mixed> the rows, as arrays */
    public array $raw;
    /** @var array<string,array{id:string,model:string,color:string,size:string,min:int}> items in use, in the app's order */
    public array $skus = [];
    /** @var array<string,array> removed items */
    public array $archived = [];
    /** @var array<string,string> model code => name */
    public array $models = [];
    /** @var array<string,array<string,int>> */
    public array $balances = [];
    /** @var array<int,array<string,mixed>> */
    public array $orders = [];
    /** @var array<string,array<string,mixed>> live pickups by id, in order */
    public array $pickups = [];
    /** @var array<string,array<string,mixed>> confirmed documents by number */
    public array $docs = [];
    /** @var array<int,array{date:string,sku:string,qty:int,doc:string}> */
    public array $store = [];
    /** @var array<string,array> marketplace recipes by «CHANNEL|family» */
    public array $recipes = [];
    /** @var array<int,array<string,mixed>> the sales sheet's lines */
    public array $lines = [];
    public array $refunds = [];
    /** @var array{cover:int|float,target:int|float,lv:array{min:int,max:int,goal:int}} */
    public array $plan;

    private ?array $derived = null;
    private ?array $market = null;

    /**
     * @param array<string,mixed> $state  Snapshot::build()['state']
     * @param array<string,mixed>|null $sheets  the sales sheet (amazon, noon, refund tabs), or null
     */
    public function __construct(array $state, public readonly string $today, ?array $sheets = null)
    {
        unset($state['img'], $state['audit']);   // photos and the log are not needed here
        foreach (array_keys($state) as $k) {   // rows come as objects: plain arrays, one collection at a time (each freed as it goes)
            $v = $state[$k];
            $state[$k] = null;
            $state[$k] = is_array($v) || is_object($v) ? json_decode((string)json_encode($v, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION), true) : $v;
        }
        unset($v);
        $this->raw = $state;
        $this->catalog((array)($state['cat'] ?? []));
        $st = (array)($state['st'] ?? []);
        $own = !empty($st['cover']) && !empty($st['target']);
        $lv = is_array($st['lv'] ?? null) ? $st['lv'] : ['min' => 10, 'max' => 25, 'goal' => 40];
        $this->plan = ['cover' => $own ? +$st['cover'] : 7, 'target' => $own ? +$st['target'] : 7, 'lv' => ['min' => (int)$lv['min'], 'max' => (int)$lv['max'], 'goal' => (int)$lv['goal']]];

        $internal = array_flip(self::LOCS);
        usort($this->raw['moves'], static fn($a, $b) => $a['id'] <=> $b['id']);
        foreach ($this->raw['moves'] as $m) {
            if (isset($internal[$m['from']])) {
                $this->balances[$m['sku']][$m['from']] = ($this->balances[$m['sku']][$m['from']] ?? 0) - $m['q'];
            }
            if (isset($internal[$m['to']])) {
                $this->balances[$m['sku']][$m['to']] = ($this->balances[$m['sku']][$m['to']] ?? 0) + $m['q'];
            }
        }
        foreach ($state['pickups'] ?? [] as $p) {
            $this->pickups[(string)$p['id']] = self::pickup($p);
        }
        foreach ($state['orders'] ?? [] as $o) {
            $this->orders[] = self::order($o);
        }
        foreach ($state['docs'] ?? [] as $d) {
            if (($d['status'] ?? '') !== 'draft') {
                $this->docs[(string)($d['no'] ?? '')] = $d;
            }
        }
        // an Amazon / noon line in a return not confirmed yet shows where that return stands (domain/market.ts withDraftCounts)
        $in = [];
        foreach ($state['docs'] ?? [] as $d) {
            $r = $d['hdr']['review'] ?? null;
            if (($d['status'] ?? '') === 'draft' && ($d['type'] ?? '') === 'RTN' && !empty($d['hdr']['mk']) && is_array($r)) {
                foreach ($d['hdr']['refs'] ?? [] as $ref) {
                    $in[(string)$ref] = ['state' => (string)($r['state'] ?? ''), 'by' => (string)($r['by'] ?? ''), 'at' => $r['at'] ?? null, 'pieces' => [], 'note' => '', 'draft' => (string)$d['id']];
                }
            }
        }
        foreach ($in ? $this->raw['mkpost'] ?? [] : [] as $k => $p) {
            if (isset($in[$p['id']]) && empty($p['ret'])) {
                $this->raw['mkpost'][$k]['count'] = $in[$p['id']];
            }
        }
        $store = [];
        for ($i = count($this->raw['moves']) - 1; $i >= 0; $i--) {   // the app keeps the newest first
            $m = $this->raw['moves'][$i];
            $no = self::supplyOf((string)$m['doc']);
            $fix = $no !== (string)$m['doc'];   // the difference found when the supply arrived
            if ($fix || ($m['from'] === 'READY' && $m['to'] === 'EXT_SHOP')) {
                $d = $this->docs[$no] ?? null;
                if ($d !== null && $d['status'] !== 'reversed') {
                    $k = $no . '|' . $m['sku'];
                    $store[$k] ??= ['date' => (string)($d['date'] ?? ''), 'sku' => (string)$m['sku'], 'qty' => 0, 'doc' => $no];
                    $store[$k]['qty'] += $m['from'] === 'EXT_SHOP' ? -(int)$m['q'] : (int)$m['q'];
                }
            }
        }
        $this->store = array_values(array_filter($store, static fn(array $x) => $x['qty'] > 0));
        foreach ($state['mkrec'] ?? [] as $r) {
            $this->recipes[(string)$r['id']] = $r;
        }
        if ($sheets !== null) {
            $this->lines = Sheet::lines($sheets);
            $this->refunds = Sheet::refunds($sheets);
        }
    }

    /** the shop supply a move belongs to: its own number, or the difference found when it arrived («<no> (استلام)»); domain/shop.ts supplyOf */
    public static function supplyOf(string $doc): string
    {
        return str_ends_with($doc, ' (استلام)') ? substr($doc, 0, -strlen(' (استلام)')) : $doc;
    }

    /** @var array<string,string> a renamed model's present code => its first one (what costs, recipes and item codes go by) */
    private array $first = [];

    /** a model's present code from its first one (cat.ren; the app's `shownOf`) */
    public function shown(string $model): string
    {
        return (string)($this->raw['cat']['ren'][$model] ?? $model);
    }

    private function catalog(array $cat): void
    {
        foreach ((array)($cat['ren'] ?? []) as $old => $now) {
            $this->first[(string)$now] = (string)$old;
        }
        static $base = null;
        $base ??= json_decode((string)file_get_contents(dirname(__DIR__, 2) . '/data/catalog.json'), true);
        $arch = (array)($cat['arch'] ?? []);
        $all = $base['skus'];
        foreach ($cat['skus'] ?? [] as $k) {
            $all[] = [(string)$k['id'], (string)$k['m'], (string)$k['c'], (string)$k['s'], (int)($k['min'] ?? 0)];
        }
        $active = [];
        foreach ($all as [$id, $m, $c, $s, $min]) {
            $m = $this->shown($m);
            $row = ['id' => $id, 'model' => $m, 'color' => $c, 'size' => $s, 'min' => $min];
            if (!empty($arch[$id])) {
                $this->archived[$id] = $row;
            } else {
                $this->skus[$id] = $row;
                $active[$m] = true;
            }
        }
        foreach (array_merge($base['models'], $cat['models'] ?? []) as $m) {
            $now = $this->shown((string)$m['code']);
            if (isset($active[$now])) {
                $this->models[$now] = (string)($cat['names'][$m['code']] ?? $m['name'] ?? $m['code']);
            }
        }
    }

    public static function pickup(array $p): array
    {
        return ['id' => (string)$p['id'], 'label' => (string)($p['label'] ?? ''), 'date' => (string)($p['date'] ?? ''), 'channel' => (string)($p['channel'] ?? ''), 'source' => (string)($p['src'] ?? '')];
    }

    /** an order row as the app reads it */
    public static function order(array $o): array
    {
        $sc = $o['sc'] ?? null;
        $rt = $o['rt'] ?? null;
        $cx = $o['cx'] ?? null;
        $st = $o['st'] ?? '';
        return [
            'ref' => (string)$o['ref'], 'waybill' => (string)($o['wb'] ?? ''), 'type' => str_contains((string)($o['type'] ?? ''), 'استبدال') ? 'exchange' : 'new', 'gov' => (string)($o['gov'] ?? ''),
            'total' => is_numeric($o['total'] ?? null) ? +$o['total'] : 0, 'lines' => array_map('strval', array_values((array)($o['lines'] ?? []))), 'unmapped' => is_array($o['bad'] ?? null) ? count($o['bad']) : 0,
            'pickup' => (string)($o['pk'] ?? ''), 'status' => $st === 'done' ? 'shipped' : ($st === 'cx' ? 'cancelled' : 'open'),
            'shippedBy' => $sc ? (string)($sc['by'] ?? '') : null, 'shippedDay' => $sc ? Js::cairoDay($sc['at'] ?? null, $sc['date'] ?? null) : null, 'shipDoc' => $sc ? (string)($sc['doc'] ?? '') : null,
            'cancel' => $cx ? ['day' => Js::cairoDay($cx['at'] ?? null, $cx['date'] ?? null), 'by' => (string)($cx['by'] ?? ''), 'reason' => (string)($cx['reason'] ?? ''), 'was' => ($cx['was'] ?? '') === 'done' ? 'shipped' : 'open', 'returned' => !empty($cx['returned'])] : null,
            'returned' => $rt ? ['doc' => (string)($rt['doc'] ?? ''), 'day' => self::isDay($rt['date'] ?? null) ? $rt['date'] : ''] : null,
        ];
    }

    /** domain/ops.ts returnMarksOf: the marks of every order that came back, by its code, from the returns that stand */
    public function returnMarks(): array
    {
        $out = [];
        foreach ($this->docs as $d) {
            if (($d['type'] ?? '') === 'RTN' && ($d['status'] ?? '') !== 'reversed' && is_array($d['hdr']['refs'] ?? null)) {
                foreach ($d['hdr']['refs'] as $ref) {
                    $out[(string)$ref] ??= (array)($d['hdr']['marks'][$ref] ?? []);
                }
            }
        }
        return $out;
    }

    /** domain/ops.ts keptOf: the pieces of an order the customer kept (a partial delivery), per item @return array<string,int> */
    public static function kept(array $lines, array $marks): array
    {
        $out = [];
        foreach ($marks ? array_count_values($lines) : [] as $sku => $n) {
            $m = (array)($marks[$sku] ?? []);
            $of = static fn(string $k): int => max(0, (int)floor((float)($m[$k] ?? 0)));
            $d = min($n, $of('d'));
            $x = min($n - $d, $of('x'));
            $as = (string)($m['as'] ?? '');
            $l = $as !== '' && $as !== (string)$sku ? 0 : min($n - $d - $x, $of('l'));
            if (($p = min($n - $d - $x - $l, $of('p'))) > 0) {
                $out[(string)$sku] = $p;
            }
        }
        return $out;
    }

    public static function isDay(mixed $d): bool
    {
        return is_string($d) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) === 1;
    }

    public function qty(string $sku, string $loc): int
    {
        return (int)($this->balances[$sku][$loc] ?? 0);
    }

    /** سعر التوريد of a model (0 = none recorded) */
    public function cost(string $model): float
    {
        $c = $this->raw['costs'][$this->first[$model] ?? $model] ?? [];
        foreach (['cost', 'price'] as $k) {
            if ((is_int($c[$k] ?? null) || is_float($c[$k] ?? null)) && $c[$k] > 0) {
                return (float)$c[$k];
            }
        }
        return 0.0;
    }

    public function label(string $sku): string
    {
        $k = $this->skus[$sku] ?? $this->archived[$sku] ?? null;
        return $k ? "{$k['model']} · {$k['color']} · {$k['size']}" : $sku;
    }

    /** the sheet's lines as catalog pieces, and what could not be turned */
    public function market(): array
    {
        return $this->market ??= Sheet::expand($this->lines, $this->recipes, $this->skus);
    }

    /** @return array<int,array<string,mixed>> open orders */
    public function open(): array
    {
        return array_values(array_filter($this->orders, static fn($o) => $o['status'] === 'open'));
    }

    /**
     * What every page counts with: open pieces per item (Vendoor, and with the marketplaces), the orders that are stuck because
     * an item is short, and the pull per day of each channel.
     */
    public function derived(): array
    {
        if ($this->derived !== null) {
            return $this->derived;
        }
        $today = $this->today;
        // ready stock is given order by order, the oldest pickup first; a stuck order takes nothing
        $idx = array_flip(array_keys($this->pickups));
        $open = $this->open();
        usort($open, static fn($a, $b) => ($idx[$a['pickup']] ?? 0) <=> ($idx[$b['pickup']] ?? 0));
        $rem = $demand = $blocked = [];
        foreach ($open as $o) {
            $need = array_count_values($o['lines']);
            $miss = [];
            foreach ($need as $s => $n) {
                $s = (string)$s;
                $demand[$s] = ($demand[$s] ?? 0) + $n;
                $rem[$s] ??= $this->qty($s, 'READY');
                if ($rem[$s] < $n) {
                    $miss[] = ['sku' => $s, 'short' => $n - max(0, $rem[$s])];
                }
            }
            if ($miss) {
                $blocked[$o['ref']] = $miss;
            } else {
                foreach ($need as $s => $n) {
                    $rem[$s] -= $n;
                }
            }
        }
        $from = Js::addDays($today, -(self::VELOCITY_DAYS - 1));
        $days = $velocity = [];
        foreach ($this->orders as $o) {
            $d = $this->pickups[$o['pickup']]['date'] ?? '';
            if ($o['status'] === 'cancelled' || !self::isDay($d) || $d > $today || $d < $from) {
                continue;
            }
            $days[$d] = true;
            foreach ($o['lines'] as $s) {
                $velocity[$s] = ($velocity[$s] ?? 0) + 1;
            }
        }
        $span = $days ? max(1, Js::dayDiff(min(array_keys($days)), $today) + 1) : 1;
        $velocity = array_map(static fn($n) => $n / $span, $velocity);
        $rate = $velocity;
        $openAll = $demand;
        $sFrom = Js::addDays($today, -(self::STORE_DAYS - 1));
        $taken = [];
        $first = '';
        foreach ($this->store as $p) {
            if ($p['date'] < $sFrom || $p['date'] > $today) {
                continue;
            }
            $taken[$p['sku']] = ($taken[$p['sku']] ?? 0) + $p['qty'];
            $first = $first === '' || $p['date'] < $first ? $p['date'] : $first;
        }
        $sSpan = $first !== '' ? max(1, Js::dayDiff($first, $today) + 1) : 1;
        $store = array_map(static fn($n) => $n / $sSpan, $taken);
        foreach ($store as $s => $n) {
            $rate[$s] = ($rate[$s] ?? 0) + $n;
        }
        $mk = null;
        if ($this->lines) {
            $mk = Sheet::demand($this->market()['pieces'], $today, 14, Js::addDays($today, -3));
            foreach ($mk['velocity'] as $s => $n) {
                $rate[$s] = ($rate[$s] ?? 0) + $n;
            }
            foreach ($mk['pending'] as $s => $n) {
                $openAll[$s] = ($openAll[$s] ?? 0) + $n;
            }
        }
        return $this->derived = ['blocked' => $blocked, 'demand' => $demand, 'openAll' => $openAll, 'velocity' => $velocity, 'days' => count($days), 'rateAll' => $rate, 'store' => $store, 'market' => $mk];
    }

    /** open orders of a pickup before today, the oldest first */
    public function late(): array
    {
        $day = fn(array $o): string => $this->pickups[$o['pickup']]['date'] ?? $this->today;
        $late = array_values(array_filter($this->open(), fn($o) => $day($o) < $this->today));
        usort($late, static fn($a, $b) => strcmp($day($a), $day($b)) ?: Js::cmp($a['ref'], $b['ref'], true));
        return $late;
    }

    // ---------------------------------------------------------------- free size, production orders

    /** a sized variant of a free-size model + colour => its free-size item. @return array<string,string> */
    public function fold(): array
    {
        $to = $out = [];
        foreach ($this->skus as $k) {
            if (preg_match('/^(free[\s_-]*size|free|فري\s*سايز)$/iu', Js::trim($k['size'])) && preg_match('/^[A-Za-z0-9_.-]{1,40}$/', $k['id'])) {
                $to[$k['model'] . '|' . $k['color']] = $k['id'];
            }
        }
        if ($to) {
            foreach ($this->skus as $id => $k) {
                $f = $to[$k['model'] . '|' . $k['color']] ?? null;
                if ($f !== null && $f !== $k['id']) {
                    $out[(string)$id] = $f;
                }
            }
        }
        return $out;
    }

    /**
     * Factory receipts given to the production orders, the oldest first: what each got, what is left, and what the factory owes
     * per item. `$skip` leaves one order out (today's, while it is decided).
     * @return array{got:array,sum:array<string,array{asked:int,got:int,left:int}>,owed:array<string,int>}
     */
    public function production(string $skip = ''): array
    {
        $in = [];
        foreach ($this->raw['moves'] as $m) {
            if ($m['type'] === 'RCV') {
                $sign = $m['from'] === 'EXT_FACTORY' && $m['to'] === 'READY' ? 1 : ($m['from'] === 'READY' && $m['to'] === 'EXT_FACTORY' ? -1 : 0);
                if ($sign) {
                    $in[$m['sku']][$m['date']] = ($in[$m['sku']][$m['date']] ?? 0) + $sign * $m['q'];
                }
            }
        }
        $list = array_values(array_filter($this->raw['mfg'] ?? [], static fn($o) => $o['id'] !== $skip));
        usort($list, static fn($a, $b) => strcmp((string)$a['day'], (string)$b['day']));
        $got = $asked = $sum = $owed = $by = [];
        foreach ($list as $i => $o) {
            $got[$i] = [];
            foreach ($o['lines'] ?? [] as $l) {
                $asked[$i][$l['sku']] = ($asked[$i][$l['sku']] ?? 0) + $l['qty'];
                $by[$l['sku']][$i] = true;
            }
        }
        foreach ($by as $sku => $rows) {
            $days = array_filter($in[$sku] ?? [], static fn($n) => $n > 0);
            ksort($days);
            foreach ($days as $day => $n) {
                foreach ($rows as $i => $_) {
                    $o = $list[$i];
                    if ($n <= 0 || $o['day'] > $day) {
                        break;
                    }
                    if (($o['status'] ?? '') === 'closed' && !empty($o['statusAt']) && $day > Js::cairoDay($o['statusAt'])) {
                        continue;
                    }
                    $take = min($n, $asked[$i][$sku] - ($got[$i][$sku] ?? 0));
                    if ($take > 0) {
                        $got[$i][$sku] = ($got[$i][$sku] ?? 0) + $take;
                        $n -= $take;
                    }
                }
            }
        }
        $out = ['got' => [], 'sum' => [], 'owed' => []];
        foreach ($list as $i => $o) {
            $a = (int)array_sum($asked[$i] ?? []);
            $g = (int)array_sum($got[$i]);
            $closed = ($o['status'] ?? '') === 'closed';
            $out['got'][$o['id']] = $got[$i];
            $out['sum'][$o['id']] = ['asked' => $a, 'got' => $g, 'left' => $closed ? 0 : $a - $g];
            foreach ($closed ? [] : ($o['lines'] ?? []) as $l) {
                $left = $l['qty'] - min($l['qty'], $got[$i][$l['sku']] ?? 0);
                if ($left > 0) {
                    $owed[$l['sku']] = ($owed[$l['sku']] ?? 0) + $left;
                }
            }
        }
        $out['owed'] = $owed;
        return $out;
    }

    /** What the factory sent and nobody received yet, per item. @return array<string,int> */
    public function sent(): array
    {
        $out = [];
        foreach ($this->raw['fdel'] ?? [] as $x) {
            if (($x['status'] ?? '') === 'sent') {
                foreach ($x['lines'] ?? [] as $l) {
                    $out[$l['sku']] = ($out[$l['sku']] ?? 0) + $l['q'];
                }
            }
        }
        return $out;
    }

    /** Today's production order by the stock levels of the settings (the same amounts for every item). @param array<string,int> $owed */
    public function levels(array $owed): array
    {
        $d = $this->derived();
        $fold = $this->fold();
        $rate = $d['rateAll'];
        $open = $d['openAll'];
        foreach ($fold as $from => $to) {
            $rate[$to] = ($rate[$to] ?? 0) + ($rate[$from] ?? 0);
            $open[$to] = ($open[$to] ?? 0) + ($open[$from] ?? 0);
        }
        $lv = $this->plan['lv'];
        $out = [];
        foreach ($this->skus as $id => $_) {
            $id = (string)$id;
            if (isset($fold[$id])) {
                continue;
            }
            $ready = $this->qty($id, 'READY');
            $left = $ready - ($open[$id] ?? 0) + ($owed[$id] ?? 0);
            if ($left > $lv['max'] || $lv['goal'] - $left <= 0) {
                continue;
            }
            $out[] = ['sku' => $id, 'qty' => $lv['goal'] - $left, 'urgent' => $left <= $lv['min'], 'ready' => $ready, 'open' => $open[$id] ?? 0, 'rate' => Js::round(($rate[$id] ?? 0) * 100) / 100, 'owed' => $owed[$id] ?? 0];
        }
        usort($out, static fn($a, $b) => $b['urgent'] <=> $a['urgent'] ?: $b['qty'] <=> $a['qty'] ?: Js::cmp($a['sku'], $b['sku'], true));
        return $out;
    }
}
