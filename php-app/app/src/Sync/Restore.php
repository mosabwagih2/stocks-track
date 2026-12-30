<?php
declare(strict_types=1);

namespace Femini\Sync;

use Femini\Config;
use Femini\Database;
use Femini\Files\FileStore;
use Femini\Http\HttpError;

/**
 * Restoring the whole stock data from a full backup (Settings › full backup, "femini-stock" v3, with its files).
 *
 *  1. Safety copy first: every data table as it is now goes to storage/restore/before-<time>.json.gz. Without it nothing runs.
 *     That copy can be put back with undo(), so a restore can itself be undone.
 *  2. In ONE transaction: the ledger, documents, orders, pickups, other collections and settings are emptied and the backup is
 *     loaded through the normal sync path (the same rules as every save, keeping the backup's authors). Files are put back
 *     with their kind and owner: a file whose content is already on the server reuses it, the others are written from the backup.
 *  3. A new "epoch" is stamped: every page that was open before the restore is refused on its next save and reloads,
 *     so nobody can save on top of the restored data from a screen that still shows the old one.
 *
 * Users, passwords, roles and the activity log are never touched (the log gets a line saying a restore happened).
 */
final class Restore
{
    private const DATA_TABLES = ['moves', 'docs', 'pickups', 'orders', 'coll_rows', 'meta', 'files'];
    /** Kept in every copy (so a download has them), but a restore never touches them: undoing stock data must not wipe today's tickets or attendance. */
    private const KEEP_TABLES = ['tickets', 'attendance'];

    /** What a backup holds, for the screen to show before anything is done. */
    public static function summary(\stdClass $b): array
    {
        self::check($b);
        $S = $b->state;
        $n = static fn(mixed $v): int => is_array($v) ? count($v) : 0;
        return [
            'at' => isset($b->at) ? (int)$b->at : null, 'source' => (string)($b->source ?? ''), 'rev' => isset($b->rev) ? (int)$b->rev : null,
            'moves' => $n($S->moves ?? null), 'orders' => $n($S->orders ?? null), 'docs' => $n($S->docs ?? null), 'pickups' => $n($S->pickups ?? null),
            'holds' => $n($S->holds ?? null), 'files' => $n($b->files ?? null) ?: count((array)($b->photos ?? [])),
            'now' => [
                'moves' => (int)Database::value('SELECT COUNT(*) FROM moves'), 'orders' => (int)Database::value('SELECT COUNT(*) FROM orders WHERE gone = 0'),
                'docs' => (int)Database::value('SELECT COUNT(*) FROM docs WHERE gone = 0'), 'files' => (int)Database::value('SELECT COUNT(*) FROM files'),
                'rev' => (int)Database::value('SELECT rev FROM sync_state WHERE id = 1'),
            ],
        ];
    }

    /** @return array{summary:array,safety:string,rev:int,files:int} */
    public static function run(\stdClass $b, array $user, string $label, string $copy = 'before'): array
    {
        $summary = self::summary($b);
        $safety = self::safetyCopy($copy);
        $S = $b->state;
        $list = static fn(mixed $v): array => is_array($v) ? $v : [];

        $files = Database::transaction(function () use ($b, $S, $list, $user, $label, $copy): int {
            Database::value('SELECT rev FROM sync_state WHERE id = 1 FOR UPDATE');   // nobody saves while this runs
            $known = [];   // content already on the server: sha256 => [path, thumb]
            foreach (Database::all('SELECT sha256, path, thumb_path FROM files') as $r) {
                $known[$r['sha256']] ??= [$r['path'], $r['thumb_path']];
            }
            // Files uploaded BEFORE the backup was taken stay, even when the backup does not carry them: the backup button saved
            // only the newest file of each sheet, so a replaced original (an older photo or PDF of the same document) is not in
            // it. Files uploaded after the backup (while testing) go. Without a backup time, nothing is kept beyond the backup.
            $cut = isset($b->at) && is_numeric($b->at) ? gmdate('Y-m-d H:i:s', intdiv((int)$b->at, 1000)) : null;
            $older = $cut === null ? [] : Database::all('SELECT * FROM files WHERE uploaded_at <= ? ORDER BY id', [$cut]);
            $named = Database::all("SELECT id, kind, owner_type, owner_id, sha256 FROM files WHERE kind IN ('ticket', 'ret_photo', 'model_img')");   // tickets, returns and the catalog (a colour's photo) name these by number
            foreach (['moves', 'docs', 'pickups', 'orders', 'coll_rows', 'meta', 'files'] as $t) {
                Database::run("DELETE FROM `$t`");   // DELETE, not TRUNCATE: TRUNCATE would end the transaction
            }

            $req = new \stdClass();
            $req->since = 0;
            $req->moves = $list($S->moves ?? []);
            $coll = [];
            foreach (['docs', 'orders', 'pickups', 'closes', 'shops', 'emps', 'archPk', 'archDocs', 'oldOrd', 'holds', 'settles', 'mkrec', 'mkpost', 'mfg', 'fdel'] as $c) {
                $coll[$c] = (object)['up' => $list($S->$c ?? [])];
            }
            // the factory (المصنع / MRP): in the backup under its boot keys; without them (an older backup) it starts empty
            foreach (['fcl' => 'f_clients', 'fmd' => 'f_models', 'fmt' => 'f_mats', 'fmv' => 'f_mmoves', 'fjb' => 'f_jobs', 'fpy' => 'f_pay', 'fsu' => 'f_sup', 'fpo' => 'f_po', 'fsp' => 'f_spay', 'fqt' => 'f_qt', 'fat' => 'f_act', 'fwk' => 'f_wk', 'fwt' => 'f_wt', 'fwp' => 'f_wpay'] as $k => $c) {
                $coll[$c] = (object)['up' => $list($S->$k ?? [])];
            }
            $coll['sup_items'] = (object)['up' => $list($S->sup->items ?? [])];
            $coll['sup_log'] = (object)['up' => $list($S->sup->log ?? [])];
            $req->coll = (object)$coll;
            $req->meta = new \stdClass();
            $metaSrc = ['mid' => $S->mid ?? null, 'did' => $S->did ?? null, 'seq' => $S->seq ?? null, 'sup_eid' => $S->sup->eid ?? null,
                'st' => $S->st ?? null, 'costs' => $S->costs ?? null, 'alias' => $S->alias ?? null, 'img' => $S->img ?? null,
                'cat' => $S->cat ?? null, 'lock' => $S->lock ?? null, 'bk' => $S->bk ?? null, 'f_st' => $S->fst ?? null];
            foreach ($metaSrc as $k => $v) {
                if ($v !== null) {
                    $req->meta->$k = $v;
                }
            }
            (new SyncService($user, true))->push($req);

            $n = self::putFiles($b, $known, (string)$user['id']);
            $have = [];
            foreach (Database::all('SELECT kind, owner_type, owner_id, sha256 FROM files') as $r) {
                $have[$r['kind'] . '|' . $r['owner_type'] . '|' . $r['owner_id'] . '|' . $r['sha256']] = true;
            }
            foreach ($older as $r) {   // back with their own (lower) ids, so the backup's files stay the newest of each sheet
                if (isset($have[$r['kind'] . '|' . $r['owner_type'] . '|' . $r['owner_id'] . '|' . $r['sha256']]) || !is_file(FileStore::absolute($r['path']))) {
                    continue;
                }
                $cols = array_keys($r);
                Database::run('INSERT INTO files (`' . implode('`,`', $cols) . '`) VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')', array_values($r));
            }
            foreach ($named as $r) {   // the ones the backup carried came in with new numbers: back to the number they are named by
                if (Database::value('SELECT 1 FROM files WHERE id = ?', [$r['id']]) === null) {
                    Database::run('UPDATE files SET id = ? WHERE kind = ? AND owner_type = ? AND owner_id = ? AND sha256 = ? ORDER BY id LIMIT 1', [$r['id'], $r['kind'], $r['owner_type'], $r['owner_id'], $r['sha256']]);
                }
            }

            // a new epoch: every page opened before now must reload before it can save again
            $rev = (int)Database::value('SELECT rev FROM sync_state WHERE id = 1') + 1;
            $epoch = json_encode(['id' => bin2hex(random_bytes(8)), 'at' => gmdate('c'), 'by' => $user['name'], 'from' => $label], JSON_UNESCAPED_UNICODE);
            Database::run('INSERT INTO meta (k, v, rev, updated_by, updated_at) VALUES (?,?,?,?,UTC_TIMESTAMP())', ['epoch', $epoch, $rev, $user['id']]);
            Database::run('UPDATE sync_state SET rev = ? WHERE id = 1', [$rev]);
            Database::run('INSERT INTO audit (t, by_name, msg, rev) VALUES (?,?,?,?)',
                [(int)(microtime(true) * 1000), mb_substr($user['name'], 0, 80), mb_substr($copy === 'archive' ? "بداية جديدة: كل حاجة اتأرشفت والرصيد بقى رصيد افتتاحي ($label)" : "اترجعت البيانات من نسخة احتياطية: $label", 0, 500), $rev]);
            return $n;
        });

        return ['summary' => $summary, 'safety' => $safety, 'rev' => (int)Database::value('SELECT rev FROM sync_state WHERE id = 1'), 'files' => $files];
    }

    /** The safety copies on the server, newest first. @return array<int,array{name:string,size:int,at:string}> */
    public static function points(): array
    {
        $out = [];
        foreach (glob(self::dir() . '/*.json.gz') ?: [] as $f) {
            $out[] = ['name' => basename($f), 'size' => (int)filesize($f), 'at' => gmdate('c', (int)filemtime($f))];
        }
        usort($out, static fn($a, $b) => strcmp($b['name'], $a['name']));
        return $out;
    }

    /** Puts a safety copy back exactly (it is itself kept first, so this too can be undone). */
    public static function undo(string $name, array $user): array
    {
        if (!preg_match('/^[\w.-]+\.json\.gz$/', $name) || !is_file(self::dir() . '/' . $name)) {
            throw new HttpError(404, 'not_found', 'النسخة دي مش موجودة على السيرفر.');
        }
        $raw = gzdecode((string)file_get_contents(self::dir() . '/' . $name));
        $dump = $raw === false ? null : json_decode($raw, true);
        if (!is_array($dump) || ($dump['app'] ?? '') !== 'femini-restore-point' || !is_array($dump['tables'] ?? null)) {
            throw new HttpError(422, 'bad_point', 'ملف النسخة ده تالف.');
        }
        $safety = self::safetyCopy('before-undo');
        Database::transaction(function () use ($dump, $user, $name): void {
            $rev = (int)Database::value('SELECT rev FROM sync_state WHERE id = 1 FOR UPDATE') + 1;
            foreach (self::DATA_TABLES as $t) {
                Database::run("DELETE FROM `$t`");
                foreach ($dump['tables'][$t] ?? [] as $row) {
                    if (array_key_exists('rev', $row)) {
                        $row['rev'] = $rev;   // newer than anything a page has seen
                    }
                    $cols = array_keys($row);
                    Database::run('INSERT INTO `' . $t . '` (`' . implode('`,`', $cols) . '`) VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')', array_values($row));
                }
            }
            $epoch = json_encode(['id' => bin2hex(random_bytes(8)), 'at' => gmdate('c'), 'by' => $user['name'], 'from' => $name], JSON_UNESCAPED_UNICODE);
            Database::run('DELETE FROM meta WHERE k = ?', ['epoch']);
            Database::run('INSERT INTO meta (k, v, rev, updated_by, updated_at) VALUES (?,?,?,?,UTC_TIMESTAMP())', ['epoch', $epoch, $rev, $user['id']]);
            Database::run('UPDATE sync_state SET rev = ? WHERE id = 1', [$rev]);
            Database::run('INSERT INTO audit (t, by_name, msg, rev) VALUES (?,?,?,?)',
                [(int)(microtime(true) * 1000), mb_substr($user['name'], 0, 80), mb_substr("اترجعت البيانات لنسخة السيرفر: $name", 0, 500), $rev]);
        });
        return ['safety' => $safety, 'rev' => (int)Database::value('SELECT rev FROM sync_state WHERE id = 1')];
    }

    // ---------------------------------------------------------------------------------------------------------------

    private static function check(\stdClass $b): void
    {
        if (($b->app ?? '') !== 'femini-stock' || !isset($b->state) || !is_object($b->state) || !is_array($b->state->moves ?? null)) {
            throw new HttpError(422, 'not_backup', 'الملف ده مش نسخة احتياطية من Fémini Stock.');
        }
        if (!is_array($b->state->orders ?? null) || !is_array($b->state->docs ?? null)) {
            throw new HttpError(422, 'not_backup', 'النسخة ناقصة (مفيش أوردرات أو مستندات).');
        }
    }

    /**
     * The automatic backup: four times a Cairo day (one in each 6 hours: 00, 06, 12, 18), the same kind of copy as the
     * safety copies (every data table, gzipped), named daily-YYYY-MM-DD-hHH-….json.gz, so it shows in Settings › نسخ الأمان
     * and can be put back from there. Keeps backup.keep days of them (30 by default: 4 copies a day); safety copies taken
     * before a restore are never removed here.
     * Attached files stay on the server's disk as they are (the copy keeps their list). Returns the new file name, or null when today's exists.
     */
    public static function daily(): ?string
    {
        $now = new \DateTimeImmutable('now', new \DateTimeZone('Africa/Cairo'));
        $slot = $now->format('Y-m-d') . '-h' . str_pad((string)(intdiv((int)$now->format('G'), 6) * 6), 2, '0', STR_PAD_LEFT);
        $name = glob(self::dir() . "/daily-$slot-*.json.gz") ? null : self::safetyCopy("daily-$slot");
        $keep = 4 * max(3, (int)Config::get('backup.keep', 30));   // days → copies
        $all = glob(self::dir() . '/daily-*.json.gz') ?: [];
        rsort($all);
        foreach (array_slice($all, $keep) as $old) {
            @unlink($old);
        }
        return $name;
    }

    /** The bytes of one copy kept on the server (admin download). */
    public static function pointPath(string $name): string
    {
        if (!preg_match('/^[\w.-]+\.json\.gz$/', $name) || !is_file(self::dir() . '/' . $name)) {
            throw new HttpError(404, 'not_found', 'النسخة دي مش موجودة على السيرفر.');
        }
        return self::dir() . '/' . $name;
    }

    private static function dir(): string
    {
        $d = rtrim((string)Config::get('app.storage_path'), '/') . '/restore';
        if (!is_dir($d) && !mkdir($d, 0750, true) && !is_dir($d)) {
            throw new HttpError(500, 'storage_error', 'مش قادر أعمل فولدر النسخ على السيرفر.');
        }
        return $d;
    }

    /** Every data table as it is now, gzipped. Refuses to continue if it cannot be written completely. */
    private static function safetyCopy(string $what): string
    {
        $tables = [];
        foreach (self::DATA_TABLES as $t) {
            $tables[$t] = Database::all("SELECT * FROM `$t`");
        }
        foreach (self::KEEP_TABLES as $t) {
            try {
                $tables['keep'][$t] = Database::all("SELECT * FROM `$t`");
            } catch (\Throwable) {
                // before the operations update the table is not there yet
            }
        }
        $json = json_encode(['app' => 'femini-restore-point', 'at' => gmdate('c'), 'rev' => (int)Database::value('SELECT rev FROM sync_state WHERE id = 1'), 'tables' => $tables],
            JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        $gz = $json === false ? false : gzencode($json, 6);
        $name = $what . '-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(3)) . '.json.gz';
        $path = self::dir() . '/' . $name;
        // written beside it first and renamed, so a copy cut off half way never looks like a finished one
        if ($gz === false || file_put_contents("$path.part", $gz) !== strlen($gz) || !rename("$path.part", $path)) {
            @unlink("$path.part");
            @unlink($path);
            throw new HttpError(500, 'safety_failed', 'مقدرتش أحفظ نسخة أمان قبل الاسترجاع، فما عملتش حاجة.');
        }
        return $name;
    }

    /** The backup's files back with their kind and owner. @param array<string,array{0:string,1:?string}> $known */
    private static function putFiles(\stdClass $b, array $known, string $userId): int
    {
        $photos = (array)($b->photos ?? []);
        $items = [];
        foreach ((array)($b->files ?? []) as $f) {        // this app's backups: a list with kind/owner + the content's key
            $at = (string)($f->uploadedAt ?? '');
            $items[] = ['kind' => (string)($f->kind ?? ''), 'ot' => (string)($f->ownerType ?? ''), 'oid' => (string)($f->ownerId ?? ''),
                'name' => (string)($f->name ?? 'file'), 'data' => $photos[(string)($f->data ?? '')] ?? null,
                'at' => preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $at) ? $at : null];   // keeps the original upload time
        }
        if (!$items) {                                    // the original app's backups: photos only, keyed by owner
            foreach ($photos as $key => $data) {
                $cx = str_starts_with((string)$key, 'cx_');
                $items[] = ['kind' => $cx ? 'cancel' : 'doc_photo', 'ot' => $cx ? 'order' : 'doc', 'oid' => (string)preg_replace('/^cx_/', '', (string)$key), 'name' => "$key.jpg", 'data' => $data];
            }
        }
        $n = 0;
        foreach ($items as $it) {
            if (!is_string($it['data']) || !preg_match('#^data:([^;,]*)(;base64)?,(.*)$#s', $it['data'], $m) || $it['oid'] === '') {
                continue;
            }
            $bytes = $m[2] !== '' ? base64_decode($m[3], true) : rawurldecode($m[3]);
            if ($bytes === false || $bytes === '') {
                continue;
            }
            $sha = hash('sha256', $bytes);
            $dup = Database::value('SELECT id FROM files WHERE sha256 = ? AND owner_type = ? AND owner_id = ? AND kind = ?', [$sha, $it['ot'], $it['oid'], $it['kind']]);
            if ($dup !== null) {
                $n++;
                continue;
            }
            if (isset($known[$sha]) && is_file(FileStore::absolute($known[$sha][0]))) {   // already on disk: point to it
                Database::run(
                    'INSERT INTO files (kind, owner_type, owner_id, orig_name, mime, size_bytes, sha256, path, thumb_path, uploaded_by, uploaded_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())',
                    [$it['kind'], $it['ot'], $it['oid'], mb_substr($it['name'], 0, 200), $m[1] ?: 'application/octet-stream', strlen($bytes), $sha, $known[$sha][0], $known[$sha][1], $userId]
                );
                $id = (int)Database::pdo()->lastInsertId();
            } else {
                $tmp = tempnam(sys_get_temp_dir(), 'rs');
                file_put_contents($tmp, $bytes);
                try {
                    $id = (int)FileStore::saveLocal($tmp, $it['name'], $it['kind'], $it['ot'], $it['oid'], $userId)['id'];
                } finally {
                    @unlink($tmp);
                }
            }
            if (!empty($it['at'])) {
                Database::run('UPDATE files SET uploaded_at = ? WHERE id = ?', [$it['at'], $id]);
            }
            $n++;
        }
        return $n;
    }
}
