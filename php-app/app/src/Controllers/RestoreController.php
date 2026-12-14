<?php
declare(strict_types=1);

namespace Femini\Controllers;

use Femini\Auth\Auth;
use Femini\Config;
use Femini\Auth\Permissions;
use Femini\Http\HttpError;
use Femini\Http\Request;
use Femini\Http\Response;
use Femini\Sync\FreshStart;
use Femini\Sync\Restore;

/**
 * Admin only: put the whole stock data back from a full backup file, or back to a safety copy taken before a restore.
 *   POST /api/admin/restore/part       a big backup sent in parts (token, i, n, file "part"): each part is small enough for any upload limit
 *   POST /api/admin/restore            file "backup" (or upload=<token> + n, the parts sent before); mode=check → what it holds;
 *                                      mode=run + confirm="استرجاع" → restore
 *   GET  /api/admin/restore/points     the safety copies kept on the server
 *   POST /api/admin/restore/undo       name=<safety copy>, confirm="استرجاع"
 */
final class RestoreController
{
    private const WORD = 'استرجاع';
    /** a backup holds its photos: sent in parts it may be large, up to this many parts of PART_MAX each */
    private const PARTS_MAX = 400;
    private const PART_MAX = 4 * 1048576;

    /** POST /api/admin/restore/part: one part of a backup file, kept until the restore reads them all (or for a day). */
    public static function part(Request $req): never
    {
        self::admin();
        $token = (string)($_POST['token'] ?? ''); $i = (int)($_POST['i'] ?? -1); $n = (int)($_POST['n'] ?? 0);
        if (!preg_match('/^[a-f0-9]{32}$/', $token) || $n < 1 || $n > self::PARTS_MAX || $i < 0 || $i >= $n) {
            throw new HttpError(422, 'bad_part', 'جزء الملف ده مش سليم. ارفع الملف تاني.');
        }
        $up = self::uploaded($req, 'part');
        if ((int)filesize($up['tmp_name']) > self::PART_MAX) {
            throw new HttpError(413, 'too_large', 'جزء الملف أكبر من المسموح.');
        }
        $dir = self::partsDir($token, true);
        if (!move_uploaded_file($up['tmp_name'], $dir . '/' . sprintf('%04d', $i))) {
            throw new HttpError(500, 'storage_error', 'مش قادر أحفظ جزء الملف على السيرفر.');
        }
        Response::json(['ok' => true, 'i' => $i]);
    }

    public static function restore(Request $req): never
    {
        $user = self::admin();
        @set_time_limit(300);
        @ini_set('memory_limit', '1024M');   // a backup with its photos is read whole
        $token = (string)($_POST['upload'] ?? '');
        if ($token !== '') {
            $raw = self::joinParts($token, (int)($_POST['n'] ?? 0));
            $label = basename((string)($_POST['name'] ?? 'backup.json'));
        } else {
            $up = self::uploaded($req, 'backup');
            $raw = (string)file_get_contents($up['tmp_name']);
            $label = basename((string)($up['name'] ?? 'backup.json'));
        }
        $backup = json_decode($raw); unset($raw);
        if (!$backup instanceof \stdClass) {
            throw new HttpError(422, 'not_backup', 'الملف ده مش JSON سليم.');
        }
        if (($_POST['mode'] ?? 'check') !== 'run') {
            Response::json(['ok' => true, 'summary' => Restore::summary($backup)]);
        }
        if (trim((string)($_POST['confirm'] ?? '')) !== self::WORD) {
            throw new HttpError(422, 'confirm', 'للتأكيد اكتب كلمة «استرجاع».');
        }
        $res = Restore::run($backup, $user, $label);
        if ($token !== '') {
            self::dropParts($token);
        }
        Response::json(['ok' => true] + $res);
    }

    /** the uploaded file of a field, or why there is none (over the server's limits says so) */
    private static function uploaded(Request $req, string $field): array
    {
        $up = $req->files[$field] ?? null;
        if (!is_array($up)) {
            // over post_max_size PHP drops the whole body: the file is simply not there
            $len = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
            throw new HttpError(422, $len > 0 ? 'upload_failed' : 'no_file', $len > 0 ? 'الملف أكبر من الحد المسموح على السيرفر (post_max_size).' : 'اختار ملف النسخة الاحتياطية.');
        }
        if (($up['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file($up['tmp_name'] ?? '')) {
            $big = in_array($up['error'] ?? 0, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true);
            throw new HttpError(422, 'upload_failed', $big ? 'الملف أكبر من الحد المسموح على السيرفر (upload_max_filesize).' : 'رفع الملف فشل.');
        }
        return $up;
    }

    /** where the parts of one upload wait; parts left over from more than a day ago are removed on the way */
    private static function partsDir(string $token, bool $make): string
    {
        if (!preg_match('/^[a-f0-9]{32}$/', $token)) {
            throw new HttpError(422, 'bad_part', 'الملف ده مش مرفوع. ارفعه تاني.');
        }
        $base = rtrim((string)Config::get('app.storage_path'), '/') . '/restore-up';
        if ($make) {
            if (!is_dir($base) && !@mkdir($base, 0750, true) && !is_dir($base)) {
                throw new HttpError(500, 'storage_error', 'مش قادر أعمل فولدر الرفع على السيرفر.');
            }
            foreach (glob($base . '/*', GLOB_ONLYDIR) ?: [] as $old) {
                if (time() - (int)filemtime($old) > 86400) {
                    self::removeDir($old);
                }
            }
        }
        $dir = $base . '/' . $token;
        if ($make && !is_dir($dir) && !@mkdir($dir, 0750) && !is_dir($dir)) {
            throw new HttpError(500, 'storage_error', 'مش قادر أعمل فولدر الرفع على السيرفر.');
        }
        return $dir;
    }

    /** the parts of one upload, back as the whole file; every part must be there */
    private static function joinParts(string $token, int $n): string
    {
        $dir = self::partsDir($token, false);
        if ($n < 1 || $n > self::PARTS_MAX || !is_dir($dir)) {
            throw new HttpError(422, 'no_file', 'الملف ده مش مرفوع (أو اتمسح بعد يوم). ارفعه تاني.');
        }
        $raw = '';
        for ($i = 0; $i < $n; $i++) {
            $f = $dir . '/' . sprintf('%04d', $i);
            if (!is_file($f)) {
                throw new HttpError(422, 'missing_part', 'الملف ما اترفعش كله. ارفعه تاني.');
            }
            $raw .= (string)file_get_contents($f);
        }
        @touch($dir);
        return $raw;
    }

    private static function dropParts(string $token): void
    {
        self::removeDir(self::partsDir($token, false));
    }

    private static function removeDir(string $dir): void
    {
        foreach (glob($dir . '/*') ?: [] as $f) {
            @unlink($f);
        }
        @rmdir($dir);
    }

    /** GET /api/admin/fresh-start: what «بداية جديدة» would archive and the opening balance it would keep. */
    public static function freshPreview(Request $req): never
    {
        self::admin();
        Response::json(['ok' => true, 'preview' => FreshStart::preview()]);
    }

    /** POST /api/admin/fresh-start, confirm="أرشفة": archive everything, the current stock becomes the opening balance. */
    public static function fresh(Request $req): never
    {
        $user = self::admin();
        if (trim((string)($req->json()['confirm'] ?? '')) !== 'أرشفة') {
            throw new HttpError(422, 'confirm', 'للتأكيد اكتب كلمة «أرشفة».');
        }
        Response::json(['ok' => true] + FreshStart::run($user));
    }

    public static function points(Request $req): never
    {
        self::admin();
        Response::json(['ok' => true, 'points' => Restore::points()]);
    }

    public static function undo(Request $req): never
    {
        $user = self::admin();
        $body = $req->json();
        if (trim((string)($body['confirm'] ?? '')) !== self::WORD) {
            throw new HttpError(422, 'confirm', 'للتأكيد اكتب كلمة «استرجاع».');
        }
        @set_time_limit(300);
        Response::json(['ok' => true] + Restore::undo((string)($body['name'] ?? ''), $user));
    }

    /** GET /api/admin/restore/points/{name}: download one copy kept on the server. */
    public static function download(Request $req, array $p): never
    {
        self::admin();
        $path = Restore::pointPath((string)($p['name'] ?? ''));
        header('Content-Type: application/gzip');
        header('Content-Length: ' . filesize($path));
        header('Content-Disposition: attachment; filename="' . basename($path) . '"');
        header('Cache-Control: no-store');
        readfile($path);
        exit;
    }

    /** POST /api/admin/backup: today's automatic copy now, if it was not taken yet. */
    public static function backupNow(Request $req): never
    {
        self::admin();
        @set_time_limit(300);
        $name = Restore::daily();
        Response::json(['ok' => true, 'name' => $name, 'points' => Restore::points()]);
    }

    private static function admin(): array
    {
        $user = Auth::requireUser();
        if (!Permissions::isAdmin($user)) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.');
        }
        return $user;
    }
}
