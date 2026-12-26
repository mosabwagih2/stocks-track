<?php
declare(strict_types=1);

/**
 * Part of tests/features.php (shares its clients and variables): notices, tickets, activity, attendance with a
 * software fingerprint phone, Telegram, phone push (decrypted as a phone would), background work, overview, AI (MCP), hardening.
 */

use Femini\Database;

/** Minimal CBOR encoder for the software phone (byte strings wrapped in CborB). */
final class CborB
{
    public function __construct(public string $b)
    {
    }
}

function cbor(mixed $v): string
{
    $head = static function (int $major, int $n): string {
        if ($n < 24) {
            return chr(($major << 5) | $n);
        }
        if ($n < 256) {
            return chr(($major << 5) | 24) . chr($n);
        }
        return chr(($major << 5) | 25) . pack('n', $n);
    };
    if ($v instanceof CborB) {
        return $head(2, strlen($v->b)) . $v->b;
    }
    if (is_int($v)) {
        return $v >= 0 ? $head(0, $v) : $head(1, -1 - $v);
    }
    if (is_string($v)) {
        return $head(3, strlen($v)) . $v;
    }
    $out = $head(5, count($v));
    foreach ($v as $k => $x) {
        $out .= cbor($k) . cbor($x);
    }
    return $out;
}

function b64u(string $b): string
{
    return rtrim(strtr(base64_encode($b), '+/', '-_'), '=');
}

function unb64u(string $s): string
{
    return (string)base64_decode(strtr($s, '-_', '+/'));
}

function p256_pem(string $raw65): string
{
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $raw65), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

function p256_raw(OpenSSLAsymmetricKey $k): string
{
    $d = openssl_pkey_get_details($k)['ec'];
    return "\x04" . str_pad($d['x'], 32, "\0", STR_PAD_LEFT) . str_pad($d['y'], 32, "\0", STR_PAD_LEFT);
}

$uid = static fn(string $username): string => (string)Database::value('SELECT id FROM users WHERE username = ?', [$username]);
$ADMIN = $uid('admin');
$PACKER = $uid('packer');
$VIEWER = $uid('viewer');
@unlink($tmp . '/storage/telegram-outbox.jsonl');
@unlink($tmp . '/storage/push-outbox.jsonl');
$outbox = static function (string $file) use ($tmp): array {
    $f = $tmp . '/storage/' . $file;
    return is_file($f) ? array_map(static fn($l) => json_decode($l, true), array_values(array_filter(explode("\n", (string)file_get_contents($f))))) : [];
};
$today = (new DateTimeImmutable('now', new DateTimeZone('Africa/Cairo')))->format('Y-m-d');
// the web fallback would run the background work after each bell check: the test runs it by hand instead
\Femini\Ops\Kv::set('tick.cron', time() + 86400);

// ================= CSRF still guards the new endpoints
$noCsrf = new Client($port);
$noCsrf->login('packer', 'Rb4-Silver-Reed-62');
$noCsrf->csrf = '';
[$s] = $noCsrf->call('POST', '/api/tickets', ['action' => 'create', 't' => ['type' => 'lost', 'refs' => 'X1']]);
ok('a ticket without the CSRF token is refused', $s === 403, $s);
[$s] = $anon->call('GET', '/api/notices');
ok('notices need a session', $s === 401, $s);

// ================= tickets
[$s, $j] = $packer->call('POST', '/api/tickets', ['action' => 'create', 't' => ['type' => 'lost', 'refs' => 'ed101  wb-55 ed101', 'text' => 'القطعة مش موجودة في الكرتونة']]);
ok('a packer opens a ticket on order codes', $s === 201 && $j['ticket']['no'] === 'TKT-0001' && $j['ticket']['refs'] === ['ED101', 'WB-55'], $j);
$T1 = (int)($j['ticket']['id'] ?? 0);
[$s, $j] = $packer->call('POST', '/api/tickets', ['action' => 'create', 't' => ['type' => 'damaged', 'refs' => 'WB-55']]);
ok('a second open ticket on the same order asks first (409 + the other ticket)', $s === 409 && $j['error'] === 'duplicate' && $j['dup']['no'] === 'TKT-0001', $j);
[$s, $j] = $packer->call('POST', '/api/tickets', ['action' => 'create', 'force' => true, 't' => ['type' => 'damaged', 'refs' => 'WB-55', 'owner' => $ADMIN]]);
ok('... and opens it when confirmed', $s === 201 && $j['ticket']['no'] === 'TKT-0002' && $j['ticket']['owner'] === $ADMIN, $j);
$T2 = (int)($j['ticket']['id'] ?? 0);
[$s] = $viewer->call('POST', '/api/tickets', ['action' => 'create', 't' => ['type' => 'lost', 'refs' => 'Z9']]);
ok('a read-only account cannot open tickets', $s === 403, $s);
[$s, $j] = $viewer->call('GET', '/api/tickets');
ok('a read-only account sees no one else\'s tickets', $s === 200 && $j['list'] === [], $j);
[$s, $j] = $admin->call('GET', '/api/tickets?status=open');
ok('the admin sees every open ticket', $s === 200 && count($j['list']) === 2 && $j['manager'] === true, $j);
[$s] = $viewer->call('POST', '/api/tickets', ['action' => 'update', 'id' => $T1, 'text' => 'x']);
ok('someone else cannot update a ticket', $s === 403, $s);
[$s, $j] = $admin->call('POST', '/api/tickets', ['action' => 'update', 'id' => $T1, 'text' => 'كلمت شركة الشحن']);
ok('the admin adds an update', $s === 200 && count($j['ticket']['timeline']) === 2, $j);
[$s, $j] = $admin->call('POST', '/api/tickets', ['action' => 'close', 'id' => $T1, 'outcome' => 'nope']);
ok('closing needs a known outcome', $s === 422, $j);
[, $j] = $admin->call('GET', '/api/tickets');
ok('five ways to close, each with its name, the partial delivery one of them', $j['closeWith'] === ['back_stock', 'with_customer', 'compensated', 'lost', 'solved'] && !array_diff($j['closeWith'], array_keys($j['outcomes'])) && !array_diff($j['newTypes'], array_keys($j['types'])), $j['closeWith'] ?? null);
[$s, $j] = $admin->call('POST', '/api/tickets', ['action' => 'close', 'id' => $T1, 'outcome' => 'compensated', 'note' => 'اتعوضنا 300']);
ok('the admin closes it with an outcome', $s === 200 && $j['ticket']['status'] === 'closed' && $j['ticket']['outcome'] === 'compensated' && $j['ticket']['closedAt'] !== null, $j);
[$s, $j] = $packer->call('POST', '/api/tickets', ['action' => 'reopen', 'id' => $T1]);
ok('reopening needs a reason', $s === 422, $j);
[$s, $j] = $packer->call('POST', '/api/tickets', ['action' => 'reopen', 'id' => $T1, 'reason' => 'القطعة طلعت تالفة']);
ok('a ticket opened by hand says which section it is about: a Vendoor order here', $s === 200 && $j['ticket']['section'] === 'order', $j);
$reopened = [$s, $j];
Database::run("INSERT INTO mk_orders (ch, order_id, hash, payload, events, first_seen, last_change) VALUES ('NOON', 'NTKT77', '', '{}', '[]', UTC_TIMESTAMP(), UTC_TIMESTAMP())");   // an order kept from the noon sheet
$sec = static function (array $t) use ($packer): array { [$s, $j] = $packer->call('POST', '/api/tickets', ['action' => 'create', 'force' => true, 't' => $t]); if (isset($j['ticket'])) { Database::run('DELETE FROM tickets WHERE id = ?', [$j['ticket']['id']]); } return [$s, $j['ticket']['section'] ?? $j['error'] ?? '']; };
ok('a return is a customer return, an Amazon or noon number is that section, no order at all is general', $sec(['type' => 'return', 'refs' => 'ED900']) === [201, 'return'] && $sec(['type' => 'return', 'refs' => '402-1234567-7654321']) === [201, 'market'] && $sec(['type' => 'lost', 'refs' => 'NTKT77-1']) === [201, 'market'] && $sec(['type' => 'lost', 'refs' => 'NTKT78-1']) === [201, 'order'] && $sec(['type' => 'other', 'title' => 'حاجة']) === [201, 'other']);
Database::run("DELETE FROM mk_orders WHERE order_id = 'NTKT77'");
[, $j] = $packer->call('POST', '/api/tickets', ['action' => 'create', 't' => ['type' => 'lost', 'refs' => 'ED903', 'section' => 'shop']]);
$secId = (int)($j['ticket']['id'] ?? 0);
[$s2, $j2] = $packer->call('POST', '/api/tickets', ['action' => 'update', 'id' => $secId, 'text' => 'متابعة']);
ok('the section stays through an update, even when it is not the one its order would give', $s2 === 200 && $j2['ticket']['section'] === 'shop', $j2);
Database::run('DELETE FROM tickets WHERE id = ?', [$secId]);
ok('a section chosen by hand is kept, an unknown one refused', $sec(['type' => 'lost', 'refs' => 'ED901', 'section' => 'shop']) === [201, 'shop'] && $sec(['type' => 'lost', 'refs' => 'ED902', 'section' => 'x']) === [422, 'bad_section']);
ok('older tickets have no stored section: read from their title', \Femini\Ops\Tickets::sectionOf('lost', 'فرق في التوريد #12', '') === 'delivery' && \Femini\Ops\Tickets::sectionOf('wrong', 'فرق في توريد المحل SHP-0090', '') === 'shop');
[$s, $j] = $reopened;
ok('the opener reopens it with a reason', $s === 200 && $j['ticket']['status'] === 'open' && $j['ticket']['outcome'] === null, $j);
[$s, $j] = $admin->call('GET', '/api/notices');
ok('the admin was notified about the tickets', $s === 200 && in_array('ticket', array_column($j['list'] ?? [], 'kind'), true) && $j['unread'] > 0, $j);
[$s, $j] = $packer->call('GET', '/api/notices');
ok('the opener was notified about updates on their ticket', $s === 200 && count(array_filter($j['list'] ?? [], static fn($n) => $n['kind'] === 'ticket')) >= 2, $j);
[$s, $j] = $packer->call('POST', '/api/notices', []);
ok('marking all notices seen', $s === 200 && $j['unread'] === 0, $j);
Database::run('UPDATE tickets SET updated_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 4 DAY) WHERE id = ?', [$T2]);

// ================= activity log
$sid = 'sess_' . bin2hex(random_bytes(6));
[$s] = $packer->call('POST', '/api/activity', ['sid' => $sid, 'active' => 60, 'ev' => [['page', '/stock'], ['save', 'SCN-0001']]], ['User-Agent: Mozilla/5.0 (Linux; Android 14) Chrome/120']);
ok('the app reports a session', $s === 200, $s);
[$s] = $packer->call('POST', '/api/activity', ['sid' => $sid, 'active' => 180, 'ev' => [['page', '/orders']]]);
ok('... and keeps reporting it', $s === 200, $s);
[$s] = $viewer->call('POST', '/api/activity', ['sid' => $sid, 'active' => 1]);
ok('another account cannot write into that session', $s === 409, $s);
[$s] = $packer->call('GET', '/api/activity');
ok('a packer cannot read the activity log', $s === 403, $s);
[$s, $j] = $admin->call('GET', '/api/activity?events=1&user=' . $PACKER);
$one = $j['sessions'][0] ?? [];
ok('a phone that sends its model shows it', \Femini\Ops\Activity::device('Mozilla/5.0 (Linux; Android 13; SM-A515F) SamsungBrowser/23') === 'Android Samsung · SM-A515F' && \Femini\Ops\Activity::device('Mozilla/5.0 (Linux; Android 14; K) Chrome/120') === 'Android Chrome');
ok('the admin reads it: device, active time and what was done', $s === 200 && count($j['sessions']) === 1 && $one['active'] === 180 && $one['n'] === 3 && $one['device'] === 'Android Chrome', $j);

// ================= attendance
[$s] = $packer->call('POST', '/api/attendance', ['action' => 'settings', 'settings' => []]);
ok('a packer cannot change attendance settings', $s === 403, $s);
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'settings', 'settings' => ['def' => ['start' => '25:00', 'end' => '18:00']]]);
ok('bad hours are refused', $s === 422, $j);
$allDay = ['start' => '00:00', 'end' => '23:59', 'off' => [], 'grace' => 0];
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'settings', 'settings' => [
    'people' => [$PACKER, $VIEWER], 'def' => $allDay, 'per' => [$VIEWER => ['start' => '23:59', 'end' => '23:58', 'off' => [], 'grace' => 1000]],
    'bio' => ['mode' => 'some', 'users' => [$VIEWER]],
]]);
ok('the admin sets hours for everyone, one person\'s own hours, and who needs the fingerprint',
    $s === 200 && ($j['settings']['per'][$VIEWER]['grace'] ?? 0) === 120 && $j['settings']['bio']['users'] === [$VIEWER], $j);
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'in']);
ok('someone outside the attendance list cannot check in', $s === 403 && $j['error'] === 'not_tracked', $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'out']);
ok('check out before check in is refused', $s === 409 && $j['error'] === 'not_in', $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in']);
ok('the packer checks in', $s === 200 && $j['rec']['in'] !== null, $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in']);
ok('a second check in is refused', $s === 409 && $j['error'] === 'already_in', $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'out']);
ok('the packer checks out', $s === 200 && $j['rec']['out'] !== null, $j);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'in']);
ok('the fingerprint is required for the viewer', $s === 403 && $j['error'] === 'bio_required', $j);

// a software phone: an ES256 passkey, like the one a phone keeps behind its fingerprint
$phone = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
$credId = random_bytes(16);
$origin = "http://127.0.0.1:$port";
$rpHash = hash('sha256', '127.0.0.1', true);
$count = 0;
$assertion = static function (string $chal, int $flags = 0x05) use ($phone, $credId, $origin, $rpHash, &$count): array {
    $cdj = json_encode(['type' => 'webauthn.get', 'challenge' => $chal, 'origin' => $origin]);
    $ad = $rpHash . chr($flags) . pack('N', ++$count);
    openssl_sign($ad . hash('sha256', $cdj, true), $sig, $phone, OPENSSL_ALGO_SHA256);
    return ['id' => b64u($credId), 'clientDataJSON' => b64u($cdj), 'authenticatorData' => b64u($ad), 'signature' => b64u($sig)];
};
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'bioOptions', 'purpose' => 'register']);
ok('registration options for this phone', $s === 200 && $j['options']['rp']['id'] === '127.0.0.1', $j);
$cdj = json_encode(['type' => 'webauthn.create', 'challenge' => $j['options']['challenge'] ?? '', 'origin' => $origin]);
$raw = p256_raw($phone);
$cose = [1 => 2, 3 => -7, -1 => 1, -2 => new CborB(substr($raw, 1, 32)), -3 => new CborB(substr($raw, 33, 32))];
$authData = $rpHash . chr(0x45) . pack('N', 0) . str_repeat("\0", 16) . pack('n', 16) . $credId . cbor($cose);
$att = cbor(['fmt' => 'none', 'attStmt' => [], 'authData' => new CborB($authData)]);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'bioRegister', 'cred' => ['id' => b64u($credId), 'clientDataJSON' => b64u($cdj), 'attestationObject' => b64u($att), 'device' => 'Test phone']]);
ok('the viewer registers the phone for the fingerprint', $s === 200, $j);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'bioOptions', 'purpose' => 'register']);
ok('a second phone may be registered, and this one is listed as already there', $s === 200 && in_array(b64u($credId), array_column($j['options']['excludeCredentials'] ?? [], 'id'), true), $j);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'bioOptions', 'purpose' => 'punch']);
$bad = $assertion((string)($j['options']['challenge'] ?? ''));
$bad['signature'] = b64u(str_repeat("\x30", 70));
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'in', 'bio' => $bad]);
ok('a wrong signature is refused', $s === 403 && $j['error'] === 'bad_signature', $j);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'bioOptions', 'purpose' => 'punch']);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'in', 'bio' => $assertion((string)($j['options']['challenge'] ?? ''), 0x01)]);
ok('a phone answer without the fingerprint check (UV flag) is refused', $s === 422 && $j['error'] === 'bio_not_verified', $j);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'bioOptions', 'purpose' => 'punch']);
$good = $assertion((string)($j['options']['challenge'] ?? ''));
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'in', 'bio' => $good]);
ok('the viewer checks in with the fingerprint', $s === 200 && $j['rec']['inBio'] === true && $j['rec']['late'] === 0, $j);
[$s, $j] = $viewer->call('POST', '/api/attendance', ['action' => 'out', 'bio' => $good]);
ok('the same answer cannot be used twice', $s === 422, $j);
[$s, $j] = $admin->call('GET', '/api/attendance');
$byUser = array_column($j['totals'] ?? [], null, 'user');
ok('the manager report: who came, who was late, who used the fingerprint',
    $s === 200 && ($byUser[$PACKER]['days'] ?? 0) === 1 && ($byUser[$PACKER]['late'] ?? 0) === 1 && ($byUser[$VIEWER]['bio'] ?? 0) === 1, $j['totals'] ?? $j);
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'fix', 'user' => $PACKER, 'day' => $today, 'in' => '00:30', 'out' => '23:00', 'note' => 'نسي يسجّل']);
ok('a manager fixes a day by hand, with a note', $s === 200 && ($j['rec']['note'] ?? '') !== '', $j);
[$s, $j] = $packer->call('GET', '/api/attendance');
ok('an employee sees only their own days', $s === 200 && $j['manager'] === false && count(array_unique(array_column($j['days'], 'user'))) <= 1 && !isset($j['settings']), $j);
[$s, $j] = $admin->call('GET', '/api/attendance');
$vd = array_values(array_filter($j['devices'] ?? [], static fn($x) => $x['user'] === $VIEWER));
ok('the manager sees the viewer\'s phone with its last use', count($vd) === 1 && $vd[0]['device'] === 'Test phone' && $vd[0]['used'] !== null, $j['devices'] ?? $j);
ok('... and every device each person opened the system from', in_array('Android Chrome', array_column(array_filter($j['seen'] ?? [], static fn($x) => $x['user'] === $PACKER), 'device'), true), $j['seen'] ?? $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'bioRemove', 'id' => $vd[0]['id'] ?? 'x']);
ok('an employee cannot remove someone else\'s phone', $s === 403, $j);
[$s, $j] = $viewer->call('GET', '/api/attendance');
ok('the viewer sees their own phones', count($j['devices'] ?? []) === 1 && !isset($j['seen']), $j);
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'bioReset', 'user' => $VIEWER]);
ok('a manager removes a lost phone', $s === 200 && $j['devices'] === [], $j);
[$s, $j] = $admin->call('GET', '/api/notices');
ok('managers were told who came late', in_array('late', array_column($j['list'] ?? [], 'kind'), true), $j);

// ================= Telegram
[$s, $j] = $packer->call('POST', '/api/telegram', ['action' => 'link']);
ok('a link to connect Telegram', $s === 200 && preg_match('#^https://t\.me/femini_test_bot\?start=([0-9a-f]{24})$#', (string)($j['url'] ?? ''), $m) === 1, $j);
$code = $m[1] ?? '';
$hook = static fn(array $msg, string $secret = 'tg-secret-xyz') => $anon->call('POST', '/api/telegram/hook', ['message' => $msg + ['chat' => ['id' => 555, 'type' => 'private']]], ['X-Telegram-Bot-Api-Secret-Token: ' . $secret]);
[$s] = $hook(['text' => "/start $code"], 'wrong');
ok('the Telegram hook refuses a wrong secret', $s === 404, $s);
[$s] = $hook(['from' => ['first_name' => 'Ali'], 'text' => "/start $code"]);
[, $j] = $packer->call('GET', '/api/telegram');
ok('Telegram is linked from the /start code', $s === 200 && $j['linked'] === true && $j['name'] === 'Ali', $j);
$hook(['chat' => ['id' => 777, 'type' => 'private'], 'text' => "/start $code"]);
ok('the same code cannot link a second chat', (int)Database::value('SELECT COUNT(*) FROM telegram_links') === 1);
[$s] = $packer->call('POST', '/api/telegram', ['action' => 'test']);
$sent = array_values(array_filter($outbox('telegram-outbox.jsonl'), static fn($m) => ($m['m'] ?? '') === 'sendMessage' && (string)($m['chat_id'] ?? '') === '555'));
ok('a test notice reaches the linked chat', $s === 200 && $sent && str_contains((string)end($sent)['text'], 'تجربة'), $sent);
Database::run('DELETE FROM attendance WHERE user_id = ?', [$PACKER]);
$hook(['text' => '✅ حضور']);
$last = $outbox('telegram-outbox.jsonl');
$last = end($last);
ok('the bot no longer checks anyone in: it only delivers alerts and takes the old buttons away',
    Database::value('SELECT in_at FROM attendance WHERE user_id = ? AND day = ?', [$PACKER, $today]) === null
    && str_contains((string)($last['text'] ?? ''), 'للتنبيهات') && ($last['reply_markup']['remove_keyboard'] ?? false) === true, $last);

// ================= the workplace: location on check in / out, and "far from work" while checked in
$notices = static function () use ($admin): array {
    [, $j] = $admin->call('GET', '/api/notices');
    return $j['list'] ?? [];
};
$base = ['people' => [$PACKER, $VIEWER], 'def' => $allDay, 'bio' => ['mode' => 'off']];
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'settings', 'settings' => $base + ['place' => ['mode' => 'block']]]);
ok('the location check needs a workplace first', $s === 422 && $j['error'] === 'no_place', $j);
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'settings', 'settings' => $base + ['place' => ['lat' => 30.0444, 'lng' => 31.2357, 'radius' => 150, 'mode' => 'block']]]);
ok('the admin sets the workplace', $s === 200 && $j['settings']['place']['lat'] == 30.0444 && $j['settings']['place']['mode'] === 'block', $j);
$near = ['lat' => 30.0446, 'lng' => 31.2358, 'acc' => 20];
$far = ['lat' => 30.0600, 'lng' => 31.2357, 'acc' => 20];   // about 1.7 km north
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in']);
ok('no location, no check in (block mode)', $s === 422 && $j['error'] === 'need_location', $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in', 'loc' => $far]);
ok('a check in from far away is refused', $s === 403 && $j['error'] === 'too_far' && str_contains($j['message'] ?? '', 'متر'), $j);
$before = count($notices());
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in', 'loc' => $near]);
ok('a check in at the workplace goes through and keeps the distance', $s === 200 && $j['rec']['inAt']['far'] === false && $j['rec']['inAt']['dist'] < 50 && $j['me']['place'] === 'block', $j);
$n = $notices();
ok('the managers hear who checked in, and that it was at the workplace',
    count($n) === $before + 1 && str_contains($n[0]['title'], '· حضور —') && str_contains($n[0]['body'], 'من مكان الشغل')
    && str_contains($n[0]['body'], '— موظف شحن') && str_contains($n[0]['title'], 'موظف · حضور') && preg_match('/\\d{1,2}:\\d\\d [صم]/u', $n[0]['body']) === 1, $n[0] ?? $n);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'where', 'loc' => $far]);
ok('the open app reports the phone is far', $s === 200 && $j['at']['far'] === true && $j['track'] === true, $j);
$packer->call('POST', '/api/attendance', ['action' => 'where', 'loc' => $far]);
$away = array_values(array_filter($notices(), static fn($x) => $x['kind'] === 'away'));
ok('the managers hear once that he is far from the workplace (not on every ping)', count($away) === 1 && str_contains($away[0]['title'], 'بعيد عن مكان الشغل'), $away);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'out', 'loc' => $far]);
ok('a check out from far away is refused too', $s === 403 && $j['error'] === 'too_far', $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'out', 'loc' => $near]);
$n = $notices();
ok('the check out goes through and the managers hear it, with the hours worked', $s === 200 && str_contains($n[0]['title'], '· انصراف') && str_contains($n[0]['body'], 'اشتغل'), $n[0] ?? $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'where', 'loc' => $far]);
ok('after check out the location is no longer asked for', $s === 200 && $j['track'] === false && $j['at'] === null, $j);
[$s, $j] = $admin->call('POST', '/api/attendance', ['action' => 'settings', 'settings' => $base + ['place' => ['lat' => 30.0444, 'lng' => 31.2357, 'radius' => 150, 'mode' => 'note']]]);
Database::run('DELETE FROM attendance WHERE user_id = ?', [$PACKER]);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in', 'loc' => $far]);
$n = $notices();
ok('"note" mode lets a far check in through and tells the managers how far',
    $s === 200 && $j['rec']['inAt']['far'] === true && str_contains($n[0]['title'], '📍') && str_contains($n[0]['body'], 'بعيد عن مكان الشغل (~1.7 كم)'), $n[0] ?? $j);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in']);
Database::run('DELETE FROM attendance WHERE user_id = ?', [$PACKER]);
[$s, $j] = $packer->call('POST', '/api/attendance', ['action' => 'in']);
ok('"note" mode still lets a phone without location check in', $s === 200, $j);
Database::run('DELETE FROM attendance WHERE user_id = ?', [$PACKER]);

// ================= phone notifications (Web Push)
[$s, $j] = $packer->call('GET', '/api/push');
$vapid = (string)($j['publicKey'] ?? '');
ok('the server gives its public key for phone notifications', $s === 200 && strlen(unb64u($vapid)) === 65, $j);
$ua = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
$uaPub = p256_raw($ua);
$authSecret = random_bytes(16);
$keys = ['p256dh' => b64u($uaPub), 'auth' => b64u($authSecret)];
[$s] = $packer->call('POST', '/api/push', ['action' => 'subscribe', 'sub' => ['endpoint' => 'http://insecure.test/x', 'keys' => $keys]]);
ok('a subscription that is not https is refused', $s === 422, $s);
[$s, $j] = $packer->call('POST', '/api/push', ['action' => 'subscribe', 'sub' => ['endpoint' => 'https://push.example.test/send/abc123', 'keys' => $keys]]);
ok('the phone subscribes', $s === 200 && count($j['devices']) === 1, $j);
[$s, $j] = $packer->call('POST', '/api/push', ['action' => 'test']);
ok('a test push is sent', $s === 200 && $j['sent'] === 1, $j);
$push = $outbox('push-outbox.jsonl');
$last = $push ? end($push) : [];
$body = base64_decode((string)($last['body'] ?? ''));
// decrypt as the phone would (RFC 8291 / RFC 8188)
$plain = false;
if (strlen($body) > 100) {
    $salt = substr($body, 0, 16);
    $idlen = ord($body[20]);
    $asPub = substr($body, 21, $idlen);
    $shared = openssl_pkey_derive(p256_pem($asPub), $ua);
    $ikm = hash_hkdf('sha256', (string)$shared, 32, "WebPush: info\x00" . $uaPub . $asPub, $authSecret);
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\x00", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\x00", $salt);
    $ct = substr($body, 21 + $idlen);
    $plain = openssl_decrypt(substr($ct, 0, -16), 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, substr($ct, -16));
}
$msg = $plain === false ? null : json_decode(rtrim($plain, "\x02"), true);
ok('the phone can decrypt the push (aes128gcm)', is_array($msg) && str_contains($msg['title'], 'تجربة') && $msg['url'] === '/', $plain);
$auth = '';
foreach ($last['headers'] ?? [] as $h) {
    if (str_starts_with($h, 'Authorization: ')) {
        $auth = substr($h, 15);
    }
}
ok('the push carries a VAPID header with the server key', preg_match('/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/', $auth, $vm) === 1 && $vm[4] === $vapid, $auth);
$claims = json_decode(unb64u($vm[2] ?? ''), true);
$rawSig = unb64u($vm[3] ?? '');
$derInt = static function (string $i): string {
    $i = ltrim($i, "\0");
    if ($i === '' || ord($i[0]) > 0x7f) {
        $i = "\0" . $i;
    }
    return "\x02" . chr(strlen($i)) . $i;
};
$seq = $derInt(substr($rawSig, 0, 32)) . $derInt(substr($rawSig, 32));
$sigDer = strlen($rawSig) === 64 ? "\x30" . chr(strlen($seq)) . $seq : '';
ok('the VAPID token is signed by that key for the push service',
    ($claims['aud'] ?? '') === 'https://push.example.test' && ($claims['exp'] ?? 0) > time()
    && openssl_verify(($vm[1] ?? '') . '.' . ($vm[2] ?? ''), $sigDer, p256_pem(unb64u($vapid)), OPENSSL_ALGO_SHA256) === 1, $claims);
openssl_pkey_export($ua, $uaPem);
// for the CI's independent check with the http_ece package (tests/push-check.mjs)
file_put_contents($tmp . '/push-vector.json', json_encode(['ua_private_pem' => $uaPem, 'ua_public' => b64u($uaPub), 'auth' => b64u($authSecret), 'body' => $last['body'] ?? '', 'jwt' => ($vm[1] ?? '') . '.' . ($vm[2] ?? '') . '.' . ($vm[3] ?? ''), 'vapid' => $vapid]));
$packer->call('POST', '/api/push', ['action' => 'subscribe', 'sub' => ['endpoint' => 'https://push.example.test/gone/1', 'keys' => $keys]]);
$packer->call('POST', '/api/push', ['action' => 'test']);
ok('a subscription the push service dropped (410) is removed', (int)Database::value('SELECT COUNT(*) FROM push_subs WHERE user_id = ?', [$PACKER]) === 1);

// ================= background work: backup, alerts, delivery
Database::run("INSERT INTO moves (id, t, on_date, type, doc, sku, q, from_loc, to_loc, by_name, note, rev) VALUES (1, 1, ?, 'SCN', 'SCN-0001', 'BR2-BLK-M', 3, 'READY', 'EXT_CH', 'x', '', 1)", [$today]);
// SH2-BLK-XL: 5 ready, 4 picked up today → about a day left; BR2-BLK-M: below zero with an open order on it
Database::run("INSERT INTO moves (id, t, on_date, type, doc, sku, q, from_loc, to_loc, by_name, note, rev) VALUES (2, 2, ?, 'RCV', 'RCV-0001', 'SH2-BLK-XL', 5, 'EXT_FAC', 'READY', 'x', '', 2)", [$today]);
Database::run("INSERT INTO pickups (id, on_date, payload, gone, ord, rev) VALUES ('zzpk', ?, '{}', 0, 1, 1)", [$today]);
foreach ([['zz1', 'done', ['SH2-BLK-XL', 'SH2-BLK-XL']], ['zz2', 'done', ['SH2-BLK-XL', 'SH2-BLK-XL']], ['zz3', 'open', ['BR2-BLK-M']]] as $i => [$ref, $st, $lines]) {
    Database::run("INSERT INTO orders (ref, waybill, pickup_id, status, payload, gone, ord, rev) VALUES (?, NULL, 'zzpk', ?, ?, 0, ?, ?)", [$ref, $st, json_encode(['lines' => $lines]), $i + 1, $i + 1]);
}
$short = \Femini\Ops\Tick::shortages($today);
ok('the shortage report names items like the app, by the draw rate',
    $short !== null && $short['out'] === 1 && $short['low'] === 1
    && str_contains($short['body'], 'BR2 · اسود · M — عليه 1 أوردر') && str_contains($short['body'], 'SH2 · اسود · XL — فاضل 5 · 4 في اليوم · يكفي يوم'), $short);
$r = \Femini\Ops\Tick::run(true);
ok('the background run makes today\'s backup', is_string($r['backup'] ?? null) && $r['backup'] !== 'failed', $r);
ok('... and raises the alerts: the shortage report and a ticket idle for 3 days', ($r['alerts'] ?? 0) >= 2, $r);
ok('the admin got the shortage report', (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'stock' AND user_id = ? AND title LIKE '%النواقص%'", [$ADMIN]) === 1);
Database::run("DELETE FROM orders WHERE ref IN ('zz1','zz2','zz3')");
Database::run("DELETE FROM pickups WHERE id = 'zzpk'");
Database::run('DELETE FROM moves WHERE id = 2');
$r2 = \Femini\Ops\Tick::run(true);
ok('a second run right after does not repeat them (throttled)', !isset($r2['backup']) && !isset($r2['alerts']), $r2);
Database::run("DELETE FROM server_kv WHERE k IN ('tick.backup', 'tick.alerts')");
$r3 = \Femini\Ops\Tick::run(true);
ok('the same day is backed up once and alerted once', ($r3['backup'] ?? '') === 'exists' && ($r3['alerts'] ?? -1) === 0, $r3);
[$s, $j] = $admin->call('GET', '/api/admin/restore/points');
$daily = array_values(array_filter($j['points'] ?? [], static fn($p) => str_starts_with($p['name'], 'daily-')));
ok('the daily copy shows in the restore points', $s === 200 && count($daily) === 1, $j);
[$s, , $raw] = $admin->call('GET', '/api/admin/restore/points/' . rawurlencode($daily[0]['name'] ?? 'x'));
$dumped = json_decode((string)@gzdecode($raw), true);
ok('the admin downloads it', $s === 200 && is_array($dumped), $s);
ok('... and it holds the tickets and attendance too', count($dumped['tables']['keep']['tickets'] ?? []) === (int)Database::value('SELECT COUNT(*) FROM tickets') && count($dumped['tables']['keep']['tickets'] ?? []) > 0 && isset($dumped['tables']['keep']['attendance']));
ok('no half-written copy is left beside it', !glob(dirname(\Femini\Sync\Restore::pointPath($daily[0]['name'])) . '/*.part'));
[$s] = $packer->call('GET', '/api/admin/restore/points/' . rawurlencode($daily[0]['name'] ?? 'x'));
ok('a packer cannot download backups', $s === 403, $s);
[$s] = $admin->call('GET', '/api/admin/restore/points/' . rawurlencode('../config.php'));
ok('a name outside the backups is refused', $s === 404 || $s === 422, $s);
$restoreDir = dirname(\Femini\Sync\Restore::pointPath((string)($daily[0]['name'] ?? '')));
for ($i = 10; $i <= 24; $i++) {   // keep = 3 days: 12 copies (4 a day)
    file_put_contents("$restoreDir/daily-2000-01-$i-000000.json.gz", gzencode('{}'));
}
\Femini\Sync\Restore::daily();
$left = array_filter(\Femini\Sync\Restore::points(), static fn($p) => str_starts_with($p['name'], 'daily-'));
ok('old automatic copies beyond the limit are removed', count($left) === 12, array_column($left, 'name'));
[$s, $j] = $admin->call('GET', '/api/overview');
ok('the overview: tickets, backup, pending updates', $s === 200 && $j['tickets']['open'] === 2 && $j['tickets']['stale'] === 1 && $j['admin']['pending'] === [] && $j['admin']['backup']['daily'] === 12, $j);
[$s, $j] = $packer->call('GET', '/api/overview');
ok('a packer\'s overview has no admin part', $s === 200 && !isset($j['admin']) && !isset($j['team']), $j);
[$s, $j] = $admin->call('POST', '/api/overview/targets', ['targets' => ['ordersMonth' => 1500, 'bad key' => 1, 'returnsPct' => '8.5']]);
ok('the admin sets the month targets (bad keys dropped)', $s === 200 && $j['targets'] == ['ordersMonth' => 1500, 'returnsPct' => 8.5], $j);

// ================= AI assistants (MCP)
[$s] = $packer->call('POST', '/api/ai', ['action' => 'create']);
ok('only the admin makes AI links', $s === 403, $s);
[$s, $j] = $admin->call('POST', '/api/ai', ['action' => 'create', 'label' => 'Claude']);
ok('the admin makes an AI link', $s === 200 && preg_match('#/api/mcp/(fmk_[\w-]{40})$#', (string)($j['url'] ?? ''), $km) === 1, $j);
$KEY = $km[1] ?? '';
$KID = (int)($j['keys'][0]['id'] ?? 0);
ok('only a hash of the key is stored', (int)Database::value('SELECT COUNT(*) FROM ai_keys WHERE key_hash = ?', [hash('sha256', $KEY)]) === 1
    && (int)Database::value('SELECT COUNT(*) FROM ai_keys WHERE key_hash = ?', [$KEY]) === 0);
$rpc = static fn(string $method, array $params = [], int $id = 1) => ['jsonrpc' => '2.0', 'id' => $id, 'method' => $method, 'params' => (object)$params];
[$s] = $anon->call('POST', '/api/mcp/fmk_wrong', $rpc('initialize'));
ok('a wrong AI link gets 401', $s === 401, $s);
[$s, $j] = $anon->call('POST', "/api/mcp/$KEY", $rpc('initialize', ['protocolVersion' => '2025-06-18']));
ok('MCP initialize (no CSRF, no session)', $s === 200 && ($j['result']['serverInfo']['name'] ?? '') === 'femini-stock' && isset($j['result']['capabilities']['tools']), $j);
[$s] = $anon->call('POST', "/api/mcp/$KEY", ['jsonrpc' => '2.0', 'method' => 'notifications/initialized']);
ok('a notification is accepted with 202', $s === 202, $s);
[$s, $j] = $anon->call('POST', '/api/mcp', $rpc('tools/list'), ["Authorization: Bearer $KEY"]);
$tools = $j['result']['tools'] ?? [];
ok('the tools are listed (also with a Bearer key), all read only', $s === 200 && in_array('stock_balance', array_column($tools, 'name'), true)
    && count(array_filter($tools, static fn($t) => ($t['annotations']['readOnlyHint'] ?? false) === true)) === count($tools), $j);
[$s, $j] = $anon->call('POST', "/api/mcp/$KEY", $rpc('tools/call', ['name' => 'stock_balance', 'arguments' => ['query' => 'br2']]));
ok('stock balance through AI', $s === 200 && ($j['result']['structuredContent']['items'][0]['READY'] ?? null) === -3, $j);
[$s, $j] = $anon->call('POST', "/api/mcp/$KEY", $rpc('tools/call', ['name' => 'search', 'arguments' => ['query' => 'WB-55']]));
ok('search finds the tickets on an order', $s === 200 && count($j['result']['structuredContent']['results'] ?? []) >= 1, $j);
[$s, $j] = $anon->call('POST', "/api/mcp/$KEY", $rpc('tools/call', ['name' => 'attendance', 'arguments' => ['from' => $today, 'to' => $today]]));
ok('attendance through AI for the admin', $s === 200 && empty($j['result']['isError']), $j);
[$s, $j] = $anon->call('POST', "/api/mcp/$KEY", $rpc('nope'));
ok('an unknown method is a JSON-RPC error', $s === 200 && ($j['error']['code'] ?? 0) === -32601, $j);
// a tool for every page (the numbers themselves are checked in tests/plan.php)
$PAGE_TOOLS = ['planner', 'planner_item', 'today_page', 'late_orders', 'orders_page', 'documents', 'holds', 'shop_supply', 'deliveries', 'production', 'marketplace', 'archive', 'stock_page', 'supplies', 'insights', 'lost_pieces', 'stock_value', 'shipping_team', 'team_activity', 'files', 'inbox', 'collections', 'factory_page', 'settings'];
ok('the admin\'s link has a tool for every page', array_diff($PAGE_TOOLS, array_column($tools, 'name')) === [], array_diff($PAGE_TOOLS, array_column($tools, 'name')));
$ask = static function (string $key, string $tool, array $args = []) use ($anon, $rpc): array {
    [$s, $j] = $anon->call('POST', "/api/mcp/$key", $rpc('tools/call', ['name' => $tool, 'arguments' => (object)$args]));
    return ['status' => $s, 'error' => $j['error'] ?? null, 'failed' => !empty($j['result']['isError']), 'text' => $t = (string)($j['result']['content'][0]['text'] ?? ''), 'data' => json_decode($t, true)];
};
$said = '';
$SKU = (string)($ask($KEY, 'stock_page', ['limit' => 1])['data']['items']['items'][0]['sku'] ?? '');
foreach ($PAGE_TOOLS as $t) {
    $r = $ask($KEY, $t, $t === 'planner_item' ? ['sku' => $SKU] : ($t === 'planner' ? ['section' => 'all'] : []));
    ok("the page tool $t answers", $r['status'] === 200 && !$r['error'] && ($r['failed'] ? $t === 'planner_item' && $r['text'] !== '' : is_array($r['data'])), $r);
    $said .= $r['text'];
}
ok('the page tools give no address, login name, sender, key or password', !preg_match('/"(ip|username|sender|caption|phone|password|password_hash|token|key|sid)":/', $said, $hit), $hit);
$r = $ask($KEY, 'team_activity', ['events' => 200]);
ok('the activity tool says what was done', str_contains($r['text'], '"kind":"page","what":"/stock"'), $r['text']);
$r = $ask($KEY, 'planner', ['lead_days' => 99]);
ok('a setting out of its limits is refused with a reason', $r['failed'] && $r['error'] === null && $r['text'] !== '', $r);
$r = $ask($KEY, 'stock_page', ['section' => ['x']]);
ok('an argument of the wrong kind is refused, not a server error', $r['status'] === 200 && $r['failed'], $r);
// an account that cannot open a page does not have its tool: the same answer as for a tool that does not exist
$PKEY = 'fmk_' . str_repeat('p', 40);
Database::run('INSERT INTO ai_keys (user_id, label, key_hash, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())', [(string)Database::value('SELECT id FROM users WHERE username = ?', ['packer']), 'test', hash('sha256', $PKEY)]);
[$s, $j] = $anon->call('POST', "/api/mcp/$PKEY", $rpc('tools/list'));
$mine = array_column($j['result']['tools'] ?? [], 'name');
$HIDDEN = ['planner', 'planner_item', 'stock_value', 'team_activity', 'collections', 'factory_page'];
ok('a packer\'s link has the packer\'s pages only', in_array('orders_page', $mine, true) && array_intersect($HIDDEN, $mine) === [], $mine);
foreach ($HIDDEN as $t) {
    $r = $ask($PKEY, $t);
    $none = $ask($PKEY, 'no_such_tool');
    ok("to a packer $t does not exist", $r['error'] !== null && $r['error']['code'] === $none['error']['code'] && str_replace($t, 'no_such_tool', $r['error']['message']) === $none['error']['message'], $r);
}
$r = $ask($PKEY, 'settings');
ok('a packer\'s settings: no prices, users or roles', is_array($r['data']) && !isset($r['data']['supplyPrices']) && !isset($r['data']['users']) && !isset($r['data']['roles']), $r);
$admin->call('POST', '/api/ai', ['action' => 'revoke', 'id' => $KID]);
[$s] = $anon->call('POST', "/api/mcp/$KEY", $rpc('tools/list'));
ok('a switched-off link stops working at once', $s === 401, $s);

// ================= hardening: parallel password guesses
$mh = curl_multi_init();
$hs = [];
for ($i = 0; $i < 12; $i++) {
    $h = curl_init("http://127.0.0.1:$port/api/auth/login");
    curl_setopt_array($h, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode(['username' => 'viewer', 'password' => 'wrong-' . $i])]);
    curl_multi_add_handle($mh, $h);
    $hs[] = $h;
}
do {
    curl_multi_exec($mh, $running);
    curl_multi_select($mh);
} while ($running > 0);
$codes = array_map(static fn($h) => (int)curl_getinfo($h, CURLINFO_HTTP_CODE), $hs);
ok('parallel password guesses never get in', !in_array(200, $codes, true), $codes);
