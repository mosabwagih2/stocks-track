<?php
declare(strict_types=1);

namespace Femini\Market;

use Femini\Database;

/**
 * Amazon / noon demand for the server's daily shortage report: the same rules as the app (lovable-v2 domain/market.ts):
 * the sales sheet's lines, each code turned into catalog pieces with its confirmed recipe (collection "mkrec", the version of
 * the order's day), cancelled lines out. Read only, from the copy the cron keeps.
 */
final class MarketDemand
{
    private const SIZES = [
        'S' => 'S', 'SMALL' => 'S', 'M' => 'M', 'MEDIUM' => 'M', 'L' => 'L', 'LARGE' => 'L', 'XL' => 'XL', 'XLARGE' => 'XL',
        '2XL' => '2XL', 'XXL' => '2XL', '2XLARGE' => '2XL', '3XL' => '3XL', 'XXXL' => '3XL', '3XLARGE' => '3XL',
        '4XL' => '4XL', '4XLARGE' => '4XL', '5XL' => '5XL', '5XLARGE' => '5XL',
    ];

    /**
     * @return array{rate: array<string,float>, pending: array<string,int>} pieces per day per item over the last 14 days, and
     *         pieces of orders still waiting to leave (from the last 3 days: older ones mean the sheet was not refreshed)
     */
    public static function forDay(string $today): array
    {
        $empty = ['rate' => [], 'pending' => []];
        $sheet = SalesSheet::cached();
        if ($sheet === null) {
            return $empty;
        }
        $recipes = [];
        foreach (Database::all("SELECT payload FROM coll_rows WHERE coll = 'mkrec' AND gone = 0") as $r) {
            $x = json_decode((string)$r['payload'], true);
            if (is_array($x) && isset($x['id'], $x['versions']) && is_array($x['versions'])) {
                $recipes[(string)$x['id']] = $x['versions'];
            }
        }
        if (!$recipes) {
            return $empty;
        }
        $from = (new \DateTimeImmutable($today))->modify('-13 days')->format('Y-m-d');
        $staleFrom = (new \DateTimeImmutable($today))->modify('-3 days')->format('Y-m-d');
        $count = [];
        $pending = [];
        $first = null;
        foreach (self::lines($sheet) as [$ch, $sku, $qty, $state, $date]) {
            if ($state === 'cancel' || $date === '') {
                continue;
            }
            $i = strrpos($sku, '-');
            $size = $i ? (self::SIZES[strtoupper(substr($sku, $i + 1))] ?? null) : null;
            if ($size === null) {
                continue;
            }
            $v = self::versionFor($recipes["$ch|" . substr($sku, 0, $i)] ?? null, $date);
            if ($v === null) {
                continue;
            }
            foreach ((array)($v['lines'] ?? []) as $l) {
                $id = ($l['model'] ?? '') . '-' . ($l['color'] ?? '') . '-' . $size;
                $n = (int)($l['qty'] ?? 0) * $qty;
                if ($n <= 0) {
                    continue;
                }
                if ($state === 'pending' && $date >= $staleFrom) {
                    $pending[$id] = ($pending[$id] ?? 0) + $n;
                }
                if ($date >= $from && $date <= $today) {
                    $count[$id] = ($count[$id] ?? 0) + $n;
                    $first = $first === null || $date < $first ? $date : $first;
                }
            }
        }
        $span = $first === null ? 1 : max(1, (int)round((strtotime($today) - strtotime($first)) / 86400) + 1);
        return ['rate' => array_map(static fn($c) => $c / $span, $count), 'pending' => $pending];
    }

    /** @return \Generator<array{0:string,1:string,2:int,3:string,4:string}> channel, code, quantity, state, Cairo day */
    private static function lines(array $sheet): \Generator
    {
        $cairo = new \DateTimeZone('Africa/Cairo');
        $g = $sheet['amazon'] ?? null;
        if (is_array($g) && $g) {
            $h = array_flip(array_map(static fn($x) => trim((string)$x), (array)$g[0]));
            $seen = [];
            foreach (array_slice($g, 1) as $r) {
                $sku = trim((string)($r[$h['sku'] ?? -1] ?? ''));
                $item = trim((string)($r[$h['order-item-id'] ?? -1] ?? ''));
                $iso = trim((string)($r[$h['purchase-date'] ?? -1] ?? ''));
                if ($sku === '' || $iso === '' || ($item !== '' && isset($seen[$item]))) {
                    continue;
                }
                $seen[$item] = true;
                $state = self::amazonState(trim((string)($r[$h['order-status'] ?? -1] ?? '')));
                $qty = max(0, (int)($r[$h['quantity'] ?? -1] ?? 0));
                try {
                    $day = (new \DateTimeImmutable($iso))->setTimezone($cairo)->format('Y-m-d');
                } catch (\Throwable) {
                    continue;
                }
                if ($qty > 0) {
                    yield ['AMAZON', $sku, $qty, $state, $day];
                }
            }
        }
        $g = $sheet['noon'] ?? null;
        if (is_array($g) && $g) {
            $h = array_flip(array_map(static fn($x) => trim((string)$x), (array)$g[0]));
            $seen = [];
            foreach (array_slice($g, 1) as $r) {
                $sku = trim((string)($r[$h['partner_sku'] ?? -1] ?? ''));
                $item = trim((string)($r[$h['item_nr'] ?? -1] ?? ''));
                if ($sku === '' || $item === '' || isset($seen[$item])) {
                    continue;
                }
                $seen[$item] = true;
                $shipped = trim((string)($r[$h['shipment_timestamp'] ?? -1] ?? ''));
                $state = self::noonState(trim((string)($r[$h['status'] ?? -1] ?? '')), $shipped);
                if (!preg_match('#^(\d{1,2})/(\d{1,2})/(\d{4})#', trim((string)($r[$h['order_timestamp'] ?? -1] ?? '')), $m)) {
                    continue;
                }
                yield ['NOON', $sku, 1, $state, sprintf('%04d-%02d-%02d', (int)$m[3], (int)$m[1], (int)$m[2])];
            }
        }
    }

    private static function amazonState(string $s): string
    {
        $s = strtolower($s);
        if (str_starts_with($s, 'cancel')) {
            return 'cancel';
        }
        if (str_starts_with($s, 'pending') || $s === 'unshipped') {
            return 'pending';
        }
        return 'out';
    }

    private static function noonState(string $s, string $shipped): string
    {
        $s = strtolower($s);
        if (str_starts_with($s, 'cancel')) {
            return 'cancel';
        }
        if (in_array($s, ['processing', 'created', 'confirmed'], true) && $shipped === '') {
            return 'pending';
        }
        return 'out';
    }

    /** the recipe version that applies to an order of that day (the latest one starting on or before it) */
    private static function versionFor(?array $versions, string $date): ?array
    {
        if (!$versions) {
            return null;
        }
        $best = null;
        foreach ($versions as $v) {
            $f = (string)($v['from'] ?? '');
            if ($f <= $date && ($best === null || $f >= (string)($best['from'] ?? ''))) {
                $best = $v;
            }
        }
        return $best ?? $versions[0];
    }
}
