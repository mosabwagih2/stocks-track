<?php
declare(strict_types=1);

namespace Femini\Market;

use Femini\Database;

/**
 * Amazon / noon orders kept for good, each with its history, like the shop's orders: when the system first saw it, when its
 * state changed (pending → shipped → delivered / returned / cancelled …) and any other column of the sheet that changed.
 * record() runs on every refresh of the sales sheet (the cron, every 10 minutes), so a change is dated to within 10 minutes;
 * the sheet's own times (purchase, last update, shipment) are kept with each line too.
 *
 * Customer data is never stored: every column about the buyer or the address is dropped before anything is kept.
 */
final class MarketOrders
{
    /** columns never kept (buyer, recipient, address, phone, e-mail) — the product's name stays */
    private const PRIVATE = '/(buyer|recipient|customer|e-?mail|phone|mobile|address|ship-?city|ship-?state|ship-?postal|postal|zip|(^|[-_ ])name$|first_?name|last_?name|full_?name)/i';

    /** @return array{orders:int,new:int,changed:int} */
    public static function record(array $sheet, ?string $now = null): array
    {
        $now ??= gmdate('Y-m-d H:i:s');
        $orders = self::orders($sheet);
        $have = [];
        foreach (Database::all('SELECT ch, order_id, hash FROM mk_orders') as $r) {
            $have[$r['ch'] . '|' . $r['order_id']] = $r['hash'];
        }
        $new = 0;
        $changed = 0;
        foreach ($orders as $key => $o) {
            $json = json_encode($o, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $hash = sha1((string)$json);
            if (($have[$key] ?? null) === $hash) {
                continue;
            }
            $status = mb_substr(implode('، ', array_values(array_unique(array_map(static fn($l) => (string)$l['status'], $o['lines'])))), 0, 200);
            if (!isset($have[$key])) {
                $events = [['at' => $now, 'k' => 'new', 'status' => $status]];
                Database::run('INSERT INTO mk_orders (ch, order_id, ordered_on, status, hash, payload, events, first_seen, last_change) VALUES (?,?,?,?,?,?,?,?,?)',
                    [$o['ch'], $o['order'], $o['day'] ?: null, $status, $hash, $json, json_encode($events, JSON_UNESCAPED_UNICODE), $now, $now]);
                $new++;
                continue;
            }
            $row = Database::one('SELECT payload, events FROM mk_orders WHERE ch = ? AND order_id = ?', [$o['ch'], $o['order']]);
            $old = json_decode((string)($row['payload'] ?? '{}'), true) ?: [];
            $events = json_decode((string)($row['events'] ?? '[]'), true) ?: [];
            foreach (self::diff($old, $o) as $e) {
                $events[] = ['at' => $now] + $e;
            }
            // lines the sheet no longer shows stay as they were (the sheet only holds recent orders)
            $o['lines'] += (array)($old['lines'] ?? []);
            $json = json_encode($o, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            Database::run('UPDATE mk_orders SET ordered_on = ?, status = ?, hash = ?, payload = ?, events = ?, last_change = ? WHERE ch = ? AND order_id = ?',
                [$o['day'] ?: null, $status, $hash, $json, json_encode($events, JSON_UNESCAPED_UNICODE), $now, $o['ch'], $o['order']]);
            $changed++;
        }
        return ['orders' => count($orders), 'new' => $new, 'changed' => $changed];
    }

    /** what changed in one order: a new line, a line's state, or any other column */
    private static function diff(array $old, array $o): array
    {
        $out = [];
        foreach ($o['lines'] as $item => $l) {
            $was = $old['lines'][$item] ?? null;
            if ($was === null) {
                $out[] = ['k' => 'line', 'item' => (string)$item, 'sku' => $l['sku'], 'status' => $l['status']];
                continue;
            }
            if (($was['status'] ?? '') !== $l['status']) {
                $out[] = ['k' => 'status', 'item' => (string)$item, 'sku' => $l['sku'], 'from' => (string)($was['status'] ?? ''), 'to' => $l['status']];
            }
            foreach ($l['raw'] as $f => $v) {
                $before = (string)($was['raw'][$f] ?? '');
                if ($before !== (string)$v && !in_array($f, ['order-status', 'status'], true)) {
                    $out[] = ['k' => 'field', 'item' => (string)$item, 'f' => (string)$f, 'from' => $before, 'to' => (string)$v];
                }
            }
        }
        return $out;
    }

    /** The sheet's rows as orders: ch|order => {ch, order, day, ordered, lines: item => {sku, qty, status, raw}} */
    public static function orders(array $sheet): array
    {
        $out = [];
        $cairo = new \DateTimeZone('Africa/Cairo');
        foreach (['amazon' => 'AMAZON', 'noon' => 'NOON'] as $tab => $ch) {
            $g = $sheet[$tab] ?? null;
            if (!is_array($g) || count($g) < 2) {
                continue;
            }
            $head = array_map(static fn($x) => trim((string)$x), (array)$g[0]);
            foreach (array_slice($g, 1) as $r) {
                $raw = [];
                foreach ($head as $i => $h) {
                    if ($h === '' || (preg_match(self::PRIVATE, $h) && !preg_match('/^(product|item|brand)[-_ ]?(name|title)$/i', $h))) {
                        continue;
                    }
                    $v = trim((string)($r[$i] ?? ''));
                    if ($v !== '') {
                        $raw[$h] = mb_substr($v, 0, 300);
                    }
                }
                if ($ch === 'AMAZON') {
                    $order = $raw['amazon-order-id'] ?? '';
                    $sku = $raw['sku'] ?? '';
                    $item = ($raw['order-item-id'] ?? '') ?: "$order:$sku";
                    $status = $raw['order-status'] ?? '';
                    $qty = (int)($raw['quantity'] ?? 0);
                    $ordered = $raw['purchase-date'] ?? '';
                    try {
                        $day = $ordered === '' ? '' : (new \DateTimeImmutable($ordered))->setTimezone($cairo)->format('Y-m-d');
                    } catch (\Throwable) {
                        $day = '';
                    }
                } else {
                    $item = $raw['item_nr'] ?? '';
                    $order = (string)preg_replace('/-\d+$/', '', $item);
                    $sku = $raw['partner_sku'] ?? '';
                    $status = $raw['status'] ?? '';
                    $qty = 1;
                    $ordered = $raw['order_timestamp'] ?? '';
                    $day = preg_match('#^(\d{1,2})/(\d{1,2})/(\d{4})#', $ordered, $m) ? sprintf('%04d-%02d-%02d', (int)$m[3], (int)$m[1], (int)$m[2]) : '';
                }
                if ($order === '' || $sku === '' || strlen($order) > 80) {
                    continue;
                }
                $key = "$ch|$order";
                $out[$key] ??= ['ch' => $ch, 'order' => $order, 'day' => $day, 'ordered' => $ordered, 'lines' => []];
                $out[$key]['lines'][$item] = ['sku' => $sku, 'qty' => $qty, 'status' => $status, 'raw' => $raw];
            }
        }
        foreach ($out as &$o) {
            ksort($o['lines']);
        }
        return $out;
    }

    /** columns about money (prices, taxes, fees): sent only to whoever sees money */
    private const MONEY = '/(price|tax|amount|gmv|total|fee|discount|promotion|value|cost|payout)/i';
    /** noon's price column, the first of these the line has (the same list as the app: domain/market.ts NOON_PRICE) */
    private const NOON_PRICE = ['offer_price', 'invoice_price', 'unit_price', 'selling_price', 'item_price', 'price', 'gmv_lcy'];

    /** what an order sold for (lines not cancelled), in pounds; null when the sheet has no price */
    private static function total(string $ch, array $lines): ?float
    {
        $sum = null;
        foreach ($lines as $l) {
            if (preg_match('/cancel/i', (string)($l['status'] ?? ''))) {
                continue;
            }
            $raw = (array)($l['raw'] ?? []);
            $v = null;
            foreach ($ch === 'AMAZON' ? ['item-price'] : self::NOON_PRICE as $k) {
                if (isset($raw[$k]) && $raw[$k] !== '') {
                    $v = (float)preg_replace('/[^\d.]/', '', (string)$raw[$k]);
                    break;
                }
            }
            if ($v !== null) {
                $sum = ($sum ?? 0) + $v;
            }
        }
        return $sum;
    }

    private static function hideMoney(array $lines): array
    {
        foreach ($lines as &$l) {
            $l['raw'] = array_filter((array)($l['raw'] ?? []), static fn($k) => !preg_match(self::MONEY, (string)$k), ARRAY_FILTER_USE_KEY);
        }
        return $lines;
    }

    /** the newest orders (by order day), optionally one channel, or matching an order number / code */
    public static function list(string $q, string $ch, int $limit, bool $money = false): array
    {
        $where = [];
        $args = [];
        if (in_array($ch, ['AMAZON', 'NOON'], true)) {
            $where[] = 'ch = ?';
            $args[] = $ch;
        }
        if ($q !== '') {
            $where[] = '(order_id LIKE ? OR payload LIKE ?)';
            $like = '%' . addcslashes($q, '%_\\') . '%';
            $args[] = $like;
            $args[] = $like;
        }
        $rows = Database::all('SELECT ch, order_id, ordered_on, status, payload, events, first_seen, last_change FROM mk_orders'
            . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY ordered_on DESC, first_seen DESC LIMIT ' . max(1, min(500, $limit)), $args);
        return array_map(static function (array $r) use ($money): array {
            $p = json_decode((string)$r['payload'], true) ?: [];
            return ($money ? ['total' => self::total($r['ch'], (array)($p['lines'] ?? []))] : []) + ['ch' => $r['ch'], 'order' => $r['order_id'], 'day' => $r['ordered_on'], 'status' => $r['status'],
                'firstSeen' => $r['first_seen'], 'lastChange' => $r['last_change'], 'events' => count(json_decode((string)$r['events'], true) ?: []),
                'lines' => array_map(static fn($item, $l) => ['item' => (string)$item, 'sku' => $l['sku'], 'qty' => $l['qty'], 'status' => $l['status'], 'shipped' => (string)($l['raw']['shipment_timestamp'] ?? '')], array_keys($p['lines'] ?? []), $p['lines'] ?? [])];
        }, $rows);
    }

    public static function one(string $ch, string $order, bool $money = false): ?array
    {
        $r = Database::one('SELECT ch, order_id, ordered_on, status, payload, events, first_seen, last_change FROM mk_orders WHERE ch = ? AND order_id = ?', [$ch, $order]);
        if ($r === null) {
            return null;
        }
        $p = json_decode((string)$r['payload'], true) ?: [];
        $lines = (array)($p['lines'] ?? []);
        return ($money ? ['total' => self::total($r['ch'], $lines)] : []) + ['ch' => $r['ch'], 'order' => $r['order_id'], 'day' => $r['ordered_on'], 'ordered' => $p['ordered'] ?? '', 'status' => $r['status'],
            'firstSeen' => $r['first_seen'], 'lastChange' => $r['last_change'], 'lines' => $money ? $lines : self::hideMoney($lines),
            'events' => array_values(array_filter(json_decode((string)$r['events'], true) ?: [], static fn($e) => $money || ($e['k'] ?? '') !== 'field' || !preg_match(self::MONEY, (string)($e['f'] ?? ''))))];
    }
}
