<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Market\MarketDemand;
use Femini\Database;
use Femini\Sync\Restore;

/**
 * The background work, run by the cron job (php tools/tick.php, every 5 minutes) and, as a fallback when there is no
 * cron, right after the app's notification check has answered. Each part is throttled, so running it often is harmless.
 *   - send notices to Telegram / phones (every run)
 *   - today's automatic backup (checked hourly; made once per day)
 *   - alerts: a day left open, stock below zero, people who did not check in, tickets nobody touched for 3 days (every 15 min)
 *   - clean old activity and notices (daily)
 */
final class Tick
{
    /** @return array<string,mixed> what was done */
    public static function run(bool $cron): array
    {
        $out = [];
        if ($cron) {
            Kv::set('tick.cron', time());
        }
        $out['sent'] = Notify::deliver();
        Kv::throttle('backup', 3600, static function () use (&$out): void {
            try {
                $out['backup'] = Restore::daily() ?? 'exists';
                Kv::set('backup.last', ['at' => gmdate('c'), 'ok' => true, 'name' => $out['backup']]);
            } catch (\Throwable $e) {
                $out['backup'] = 'failed';
                Kv::set('backup.last', ['at' => gmdate('c'), 'ok' => false, 'error' => mb_substr($e->getMessage(), 0, 200)]);
                Notify::send(Notify::admins(), 'backup', 'النسخة الاحتياطية اليومية فشلت', mb_substr($e->getMessage(), 0, 200), '/settings', 'backup-fail-' . gmdate('Y-m-d'));
            }
        });
        Kv::throttle('alerts', 900, static function () use (&$out): void {
            $out['alerts'] = self::alerts();
        });
        Kv::throttle('prune', 86400, static function (): void {
            Activity::prune();
        });
        $out['sent'] += Notify::deliver();
        return $out;
    }

    private static function cairo(): \DateTimeImmutable
    {
        return new \DateTimeImmutable('now', new \DateTimeZone('Africa/Cairo'));
    }

    /** @return int notices written */
    public static function alerts(): int
    {
        $n = 0;
        $now = self::cairo();
        $today = $now->format('Y-m-d');
        $yesterday = $now->modify('-1 day')->format('Y-m-d');

        // 1. a day left open: after 11:00, yesterday (or older) is not closed yet
        $lock = json_decode((string)(Database::value("SELECT v FROM meta WHERE k = 'lock'") ?? '""'), true);
        $hasMoves = (int)Database::value('SELECT COUNT(*) FROM moves') > 0;
        if ($hasMoves && (int)$now->format('H') >= 11 && is_string($lock) && $lock !== '' && $lock < $yesterday) {
            $n += Notify::send(Notify::usersWith('close'), 'day', 'أيام لسه ما اتقفلتش', "آخر يوم مقفول $lock. اقفل الأيام اللي بعده من التحليلات.", '/insights?tab=whday', "lock-$today");
        }

        // 2. what is short, once a day from 10:00: out with open orders on it, runs out within 3 days at the current
        //    draw rate (pieces picked up over the last 7 days, as in the app), and below zero
        if ((int)$now->format('H') >= 10 || getenv('FEMINI_TESTING') === '1') {
            $r = self::shortages($today);
            if ($r !== null) {
                $n += Notify::send(Notify::usersWith('count'), 'stock', $r['title'], $r['body'], '/insights?sheet=low', "short-$today");
            }
        }

        // 2b. the day's production order (made by the app after the day's pickup, row MFG-<day>): tell the factory and the
        //     managers once a day what to make. Its own try: a bad row must not stop the other alerts.
        try {
            $n += self::mfgNotice($today);
        } catch (\Throwable $e) {
            error_log('mfg notice: ' . $e->getMessage());
        }

        // 3. people who did not check in an hour after their start time
        $n += Attendance::missingAlerts();

        // 4. open tickets nobody touched for 3 days → whoever follows them (once per ticket per day)
        foreach (Database::all("SELECT id, no, owner_id, title FROM tickets WHERE status = 'open' AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 DAY) LIMIT 50") as $t) {
            $n += Notify::send([(string)$t['owner_id']], 'ticket', "التذكرة {$t['no']} بقالها 3 أيام من غير تحديث", (string)$t['title'], '/orders?tab=tickets&id=' . $t['id'], "stale-{$t['id']}-$today");
        }
        return $n;
    }

    /** The day's production order, once a day, to everyone with the "mfg" permission (the factory, and the admins). */
    public static function mfgNotice(string $today): int
    {
        $payload = Database::value("SELECT payload FROM coll_rows WHERE coll = 'mfg' AND k = ? AND gone = 0", ['MFG-' . $today]);
        if (!is_string($payload)) {
            return 0;
        }
        $lines = (array)((json_decode($payload, true) ?: [])['lines'] ?? []);
        if (!$lines) {
            return 0;
        }
        $pcs = 0;
        $rows = [];
        foreach ($lines as $l) {
            $q = (int)($l['qty'] ?? 0);
            $pcs += $q;
            if (count($rows) < 8) {
                $rows[] = '• ' . Catalog::label((string)($l['sku'] ?? '')) . " — $q";
            }
        }
        $body = implode("\n", $rows) . (count($lines) > 8 ? "\n… و" . (count($lines) - 8) . ' صنف كمان' : '') . "\n\nالأوردر كله في صفحة التصنيع.";
        return Notify::send(Notify::usersWith('mfg'), 'mfg', '🏭 أوردر التصنيع النهارده: ' . count($lines) . " صنف · $pcs قطعة", $body, '/mfg', "mfg-$today");
    }

    /** Pieces per day for each item: pieces in pickups of the last 7 days ÷ days since the first of those pickups. */
    public static function drawRates(string $today): array
    {
        $from = (new \DateTimeImmutable($today))->modify('-6 days')->format('Y-m-d');
        $rows = Database::all(
            "SELECT o.payload, p.on_date FROM orders o JOIN pickups p ON p.id = o.pickup_id
              WHERE o.gone = 0 AND o.status <> 'cx' AND p.gone = 0 AND p.on_date BETWEEN ? AND ?",
            [$from, $today]
        );
        $count = [];
        $first = null;
        foreach ($rows as $r) {
            $first = $first === null || $r['on_date'] < $first ? (string)$r['on_date'] : $first;
            foreach ((array)(json_decode((string)$r['payload'], true)['lines'] ?? []) as $sku) {
                if (is_string($sku)) {
                    $count[$sku] = ($count[$sku] ?? 0) + 1;
                }
            }
        }
        if ($first === null) {
            return [];
        }
        $span = max(1, (int)round((strtotime($today) - strtotime($first)) / 86400) + 1);
        return array_map(static fn($c) => $c / $span, $count);
    }

    /** @return array{title:string,body:string,out:int,low:int,neg:int}|null */
    public static function shortages(string $today): ?array
    {
        $ready = [];
        foreach (Database::all("SELECT sku, SUM(CASE WHEN to_loc = 'READY' THEN q ELSE 0 END) - SUM(CASE WHEN from_loc = 'READY' THEN q ELSE 0 END) AS b
                                  FROM moves WHERE to_loc = 'READY' OR from_loc = 'READY' GROUP BY sku") as $r) {
            $ready[$r['sku']] = (int)$r['b'];
        }
        $want = [];   // pieces the open orders still need
        foreach (Database::all("SELECT payload FROM orders WHERE gone = 0 AND status = 'open'") as $r) {
            foreach ((array)(json_decode((string)$r['payload'], true)['lines'] ?? []) as $sku) {
                if (is_string($sku)) {
                    $want[$sku] = ($want[$sku] ?? 0) + 1;
                }
            }
        }
        $rate = self::drawRates($today);
        // Amazon / noon (confirmed codes, from the sales sheet's last copy): their pull adds to the rate, their orders not out
        // yet to what is wanted
        $mk = MarketDemand::forDay($today);
        foreach ($mk['rate'] as $sku => $v) {
            $rate[$sku] = ($rate[$sku] ?? 0) + $v;
        }
        foreach ($mk['pending'] as $sku => $n) {
            $want[$sku] = ($want[$sku] ?? 0) + $n;
        }
        $out = $low = $neg = [];
        foreach ($want as $sku => $w) {
            if (($ready[$sku] ?? 0) <= 0) {
                $out[$sku] = $w;
            }
        }
        foreach ($rate as $sku => $v) {
            $b = $ready[$sku] ?? 0;
            if ($b > 0 && $v > 0 && $b / $v < 3) {
                $low[$sku] = [$b, $v];
            }
        }
        foreach ($ready as $sku => $b) {
            if ($b < 0 && !isset($out[$sku])) {
                $neg[$sku] = $b;
            }
        }
        if (!$out && !$low && !$neg) {
            return null;
        }
        arsort($out);
        uasort($low, static fn($a, $b) => $a[0] / $a[1] <=> $b[0] / $b[1]);
        asort($neg);
        $num = static fn(int|float $x) => (string)(is_float($x) ? round($x, 1) : $x);
        $days = static function (float $d): string {
            return $d < 1 ? 'أقل من يوم' : ($d < 1.5 ? 'يوم' : ($d < 2.5 ? 'يومين' : '3 أيام'));
        };
        $more = static fn(array $all, int $shown) => count($all) > $shown ? "\n… و" . (count($all) - $shown) . ' كمان' : '';
        $parts = [];
        if ($out) {
            $lines = [];
            foreach (array_slice($out, 0, 5, true) as $sku => $w) {
                $lines[] = '• ' . Catalog::label($sku) . " — عليه $w أوردر" . (isset($rate[$sku]) ? ' · بيتسحب ' . $num($rate[$sku]) . ' في اليوم' : '');
            }
            $parts[] = '⛔ خلص وعليه أوردرات (' . count($out) . ")\n" . implode("\n", $lines) . $more($out, 5);
        }
        if ($low) {
            $lines = [];
            foreach (array_slice($low, 0, 5, true) as $sku => [$b, $v]) {
                $lines[] = '• ' . Catalog::label($sku) . " — فاضل $b · " . $num($v) . ' في اليوم · يكفي ' . $days($b / $v);
            }
            $parts[] = '🟠 هيخلص خلال 3 أيام (' . count($low) . ")\n" . implode("\n", $lines) . $more($low, 5);
        }
        if ($neg) {
            $lines = [];
            foreach (array_slice($neg, 0, 3, true) as $sku => $b) {
                $lines[] = '• ' . Catalog::label($sku) . " — $b";
            }
            $parts[] = '🔴 رصيده بالسالب (' . count($neg) . ") محتاج جرد\n" . implode("\n", $lines) . $more($neg, 3);
        }
        $bits = array_filter([$out ? count($out) . ' خلص' : '', $low ? count($low) . ' قرب يخلص' : '', $neg ? count($neg) . ' بالسالب' : '']);
        $body = implode("\n\n", $parts);
        if (mb_strlen($body) > 590) {   // the notice keeps 600 characters: drop lines from the end, keep whole lines
            $body = mb_substr($body, 0, 580);
            $body = mb_substr($body, 0, (int)mb_strrpos($body, "\n")) . "\n…";
        }
        return ['title' => '📦 النواقص النهارده: ' . implode(' · ', $bits), 'body' => $body, 'out' => count($out), 'low' => count($low), 'neg' => count($neg)];
    }
}
