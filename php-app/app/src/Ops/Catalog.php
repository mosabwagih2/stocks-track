<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Database;

/**
 * Item names for messages, the way the app (and Vendoor) shows them: "SH2 · اسود · 2XL".
 * Reads the catalog the app keeps (meta "cat": added items, colours); the built-in items are named from their code
 * (MODEL-COLOUR-SIZE) with the built-in colour names.
 */
final class Catalog
{
    private const COLORS = [
        'BLK' => 'اسود', 'WHT' => 'ابيض', 'RED' => 'احمر', 'BEG' => 'بيج', 'GRY' => 'رمادي', 'ORG' => 'برتقالي', 'OLV' => 'زيتى',
        'FUC' => 'فوشيا', 'YEL' => 'اصفر', 'MNT' => 'مينت جرين', 'BBL' => 'بيبي بلو', 'NVY' => 'كحلي', 'PNK' => 'بينك', 'SAL' => 'سيمون',
        'ROS' => 'روز', 'RBK' => 'احمر تطعيم اسود',
    ];

    /** @var array{skus:array<string,array{0:string,1:string,2:string}>,colors:array<string,string>,ren:array<string,string>}|null */
    private static ?array $cat = null;

    public static function reset(): void
    {
        self::$cat = null;
    }

    private static function cat(): array
    {
        if (self::$cat !== null) {
            return self::$cat;
        }
        $raw = json_decode((string)(Database::value("SELECT v FROM meta WHERE k = 'cat'") ?? 'null'), true);
        $skus = [];
        $colors = self::COLORS;
        $ren = is_array($raw) ? (array)($raw['ren'] ?? []) : [];   // renamed models: first code => present code
        if (is_array($raw)) {
            foreach ((array)($raw['colors'] ?? []) as $c) {
                if (is_array($c) && isset($c['code'], $c['ar'])) {
                    $colors[(string)$c['code']] = (string)$c['ar'];
                }
            }
            foreach ((array)($raw['skus'] ?? []) as $k) {
                if (is_array($k) && isset($k['id'])) {
                    $skus[(string)$k['id']] = [(string)($k['m'] ?? ''), (string)($k['c'] ?? ''), (string)($k['s'] ?? '')];
                }
            }
        }
        return self::$cat = ['skus' => $skus, 'colors' => $colors, 'ren' => $ren];
    }

    public static function label(string $sku): string
    {
        $c = self::cat();
        if (isset($c['skus'][$sku])) {
            [$m, $col, $s] = $c['skus'][$sku];
            return ($c['ren'][$m] ?? $m) . " · $col · $s";
        }
        $p = explode('-', $sku);
        if (count($p) >= 3) {
            $size = array_pop($p);
            $code = array_pop($p);
            $m = implode('-', $p);
            return ($c['ren'][$m] ?? $m) . ' · ' . ($c['colors'][$code] ?? $code) . ' · ' . $size;
        }
        return $sku;
    }
}
