<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Database;

/** Server-only settings and state (table server_kv). Values are JSON. Never sent to browsers as a whole. */
final class Kv
{
    public static function get(string $k, mixed $default = null): mixed
    {
        $v = Database::value('SELECT v FROM server_kv WHERE k = ?', [$k]);
        if (!is_string($v)) {
            return $default;
        }
        $d = json_decode($v, true);
        return $d ?? $default;
    }

    public static function set(string $k, mixed $v): void
    {
        $json = json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        // portable upsert (no ON DUPLICATE KEY): an unchanged value reports 0 rows, so the insert is IGNORE
        if (Database::run('UPDATE server_kv SET v = ?, updated_at = UTC_TIMESTAMP() WHERE k = ?', [$json, $k])->rowCount() === 0) {
            Database::run('INSERT IGNORE INTO server_kv (k, v, updated_at) VALUES (?, ?, UTC_TIMESTAMP())', [$k, $json]);
        }
    }

    /** Runs $fn once per $seconds across all callers (cron and requests). Returns false when it was too early. */
    public static function throttle(string $k, int $seconds, callable $fn): bool
    {
        $got = (int)Database::value('SELECT GET_LOCK(?, 0)', ['femini_' . $k]);
        if ($got !== 1) {
            return false;
        }
        try {
            $last = (int)self::get('tick.' . $k, 0);
            if (time() - $last < $seconds) {
                return false;
            }
            self::set('tick.' . $k, time());
            $fn();
            return true;
        } finally {
            Database::value('SELECT RELEASE_LOCK(?)', ['femini_' . $k]);
        }
    }
}
