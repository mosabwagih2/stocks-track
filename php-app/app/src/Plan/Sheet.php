<?php
declare(strict_types=1);

namespace Femini\Plan;

/**
 * Amazon and noon sales from the sales sheet, read exactly as the browser app reads them (lovable-v2 domain/market.ts): the
 * lines, what each code is made of (recipes), and what they ask of the stock. Pure: no database, no request.
 * tests/plan.php checks it against the app's own answers.
 *
 * A line: ch, order, item, sku, family, size, qty, state (cancel|pending|out|done|back), status, date, shipped, title, price.
 */
final class Sheet
{
    public const CHANNELS = ['AMAZON', 'NOON'];
    /** the states in which the pieces have left the warehouse */
    public const LEFT = ['out', 'done', 'back'];
    private const SIZES = [
        'S' => 'S', 'SMALL' => 'S', 'M' => 'M', 'MEDIUM' => 'M', 'L' => 'L', 'LARGE' => 'L', 'XL' => 'XL', 'XLARGE' => 'XL',
        '2XL' => '2XL', 'XXL' => '2XL', '2XLARGE' => '2XL', '3XL' => '3XL', 'XXXL' => '3XL', '3XLARGE' => '3XL', '4XL' => '4XL', '4XLARGE' => '4XL',
        '5XL' => '5XL', '5XLARGE' => '5XL',
    ];
    private const NOON_PRICE = ['offer_price', 'invoice_price', 'unit_price', 'selling_price', 'item_price', 'price', 'gmv_lcy'];
    private const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

    /** @return array{0:string,1:string} the code without its size, and the size ('' when it has none) */
    public static function split(string $sku): array
    {
        $s = Js::trim($sku);
        $i = strrpos($s, '-');
        $size = $i ? (self::SIZES[strtoupper(Js::trim(substr($s, $i + 1)))] ?? null) : null;
        return $size !== null ? [substr($s, 0, (int)$i), $size] : [$s, ''];
    }

    private static function cell(array $r, int $i): string
    {
        return $i < 0 ? '' : Js::trim($r[$i] ?? '');
    }

    /** @return array<int,string> */
    private static function head(array $g): array
    {
        return array_map([Js::class, 'trim'], array_values((array)($g[0] ?? [])));
    }

    /** @return array<string,int> column of each needed header */
    private static function header(array $g, array $need, string $name): array
    {
        $h = self::head($g);
        $ix = [];
        $miss = [];
        foreach ($need as $k) {
            $i = array_search($k, $h, true);
            $ix[$k] = $i === false ? -1 : (int)$i;
            if ($i === false) {
                $miss[] = $k;
            }
        }
        if ($miss) {
            throw new \RuntimeException("شيت $name: الأعمدة دي مش موجودة: " . implode('، ', $miss));
        }
        return $ix;
    }

    private static function col(array $head, string $k): int
    {
        $i = array_search($k, $head, true);
        return $i === false ? -1 : (int)$i;
    }

    public static function amazonState(string $status): string
    {
        $s = strtolower($status);
        return match (true) {
            str_starts_with($s, 'cancel') => 'cancel',
            str_starts_with($s, 'pending') || $s === 'unshipped' => 'pending',
            (bool)preg_match('/returned|returning|rejected/', $s) => 'back',
            str_contains($s, 'delivered to buyer') => 'done',
            default => 'out',
        };
    }

    public static function noonState(string $status, string $shippedAt): string
    {
        $s = strtolower($status);
        return match (true) {
            str_starts_with($s, 'cancel') => 'cancel',
            $s === 'delivered' => 'done',
            $s === 'cir' || (bool)preg_match('/could not be delivered|return/', $s) => 'back',
            in_array($s, ['processing', 'created', 'confirmed'], true) => $shippedAt !== '' ? 'out' : 'pending',
            default => 'out',
        };
    }

    private static function money(string $s): float
    {
        return Js::num(preg_replace('/[^\d.]/', '', $s));
    }

    private static function mdy(string $s): string
    {
        return preg_match('#^(\d{1,2})/(\d{1,2})/(\d{4})#', Js::trim($s), $m) ? sprintf('%s-%02d-%02d', $m[3], $m[1], $m[2]) : '';
    }

    /** a day from what a sheet writes: ISO, «16-Nov-26», «11/16/2026»; '' when it cannot be read */
    public static function day(string $s): string
    {
        $t = Js::trim($s);
        if (preg_match('/^\d{4}-\d{2}-\d{2}/', $t, $m)) {
            return $m[0];
        }
        if (preg_match('#^(\d{1,2})[-\s/]([a-z]{3})[a-z]*[-\s/,]+(\d{2}|\d{4})$#i', $t, $m)) {
            $mo = array_search(strtolower($m[2]), self::MONTHS, true);
            if ($mo !== false) {
                return sprintf('%s-%02d-%02d', strlen($m[3]) === 2 ? '20' . $m[3] : $m[3], $mo + 1, $m[1]);
            }
        }
        return self::mdy($t);
    }

    /** @return array<int,array<string,mixed>> */
    private static function amazon(array $g): array
    {
        $ix = self::header($g, ['amazon-order-id', 'order-item-id', 'purchase-date', 'order-status', 'sku', 'quantity'], 'أمازون');
        $head = self::head($g);
        $name = self::col($head, 'product-name');
        $pr = self::col($head, 'item-price');
        $out = [];
        foreach (array_slice($g, 1) as $r) {
            $order = self::cell($r, $ix['amazon-order-id']);
            $sku = self::cell($r, $ix['sku']);
            if ($order === '' || $sku === '') {
                continue;
            }
            $item = self::cell($r, $ix['order-item-id']);
            $item = $item !== '' ? $item : "$order:$sku";
            $iso = self::cell($r, $ix['purchase-date']);
            $status = self::cell($r, $ix['order-status']);
            $state = self::amazonState($status);
            [$family, $size] = self::split($sku);
            $q = max(0, (int)floor(Js::num(self::cell($r, $ix['quantity']))));   // a cancelled line has quantity 0: still one line that was cancelled
            $out[$item] = ['ch' => 'AMAZON', 'order' => $order, 'item' => $item, 'sku' => $sku, 'family' => $family, 'size' => $size, 'qty' => $q ?: ($state === 'cancel' ? 1 : 0),
                'state' => $state, 'status' => $status, 'date' => $iso !== '' ? Js::textDay($iso) : '', 'shipped' => '', 'title' => self::cell($r, $name), 'price' => self::money(self::cell($r, $pr))];
        }
        return array_values(array_filter($out, static fn($l) => $l['qty'] > 0 && $l['date'] !== ''));
    }

    /** @return array<int,array<string,mixed>> */
    private static function noon(array $g): array
    {
        $ix = self::header($g, ['item_nr', 'partner_sku', 'status', 'order_timestamp'], 'نون');
        $head = self::head($g);
        $shipped = self::col($head, 'shipment_timestamp');
        $pr = -1;
        foreach (self::NOON_PRICE as $k) {
            if (($pr = self::col($head, $k)) >= 0) {
                break;
            }
        }
        $out = [];
        foreach (array_slice($g, 1) as $r) {
            $item = self::cell($r, $ix['item_nr']);
            $sku = self::cell($r, $ix['partner_sku']);
            if ($item === '' || $sku === '') {
                continue;
            }
            [$family, $size] = self::split($sku);
            $status = self::cell($r, $ix['status']);
            $left = self::cell($r, $shipped);
            $out[$item] = ['ch' => 'NOON', 'order' => (string)preg_replace('/-\d+$/', '', $item), 'item' => $item, 'sku' => $sku, 'family' => $family, 'size' => $size, 'qty' => 1,
                'state' => self::noonState($status, $left), 'status' => $status, 'date' => self::mdy(self::cell($r, $ix['order_timestamp'])), 'shipped' => self::mdy($left), 'title' => '', 'price' => self::money(self::cell($r, $pr))];
        }
        return array_values(array_filter($out, static fn($l) => $l['date'] !== ''));
    }

    /** @return array<int,array<string,mixed>> every line of both tabs (throws when a tab lost a column, as the page does) */
    public static function lines(array $sheets): array
    {
        return array_merge(isset($sheets['amazon']) ? self::amazon($sheets['amazon']) : [], isset($sheets['noon']) ? self::noon($sheets['noon']) : []);
    }

    /** Amazon's returns tab. @return array<int,array<string,mixed>> */
    public static function refunds(array $sheets): array
    {
        $g = $sheets['refund'] ?? null;
        if (!is_array($g) || !$g) {
            return [];
        }
        $ix = self::header($g, ['Order ID', 'Merchant SKU', 'Return quantity', 'Return type'], 'المرتجعات');
        $h = self::head($g);
        $out = [];
        foreach (array_slice($g, 1) as $r) {
            $order = self::cell($r, $ix['Order ID']);
            $sku = self::cell($r, $ix['Merchant SKU']);
            if ($order !== '' && $sku !== '') {
                $out[] = ['order' => $order, 'sku' => $sku, 'qty' => max(1, (int)floor(Js::num(self::cell($r, $ix['Return quantity'])) ?: 1)), 'type' => self::cell($r, $ix['Return type']),
                    'tracking' => self::cell($r, self::col($h, 'Tracking ID')), 'requested' => self::cell($r, self::col($h, 'Return request date')), 'reason' => self::cell($r, self::col($h, 'Return reason'))];
            }
        }
        return $out;
    }

    /** the version of a recipe for an order of that day */
    public static function version(?array $recipe, string $date): ?array
    {
        $v = null;
        foreach ($recipe['versions'] ?? [] as $x) {
            if ((string)$x['from'] <= $date && ($v === null || (string)$x['from'] >= (string)$v['from'])) {
                $v = $x;
            }
        }
        return $v ?? ($recipe['versions'][0] ?? null);
    }

    public static function piecesOf(array $lines): int
    {
        return (int)array_sum(array_column($lines, 'qty'));
    }

    /**
     * Every line as catalog pieces. What cannot be turned (no recipe, no size, not in the catalog) is reported, never guessed.
     * @param array<string,array> $recipes by «CHANNEL|family»  @param array<string,mixed> $has catalog items by id
     * @return array{pieces:array,waiting:array,noSize:array,missing:array<string,int>}
     */
    public static function expand(array $lines, array $recipes, array $has): array
    {
        $o = ['pieces' => [], 'waiting' => [], 'noSize' => [], 'missing' => []];
        foreach ($lines as $l) {
            $v = self::version($recipes[$l['ch'] . '|' . $l['family']] ?? null, $l['date']);
            if ($v === null) {
                $o['waiting'][] = $l;
                continue;
            }
            if ($l['size'] === '') {
                $o['noSize'][] = $l;
                continue;
            }
            foreach ($v['lines'] as $x) {
                $id = "{$x['model']}-{$x['color']}-{$l['size']}";
                if (!isset($has[$id])) {
                    $o['missing'][$id] = ($o['missing'][$id] ?? 0) + $x['qty'] * $l['qty'];
                    continue;
                }
                $o['pieces'][] = ['sku' => $id, 'ch' => $l['ch'], 'date' => $l['date'], 'qty' => $x['qty'] * $l['qty'], 'state' => $l['state'], 'order' => $l['order']];
            }
        }
        return $o;
    }

    /** orders recorded here as left that the sheet does not have, as pieces */
    public static function recorded(array $posts, array $lines): array
    {
        $in = [];
        foreach ($lines as $l) {
            $in[$l['ch'] . '|' . $l['item']] = true;
        }
        $out = [];
        foreach ($posts as $p) {
            if (!isset($in[$p['ch'] . '|' . $p['item']])) {
                foreach ($p['pieces'] as $x) {
                    $out[] = ['sku' => $x['sku'], 'ch' => $p['ch'], 'date' => $p['date'], 'qty' => $x['qty'], 'state' => 'out', 'order' => $p['order']];
                }
            }
        }
        return $out;
    }

    /** What the marketplaces ask of each item over the last $days days, and what is sold but still on the shelf. */
    public static function demand(array $pieces, string $today, int $days, string $pendingFrom): array
    {
        $from = Js::addDays($today, -($days - 1));
        $by = ['AMAZON' => [], 'NOON' => []];
        $tot = $pending = [];
        $first = '';
        foreach ($pieces as $p) {
            if ($p['state'] === 'cancel') {
                continue;
            }
            if ($p['state'] === 'pending' && $p['date'] >= $pendingFrom) {
                $pending[$p['sku']] = ($pending[$p['sku']] ?? 0) + $p['qty'];
            }
            if ($p['date'] < $from || $p['date'] > $today) {
                continue;
            }
            $by[$p['ch']][$p['sku']] = ($by[$p['ch']][$p['sku']] ?? 0) + $p['qty'];
            $tot[$p['sku']] = ($tot[$p['sku']] ?? 0) + $p['qty'];
            if ($first === '' || $p['date'] < $first) {
                $first = $p['date'];
            }
        }
        $span = $first !== '' ? max(1, Js::dayDiff($first, $today) + 1) : 1;
        return ['byCh' => $by, 'velocity' => array_map(static fn($n) => $n / $span, $tot), 'pending' => $pending, 'span' => $span];
    }

    // ---------------------------------------------------------------- the marketplace page

    /** codes sold that have no recipe yet, the busiest first */
    public static function unconfirmed(array $lines, array $recipes): array
    {
        $m = [];
        foreach ($lines as $l) {
            $id = $l['ch'] . '|' . $l['family'];
            if (isset($recipes[$id])) {
                continue;
            }
            $m[$id] ??= ['ch' => $l['ch'], 'family' => $l['family'], 'sizes' => [], 'lines' => 0, 'title' => '', 'example' => $l['sku'], 'last' => ''];
            if ($l['size'] !== '' && !in_array($l['size'], $m[$id]['sizes'], true)) {
                $m[$id]['sizes'][] = $l['size'];
            }
            if ($l['state'] !== 'cancel') {
                $m[$id]['lines']++;
            }
            if ($l['date'] >= $m[$id]['last']) {
                $m[$id]['last'] = $l['date'];
                if ($l['title'] !== '') {
                    $m[$id]['title'] = $l['title'];
                }
            }
        }
        usort($m, static fn($a, $b) => $b['lines'] <=> $a['lines'] ?: strcmp($b['last'], $a['last']));
        return $m;
    }

    /** every order with its lines and the state most of them are in */
    private static function orders(array $lines): array
    {
        $m = [];
        foreach ($lines as $l) {
            $m[$l['ch'] . '|' . $l['order']][] = $l;
        }
        $out = [];
        foreach ($m as $ls) {
            $n = array_count_values(array_column($ls, 'state'));
            arsort($n);   // stable: the first state seen wins a tie
            $ship = '';
            foreach ($ls as $l) {
                if ($l['shipped'] !== '') {
                    $ship = $l['shipped'];
                    break;
                }
            }
            $out[] = ['ch' => $ls[0]['ch'], 'order' => $ls[0]['order'], 'date' => $ls[0]['date'], 'shipped' => $ship, 'state' => (string)array_key_first($n), 'lines' => $ls];
        }
        return $out;
    }

    private static function pcs(array $lines, array $recipes): int
    {
        $n = 0;
        foreach ($lines as $l) {
            $v = $l['state'] === 'cancel' ? null : self::version($recipes[$l['ch'] . '|' . $l['family']] ?? null, $l['date']);
            $n += $v ? self::piecesOf($v['lines']) * $l['qty'] : 0;
        }
        return $n;
    }

    /** orders, pieces, sales and states of each channel between two order days */
    public static function counts(array $lines, string $from, string $to, array $recipes): array
    {
        $out = [];
        foreach (self::CHANNELS as $ch) {
            $r = ['orders' => 0, 'pieces' => 0, 'unknown' => 0, 'byState' => ['cancel' => 0, 'pending' => 0, 'out' => 0, 'done' => 0, 'back' => 0], 'sales' => 0.0, 'priced' => false];
            foreach (self::orders(array_values(array_filter($lines, static fn($l) => $l['ch'] === $ch && $l['date'] >= $from && $l['date'] <= $to))) as $o) {
                $r['byState'][$o['state']]++;
                $kept = array_filter($o['lines'], static fn($l) => $l['state'] !== 'cancel');
                $r['orders'] += $kept ? 1 : 0;
                foreach ($kept as $l) {
                    $r['sales'] += $l['price'];
                    $r['priced'] = $r['priced'] || $l['price'] > 0;
                    $v = self::version($recipes[$l['ch'] . '|' . $l['family']] ?? null, $l['date']);
                    $v ? $r['pieces'] += self::piecesOf($v['lines']) * $l['qty'] : $r['unknown']++;
                }
            }
            $r['sales'] = Js::round($r['sales']);
            $out[$ch] = $r;
        }
        return $out;
    }

    /** what each channel did on one day, and what older orders still wait (over 3 days: the sheet was not refreshed for them) */
    public static function dayFlow(array $lines, array $recipes, string $day): array
    {
        $stale = Js::addDays($day, -3);
        $z = ['orders' => 0, 'left' => 0, 'waiting' => 0, 'cancelled' => 0, 'pieces' => 0, 'leftPieces' => 0, 'waitPieces' => 0, 'older' => 0, 'olderPieces' => 0, 'stale' => 0];
        $out = ['AMAZON' => $z, 'NOON' => $z];
        foreach (self::orders($lines) as $o) {
            $f = &$out[$o['ch']];
            $p = self::pcs($o['lines'], $recipes);
            if ($o['date'] === $day) {
                if ($o['state'] === 'cancel') {
                    $f['cancelled']++;
                } else {
                    $w = $o['state'] === 'pending';
                    $f['orders']++;
                    $f['pieces'] += $p;
                    $f[$w ? 'waiting' : 'left']++;
                    $f[$w ? 'waitPieces' : 'leftPieces'] += $p;
                }
            } elseif ($o['date'] < $day && $o['state'] === 'pending') {
                if ($o['date'] >= $stale) {
                    $f['older']++;
                    $f['olderPieces'] += $p;
                } else {
                    $f['stale']++;
                }
            }
            unset($f);
        }
        return $out;
    }

    /** orders asked, left and cancelled between two order days */
    public static function window(array $lines, string $from, string $to): array
    {
        $r = ['orders' => 0, 'shipped' => 0, 'cancelled' => 0];
        foreach (self::orders($lines) as $o) {
            if ($o['date'] < $from || $o['date'] > $to) {
                continue;
            }
            if ($o['state'] === 'cancel') {
                $r['cancelled']++;
                continue;
            }
            $r['orders']++;
            $r['shipped'] += in_array($o['state'], self::LEFT, true) ? 1 : 0;
        }
        return $r;
    }

    /** orders asked (by order day) and that left (noon: its shipping day, Amazon: its order day) for each day of a period */
    public static function daily(array $lines, array $recipes, string $from, int $days): array
    {
        $z = ['AMAZON' => 0, 'NOON' => 0];
        $rows = [];
        for ($i = 0; $i < $days; $i++) {
            $rows[Js::addDays($from, $i)] = ['req' => $z, 'pcs' => $z, 'ship' => $z, 'shipPcs' => $z];
        }
        foreach (self::orders($lines) as $o) {
            if ($o['state'] === 'cancel') {
                continue;
            }
            $p = self::pcs($o['lines'], $recipes);
            if (isset($rows[$o['date']])) {
                $rows[$o['date']]['req'][$o['ch']]++;
                $rows[$o['date']]['pcs'][$o['ch']] += $p;
            }
            $s = $o['shipped'] !== '' ? $o['shipped'] : $o['date'];
            if (in_array($o['state'], self::LEFT, true) && isset($rows[$s])) {
                $rows[$s]['ship'][$o['ch']]++;
                $rows[$s]['shipPcs'][$o['ch']] += $p;
            }
        }
        return $rows;
    }

    /** the orders that left between two days, each with its day and pieces */
    public static function left(array $lines, array $recipes, string $from, string $to): array
    {
        $out = [];
        foreach (self::orders($lines) as $o) {
            $day = $o['shipped'] !== '' ? $o['shipped'] : $o['date'];
            if (in_array($o['state'], self::LEFT, true) && $day >= $from && $day <= $to) {
                $out[] = ['ch' => $o['ch'], 'order' => $o['order'], 'day' => $day, 'pieces' => self::pcs($o['lines'], $recipes)];
            }
        }
        return $out;
    }

    /** lines that left and that the sheet says come back, not handled yet, the newest first. @param array<string,array> $posts by id */
    public static function returns(array $lines, array $refunds, array $posts): array
    {
        $out = $by = [];
        $add = static function (array $l, string $kind, int $qty, string $status, string $date, string $reason) use (&$out, $posts): void {
            $id = $l['ch'] . '|' . $l['item'];
            $p = $posts[$id] ?? null;
            if ($p === null || !empty($p['ret']) || !empty($p['wait'])) {
                return;
            }
            $q = min(max(1, $qty), (int)$p['qty']);
            if (isset($out[$id]) && $out[$id]['qty'] >= $q) {
                return;
            }
            $pieces = [];
            foreach ($p['pieces'] as $x) {
                $n = Js::round($x['qty'] * $q / max(1, $p['qty']));
                if ($n > 0) {
                    $pieces[] = ['sku' => $x['sku'], 'qty' => $n];
                }
            }
            $out[$id] = ['ch' => $l['ch'], 'order' => $l['order'], 'code' => $l['sku'], 'kind' => $kind, 'qty' => $q, 'of' => (int)$p['qty'], 'pieces' => $pieces, 'status' => $status, 'date' => $date, 'reason' => $reason,
                'count' => is_array($p['count'] ?? null) ? (string)($p['count']['state'] ?? '') : null];
        };
        foreach ($lines as $l) {
            if ($l['ch'] === 'AMAZON') {
                $by[$l['order'] . '|' . $l['sku']] = $l;
            }
            if ($l['state'] === 'back') {
                $add($l, $l['ch'] === 'NOON' && strtolower($l['status']) === 'cir' ? 'customer' : 'rto', $l['qty'], $l['status'], $l['date'], '');
            }
        }
        foreach ($refunds as $r) {
            $l = $by[$r['order'] . '|' . $r['sku']] ?? null;
            if ($l !== null && ($r['tracking'] !== '' || preg_match('/c-returns/i', $r['type']))) {   // no label and no customer return: nothing comes back
                $add($l, 'customer', $r['qty'], 'Refund', self::day($r['requested']) ?: $r['requested'], $r['reason']);
            }
        }
        usort($out, static fn($a, $b) => strcmp($b['date'], $a['date']));
        return $out;
    }
}
