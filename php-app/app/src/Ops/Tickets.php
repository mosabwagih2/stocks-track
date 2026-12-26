<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Auth\Permissions;
use Femini\Database;
use Femini\Http\HttpError;

/**
 * Order tickets: a return, a shipping problem, a lost or damaged piece … opened on one or more order codes / waybills,
 * followed somewhere (the shipping company, the warehouse, the factory …), with photos and a timeline of every update,
 * and closed with an outcome. Order codes only: no customer names or phones are ever stored here.
 * Tickets never move stock: what happens to the pieces is done in Operations, as always.
 * Who sees what: the one who opened it and the one following it; managers ("tickets" permission, admins) see every ticket.
 */
final class Tickets
{
    public const TYPES = ['return' => 'مرتجع', 'shipping' => 'مشكلة شحن', 'lost' => 'قطعة مفقودة', 'damaged' => 'قطعة تالفة', 'wrong' => 'قطعة غلط', 'customer' => 'طلب عميل', 'other' => 'حاجة تانية'];
    public const FOLLOW = ['courier' => 'شركة الشحن', 'warehouse' => 'المخزن', 'factory' => 'المصنع', 'cs' => 'خدمة العملاء', 'shop' => 'المحل', 'other' => 'مكان تاني'];
    /** what a ticket may be opened about, most common first; the older kinds in TYPES stay for the tickets that have them */
    public const NEW_TYPES = ['lost', 'wrong', 'damaged', 'shipping', 'other'];
    public const OUTCOMES = ['solved' => 'اتحلّت', 'replaced' => 'اتبدّلت القطعة', 'back_stock' => 'القطعة رجعت المخزن', 'compensated' => 'اتعوّضنا', 'lost' => 'اتأكد إنها ضاعت', 'cancelled' => 'اتلغت', 'none' => 'من غير إجراء', 'with_customer' => 'طلعت مع العميل (تسليم جزئي)'];
    /** how a ticket is closed, by where the piece ended up; the older outcomes stay for the tickets closed with them (and pages still open) */
    public const CLOSE_WITH = ['back_stock', 'with_customer', 'compensated', 'lost', 'solved'];

    /** the part of the work a ticket is about: a customer return, a factory delivery, a shop supply, an Amazon / noon order, a Vendoor order */
    public const SECTIONS = ['return' => 'مرتجع عملاء', 'delivery' => 'توريد المصنع', 'shop' => 'توريد المحل', 'market' => 'أمازون ونون', 'order' => 'أوردر فيندور', 'other' => 'عام'];

    /** The section of a ticket that was stored without one (every ticket before 26-12-2026), or opened by hand without choosing: from its title, order numbers and type. */
    public static function sectionOf(string $type, string $title, string $refs): string
    {
        return match (true) {
            str_starts_with($title, 'فرق في توريد المحل') => 'shop',
            str_starts_with($title, 'فرق في التوريد') => 'delivery',
            self::hasMarketOrder($refs) => 'market',
            $type === 'return' => 'return',
            $refs !== '' => 'order',
            default => 'other',
        };
    }

    /** Is one of the codes an Amazon / noon order? Amazon's by its shape, noon's (and any other) by the orders kept from the sheets; a noon line is its order and «-1». */
    private static function hasMarketOrder(string $refs): bool
    {
        if (preg_match('/(^| )\d{3}-\d{7}-\d{7}( |$)/', $refs)) {
            return true;
        }
        // Vendoor's own codes and waybills (ED1234, 23959877) are never looked up
        $ask = array_filter(explode(' ', $refs), static fn($r) => $r !== '' && !preg_match('/^([A-Z]{2}\d{1,5}|\d+)$/', $r));
        $ask = array_values(array_unique(array_merge($ask, array_map(static fn($r) => (string)preg_replace('/-\d+$/', '', $r), $ask))));
        return $ask && Database::value("SELECT 1 FROM mk_orders WHERE ch IN ('AMAZON','NOON') AND order_id IN (" . implode(',', array_fill(0, count($ask), '?')) . ') LIMIT 1', $ask) !== null;
    }

    public static function manager(array $user): bool
    {
        return Permissions::can($user, 'tickets');
    }

    public static function canOpen(array $user): bool
    {
        return Permissions::canWrite($user) || self::manager($user);
    }

    /** "ED123  wb-55, x" → "ED123 WB-55 X": upper-cased codes, letters / digits / dash only. */
    public static function cleanRefs(string $raw): string
    {
        preg_match_all('/[A-Za-z0-9-]{2,40}/', $raw, $m);
        $refs = array_values(array_unique(array_map('strtoupper', $m[0])));
        return implode(' ', array_slice($refs, 0, 20));
    }

    private static function load(int $id): array
    {
        $t = Database::one('SELECT * FROM tickets WHERE id = ?', [$id]);
        if ($t === null) {
            throw new HttpError(404, 'not_found', 'التذكرة مش موجودة.');
        }
        return $t;
    }

    private static function mayAct(array $user, array $t): void
    {
        if (!self::manager($user) && $t['opened_by'] !== $user['id'] && $t['owner_id'] !== $user['id']) {
            throw new HttpError(403, 'forbidden', 'التذكرة دي مش ليك.');
        }
    }

    /** @return array<string,mixed> */
    public static function present(array $t, array $names): array
    {
        $p = json_decode((string)$t['payload'], true) ?: [];
        $iso = static fn($v) => $v === null ? null : gmdate('c', strtotime($v . ' UTC'));
        return [
            'id' => (int)$t['id'], 'no' => $t['no'], 'type' => $t['type'], 'status' => $t['status'], 'title' => $t['title'],
            'section' => $p['section'] ?? self::sectionOf((string)$t['type'], (string)$t['title'], (string)$t['refs']),
            'refs' => $t['refs'] === '' ? [] : explode(' ', $t['refs']), 'follow' => $t['follow'], 'outcome' => $t['outcome'],
            'openedBy' => $t['opened_by'], 'openedByName' => $names[$t['opened_by']] ?? '', 'owner' => $t['owner_id'], 'ownerName' => $names[$t['owner_id']] ?? '',
            'createdAt' => $iso($t['created_at']), 'updatedAt' => $iso($t['updated_at']), 'closedAt' => $iso($t['closed_at']),
            'timeline' => $p['timeline'] ?? [],
        ];
    }

    private static function names(): array
    {
        return array_column(Database::all('SELECT id, name FROM users'), 'name', 'id');
    }

    public static function list(array $user, string $status = ''): array
    {
        $where = [];
        $args = [];
        if (!self::manager($user)) {
            $where[] = '(opened_by = ? OR owner_id = ?)';
            $args[] = $user['id'];
            $args[] = $user['id'];
        }
        if (in_array($status, ['open', 'closed'], true)) {
            $where[] = 'status = ?';
            $args[] = $status;
        }
        $rows = Database::all('SELECT * FROM tickets' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY status = \'closed\', updated_at DESC LIMIT 500', $args);
        $names = self::names();
        return array_map(static fn($t) => self::present($t, $names), $rows);
    }

    /** Opens a ticket. An order code that already has an open ticket asks first (409 + the other ticket), unless $force. */
    public static function create(array $user, array $in, bool $force): array
    {
        if (!self::canOpen($user)) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بفتح تذاكر.');
        }
        $type = (string)($in['type'] ?? '');
        $title = trim((string)($in['title'] ?? ''));
        $refs = self::cleanRefs((string)($in['refs'] ?? ''));
        $follow = (string)($in['follow'] ?? 'warehouse');
        $owner = (string)($in['owner'] ?? $user['id']);
        $text = trim((string)($in['text'] ?? ''));
        if (!isset(self::TYPES[$type])) {
            throw new HttpError(422, 'bad_type', 'اختار نوع التذكرة.');
        }
        if ($title === '' && $refs === '') {
            throw new HttpError(422, 'bad_title', 'اكتب عنوان أو كود أوردر واحد على الأقل.');
        }
        if (!isset(self::FOLLOW[$follow])) {
            throw new HttpError(422, 'bad_follow', 'اختار بتتابعها فين.');
        }
        $section = (string)($in['section'] ?? '');
        if ($section === '') {
            $section = self::sectionOf($type, $title, $refs);
        } elseif (!isset(self::SECTIONS[$section])) {
            throw new HttpError(422, 'bad_section', 'اختار القسم من القايمة.');
        }
        if (!Database::value('SELECT COUNT(*) FROM users WHERE id = ? AND active = 1 AND arch = 0', [$owner])) {
            throw new HttpError(422, 'bad_owner', 'الشخص اللي هيتابع مش موجود.');
        }
        if (!$force && $refs !== '') {
            $names = self::names();
            foreach (explode(' ', $refs) as $r) {
                $dup = Database::one("SELECT * FROM tickets WHERE status = 'open' AND CONCAT(' ', refs, ' ') LIKE ? LIMIT 1", ['% ' . $r . ' %']);
                if ($dup !== null) {
                    throw new HttpError(409, 'duplicate', "الأوردر $r عليه تذكرة مفتوحة بالفعل ({$dup['no']}).", ['dup' => self::present($dup, $names)]);
                }
            }
        }
        $files = self::cleanFiles($in['files'] ?? []);
        return Database::transaction(function () use ($user, $type, $title, $refs, $follow, $owner, $text, $files, $section): array {
            $timeline = [['t' => gmdate('c'), 'by' => $user['name'], 'kind' => 'open', 'text' => mb_substr($text, 0, 2000), 'files' => $files]];
            Database::run(
                "INSERT INTO tickets (no, type, status, title, refs, follow, opened_by, owner_id, created_at, updated_at, payload) VALUES (?,?,'open',?,?,?,?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP(),?)",
                ['new-' . bin2hex(random_bytes(5)), $type, mb_substr($title !== '' ? $title : self::TYPES[$type] . ' · ' . $refs, 0, 200), $refs, $follow, $user['id'], $owner,
                 json_encode(['section' => $section, 'timeline' => $timeline], JSON_UNESCAPED_UNICODE)]
            );
            $id = (int)Database::pdo()->lastInsertId();
            $no = sprintf('TKT-%04d', $id);   // numbered by the row itself: two tickets opened at once never share a number
            Database::run('UPDATE tickets SET no = ? WHERE id = ?', [$no, $id]);
            $to = array_diff(array_merge([$owner], Notify::usersWith('tickets')), [$user['id']]);
            Notify::send($to, 'ticket', "تذكرة جديدة $no: " . self::TYPES[$type], ($refs !== '' ? "أوردر $refs · " : '') . "فتحها {$user['name']}", '/tickets?id=' . $id);
            return self::present(self::load($id), self::names());
        });
    }

    /** @return array<int,int> ids of files uploaded for tickets */
    private static function cleanFiles(mixed $files): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', is_array($files) ? $files : []), static fn($i) => $i > 0)));
        if (!$ids) {
            return [];
        }
        $ok = array_map('intval', array_column(Database::all(
            "SELECT id FROM files WHERE kind = 'ticket' AND id IN (" . implode(',', array_fill(0, count($ids), '?')) . ')', $ids
        ), 'id'));
        return array_values(array_intersect($ids, $ok));
    }

    /** update (text + files) · follow · owner · close · reopen */
    public static function act(array $user, int $id, string $action, array $in): array
    {
        return Database::transaction(function () use ($user, $id, $action, $in): array {
            $t = Database::one('SELECT * FROM tickets WHERE id = ? FOR UPDATE', [$id]) ?? throw new HttpError(404, 'not_found', 'التذكرة مش موجودة.');
            self::mayAct($user, $t);
            $p = json_decode((string)$t['payload'], true) ?: ['timeline' => []];
            $entry = ['t' => gmdate('c'), 'by' => $user['name'], 'kind' => $action];
            $set = [];
            $notifyText = '';
            switch ($action) {
                case 'update':
                    $text = trim((string)($in['text'] ?? ''));
                    $files = self::cleanFiles($in['files'] ?? []);
                    if ($text === '' && !$files) {
                        throw new HttpError(422, 'empty', 'اكتب التحديث أو ضيف صورة.');
                    }
                    $entry += ['text' => mb_substr($text, 0, 2000), 'files' => $files];
                    $notifyText = mb_substr($text, 0, 120);
                    break;
                case 'follow':
                    $f = (string)($in['follow'] ?? '');
                    if (!isset(self::FOLLOW[$f])) {
                        throw new HttpError(422, 'bad_follow', 'اختار بتتابعها فين.');
                    }
                    $set['follow'] = $f;
                    $entry['text'] = 'بقت متابعة مع: ' . self::FOLLOW[$f];
                    break;
                case 'owner':
                    $o = (string)($in['owner'] ?? '');
                    if (!Database::value('SELECT COUNT(*) FROM users WHERE id = ? AND active = 1 AND arch = 0', [$o])) {
                        throw new HttpError(422, 'bad_owner', 'الشخص مش موجود.');
                    }
                    $set['owner_id'] = $o;
                    $entry['text'] = 'بقى بيتابعها: ' . (string)Database::value('SELECT name FROM users WHERE id = ?', [$o]);
                    break;
                case 'close':
                    $o = (string)($in['outcome'] ?? '');
                    if ($t['status'] === 'closed') {
                        throw new HttpError(409, 'closed', 'التذكرة مقفولة بالفعل.');
                    }
                    if (!isset(self::OUTCOMES[$o])) {
                        throw new HttpError(422, 'bad_outcome', 'اختار النتيجة.');
                    }
                    $set += ['status' => 'closed', 'outcome' => $o];
                    $entry += ['text' => self::OUTCOMES[$o] . (trim((string)($in['note'] ?? '')) !== '' ? ' · ' . mb_substr(trim((string)$in['note']), 0, 1000) : ''), 'files' => self::cleanFiles($in['files'] ?? [])];
                    $notifyText = 'اتقفلت: ' . self::OUTCOMES[$o];
                    break;
                case 'reopen':
                    if ($t['status'] !== 'closed') {
                        throw new HttpError(409, 'open', 'التذكرة مفتوحة بالفعل.');
                    }
                    $reason = trim((string)($in['reason'] ?? ''));
                    if ($reason === '') {
                        throw new HttpError(422, 'reason', 'اكتب سبب إعادة الفتح.');
                    }
                    $set += ['status' => 'open', 'outcome' => null];
                    $entry['text'] = 'اتفتحت تاني: ' . mb_substr($reason, 0, 500);
                    $notifyText = $entry['text'];
                    break;
                default:
                    throw new HttpError(422, 'bad_action', 'إجراء غير معروف.');
            }
            $p['timeline'][] = $entry;
            $cols = ['payload = ?', 'updated_at = UTC_TIMESTAMP()'];
            $args = [json_encode($p, JSON_UNESCAPED_UNICODE)];
            foreach ($set as $k => $v) {
                $cols[] = "$k = ?";
                $args[] = $v;
            }
            if (($set['status'] ?? '') === 'closed') {
                $cols[] = 'closed_at = UTC_TIMESTAMP()';
            } elseif (($set['status'] ?? '') === 'open') {
                $cols[] = 'closed_at = NULL';
            }
            $args[] = $id;
            Database::run('UPDATE tickets SET ' . implode(', ', $cols) . ' WHERE id = ?', $args);
            if ($notifyText !== '' || $action === 'owner') {
                $to = array_diff([$t['opened_by'], $set['owner_id'] ?? $t['owner_id']], [$user['id']]);
                Notify::send($to, 'ticket', "{$t['no']} · {$user['name']}", $notifyText !== '' ? $notifyText : $entry['text'], '/tickets?id=' . $id);
            }
            return self::present(self::load($id), self::names());
        });
    }

    /** Open tickets per order code, for the order screens and the overview. @return array<string,array{no:string,id:int}> */
    public static function openByRef(): array
    {
        $out = [];
        foreach (Database::all("SELECT id, no, refs FROM tickets WHERE status = 'open' AND refs <> ''") as $t) {
            foreach (explode(' ', $t['refs']) as $r) {
                $out[$r] = ['no' => $t['no'], 'id' => (int)$t['id']];
            }
        }
        return $out;
    }
}
