<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Database;
use Femini\Http\HttpError;

/**
 * Attendance: check in / check out, measured against working hours set in Settings (Cairo time).
 *
 * Settings (server_kv "att"), edited by admins or the "team" permission:
 *   people: [userId…]              who checks in (empty = every active account)
 *   def:    {start:"10:00", end:"18:00", off:[5], grace:15}      everyone's hours (off: 0=Sunday … 6=Saturday)
 *   per:    {userId: {start, end, off, grace}}                    hours for chosen people, instead of def
 *   bio:    {mode: "off" | "all" | "some", users:[userId…]}       when the fingerprint / Face ID is required
 *   place:  {lat, lng, radius, mode: "off" | "note" | "block"}    the workplace: "note" records the distance of every check
 *           in / out and tells the managers when someone is far (also while checked in, from the open app); "block"
 *           also refuses a check in / out from far away or without the phone's location.
 *
 * Late = minutes after the start time beyond the grace minutes (counted from the start). Early = minutes before the end.
 * A day off still accepts a check in (counted as extra, never late).
 */
final class Attendance
{
    public const DEFAULTS = [
        'people' => [],
        'def' => ['start' => '10:00', 'end' => '18:00', 'off' => [5], 'grace' => 15],
        'per' => [],
        'bio' => ['mode' => 'off', 'users' => []],
        'place' => ['lat' => null, 'lng' => null, 'radius' => 150, 'mode' => 'off'],
    ];
    /** at most one "far from the workplace" alert per person in this many seconds (the phone's location jumps) */
    private const AWAY_EVERY = 1800;

    public static function settings(): array
    {
        $s = Kv::get('att', []);
        $s = is_array($s) ? $s : [];
        $out = self::DEFAULTS;
        foreach (['people', 'per'] as $k) {
            if (isset($s[$k]) && is_array($s[$k])) {
                $out[$k] = $s[$k];
            }
        }
        if (isset($s['def']) && is_array($s['def'])) {
            $out['def'] = self::cleanPlan($s['def']) ?? self::DEFAULTS['def'];
        }
        if (isset($s['bio']) && is_array($s['bio'])) {
            $out['bio'] = ['mode' => in_array($s['bio']['mode'] ?? '', ['off', 'all', 'some'], true) ? $s['bio']['mode'] : 'off',
                           'users' => array_values(array_filter((array)($s['bio']['users'] ?? []), 'is_string'))];
        }
        if (isset($s['place']) && is_array($s['place'])) {
            $out['place'] = self::cleanPlace($s['place']);
        }
        return $out;
    }

    private static function cleanPlace(array $p): array
    {
        $lat = is_numeric($p['lat'] ?? null) ? round((float)$p['lat'], 6) : null;
        $lng = is_numeric($p['lng'] ?? null) ? round((float)$p['lng'], 6) : null;
        if ($lat === null || $lng === null || abs($lat) > 90 || abs($lng) > 180 || ($lat == 0 && $lng == 0)) {
            $lat = $lng = null;
        }
        $mode = in_array($p['mode'] ?? '', ['off', 'note', 'block'], true) ? $p['mode'] : 'off';
        return ['lat' => $lat, 'lng' => $lng, 'radius' => max(30, min(5000, (int)($p['radius'] ?? 150))), 'mode' => $lat === null ? 'off' : $mode];
    }

    /**
     * Where a phone is against the workplace. $loc: {lat, lng, acc (metres)} from the phone. Null when no workplace is set.
     * @return array{dist:int,acc:int,far:bool}|null
     */
    public static function where(?array $loc, ?array $s = null): ?array
    {
        $p = ($s ?? self::settings())['place'];
        if ($p['mode'] === 'off' || !$loc || !is_numeric($loc['lat'] ?? null) || !is_numeric($loc['lng'] ?? null)) {
            return null;
        }
        $r = 6371000;
        $f1 = deg2rad((float)$p['lat']); $f2 = deg2rad((float)$loc['lat']);
        $dl = deg2rad((float)$loc['lng'] - (float)$p['lng']);
        $a = sin(($f2 - $f1) / 2) ** 2 + cos($f1) * cos($f2) * sin($dl / 2) ** 2;
        $dist = (int)round(2 * $r * asin(min(1, sqrt($a))));
        $acc = max(0, min(5000, (int)($loc['acc'] ?? 0)));
        // a weak fix (indoors) gets up to 100 m of benefit of the doubt
        return ['dist' => $dist, 'acc' => $acc, 'far' => $dist > $p['radius'] + min($acc, 100)];
    }

    public static function saveSettings(array $in): array
    {
        $users = array_column(Database::all('SELECT id FROM users WHERE arch = 0'), 'id');
        $only = static fn($list) => array_values(array_intersect(array_map('strval', (array)$list), $users));
        $def = self::cleanPlan((array)($in['def'] ?? []));
        if ($def === null) {
            throw new HttpError(422, 'bad_hours', 'مواعيد الشغل العامة مش مظبوطة (الساعة بالشكل 10:00).');
        }
        $per = [];
        foreach ((array)($in['per'] ?? []) as $uid => $p) {
            if (!in_array((string)$uid, $users, true)) {
                continue;
            }
            $plan = self::cleanPlan((array)$p);
            if ($plan === null) {
                throw new HttpError(422, 'bad_hours', 'مواعيد موظف من الموظفين مش مظبوطة.');
            }
            $per[(string)$uid] = $plan;
        }
        $mode = (string)($in['bio']['mode'] ?? 'off');
        $s = [
            'people' => $only($in['people'] ?? []),
            'def' => $def,
            'per' => (object)$per,
            'bio' => ['mode' => in_array($mode, ['off', 'all', 'some'], true) ? $mode : 'off', 'users' => $only($in['bio']['users'] ?? [])],
            'place' => self::cleanPlace((array)($in['place'] ?? [])),
        ];
        if (($in['place']['mode'] ?? 'off') !== 'off' && $s['place']['lat'] === null) {
            throw new HttpError(422, 'no_place', 'حدد مكان الشغل الأول (استخدم مكانك دلوقتي أو اكتب الإحداثيات).');
        }
        Kv::set('att', $s);
        return self::settings();
    }

    /** @return array{start:string,end:string,off:array<int,int>,grace:int}|null */
    private static function cleanPlan(array $p): ?array
    {
        $t = static fn($v) => is_string($v) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $v) ? $v : null;
        $start = $t($p['start'] ?? null);
        $end = $t($p['end'] ?? null);
        if ($start === null || $end === null || $start === $end) {
            return null;
        }
        $off = array_values(array_unique(array_filter(array_map('intval', (array)($p['off'] ?? [])), static fn($d) => $d >= 0 && $d <= 6)));
        sort($off);
        return ['start' => $start, 'end' => $end, 'off' => $off, 'grace' => max(0, min(120, (int)($p['grace'] ?? 15)))];
    }

    public static function planFor(string $userId, ?array $s = null): array
    {
        $s ??= self::settings();
        $per = (array)$s['per'];
        return isset($per[$userId]) && is_array($per[$userId]) ? $per[$userId] : $s['def'];
    }

    public static function tracked(string $userId, ?array $s = null): bool
    {
        $s ??= self::settings();
        return !$s['people'] || in_array($userId, $s['people'], true);
    }

    public static function bioRequired(string $userId, ?array $s = null): bool
    {
        $s ??= self::settings();
        return $s['bio']['mode'] === 'all' || ($s['bio']['mode'] === 'some' && in_array($userId, $s['bio']['users'], true));
    }

    private static function cairo(string $utc = 'now'): \DateTimeImmutable
    {
        return (new \DateTimeImmutable($utc, new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('Africa/Cairo'));
    }

    private static function minutes(string $hhmm): int
    {
        [$h, $m] = array_map('intval', explode(':', $hhmm));
        return $h * 60 + $m;
    }

    /**
     * Check in or out. $bio: the fingerprint / Face ID was verified for this request (WebAuthn).
     * @return array{msg:string,rec:array<string,mixed>}
     */
    public static function punch(string $userId, string $action, bool $bio, string $via = 'app', ?array $loc = null): array
    {
        $s = self::settings();
        $at = self::where($loc, $s);
        if ($s['place']['mode'] === 'block' && in_array($action, ['in', 'out'], true)) {
            if ($at === null) {
                throw new HttpError(422, 'need_location', 'شغّل الموقع (GPS) واسمح للبرنامج يشوفه عشان تسجّل.');
            }
            if ($at['far']) {
                throw new HttpError(403, 'too_far', 'إنت بعيد عن مكان الشغل (حوالي ' . $at['dist'] . ' متر). سجّل من المكان.');
            }
        }
        if (!self::tracked($userId, $s)) {
            throw new HttpError(403, 'not_tracked', 'حسابك مش ضمن الحضور والانصراف.');
        }
        if (!$bio && self::bioRequired($userId, $s)) {
            throw new HttpError(403, 'bio_required', 'لازم تسجّل بالبصمة من موبايلك المسجّل (من البرنامج، مش من تليجرام).');
        }
        $now = self::cairo();
        $day = $now->format('Y-m-d');
        $nowMin = self::minutes($now->format('H:i'));
        $plan = self::planFor($userId, $s);
        $isOff = in_array((int)$now->format('w'), $plan['off'], true);
        $utc = gmdate('Y-m-d H:i:s');

        $name = (string)Database::value('SELECT name FROM users WHERE id = ?', [$userId]);
        $where = $at === null ? '' : ($at['far'] ? '📍 بعيد عن مكان الشغل (~' . self::dist($at['dist']) . ')' : 'من مكان الشغل');
        $managers = array_values(array_diff(Notify::usersWith('team'), [$userId]));
        $entry = ['t' => gmdate('c'), 'via' => $via, 'bio' => $bio] + ($at === null ? [] : ['dist' => $at['dist'], 'acc' => $at['acc'], 'far' => $at['far']]);

        return Database::transaction(function () use ($userId, $action, $bio, $via, $day, $now, $nowMin, $plan, $isOff, $utc, $name, $where, $managers, $entry, $at): array {
            if ($action === 'in') {
                $row = Database::one('SELECT * FROM attendance WHERE user_id = ? AND day = ? FOR UPDATE', [$userId, $day]);
                if ($row !== null && $row['in_at'] !== null) {
                    throw new HttpError(409, 'already_in', 'إنت مسجّل حضور النهارده الساعة ' . self::cairo($row['in_at'] . ' UTC')->format('H:i') . '.');
                }
                $late = 0;
                if (!$isOff) {
                    $after = $nowMin - self::minutes($plan['start']);
                    $late = $after > $plan['grace'] ? $after : 0;
                }
                $planTxt = $isOff ? 'إجازة' : $plan['start'] . '-' . $plan['end'];
                $log = json_encode([['k' => 'in'] + $entry], JSON_UNESCAPED_UNICODE);
                if ($row === null) {
                    Database::run('INSERT INTO attendance (user_id, day, in_at, in_bio, plan, late_min, log) VALUES (?,?,?,?,?,?,?)',
                        [$userId, $day, $utc, $bio ? 1 : 0, $planTxt, $late, $log]);
                } else {
                    Database::run('UPDATE attendance SET in_at = ?, in_bio = ?, plan = ?, late_min = ? WHERE id = ?', [$utc, $bio ? 1 : 0, $planTxt, $late, $row['id']]);
                }
                $msg = 'اتسجّل حضورك الساعة ' . $now->format('H:i') . ($late ? " (متأخر $late دقيقة)" : '') . '.';
                // every check in reaches the managers (bell, Telegram, phone):
                //   ✅ Roaa · حضور — في الميعاد / الخميس 10 ديسمبر · 11:03 ص · الميعاد 11:00 ص – 7:00 م / — Roaa Hany
                $far = $at !== null && $at['far'];
                $title = ($far ? '📍' : ($late ? '⚠️' : '✅')) . ' ' . self::first($name) . ' · حضور — '
                    . ($isOff ? 'يوم إجازة' : ($late ? 'متأخر ' . self::dur($late) : 'في الميعاد'));
                $body = self::dayLabel($day) . ' · ' . self::t12($now->format('H:i'))
                    . ($isOff ? '' : ' · الميعاد ' . self::t12($plan['start']) . ' – ' . self::t12($plan['end']))
                    . ($where !== '' || $bio ? "\n" . trim($where . ($bio ? ($where !== '' ? ' · ' : '') . 'بالبصمة' : '')) : '')
                    . "\n— $name";
                Notify::send($managers, $late ? 'late' : 'att', $title, $body, '/team?tab=report');
                self::setAway($userId, null);
                return ['msg' => $msg, 'rec' => self::rec($userId, $day)];
            }
            if ($action === 'out') {
                // the open day: today, or yesterday's when the shift ran past midnight (within 16 hours)
                $row = Database::one(
                    'SELECT * FROM attendance WHERE user_id = ? AND in_at IS NOT NULL AND out_at IS NULL AND in_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 16 HOUR) ORDER BY day DESC LIMIT 1 FOR UPDATE',
                    [$userId]
                );
                if ($row === null) {
                    $done = Database::one('SELECT out_at FROM attendance WHERE user_id = ? AND day = ? AND out_at IS NOT NULL', [$userId, $day]);
                    throw new HttpError(409, $done ? 'already_out' : 'not_in', $done
                        ? 'إنت مسجّل انصراف النهارده الساعة ' . self::cairo($done['out_at'] . ' UTC')->format('H:i') . '.'
                        : 'سجّل حضور الأول.');
                }
                $early = 0;
                if ($row['plan'] !== 'إجازة' && $row['day'] === $day) {
                    $endMin = self::minutes($plan['end']);
                    $early = max(0, $endMin - $nowMin);
                }
                $log = json_decode((string)$row['log'], true) ?: [];
                $log[] = ['k' => 'out'] + $entry;
                Database::run('UPDATE attendance SET out_at = ?, out_bio = ?, early_min = ?, log = ? WHERE id = ?',
                    [$utc, $bio ? 1 : 0, $early, json_encode($log, JSON_UNESCAPED_UNICODE), $row['id']]);
                $msg = 'اتسجّل انصرافك الساعة ' . $now->format('H:i') . ($early ? " (بدري $early دقيقة)" : '') . '.';
                //   ✅ Snabel · انصراف / الخميس 10 ديسمبر · 7:04 م – 3:43 ص · اشتغل 8س 39د · 43 د بعد الميعاد / — Snabel Mohamed
                $inAt = self::cairo($row['in_at'] . ' UTC');
                $worked = (int)round(($now->getTimestamp() - $inAt->getTimestamp()) / 60);
                $vsEnd = '';
                if (preg_match('/^(\d\d:\d\d)-(\d\d:\d\d)$/', (string)$row['plan'], $pm)) {
                    $end = new \DateTimeImmutable($row['day'] . ' ' . $pm[2], new \DateTimeZone('Africa/Cairo'));
                    if ($pm[2] <= $pm[1]) {
                        $end = $end->modify('+1 day');   // a shift past midnight
                    }
                    $d = (int)round(($now->getTimestamp() - $end->getTimestamp()) / 60);
                    $vsEnd = abs($d) <= 5 ? 'في الميعاد' : ($d > 0 ? self::dur($d) . ' بعد الميعاد' : 'قبل الميعاد بـ' . self::dur(-$d));
                } elseif ($row['plan'] === 'إجازة') {
                    $vsEnd = 'يوم إجازة';
                }
                $far = $at !== null && $at['far'];
                $title = ($far ? '📍' : ($early ? '⚠️' : '✅')) . ' ' . self::first($name) . ' · انصراف' . ($early ? ' — بدري ' . self::dur($early) : '');
                $body = self::dayLabel((string)$row['day']) . ' · ' . self::t12($inAt->format('H:i')) . ' – ' . self::t12($now->format('H:i'))
                    . ' · اشتغل ' . self::dur($worked) . ($vsEnd !== '' ? " · $vsEnd" : '')
                    . ($where !== '' ? "\n$where" : '') . "\n— $name";
                Notify::send($managers, 'att', $title, $body, '/team?tab=report');
                self::setAway($userId, null);
                return ['msg' => $msg, 'rec' => self::rec($userId, (string)$row['day'])];
            }
            throw new HttpError(422, 'bad_action', 'إجراء غير معروف.');
        });
    }

    /** A manager corrects or fills a day by hand ("HH:MM" Cairo, empty = clear). The change is kept in the day's trail. */
    public static function fix(array $by, string $userId, string $day, string $in, string $out, string $note): array
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $day) || Database::value('SELECT COUNT(*) FROM users WHERE id = ?', [$userId]) == 0) {
            throw new HttpError(422, 'bad_day', 'اليوم أو الموظف مش صح.');
        }
        if (trim($note) === '') {
            throw new HttpError(422, 'note', 'اكتب سبب التعديل.');
        }
        $toUtc = static function (string $hhmm) use ($day): ?string {
            if ($hhmm === '') {
                return null;
            }
            if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $hhmm)) {
                throw new HttpError(422, 'bad_time', 'الوقت بالشكل 09:30.');
            }
            return (new \DateTimeImmutable("$day $hhmm", new \DateTimeZone('Africa/Cairo')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        };
        $inUtc = $toUtc($in);
        $outUtc = $toUtc($out);
        if ($inUtc === null && $outUtc !== null) {
            throw new HttpError(422, 'bad_time', 'مفيش انصراف من غير حضور.');
        }
        $plan = self::planFor($userId);
        $dow = (int)(new \DateTimeImmutable($day))->format('w');
        $isOff = in_array($dow, $plan['off'], true);
        $late = 0;
        $early = 0;
        if (!$isOff && $in !== '') {
            $after = self::minutes($in) - self::minutes($plan['start']);
            $late = $after > $plan['grace'] ? $after : 0;
        }
        if (!$isOff && $out !== '') {
            $early = max(0, self::minutes($plan['end']) - self::minutes($out));
        }
        Database::transaction(function () use ($by, $userId, $day, $inUtc, $outUtc, $late, $early, $note, $isOff, $plan, $in, $out): void {
            $row = Database::one('SELECT * FROM attendance WHERE user_id = ? AND day = ? FOR UPDATE', [$userId, $day]);
            $log = $row ? (json_decode((string)$row['log'], true) ?: []) : [];
            $log[] = ['t' => gmdate('c'), 'k' => 'fix', 'by' => $by['name'], 'in' => $in, 'out' => $out, 'note' => mb_substr($note, 0, 200),
                      'was' => $row ? ['in' => $row['in_at'], 'out' => $row['out_at']] : null];
            $planTxt = $isOff ? 'إجازة' : $plan['start'] . '-' . $plan['end'];
            $json = json_encode($log, JSON_UNESCAPED_UNICODE);
            if ($row === null) {
                Database::run('INSERT INTO attendance (user_id, day, in_at, out_at, plan, late_min, early_min, note, log) VALUES (?,?,?,?,?,?,?,?,?)',
                    [$userId, $day, $inUtc, $outUtc, $planTxt, $late, $early, mb_substr($note, 0, 300), $json]);
            } else {
                Database::run('UPDATE attendance SET in_at = ?, out_at = ?, in_bio = 0, out_bio = 0, late_min = ?, early_min = ?, note = ?, log = ? WHERE id = ?',
                    [$inUtc, $outUtc, $late, $early, mb_substr($note, 0, 300), $json, $row['id']]);
            }
        });
        return self::rec($userId, $day) ?? [];
    }

    /** @return array<string,mixed>|null */
    public static function rec(string $userId, string $day): ?array
    {
        $r = Database::one('SELECT a.*, u.name FROM attendance a JOIN users u ON u.id = a.user_id WHERE a.user_id = ? AND a.day = ?', [$userId, $day]);
        return $r === null ? null : self::present($r);
    }

    private static function present(array $r): array
    {
        $t = static fn($v) => $v === null ? null : self::cairo($v . ' UTC')->format('H:i');
        $log = json_decode((string)$r['log'], true) ?: [];
        $last = static function (string $k) use ($log): ?array {
            for ($i = count($log) - 1; $i >= 0; $i--) {
                if (($log[$i]['k'] ?? '') === $k) {
                    return isset($log[$i]['dist']) ? ['dist' => (int)$log[$i]['dist'], 'far' => (bool)($log[$i]['far'] ?? false)] : null;
                }
            }
            return null;
        };
        return [
            'user' => (string)$r['user_id'], 'name' => (string)($r['name'] ?? ''), 'day' => (string)$r['day'],
            'in' => $t($r['in_at']), 'out' => $t($r['out_at']), 'inBio' => (bool)$r['in_bio'], 'outBio' => (bool)$r['out_bio'],
            'plan' => (string)$r['plan'], 'late' => (int)$r['late_min'], 'early' => (int)$r['early_min'], 'note' => (string)$r['note'],
            'fixed' => count(array_filter($log, static fn($e) => ($e['k'] ?? '') === 'fix')) > 0, 'log' => $log,
            'inAt' => $last('in'), 'outAt' => $last('out'),
            'worked' => $r['in_at'] !== null && $r['out_at'] !== null ? (int)round((strtotime($r['out_at'] . ' UTC') - strtotime($r['in_at'] . ' UTC')) / 60) : null,
        ];
    }

    /**
     * Days from $from to $to (Cairo). Managers see everyone tracked; others only themselves.
     * Absences: a working day in the past with no check in (not a day off, not before the account existed).
     */
    public static function report(array $user, bool $manager, string $from, string $to): array
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to) || $from > $to) {
            throw new HttpError(422, 'bad_range', 'الفترة مش صح.');
        }
        if ((strtotime($to) - strtotime($from)) / 86400 > 92) {
            throw new HttpError(422, 'bad_range', 'أقصى فترة 3 شهور.');
        }
        $s = self::settings();
        $people = Database::all('SELECT id, name, created_at FROM users WHERE active = 1 AND arch = 0 ORDER BY name');
        $people = array_values(array_filter($people, static fn($p) => self::tracked((string)$p['id'], $s) && ($manager || $p['id'] === $user['id'])));
        $ids = array_column($people, 'id');
        $rows = $ids ? Database::all(
            'SELECT a.*, u.name FROM attendance a JOIN users u ON u.id = a.user_id WHERE a.day BETWEEN ? AND ? AND a.user_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY a.day',
            array_merge([$from, $to], $ids)
        ) : [];
        $days = array_map([self::class, 'present'], $rows);
        $have = [];
        foreach ($days as $d) {
            $have[$d['user'] . '|' . $d['day']] = true;
        }
        $today = self::cairo()->format('Y-m-d');
        $absent = [];
        $totals = [];
        foreach ($people as $p) {
            $uid = (string)$p['id'];
            $plan = self::planFor($uid, $s);
            $since = self::cairo($p['created_at'] . ' UTC')->format('Y-m-d');
            $t = ['user' => $uid, 'name' => $p['name'], 'days' => 0, 'late' => 0, 'lateMin' => 0, 'early' => 0, 'absent' => 0, 'worked' => 0, 'bio' => 0, 'plan' => $plan];
            foreach ($days as $d) {
                if ($d['user'] !== $uid) {
                    continue;
                }
                $t['days'] += $d['in'] !== null ? 1 : 0;
                $t['late'] += $d['late'] > 0 ? 1 : 0;
                $t['lateMin'] += $d['late'];
                $t['early'] += $d['early'] > 0 ? 1 : 0;
                $t['worked'] += (int)$d['worked'];
                $t['bio'] += $d['inBio'] ? 1 : 0;
            }
            for ($d = $from; $d <= $to && $d < $today; $d = date('Y-m-d', strtotime("$d +1 day"))) {
                if ($d < $since || in_array((int)date('w', strtotime($d)), $plan['off'], true) || isset($have["$uid|$d"])) {
                    continue;
                }
                $absent[] = ['user' => $uid, 'name' => $p['name'], 'day' => $d];
                $t['absent']++;
            }
            $totals[] = $t;
        }
        return ['days' => $days, 'absent' => $absent, 'totals' => $totals, 'today' => $today];
    }

    /** What this account sees on the attendance card. */
    public static function me(array $user): array
    {
        $s = self::settings();
        $today = self::cairo()->format('Y-m-d');
        return [
            'tracked' => self::tracked($user['id'], $s),
            'plan' => self::planFor($user['id'], $s),
            'bio' => self::bioRequired($user['id'], $s),
            'hasDevice' => (int)Database::value('SELECT COUNT(*) FROM webauthn_creds WHERE user_id = ?', [$user['id']]) > 0,
            'today' => self::rec($user['id'], $today),
            'open' => self::isIn($user['id']),
            // the workplace check: the app sends the phone's location with a check in / out, and every few minutes while checked in
            'place' => $s['place']['mode'],
        ];
    }

    public static function todayLine(string $userId): string
    {
        $r = self::rec($userId, self::cairo()->format('Y-m-d'));
        $plan = self::planFor($userId);
        if ($r === null || $r['in'] === null) {
            return "النهارده: لسه ما سجلتش حضور. ميعادك {$plan['start']} - {$plan['end']}.";
        }
        return 'النهارده: حضور ' . $r['in'] . ($r['late'] ? " (متأخر {$r['late']} د)" : '') . ($r['out'] ? ' · انصراف ' . $r['out'] : ' · لسه ما سجلتش انصراف') . '.';
    }

    /** For the cron tick: managers hear once a day who did not check in an hour after their start time. */
    public static function missingAlerts(): int
    {
        $s = self::settings();
        $now = self::cairo();
        $day = $now->format('Y-m-d');
        $nowMin = self::minutes($now->format('H:i'));
        $missing = [];
        foreach (Database::all('SELECT id, name FROM users WHERE active = 1 AND arch = 0') as $p) {
            $uid = (string)$p['id'];
            if (!self::tracked($uid, $s) || !$s['people']) {
                continue;   // only when the people who check in were chosen: otherwise admins would count as absent
            }
            $plan = self::planFor($uid, $s);
            if (in_array((int)$now->format('w'), $plan['off'], true) || $nowMin < self::minutes($plan['start']) + 60) {
                continue;
            }
            if (!Database::value('SELECT COUNT(*) FROM attendance WHERE user_id = ? AND day = ? AND in_at IS NOT NULL', [$uid, $day])) {
                $missing[] = $p['name'];
            }
        }
        if (!$missing) {
            return 0;
        }
        return Notify::send(Notify::usersWith('team'), 'absent', 'لسه ما سجلوش حضور: ' . implode('، ', $missing), 'عدّى ساعة على ميعادهم.', '/attendance', 'absent-' . $day . '-' . md5(implode('|', $missing)));
    }

    /** Someone checked in and not out yet (today, or a shift that ran past midnight). */
    public static function isIn(string $userId): bool
    {
        return Database::value('SELECT id FROM attendance WHERE user_id = ? AND in_at IS NOT NULL AND out_at IS NULL AND in_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 16 HOUR) LIMIT 1', [$userId]) !== null;
    }

    /** Whether the open app should send this person's location (a workplace is set and they are checked in). */
    public static function wantsLocation(string $userId): bool
    {
        $s = self::settings();
        return $s['place']['mode'] !== 'off' && self::tracked($userId, $s) && self::isIn($userId);
    }

    /**
     * The open app's location while checked in: far from the workplace tells the managers (once, then again only after
     * AWAY_EVERY seconds). Coming back clears it. Nothing is kept but the last alert time.
     */
    public static function track(string $userId, array $loc): ?array
    {
        if (!self::wantsLocation($userId)) {
            return null;
        }
        $at = self::where($loc);
        if ($at === null) {
            return null;
        }
        $away = (array)Kv::get('att.away', []);
        if (!$at['far']) {
            if (isset($away[$userId])) {
                self::setAway($userId, null);
            }
            return $at;
        }
        if (time() - (int)($away[$userId] ?? 0) >= self::AWAY_EVERY) {
            self::setAway($userId, time());
            $name = (string)Database::value('SELECT name FROM users WHERE id = ?', [$userId]);
            $now = self::cairo()->format('H:i');
            Notify::send(Notify::usersWith('team'), 'away', '📍 ' . self::first($name) . ' · بعيد عن مكان الشغل',
                self::dayLabel(self::cairo()->format('Y-m-d')) . ' · ' . self::t12($now) . ' · حوالي ' . self::dist($at['dist']) . " من المكان وهو مسجّل حضور\n— $name", '/team?tab=report');
        }
        return $at;
    }

    private static function setAway(string $userId, ?int $t): void
    {
        $away = (array)Kv::get('att.away', []);
        if ($t === null) {
            if (!array_key_exists($userId, $away)) {
                return;
            }
            unset($away[$userId]);
        } else {
            $away[$userId] = $t;
        }
        Kv::set('att.away', $away);
    }

    // ------------------------------------------------------------------ how the alerts read

    private const DAY_NAMES = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
    private const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

    /** "2026-12-10" → "الخميس 10 ديسمبر" */
    public static function dayLabel(string $day): string
    {
        $d = new \DateTimeImmutable($day . ' 12:00', new \DateTimeZone('Africa/Cairo'));
        return self::DAY_NAMES[(int)$d->format('w')] . ' ' . $d->format('j') . ' ' . self::MONTHS[(int)$d->format('n') - 1];
    }

    /** "19:04" → "7:04 م" */
    public static function t12(string $hm): string
    {
        [$h, $m] = array_map('intval', explode(':', $hm));
        return ($h % 12 ?: 12) . ':' . str_pad((string)$m, 2, '0', STR_PAD_LEFT) . ($h < 12 ? ' ص' : ' م');
    }

    /** minutes → "43 د" / "8س 39د" */
    public static function dur(int $min): string
    {
        $min = max(0, $min);
        return $min < 60 ? "$min د" : intdiv($min, 60) . 'س' . ($min % 60 ? ' ' . ($min % 60) . 'د' : '');
    }

    private static function dist(int $m): string
    {
        return $m >= 1000 ? round($m / 1000, 1) . ' كم' : "$m م";
    }

    private static function first(string $name): string
    {
        return explode(' ', trim($name))[0] ?: $name;
    }
}
