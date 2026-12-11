<?php
declare(strict_types=1);

namespace Femini;

use Femini\Http\HttpError;
use Femini\Http\Request;

/**
 * What is deployed, and the one call the deploy job makes after cPanel pulled the new code.
 *  - commit(): the commit checked out on the server. The docroot sits inside cPanel's own Git clone, so it is read from .git.
 *  - pending(): database migrations (sql/NNN_*.sql) not applied yet.
 *  - The deploy job (GitHub Actions) calls POST /api/deploy/migrate with "Authorization: Bearer <deploy.key>" from config.php.
 *    Without deploy.key in config.php that endpoint is switched off.
 */
final class Deploy
{
    public static function repoRoot(): string
    {
        return dirname(APP_ROOT, 2);
    }

    /** The commit checked out in the server's clone, or '' when it can't be read. */
    public static function commit(): string
    {
        $git = self::repoRoot() . '/.git';
        $head = @file_get_contents($git . '/HEAD');
        if ($head === false) {
            return '';
        }
        $head = trim($head);
        if (preg_match('/^[0-9a-f]{40}$/', $head)) {
            return $head;
        }
        if (!preg_match('#^ref: (refs/[A-Za-z0-9._/-]+)$#', $head, $m) || str_contains($m[1], '..')) {
            return '';
        }
        $ref = @file_get_contents($git . '/' . $m[1]);
        if ($ref !== false && preg_match('/^[0-9a-f]{40}/', trim($ref), $h)) {
            return $h[0];
        }
        foreach (@file($git . '/packed-refs') ?: [] as $line) {
            if (preg_match('/^([0-9a-f]{40}) (\S+)$/', trim($line), $p) && $p[2] === $m[1]) {
                return $p[1];
            }
        }
        return '';
    }

    /** @return array<int,string> migration files not applied yet */
    public static function pending(): array
    {
        $files = array_map('basename', glob(dirname(APP_ROOT) . '/sql/*.sql') ?: []);
        sort($files);
        try {
            $done = array_column(Database::all('SELECT version FROM schema_migrations'), 'version');
        } catch (\Throwable) {
            return $files;
        }
        return array_values(array_diff($files, $done));
    }

    /** Bearer key check for the deploy job. */
    public static function requireKey(Request $req): void
    {
        $key = (string)Config::get('deploy.key', '');
        $sent = preg_replace('/^Bearer\s+/i', '', (string)$req->header('Authorization'));
        if (strlen($key) < 24 || !hash_equals($key, (string)$sent)) {
            throw new HttpError(404, 'not_found', 'Not found.');
        }
    }

    /** Applies pending migrations under a lock, so two calls never run the same DDL at once. @return array<int,string> */
    public static function migrate(): array
    {
        $got = (int)Database::value("SELECT GET_LOCK('femini_migrate', 30)");
        if ($got !== 1) {
            throw new HttpError(409, 'busy', 'تحديث قاعدة البيانات شغّال دلوقتي.');
        }
        try {
            $applied = Migrator::run(dirname(APP_ROOT) . '/sql');
            Auth\UserRepository::ensureDefaultRoles();
            return $applied;
        } finally {
            Database::value("SELECT RELEASE_LOCK('femini_migrate')");
        }
    }
}
