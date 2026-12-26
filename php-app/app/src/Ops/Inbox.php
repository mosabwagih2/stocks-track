<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Auth\Permissions;
use Femini\Config;
use Femini\Database;
use Femini\Files\FileStore;
use Femini\Http\HttpError;
use Femini\Http\Request;

/**
 * Sheets that arrive by themselves: the WhatsApp archiver posts each file sent in the Femini groups here, with the group's
 * slot. The server only keeps the file and lists it; it never reads a sheet and never moves stock or writes a settlement.
 * The app opens a pickup / scan in its usual upload screen for a person to confirm, and the admin's own page records a
 * settlement (that is the only place a settlement is ever written, as for one uploaded by hand).
 *
 * Who sees an item: ops (pickup or scan) anyone who may upload either; returns who receives returns; settle the admin only,
 * like the settlements themselves (their originals are the admin's too); cancel (a message asking to cancel order `ref`,
 * with the crossed-out waybill photo when one came with it) who may cancel orders. Nothing is cancelled here.
 */
final class Inbox
{
    public const SLOTS = ['ops', 'returns', 'settle', 'cancel'];

    /** POST /api/inbox/hook: the archiver, with the shared key. Idempotent on the message id. @return array<string,mixed> */
    public static function receive(Request $req): array
    {
        $key = (string)Config::get('inbox.key', '');
        $sent = preg_replace('/^Bearer\s+/i', '', (string)$req->header('Authorization'));
        if (strlen($key) < 24 || !hash_equals($key, (string)$sent)) {
            throw new HttpError(404, 'not_found', 'Not found.');   // switched off, or a wrong key: the route does not exist
        }
        $slot = (string)($_POST['slot'] ?? '');
        $msg = trim((string)($_POST['msg_id'] ?? ''));
        if (!in_array($slot, self::SLOTS, true)) {
            throw new HttpError(422, 'bad_slot', 'slot must be one of ' . implode(', ', self::SLOTS));
        }
        if ($msg === '' || strlen($msg) > 80) {
            throw new HttpError(422, 'bad_msg', 'msg_id is required.');
        }
        $have = Database::one("SELECT id, status FROM inbox WHERE source = 'whatsapp' AND msg_id = ?", [$msg]);
        if ($have !== null) {
            return ['id' => (int)$have['id'], 'status' => $have['status'], 'dup' => true];
        }
        $ref = strtolower(trim((string)($_POST['ref'] ?? '')));
        if ($slot === 'cancel' && !preg_match('/^(?:[a-z]{2}\d{4}|\d{6,12})$/', $ref)) {
            throw new HttpError(422, 'bad_ref', 'ref (the order code) is required for a cancel request.');
        }
        if ($slot === 'cancel') {
            // one open request per order: a follow-up («تم الغاء gc8988») joins the one already waiting
            $open = Database::one("SELECT id, status FROM inbox WHERE slot = 'cancel' AND ref = ? AND status IN ('new', 'busy') ORDER BY id DESC LIMIT 1", [$ref]);
            if ($open !== null) {
                return ['id' => (int)$open['id'], 'status' => $open['status'], 'dup' => true];
            }
        }
        // a sheet needs its file; a cancel request may come without a photo
        if (!isset($req->files['file']) && $slot !== 'cancel') {
            throw new HttpError(422, 'no_file', 'file is required.');
        }
        $file = null;
        if (isset($req->files['file'])) {
            $name = (string)($_POST['file_name'] ?? '');
            $upload = $req->files['file'];
            if ($name !== '') {
                $upload['name'] = $name;   // the name as sent in WhatsApp: a settlement's day may only be in it
            }
            $file = FileStore::save($upload, 'inbox', 'inbox', 'wa-' . substr(hash('sha256', $msg), 0, 24), 'whatsapp');
        }
        $sentAt = strtotime((string)($_POST['sent_at'] ?? ''));
        $sender = mb_substr((string)($_POST['sender'] ?? ''), 0, 120);
        Database::run(
            'INSERT INTO inbox (slot, source, msg_id, group_jid, group_name, sender, caption, ref, sent_at, file_id, file_name, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())',
            [$slot, 'whatsapp', $msg, mb_substr((string)($_POST['group_jid'] ?? ''), 0, 64), mb_substr((string)($_POST['group_name'] ?? ''), 0, 120),
             $sender, mb_substr((string)($_POST['caption'] ?? ''), 0, 500), $slot === 'cancel' ? $ref : '',
             $sentAt ? gmdate('Y-m-d H:i:s', $sentAt) : null, $file['id'] ?? null, mb_substr((string)($file['name'] ?? ''), 0, 200)]
        );
        $id = (int)Database::pdo()->lastInsertId();
        // the settlement is recorded by itself when the admin opens the app: no notice for it, only for what waits for a person
        if ($slot === 'cancel') {
            // the code and who asked only: the message itself may carry a customer's name or number
            Notify::send(Notify::usersWith('cancel'), 'inbox', "🚫 طلب إلغاء {$ref} من الواتساب", $sender, '/?inbox=' . $id, 'inbox:' . $id);
        } elseif ($slot !== 'settle') {
            $who = $slot === 'returns' ? Notify::usersWith('returns') : array_merge(Notify::usersWith('pickup'), Notify::usersWith('scan'));
            $what = $slot === 'returns' ? 'شيت مرتجعات' : 'شيت (بيك أب أو إسكان)';
            Notify::send($who, 'inbox', "📥 {$what} جديد من الواتساب", trim($sender . ' · ' . $file['name'], ' ·'), '/?inbox=' . $id, 'inbox:' . $id);
        }
        return ['id' => $id, 'status' => 'new', 'dup' => false];
    }

    public static function canSee(array $user, string $slot): bool
    {
        return match ($slot) {
            'ops' => Permissions::canAny($user, ['pickup', 'scan']),
            'returns' => Permissions::can($user, 'returns'),
            'settle' => Permissions::isAdmin($user),
            'cancel' => Permissions::can($user, 'cancel'),
            default => false,
        };
    }

    /** what a sheet someone uploaded without opening it from the inbox is closed with */
    private const BY_HAND = 'اترفع بإيد';
    /** `result` of an item a person put back: it is never closed by itself again */
    private const KEPT = 'reopened';

    /**
     * A sheet that was uploaded by hand leaves the inbox by itself, so it is neither uploaded twice nor left to pile up:
     *  - the very same file (its content, whatever its name) is kept with a pickup, a scan or a return that still stands;
     *  - a returns sheet (sent more than once, never the same bytes): a return recorded or sent for approval after it arrived
     *    names a sheet of that name.
     * Settlements and cancel requests have their own answers. Nothing is recorded here, and «reopen» brings an item back for good.
     */
    public static function closeUploaded(): int
    {
        $new = Database::all("SELECT i.id, i.slot, i.file_name, COALESCE(i.sent_at, i.created_at) AS sent, f.sha256 FROM inbox i JOIN files f ON f.id = i.file_id
                               WHERE i.status = 'new' AND i.result = '' AND i.slot IN ('ops', 'returns')");
        if (!$new) {
            return 0;
        }
        $names = null;
        $n = 0;
        foreach ($new as $r) {
            $why = Database::value(
                "SELECT COALESCE(d.doc_no, p.id, '') FROM files f
                   LEFT JOIN docs d ON f.owner_type = 'doc' AND d.id = f.owner_id AND d.gone = 0 AND d.status <> 'reversed'
                   LEFT JOIN pickups p ON f.owner_type = 'pickup' AND p.id = f.owner_id AND p.gone = 0
                  WHERE f.sha256 = ? AND f.owner_type IN ('doc', 'pickup') AND (d.id IS NOT NULL OR p.id IS NOT NULL) LIMIT 1", [$r['sha256']]
            );
            if ($why === null && $r['slot'] === 'returns') {
                $names ??= self::returnSheets();
                foreach ($names[self::sheetName((string)$r['file_name'])] ?? [] as [$at, $no]) {
                    if ($at >= (int)strtotime($r['sent'] . ' UTC')) {
                        $why = $no;
                        break;
                    }
                }
            }
            if ($why !== null) {
                $n += Database::run("UPDATE inbox SET status = 'done', result = ?, done_by = NULL, done_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'new' AND result = ''",
                    [mb_substr(self::BY_HAND . ($why !== '' ? " · $why" : ''), 0, 300), $r['id']])->rowCount();
            }
        }
        return $n;
    }

    /** The names of the sheets in the returns of the last 60 days: name => [[when it was recorded or sent (seconds), its number]]. */
    private static function returnSheets(): array
    {
        $out = [];
        foreach (Database::all("SELECT doc_no, payload, (SELECT MIN(t) FROM moves m WHERE m.doc = docs.doc_no) AS t FROM docs
                                 WHERE type IN ('RTN', 'MKR') AND gone = 0 AND status IN ('draft', 'done') AND (on_date IS NULL OR on_date >= UTC_DATE() - INTERVAL 60 DAY)") as $r) {
            $h = json_decode((string)$r['payload'], true)['hdr'] ?? [];
            $review = $h['review'] ?? null;
            if (!empty($h['editOf']) || ($r['doc_no'] === null && !is_array($review))) {
                continue;   // an old return opened to correct, or a draft nobody sent: neither answers a sheet
            }
            $at = $r['doc_no'] === null ? (int)strtotime((string)($review['at'] ?? '')) : intdiv((int)$r['t'], 1000);
            foreach ((array)($h['sheets'] ?? []) as $name) {
                $out[self::sheetName((string)$name)][] = [$at, (string)($r['doc_no'] ?? '')];
            }
        }
        return $out;
    }

    /** a sheet's name without what a second download adds («x (1).xlsx»), its extension and its spaces */
    private static function sheetName(string $name): string
    {
        $base = preg_replace('/\.(xlsx|xls|csv)$/iu', '', trim($name)) ?? $name;
        return mb_strtolower(preg_replace('/\s+/u', ' ', trim(preg_replace('/\s*\(\d{1,2}\)$/u', '', trim($base)) ?? $base)) ?? $base);
    }

    /** The items $user may see: everything waiting, and the last 30 handled. @return array<int,array<string,mixed>> */
    public static function list(array $user): array
    {
        self::closeUploaded();
        $rows = Database::all(
            "(SELECT * FROM inbox WHERE status IN ('new', 'busy') ORDER BY id DESC LIMIT 200)
             UNION ALL (SELECT * FROM inbox WHERE status NOT IN ('new', 'busy') ORDER BY id DESC LIMIT 60)"
        );
        $names = [];
        foreach (Database::all('SELECT id, name FROM users') as $u) {
            $names[(string)$u['id']] = (string)$u['name'];
        }
        $out = [];
        foreach ($rows as $r) {
            if (!self::canSee($user, (string)$r['slot'])) {
                continue;
            }
            $out[] = self::present($r, $names);
        }
        usort($out, static fn($a, $b) => $b['id'] <=> $a['id']);
        return $out;
    }

    /** @param array<string,string> $names */
    private static function present(array $r, array $names = []): array
    {
        $utc = static fn($v) => $v === null ? null : gmdate('c', (int)strtotime($v . ' UTC'));
        return [
            'id' => (int)$r['id'], 'slot' => $r['slot'], 'status' => $r['status'], 'group' => $r['group_name'], 'sender' => $r['sender'],
            'caption' => $r['caption'], 'ref' => (string)($r['ref'] ?? ''), 'sentAt' => $utc($r['sent_at']), 'at' => $utc($r['created_at']), 'fileId' => (int)($r['file_id'] ?? 0),
            'fileName' => $r['file_name'], 'result' => $r['result'], 'doneBy' => $r['done_by'], 'doneByName' => $names[(string)$r['done_by']] ?? '',
            'doneAt' => $utc($r['done_at']),
        ];
    }

    /**
     * claim: one page takes the item before recording it (a settlement recorded by itself from two open pages at once would
     * be written twice); `claimed` says whether this page got it. A claim left for 10 minutes (a closed page) lapses.
     * done (it was uploaded: `result` says what it became), dismiss (put aside, `result` says why), reopen.
     * @return array<string,mixed>
     */
    public static function act(array $user, int $id, string $action, string $result): array
    {
        $r = Database::one('SELECT * FROM inbox WHERE id = ?', [$id]);
        if ($r === null || !self::canSee($user, (string)$r['slot'])) {
            throw new HttpError(404, 'not_found', 'الشيت ده مش موجود.');
        }
        if (!Permissions::canWrite($user)) {   // reopen too: a read-only account changes nothing
            throw new HttpError(403, 'read_only', 'حساب القراءة فقط مش بيعدّل.');
        }
        if ($action === 'claim') {
            $n = Database::run(
                "UPDATE inbox SET status = 'busy', done_by = ?, done_at = UTC_TIMESTAMP()
                 WHERE id = ? AND (status = 'new' OR (status = 'busy' AND done_at < UTC_TIMESTAMP() - INTERVAL 10 MINUTE))",
                [$user['id'], $id]
            )->rowCount();
            return self::present(Database::one('SELECT * FROM inbox WHERE id = ?', [$id]) ?? $r) + ['claimed' => $n === 1];
        }
        $status = match ($action) {
            'done' => 'done', 'dismiss' => 'dismissed', 'reopen' => 'new',
            default => throw new HttpError(422, 'bad_action', 'إجراء غير معروف.'),
        };
        // closed by itself while the page that opened it from here was finishing: that page knows better what it became
        $byHand = $action === 'done' && $r['status'] === 'done' && $r['done_by'] === null && str_starts_with((string)$r['result'], self::BY_HAND);
        if ($action !== 'reopen' && !$byHand && !in_array($r['status'], ['new', 'busy'], true)) {
            // a second page that finished the same sheet: the first answer stays
            return self::present($r);
        }
        Database::run(
            'UPDATE inbox SET status = ?, result = ?, done_by = ?, done_at = ' . ($status === 'new' ? 'NULL' : 'UTC_TIMESTAMP()') . ' WHERE id = ?',
            [$status, $status === 'new' ? self::KEPT : mb_substr($result, 0, 300), $status === 'new' ? null : $user['id'], $id]
        );
        return self::present(Database::one('SELECT * FROM inbox WHERE id = ?', [$id]) ?? $r);
    }

    /** May $user download the file of an inbox item (files.owner_type = 'inbox')? */
    public static function fileVisible(array $user, int $fileId): bool
    {
        $slot = Database::value('SELECT slot FROM inbox WHERE file_id = ? ORDER BY id DESC LIMIT 1', [$fileId]);
        return is_string($slot) && self::canSee($user, $slot);
    }
}
