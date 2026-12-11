<?php
declare(strict_types=1);

namespace Femini\Ops;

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

        // 2. stock below zero in a sellable place (READY): a scan or a move went ahead of the stock
        $neg = Database::all(
            "SELECT sku, SUM(CASE WHEN to_loc = 'READY' THEN q ELSE 0 END) - SUM(CASE WHEN from_loc = 'READY' THEN q ELSE 0 END) AS b
               FROM moves WHERE to_loc = 'READY' OR from_loc = 'READY' GROUP BY sku HAVING b < 0 ORDER BY b LIMIT 20"
        );
        if ($neg) {
            $list = implode('، ', array_map(static fn($r) => $r['sku'] . ' (' . $r['b'] . ')', array_slice($neg, 0, 6)));
            $n += Notify::send(Notify::usersWith('count'), 'stock', count($neg) . ' صنف رصيده بالسالب', $list, '/stock', 'neg-' . $today . '-' . md5(implode(',', array_column($neg, 'sku'))));
        }

        // 3. people who did not check in an hour after their start time
        $n += Attendance::missingAlerts();

        // 4. open tickets nobody touched for 3 days → whoever follows them (once per ticket per day)
        foreach (Database::all("SELECT id, no, owner_id, title FROM tickets WHERE status = 'open' AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 DAY) LIMIT 50") as $t) {
            $n += Notify::send([(string)$t['owner_id']], 'ticket', "التذكرة {$t['no']} بقالها 3 أيام من غير تحديث", (string)$t['title'], '/orders?tab=tickets&id=' . $t['id'], "stale-{$t['id']}-$today");
        }
        return $n;
    }
}
