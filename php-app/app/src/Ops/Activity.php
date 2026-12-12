<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Database;
use Femini\Http\HttpError;
use Femini\Http\Request;

/**
 * Activity log: every opening of the app by every account — when, how long it was really used (on screen),
 * from which device, and what was done (pages opened, actions saved). Seen by admins and the "team" permission.
 * The page reports itself every minute or so (POST /api/activity); a session is one opening, or a return after 30 idle minutes.
 */
final class Activity
{
    private const MAX_EVENTS = 400;

    public static function device(string $ua): string
    {
        $os = match (true) {
            str_contains($ua, 'iPhone') => 'iPhone', str_contains($ua, 'iPad') => 'iPad', str_contains($ua, 'Android') => 'Android',
            str_contains($ua, 'Windows') => 'Windows', str_contains($ua, 'Mac OS') => 'Mac', str_contains($ua, 'Linux') => 'Linux', default => 'جهاز',
        };
        $br = match (true) {
            str_contains($ua, 'Edg/') => 'Edge', str_contains($ua, 'SamsungBrowser') => 'Samsung', str_contains($ua, 'OPR/') => 'Opera',
            str_contains($ua, 'Chrome/') => 'Chrome', str_contains($ua, 'Firefox/') => 'Firefox', str_contains($ua, 'Safari/') => 'Safari', default => '',
        };
        // Android phones that still send their model (Samsung Internet, older Chrome): "SM-A515F" etc.; reduced ones send "K"
        $model = '';
        if (preg_match('/Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?\)/', $ua, $m) && trim($m[1]) !== 'K') {
            $model = ' · ' . mb_substr(trim($m[1]), 0, 40);
        }
        return trim("$os $br") . $model;
    }

    public static function report(Request $req, array $user, array $in): void
    {
        $sid = (string)($in['sid'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{8,40}$/', $sid)) {
            throw new HttpError(422, 'bad_sid', 'Bad session id.');
        }
        $active = max(0, min(86400, (int)($in['active'] ?? 0)));
        $ev = [];
        foreach (array_slice((array)($in['ev'] ?? []), 0, 100) as $e) {
            if (is_array($e) && isset($e[0], $e[1]) && is_string($e[0]) && is_string($e[1])) {
                $ev[] = [mb_substr($e[0], 0, 30), mb_substr($e[1], 0, 160)];
            }
        }
        $row = Database::one('SELECT user_id, events, active_sec FROM activity_sessions WHERE sid = ?', [$sid]);
        if ($row !== null && $row['user_id'] !== $user['id']) {
            throw new HttpError(409, 'other_user', 'Session belongs to another account.');
        }
        if ($row === null) {
            Database::run('INSERT IGNORE INTO activity_sessions (sid, user_id, started_at, last_at, active_sec, device, ip, events) VALUES (?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP(),?,?,?,?)',
                [$sid, $user['id'], $active, self::device((string)$req->header('User-Agent')), $req->ip(), json_encode($ev, JSON_UNESCAPED_UNICODE)]);
            return;
        }
        $all = array_merge(json_decode((string)$row['events'], true) ?: [], $ev);
        if (count($all) > self::MAX_EVENTS) {
            $all = array_slice($all, -self::MAX_EVENTS);
        }
        Database::run('UPDATE activity_sessions SET last_at = UTC_TIMESTAMP(), active_sec = ?, events = ? WHERE sid = ?',
            [max((int)$row['active_sec'], $active), json_encode($all, JSON_UNESCAPED_UNICODE), $sid]);
    }

    /** Sessions between two Cairo days (and one account, optionally), newest first. */
    public static function sessions(string $from, string $to, string $userId = ''): array
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to) || $from > $to) {
            throw new HttpError(422, 'bad_range', 'الفترة مش صح.');
        }
        $tz = new \DateTimeZone('Africa/Cairo');
        $utc = new \DateTimeZone('UTC');
        $a = (new \DateTimeImmutable("$from 00:00", $tz))->setTimezone($utc)->format('Y-m-d H:i:s');
        $b = (new \DateTimeImmutable("$to 00:00", $tz))->modify('+1 day')->setTimezone($utc)->format('Y-m-d H:i:s');
        $args = [$a, $b];
        $sql = 'SELECT s.sid, s.user_id, u.name, s.started_at, s.last_at, s.active_sec, s.device, s.ip, s.events FROM activity_sessions s JOIN users u ON u.id = s.user_id
                WHERE s.last_at >= ? AND s.started_at < ?';   // every session that was in use in the period (also one opened the day before)
        if ($userId !== '') {
            $sql .= ' AND s.user_id = ?';
            $args[] = $userId;
        }
        $rows = Database::all($sql . ' ORDER BY s.last_at DESC LIMIT 1000', $args);
        return array_map(static function ($r) {
            $ev = json_decode((string)$r['events'], true) ?: [];
            return [
                'sid' => $r['sid'], 'user' => $r['user_id'], 'name' => $r['name'], 'device' => $r['device'], 'ip' => $r['ip'],
                'start' => gmdate('c', strtotime($r['started_at'] . ' UTC')), 'last' => gmdate('c', strtotime($r['last_at'] . ' UTC')),
                'active' => (int)$r['active_sec'], 'n' => count($ev), 'events' => $ev,
            ];
        }, $rows);
    }

    /** Who has the app open right now: a signed-in browser that talked to the server in the last 3 minutes. */
    public static function online(): array
    {
        try {
            return Database::all("SELECT d.user_id AS user, u.name, d.device, MAX(d.last_seen) AS seen FROM login_devices d JOIN users u ON u.id = d.user_id
                WHERE d.ended_at IS NULL AND d.last_seen > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 MINUTE) GROUP BY d.user_id, u.name, d.device ORDER BY seen DESC");
        } catch (\PDOException) {
            return [];
        }
    }

    /** Kept one year. */
    public static function prune(): void
    {
        Database::run('DELETE FROM activity_sessions WHERE started_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 365 DAY)');
        Database::run('DELETE FROM notices WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 180 DAY)');
    }
}
