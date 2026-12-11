<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Auth\Permissions;
use Femini\Database;

/**
 * Notifications for accounts: written here (the bell in the app), then delivered to the person's Telegram and phones
 * by deliver() — called by the cron tick and, as a fallback, while someone has the app open.
 */
final class Notify
{
    /** Active accounts holding a permission (admins hold every one). @return array<int,string> user ids */
    public static function usersWith(string $perm): array
    {
        $out = [];
        foreach (Database::all('SELECT u.id, r.perms FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1 AND u.arch = 0') as $r) {
            $perms = json_decode((string)$r['perms'], true) ?: [];
            if (Permissions::can(['perms' => $perms], $perm)) {
                $out[] = (string)$r['id'];
            }
        }
        return $out;
    }

    /** @return array<int,string> */
    public static function admins(): array
    {
        return self::usersWith('*');
    }

    /**
     * One notice for each of $userIds. With $dedupe, a person gets that notice only once (e.g. "day 2026-12-10 not closed").
     * @param array<int,string> $userIds
     */
    public static function send(array $userIds, string $kind, string $title, string $body = '', string $url = '', ?string $dedupe = null): int
    {
        $n = 0;
        foreach (array_unique($userIds) as $uid) {
            $st = Database::run(
                'INSERT IGNORE INTO notices (user_id, kind, title, body, url, dedupe, created_at) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP())',
                [$uid, mb_substr($kind, 0, 24), mb_substr($title, 0, 200), mb_substr($body, 0, 600), mb_substr($url, 0, 200), $dedupe === null ? null : mb_substr($dedupe, 0, 80)]
            );
            $n += $st->rowCount();
        }
        return $n;
    }

    /** The newest notices of one account. @return array{list:array<int,array<string,mixed>>,unread:int} */
    public static function list(string $userId, int $limit = 40): array
    {
        $rows = Database::all(
            'SELECT id, kind, title, body, url, created_at, seen_at FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT ' . max(1, min(200, $limit)),
            [$userId]
        );
        $list = array_map(static fn($r) => [
            'id' => (int)$r['id'], 'kind' => $r['kind'], 'title' => $r['title'], 'body' => $r['body'], 'url' => $r['url'],
            'at' => gmdate('c', strtotime($r['created_at'] . ' UTC')), 'seen' => $r['seen_at'] !== null,
        ], $rows);
        $unread = (int)Database::value('SELECT COUNT(*) FROM notices WHERE user_id = ? AND seen_at IS NULL', [$userId]);
        return ['list' => $list, 'unread' => $unread];
    }

    /** @param array<int,int>|null $ids null = all */
    public static function seen(string $userId, ?array $ids): void
    {
        if ($ids === null) {
            Database::run('UPDATE notices SET seen_at = UTC_TIMESTAMP() WHERE user_id = ? AND seen_at IS NULL', [$userId]);
            return;
        }
        $ids = array_values(array_filter(array_map('intval', $ids), static fn($i) => $i > 0));
        if (!$ids) {
            return;
        }
        Database::run(
            'UPDATE notices SET seen_at = UTC_TIMESTAMP() WHERE user_id = ? AND seen_at IS NULL AND id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')',
            array_merge([$userId], $ids)
        );
    }

    /** Sends the notices not delivered yet to Telegram and phones. Each notice is claimed first, so it is sent once. */
    public static function deliver(int $max = 50): int
    {
        $rows = Database::all('SELECT * FROM notices WHERE sent_at IS NULL AND created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY) ORDER BY id LIMIT ' . max(1, $max));
        $n = 0;
        foreach ($rows as $r) {
            if (Database::run('UPDATE notices SET sent_at = UTC_TIMESTAMP() WHERE id = ? AND sent_at IS NULL', [$r['id']])->rowCount() !== 1) {
                continue;   // another run took it
            }
            try {
                Telegram::notify((string)$r['user_id'], (string)$r['title'], (string)$r['body'], (string)$r['url']);
            } catch (\Throwable $e) {
                error_log('[femini] telegram: ' . $e->getMessage());
            }
            try {
                WebPush::notify((string)$r['user_id'], (string)$r['title'], (string)$r['body'], (string)$r['url'], (int)$r['id']);
            } catch (\Throwable $e) {
                error_log('[femini] push: ' . $e->getMessage());
            }
            $n++;
        }
        // older ones that never went out are not sent late
        Database::run('UPDATE notices SET sent_at = UTC_TIMESTAMP() WHERE sent_at IS NULL AND created_at <= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)');
        return $n;
    }
}
