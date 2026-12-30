<?php
declare(strict_types=1);

/**
 * Integration tests: boots PHP's built-in server against a real MySQL/MariaDB test database and drives the API over HTTP.
 *
 *   FEMINI_TEST_DB_HOST=127.0.0.1 FEMINI_TEST_DB_NAME=femini_test FEMINI_TEST_DB_USER=femini FEMINI_TEST_DB_PASS=femini_pw php tests/run.php
 *
 * WARNING: it DROPS every table in the test database. Use a throw-away database.
 */

require __DIR__ . '/env.php';
['root' => $root, 'tmp' => $tmp] = femini_test_env();
putenv('FEMINI_TESTING=1');

use Femini\Auth\UserRepository;
use Femini\Database;

UserRepository::create('admin', 'المدير', 'admin', 'Qx7-Lunar-Tide-91');
UserRepository::create('packer', 'موظف شحن', 'pack', 'Rb4-Silver-Reed-62');
UserRepository::create('sup', 'مشرف', 'sup', 'Mv9-Amber-Gate-35');

// ---- server
$port = 8700 + random_int(0, 99);
$proc = proc_open(
    ['php', '-S', "127.0.0.1:$port", '-t', $root . '/public', $root . '/tests/router.php'],
    [1 => ['file', $tmp . '/server.log', 'a'], 2 => ['file', $tmp . '/server.log', 'a']],
    $pipes, $root, ['FEMINI_CONFIG' => $tmp . '/config.php', 'FEMINI_TESTING' => '1'] + $_ENV + ['PATH' => getenv('PATH')]
);
register_shutdown_function(static function () use ($proc) { proc_terminate($proc); });
for ($i = 0; $i < 50; $i++) {
    if (@file_get_contents("http://127.0.0.1:$port/api/health")) {
        break;
    }
    usleep(100000);
}

// ---- tiny test kit
$pass = 0;
$fail = 0;
function ok(string $name, bool $cond, mixed $detail = null): void
{
    global $pass, $fail;
    $cond ? $pass++ : $fail++;
    echo ($cond ? 'PASS ' : 'FAIL ') . $name . ($cond ? '' : '  -> ' . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
}

final class Client
{
    public string $csrf = '';
    private string $jar;

    public function __construct(private int $port)
    {
        $this->jar = tempnam(sys_get_temp_dir(), 'fj');
    }

    /** @return array{0:int,1:array|null,2:string} */
    public function call(string $method, string $path, mixed $body = null, ?array $multipart = null, array $extraHeaders = []): array
    {
        $ch = curl_init("http://127.0.0.1:{$this->port}$path");
        if ($this->autoDoc && $path === '/api/sync/push' && is_array($body)) {
            $body = $this->attachDocs($body);
        }
        $headers = array_merge(['X-CSRF-Token: ' . $this->csrf], $extraHeaders);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => false,
            CURLOPT_COOKIEJAR => $this->jar, CURLOPT_COOKIEFILE => $this->jar,
        ]);
        if ($multipart !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $multipart);
        } elseif ($body !== null) {
            $headers[] = 'Content-Type: application/json';
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_UNICODE));
        }
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        $raw = (string)curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        return [$status, json_decode($raw, true), $raw];
    }

    public bool $autoDoc = true;
    public string $userName = '';

    /** Moves must belong to a confirmed document in the same push: give bare test moves one. */
    private function attachDocs(array $b): array
    {
        foreach ($b['moves'] ?? [] as $i => $m) {
            if (($m['type'] ?? '') === 'OPN') {
                continue;
            }
            // one confirmed document per move, numbered after the move id (so a re-sent move maps to the same document)
            $no = $m['type'] . '-T' . $m['id'];
            $b['moves'][$i]['doc'] = $no;
            $b['coll']['docs']['up'][] = ['id' => 'auto-' . $no, 'type' => $m['type'], 'status' => 'done', 'no' => $no, 'date' => $m['date'], 'by' => $this->userName,
                                          'hdr' => ['emp' => 'e', 'refs' => []], 'lines' => [], 'log' => [], 'nMoves' => 1];
        }
        return $b;
    }

    /** The raw response headers of a GET (lower-cased names). */
    public function headers(string $path): array
    {
        $ch = curl_init("http://127.0.0.1:{$this->port}$path");
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_COOKIEJAR => $this->jar, CURLOPT_COOKIEFILE => $this->jar]);
        $raw = (string)curl_exec($ch);
        $head = substr($raw, 0, (int)curl_getinfo($ch, CURLINFO_HEADER_SIZE));
        curl_close($ch);
        $out = [];
        foreach (explode("\n", $head) as $line) {
            if (str_contains($line, ':')) {
                [$k, $v] = explode(':', $line, 2);
                $out[strtolower(trim($k))] = trim($v);
            }
        }
        return $out;
    }

    public function jarFile(): string
    {
        return $this->jar;
    }

    /** The session id from the cookie jar (to age a session on disk). */
    public function sessionId(): string
    {
        foreach (file($this->jar) as $line) {
            if (preg_match('/\tfemini\t(\S+)\s*$/', $line, $m)) {
                return $m[1];
            }
        }
        return '';
    }

    public function login(string $u, string $p): int
    {
        [$s, $j] = $this->call('POST', '/api/auth/login', ['username' => $u, 'password' => $p]);
        if ($s === 200) {
            $this->userName = (string)($j['user']['name'] ?? '');
            $this->csrf = $j['csrf'];
        }
        return $s;
    }
}

function mv(int $id, string $type = 'SCN', string $sku = 'BR2-BLK-L', int $q = 1, string $from = 'READY', string $to = 'EXT_CH', string $date = null): array
{
    return ['id' => $id, 't' => 1793000000000 + $id, 'date' => $date ?? date('Y-m-d'), 'sku' => $sku, 'q' => $q, 'from' => $from, 'to' => $to,
            'type' => $type, 'doc' => "$type-0001", 'by' => 'x', 'note' => ''];
}

$anon = new Client($port);
$admin = new Client($port);
$packer = new Client($port);
$sup = new Client($port);

// ================= auth
[$s] = $anon->call('GET', '/api/sync/pull');
ok('anonymous pull is refused (401)', $s === 401);
ok('wrong password is refused', $anon->login('admin', 'nope') === 401);
ok('unknown user is refused the same way', $anon->login('ghost', 'whatever1') === 401);
ok('admin logs in', $admin->login('admin', 'Qx7-Lunar-Tide-91') === 200);
ok('packer logs in', $packer->login('packer', 'Rb4-Silver-Reed-62') === 200);
ok('supervisor logs in', $sup->login('sup', 'Mv9-Amber-Gate-35') === 200);
[$s, $j] = $admin->call('GET', '/api/auth/me');
ok('me returns the user and permissions', $s === 200 && $j['user']['username'] === 'admin' && in_array('*', $j['user']['perms'], true), $j);
$saved = $admin->csrf;
$admin->csrf = 'forged';
[$s] = $admin->call('POST', '/api/sync/push', ['since' => 0]);
ok('a write without the CSRF token is refused (403)', $s === 403, $s);
$admin->csrf = $saved;

// ================= initial import by the admin
$seedMoves = [mv(1, 'OPN', 'BR2-BLK-L', 50, 'EXT_OPEN', 'READY', '2026-10-29'), mv(2, 'OPN', 'BR2-RED-L', 30, 'EXT_OPEN', 'READY', '2026-10-29')];
$order = static fn(string $ref, string $st = 'open') => ['ref' => $ref, 'wb' => "WB$ref", 'type' => 'جديد', 'gov' => 'القاهرة', 'total' => 500, 'lines' => ['BR2-BLK-L'], 'pk' => 'P1', 'st' => $st, 'sc' => null, 'bad' => []];
[$s, $j] = $admin->call('POST', '/api/sync/push', [
    'since' => 0,
    'moves' => $seedMoves,
    'coll' => [
        'pickups' => ['up' => [['id' => 'P1', 'label' => 'بيك أب 1', 'date' => date('Y-m-d'), 'channel' => 'VENDOOR', 'src' => 'x']]],
        'orders' => ['up' => [$order('ed1'), $order('ed2'), $order('ed3')]],
        'sup_items' => ['up' => [['id' => 'FLY', 'name' => 'فلاير', 'unit' => 'قطعة', 'pack' => 1, 'min' => 10, 'arch' => false]]],
        'emps' => ['up' => ['عبدالله']],
    ],
    'meta' => ['mid' => 3, 'did' => 1, 'seq' => (object)[], 'st' => ['lookback' => 14], 'cat' => ['skus' => []]],
    'audit' => [['t' => 1793000000000, 'by' => 'FORGED', 'm' => 'استيراد أولي']],
]);
ok('admin imports the initial state', $s === 200 && $j['rev'] === 1, $j);
$rev1 = $j['rev'];

[$s, $j] = $admin->call('GET', '/api/sync/pull?since=0');
ok('full pull returns everything', $s === 200 && count($j['moves']) === 2 && count($j['coll']['orders']) === 3 && $j['meta']['mid']['v'] === 3, $j);
ok('order keeps its JSON shape', $j['coll']['orders'][0]['row']['lines'][0] === 'BR2-BLK-L' && $j['coll']['orders'][0]['row']['wb'] === 'WBed1');
ok('audit actor is written by the server, not the browser', $j['audit'][0]['by'] === 'المدير', $j['audit']);
ok('creation order is preserved', array_column(array_column($j['coll']['orders'], 'row'), 'ref') === ['ed1', 'ed2', 'ed3']);
[$s, $j2] = $admin->call('GET', "/api/sync/pull?since=$rev1");
ok('pull since the latest revision is empty', $s === 200 && !$j2['moves'] && !$j2['coll']['orders'] && !$j2['meta'], $j2);
[$s, $jr] = $admin->call('GET', '/api/sync/rev');
ok('live check: the revision only, the same as the pull', $s === 200 && $jr['rev'] === $j2['rev'] && count($jr) === 2, $jr);
[$s] = $anon->call('GET', '/api/sync/rev');
ok('live check needs a login (401)', $s === 401);

// ================= ledger rules
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev1, 'moves' => [mv(3, 'SCN')], 'meta' => ['mid' => 4]]);
ok('packer can post a scan move', $s === 200, $j);
$rev2 = $j['rev'];
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'moves' => [mv(4, 'RCV', 'BR2-BLK-L', 5, 'EXT_FACTORY', 'READY')]]);
ok('packer cannot post a factory receipt (403)', $s === 403 && $j['error'] === 'forbidden', $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'meta' => ['st' => ['lookback' => 99]]]);
ok('packer cannot change settings (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'coll' => ['pickups' => ['up' => [['id' => 'P2', 'date' => date('Y-m-d')]]]]]);
ok('packer cannot create a pickup (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'moves' => [mv(5, 'OPN', 'BR2-BLK-L', 9, 'EXT_OPEN', 'READY')]]);
ok('only an admin can post an opening balance', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'moves' => [mv(6, 'SCN', 'BR2-BLK-L', 1, 'READY', 'MOON')]]);
ok('an unknown location is refused (422)', $s === 422, $j);

[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'moves' => [mv(3, 'SCN')]]);
ok('re-sending the identical move is harmless (retry safe)', $s === 200 && $j['rev'] === $rev2, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'moves' => [mv(3, 'SCN', 'BR2-RED-L', 7)]]);
ok('a DIFFERENT move with an existing id is a conflict (409) and the ledger is untouched', $s === 409 && $j['error'] === 'stale', $j);
ok('the ledger row is unchanged', (int)Database::value('SELECT q FROM moves WHERE id = 3') === 1);

// ================= counters
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev2, 'meta' => ['mid' => 2]]);
ok('a counter cannot go backwards (409)', $s === 409, $j);

// ================= optimistic concurrency
$sinceA = $rev2;
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev2, 'coll' => ['orders' => ['up' => [['ref' => 'ed1', 'wb' => 'WBed1', 'st' => 'done', 'lines' => ['BR2-BLK-L'], 'pk' => 'P1', 'sc' => ['date' => date('Y-m-d')], 'bad' => []]]]]]);
ok('supervisor scans order ed1', $s === 200, $j);
$rev3 = $j['rev'];
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $sinceA, 'moves' => [mv(7, 'SCN', 'BR2-RED-L', 1)], 'coll' => ['orders' => ['up' => [['ref' => 'ed1', 'wb' => 'WBed1', 'st' => 'cx', 'lines' => ['BR2-BLK-L'], 'pk' => 'P1', 'bad' => []]]]]]);
ok('two people changing the same order: the late one gets 409', $s === 409 && $j['conflicts'][0]['k'] === 'ed1', $j);
ok('and NOTHING of the rejected push was applied (atomic)', (int)Database::value('SELECT COUNT(*) FROM moves WHERE id = 7') === 0);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev3, 'moves' => [mv(7, 'SCN', 'BR2-RED-L', 1)], 'meta' => ['mid' => 8]]);
ok('after pulling (since = latest) the same person can write', $s === 200, $j);
$rev4 = $j['rev'];

// ================= documents: confirmed documents are frozen
$doc = ['id' => 'd1', 'type' => 'SHP', 'status' => 'done', 'no' => 'SHP-0001', 'date' => date('Y-m-d'), 'by' => 'مشرف', 'hdr' => ['shop' => 'محل'], 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 1]], 'log' => []];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev4, 'coll' => ['docs' => ['up' => [$doc]]]]);
ok('supervisor confirms a shop transfer', $s === 200, $j);
$rev5 = $j['rev'];
$changed = $doc;
$changed['lines'][0]['q'] = 99;
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev5, 'coll' => ['docs' => ['up' => [$changed]]]]);
ok('editing a confirmed document is refused (409 immutable)', $s === 409 && $j['error'] === 'immutable', $j);
$delivered = $doc;
$delivered['hdr']['delivered'] = ['by' => 'مشرف'];
$delivered['log'][] = ['m' => 'اتسلّم'];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev5, 'coll' => ['docs' => ['up' => [$delivered]]]]);
ok('whoever recorded a shop supply cannot confirm it (409 same_person)', $s === 409 && $j['error'] === 'same_person', $j);
$byOther = $doc;
$byOther['hdr']['delivered'] = ['by' => 'مشرف'];
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $rev5, 'coll' => ['docs' => ['up' => [$byOther]]]]);
ok('the confirmer signs with their own name', $s === 403 && $j['error'] === 'forged_actor', $j);
$delivered['hdr']['delivered'] = ['by' => 'المدير', 'at' => time()];
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $rev5, 'coll' => ['docs' => ['up' => [$delivered]]]]);
ok('somebody else confirms the delivery, no photo needed', $s === 200, $j);
$rev6 = $j['rev'];
$again = $delivered;
$again['hdr']['delivered'] = ['by' => 'المدير', 'at' => time() + 5];
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $rev6, 'coll' => ['docs' => ['up' => [$again]]]]);
ok('and it is confirmed once', $s === 409, $j);
$fresh = ['id' => 'd1b', 'type' => 'SHP', 'status' => 'done', 'no' => 'SHP-0002', 'date' => date('Y-m-d'), 'by' => 'مشرف', 'hdr' => ['shop' => 'محل', 'delivered' => ['by' => 'مشرف']], 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 1]], 'log' => []];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev6, 'coll' => ['docs' => ['up' => [$fresh]]]]);
ok('nor is a supply recorded already confirmed', $s === 409 && $j['error'] === 'same_person', $j);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev6, 'coll' => ['docs' => ['gone' => ['d1']]]]);
ok('a confirmed document cannot be archived', $s === 409, $j);
$draft = ['id' => 'd2', 'type' => 'CLN', 'status' => 'draft', 'no' => null, 'date' => date('Y-m-d'), 'by' => 'مشرف', 'hdr' => [], 'lines' => [], 'log' => []];
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev6, 'coll' => ['docs' => ['up' => [$draft]]]]);
ok('packer cannot even draft a status-change document (403)', $s === 403, $j);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev6, 'coll' => ['docs' => ['up' => [$draft]]]]);
$rev7 = $j['rev'] ?? 0;
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $rev7, 'coll' => ['docs' => ['gone' => ['d2']]]]);
ok('a draft can be archived', $s === 200, $j);
[$s, $j] = $sup->call('GET', "/api/sync/pull?since=$rev7");
ok('the archived draft arrives as a tombstone (not deleted)', $j['coll']['docs'][0]['gone'] === true && (int)Database::value("SELECT COUNT(*) FROM docs WHERE id='d2'") === 1, $j['coll']['docs']);
// a customer return answered order by order: the approver splits the orders sent back into a return draft of its own
$rtnBack = ['id' => 'dRB', 'type' => 'RTN', 'status' => 'draft', 'no' => null, 'date' => date('Y-m-d'), 'by' => 'المدير', 'hdr' => ['refs' => ['B2'], 'sheetsFrom' => 'dR1', 'review' => ['state' => 'rejected', 'by' => 'مشرف', 'at' => gmdate('c'), 'notes' => []]], 'lines' => [], 'log' => []];
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => (int)Database::value('SELECT rev FROM sync_state'), 'coll' => ['docs' => ['up' => [$rtnBack]]]]);
ok('the approver can split orders off a return into a draft of their own', $s === 200, $j);
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => (int)Database::value('SELECT rev FROM sync_state'), 'coll' => ['docs' => ['up' => [array_merge($rtnBack, ['id' => 'dRB2', 'by' => 'مشرف'])]]]]);
ok('but not under somebody else\'s name (403)', $s === 403, $j);

// an Amazon / noon return is the same operation: drafted by the warehouse, its document (MKR) and moves are the approver's, a missing piece goes to lost
$mkr = ['id' => 'dMK', 'type' => 'RTN', 'status' => 'draft', 'no' => null, 'date' => date('Y-m-d'), 'by' => 'المدير', 'hdr' => ['refs' => ['NOON|T1-1'], 'mk' => ['NOON|T1-1' => ['ch' => 'NOON', 'order' => 'T1', 'code' => 'X', 'lines' => ['BR2-BLK-L']]], 'marks' => ['NOON|T1-1' => ['BR2-BLK-L' => ['l' => 1]]]], 'lines' => [], 'log' => []];
$revMk = static fn(): int => (int)Database::value('SELECT rev FROM sync_state');
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revMk(), 'coll' => ['docs' => ['up' => [$mkr]]]]);
ok('an Amazon / noon return waits as a return draft', $s === 200, $j);
// recorded before the sheet says it came back: the picture of the order is a condition for everybody but the admin, and one order waits once
$early = static fn(string $id, string $ref, string $by, array $line = []): array => array_merge($mkr, ['id' => $id, 'by' => $by, 'hdr' => ['refs' => [$ref], 'mk' => [$ref => ['ch' => 'NOON', 'order' => 'T9', 'code' => 'X', 'lines' => ['BR2-BLK-L'], 'early' => true] + $line], 'marks' => [], 'review' => ['state' => 'pending', 'by' => $by, 'at' => gmdate('c'), 'notes' => []]]]);
$sendMk = static fn(Client $c, array $d): array => $c->call('POST', '/api/sync/push', ['since' => $revMk(), 'coll' => ['docs' => ['up' => [$d]]]]);
[$s, $j] = $sendMk($sup, $early('dE1', 'NOON|T9-1', 'مشرف'));
ok('an early return without the picture is refused (422 photo_needed)', $s === 422 && $j['error'] === 'photo_needed', $j);
[$s, $j] = $sendMk($sup, $early('dE1', 'NOON|T9-1', 'مشرف', ['photo' => 999999]));
ok('so is a picture that is not on the server', $s === 422 && $j['error'] === 'photo_needed', $j);
$rpFile = sys_get_temp_dir() . '/femini-ret-' . bin2hex(random_bytes(4)) . '.png';
file_put_contents($rpFile, base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='));
$rpUp = static fn(Client $c): array => $c->call('POST', '/api/files', null, ['file' => new CURLFile($rpFile, 'image/png', 'order.png'), 'kind' => 'ret_photo', 'owner_type' => 'mkret', 'owner_id' => 'T9']);
[$s, $j] = $rpUp($sup);
$phMk = (int)($j['file']['id'] ?? 0);
ok('the warehouse uploads the picture of the order that came back', $s === 201 && $phMk > 0, $j);
[$s, , $raw] = $admin->call('GET', "/api/files/$phMk");
ok('and who approves the return opens it', $s === 200 && $raw === file_get_contents($rpFile), $s);
$other = $early('dE1', 'NOON|T9-1', 'مشرف', ['photo' => $phMk]);
$other['hdr']['mk']['NOON|T9-1']['order'] = 'T8';
[$s, $j] = $sendMk($sup, $other);
ok('or the picture of another order', $s === 422 && $j['error'] === 'photo_needed', $j);
[$s, $j] = $sendMk($sup, $early('dE1', 'NOON|T9-1', 'مشرف', ['photo' => $phMk]));
ok('with its picture it is sent for approval', $s === 200, $j);
[$s, $j] = $sendMk($admin, $early('dE2', 'NOON|T9-1', 'المدير'));
ok('the same order cannot wait in a second return (409 return_waiting)', $s === 409 && $j['error'] === 'return_waiting', $j);
[$s, $j] = $sendMk($admin, $early('dE3', 'NOON|T9-2', 'المدير'));
ok('the admin sends one without a picture', $s === 200, $j);
$postMk = static fn(?string $doc): array => ['id' => 'NOON|T9-3', 'ch' => 'NOON', 'order' => 'T9', 'item' => 'T9-3', 'code' => 'X', 'date' => date('Y-m-d'), 'qty' => 1, 'pieces' => [], 'doc' => 'MKS-T', 'at' => gmdate('c'), 'ret' => $doc === null ? null : ['how' => 'received', 'doc' => $doc, 'at' => gmdate('c'), 'by' => 'x', 'pieces' => [], 'note' => '']];
$putMk = static fn(?string $doc): array => $admin->call('POST', '/api/sync/push', ['since' => $revMk(), 'coll' => ['mkpost' => ['up' => [$postMk($doc)]]]]);
[$s, $j] = $putMk('MKR-T1');
ok('(setup) a line that came back', $s === 200, $j);
[$s, $j] = $putMk('MKR-T2');
ok('a line does not come back twice (409 returned_before)', $s === 409 && $j['error'] === 'returned_before', $j);
[$s, $j] = $sendMk($admin, $early('dE4', 'NOON|T9-3', 'المدير'));
ok('nor is it sent for approval again', $s === 409 && $j['error'] === 'returned_before', $j);
[$s, $j] = $putMk(null);
[$s2, $j2] = $putMk('MKR-T2');
ok('opened again to correct it, it may be recorded anew', $s === 200 && $s2 === 200, [$j, $j2]);
$midMk = (int)Database::value('SELECT COALESCE(MAX(id), 0) FROM moves') + 1;
$mvMk = static fn(string $to): array => array_merge(mv($midMk, 'MKR', 'BR2-BLK-L', 1, 'EXT_CH', $to), ['doc' => 'MKR-T1']);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revMk(), 'moves' => [$mvMk('LOST')], 'meta' => ['mid' => $midMk + 1]]);
ok('the warehouse cannot move it by itself (403)', $s === 403, $j);
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revMk(), 'moves' => [$mvMk('EXT_OFF')], 'meta' => ['mid' => $midMk + 1]]);
ok('nor can it go anywhere a return does not go', $s === 422, $j);

// ================= day close
$today = date('Y-m-d');
$yesterday = date('Y-m-d', strtotime('-1 day'));
$rev = (int)Database::value('SELECT rev FROM sync_state');
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev, 'meta' => ['lock' => $today]]);
ok('packer cannot close today (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev, 'meta' => ['lock' => $yesterday]]);
ok('but anyone may apply the automatic close of a PAST day', $s === 200, $j);
$rev = $j['rev'];
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev, 'moves' => [mv(8, 'SCN', 'BR2-RED-L', 1, 'READY', 'EXT_CH', $yesterday)], 'meta' => ['mid' => 9]]);
ok('a move dated on a closed day is taken (closing records the report only)', $s === 200, $j);
$rev = $j['rev'] ?? $rev;
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $rev, 'moves' => [mv(9, 'SCN', 'BR2-RED-L', 1)], 'meta' => ['mid' => 10]]);
ok('and today too', $s === 200, $j);

// ================= unknown things
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => 0, 'meta' => ['hacker' => 1]]);
ok('unknown setting keys are refused (422)', $s === 422, $j);
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => 0, 'coll' => ['users' => ['up' => [['id' => 'x']]]]]);
ok('users cannot be written through sync (422)', $s === 422, $j);

// ================= users admin
[$s, $j] = $packer->call('GET', '/api/users');
ok('packer cannot list users (403)', $s === 403);
[$s, $j] = $admin->call('GET', '/api/users');
ok('admin lists users (no hashes leaked)', $s === 200 && count($j['users']) === 3 && !str_contains(json_encode($j), 'pass_hash') && !str_contains(json_encode($j), '$2y$'), $j);
[$s, $j] = $admin->call('POST', '/api/users', ['username' => 'new1', 'name' => 'جديد', 'role' => 'pack', 'password' => 'abc']);
ok('a password under 4 characters is refused (422)', $s === 422, $j);
[$s, $j] = $admin->call('POST', '/api/users', ['username' => 'new1', 'name' => 'جديد', 'role' => 'pack', 'password' => 'long-enough-1']);
ok('admin creates a user', $s === 201, $j);
$newId = $j['id'] ?? '';
[$s, $j] = $admin->call('POST', '/api/users', ['username' => 'new1', 'name' => 'تاني', 'role' => 'pack', 'password' => 'long-enough-1']);
ok('duplicate username is refused (409)', $s === 409, $j);
ok('the new user can log in', (new Client($port))->login('new1', 'long-enough-1') === 200);
[$s, $j] = $admin->call('PATCH', "/api/users/$newId", ['arch' => true]);
ok('archiving a user works (never deleted)', $s === 200 && (int)Database::value('SELECT COUNT(*) FROM users WHERE id = ?', [$newId]) === 1);
ok('an archived user cannot log in', (new Client($port))->login('new1', 'long-enough-1') === 401);
$adminId = (string)Database::value("SELECT id FROM users WHERE username = 'admin'");
[$s, $j] = $admin->call('PATCH', "/api/users/$adminId", ['arch' => true]);
ok('the last admin cannot be archived (409)', $s === 409 && (int)Database::value('SELECT arch FROM users WHERE id = ?', [$adminId]) === 0, $j);
[$s] = $packer->call('POST', "/api/users/$adminId/password", ['password' => 'hijacked-1']);
ok('a packer cannot reset the admin password (403)', $s === 403);

// ================= brute force
$bf = new Client($port);
for ($i = 0; $i < 5; $i++) {
    $bf->login('sup', 'wrong-pass-' . $i);
}
ok('after 5 wrong passwords the account is locked for a while (429)', $bf->login('sup', 'Mv9-Amber-Gate-35') === 429);

// ================= files
$png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
file_put_contents($tmp . '/note.png', $png);
file_put_contents($tmp . '/evil.php', '<?php echo 1;');
file_put_contents($tmp . '/pk.csv', "a,b\n1,2\n");
$up = static fn(Client $c, string $file, string $kind, string $name, string $mime) => $c->call('POST', '/api/files', null, [
    'file' => new CURLFile($file, $mime, $name), 'kind' => $kind, 'owner_type' => 'doc', 'owner_id' => 'd1',
]);
[$s, $j] = $up($sup, $tmp . '/note.png', 'doc_photo', 'إذن.png', 'image/png');
ok('supervisor uploads a signed-note photo', $s === 201 && $j['file']['hasThumb'] === true && $j['file']['name'] === 'إذن.png', $j);
$fid = $j['file']['id'] ?? 0;
[$s, $j] = $up($sup, $tmp . '/note.png', 'doc_photo', 'إذن.png', 'image/png');
ok('the same file for the same owner is not stored twice', $s === 201 && $j['file']['id'] === $fid, $j);
[$s, $j] = $up($sup, $tmp . '/evil.php', 'pickup', 'evil.php', 'image/png');
ok('a PHP file renamed as an image is refused (415)', $s === 415, $j);
[$s, $j] = $up($packer, $tmp . '/note.png', 'pickup', 'x.png', 'image/png');
ok('packer may not upload a pickup file (403)', $s === 403, $j);
[$s, $j] = $up($sup, $tmp . '/pk.csv', 'pickup', 'بيك أب.csv', 'text/csv');
ok('csv files are accepted', $s === 201, $j);
[$s, $body, $raw] = $sup->call('GET', "/api/files/$fid");
ok('the original is downloaded byte for byte', $s === 200 && $raw === $png);
[$s, $body, $raw] = $sup->call('GET', "/api/files/$fid?thumb=1");
ok('the display copy is a JPEG', $s === 200 && str_starts_with($raw, "\xFF\xD8"), $s);
[$s] = $anon->call('GET', "/api/files/$fid");
ok('files need a session (401)', $s === 401);
// a catalogue photo: small, many in one answer; nothing else is served that way
[$s, $j] = $admin->call('POST', '/api/files', null, ['file' => new CURLFile($tmp . '/note.png', 'image/png', 'BR1-GRY.png'), 'kind' => 'model_img', 'owner_type' => 'model', 'owner_id' => 'BR1-GRY']);
$mid = (int)($j['file']['id'] ?? 0);
[$s, $j] = $packer->call('GET', "/api/files/pack?ids=$mid,$fid,999999,x,$mid");
$pic = $j['pics'][(string)$mid] ?? '';
ok('small catalogue photos come in one answer, and no other kind of file', $s === 200 && array_keys($j['pics']) === [$mid] && str_starts_with((string)base64_decode(substr($pic, 23)), "\xFF\xD8") && str_starts_with($pic, 'data:image/jpeg;base64,'), $j);
[$s, $j] = $packer->call('GET', '/api/files/pack?ids=');
ok('... an empty list is an empty answer', $s === 200 && $j['pics'] === [], $j);
[$s] = $anon->call('GET', "/api/files/pack?ids=$mid");
ok('... and it needs a session (401)', $s === 401);
$path = (string)Database::value('SELECT path FROM files WHERE id = ?', [$fid]);
ok('stored under a random name outside the web root', preg_match('#^\d{4}/\d{2}/[0-9a-f]{40}\.png$#', $path) === 1 && !str_contains($path, 'png.') && is_file($tmp . '/storage/files/' . $path), $path);
[$s, $j] = $sup->call('GET', '/api/files?owner_type=doc&owner_id=d1');
ok('files are listed per owner', $s === 200 && count($j['files']) === 2, $j);

// ================= JSON fidelity: empty objects must stay objects (the browser app depends on it)
$rev = (int)Database::value('SELECT rev FROM sync_state');
$rawPush = '{"since":' . $rev . ',"coll":{"docs":{"up":[{"id":"d9","type":"CLN","status":"draft","no":null,"date":"' . $today . '","by":"المدير","hdr":{},"lines":[],"log":[]}]}},"meta":{"alias":{},"costs":{}}}';
$rawRes = static function (Client $c, string $path, string $raw) use ($port): array {
    $r = new ReflectionClass($c);
    $jar = $r->getProperty('jar');
    $jar->setAccessible(true);
    $ch = curl_init("http://127.0.0.1:$port$path");
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => 'POST', CURLOPT_RETURNTRANSFER => true, CURLOPT_POSTFIELDS => $raw,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-CSRF-Token: ' . $c->csrf], CURLOPT_COOKIEJAR => $jar->getValue($c), CURLOPT_COOKIEFILE => $jar->getValue($c)]);
    $out = (string)curl_exec($ch);
    $st = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$st, $out];
};
[$st, $out] = $rawRes($admin, '/api/sync/push', $rawPush);
ok('a document with an empty hdr object is stored', $st === 200, $out);
[$s, $j, $raw] = $admin->call('GET', '/api/sync/pull?since=' . $rev);
ok('empty objects come back as {} (never as [])', str_contains($raw, '"hdr":{}') && str_contains($raw, '"alias":{"v":{}') , substr($raw, 0, 400));
$snapRaw = json_encode(Femini\Sync\Snapshot::build(['id' => 'x', 'name' => 'x', 'perms' => ['*']])['state'], JSON_UNESCAPED_UNICODE);
ok('the page snapshot keeps {} too', str_contains($snapRaw, '"hdr":{}') && str_contains($snapRaw, '"alias":{}'), substr($snapRaw, 0, 200));

// ================= passwords
foreach ([
    // the owner's policy (Passwords.php): at least 4 characters, at most 72 bytes; nothing else
    ['ab1', 'shorter than 4 characters'],
    ['xyz-short', null], ['Kg4-xqzvnovak-' . str_repeat('z', 70), 'longer than bcrypt reads (72 bytes)'],
] as [$pw, $why]) {
    static $n = 0;
    [$s, $j] = $admin->call('POST', '/api/users', ['username' => $pw === 'Mhoms-bad-password1' ? 'mhoms' : 'weak' . ++$n, 'name' => 'x', 'role' => 'pack', 'password' => $pw]);
    if ($why === null) {   // 'xyz-short' is 9 chars and not common: it is allowed; clean up by using it only once
        ok('a normal 9-character password is accepted', $s === 201, $j);
        continue;
    }
    ok("weak password refused: $why", $s === 422 && $j['error'] === 'weak_password', $j);
}
$bcrypt = (string)Database::value("SELECT pass_hash FROM users WHERE username = 'admin'");
ok('passwords are stored as bcrypt cost 12', str_starts_with($bcrypt, '$2y$12$'), substr($bcrypt, 0, 8));

// own password change needs the current password; it signs OTHER sessions out but not this one
$packerOther = new Client($port);
$packerOther->login('packer', 'Rb4-Silver-Reed-62');
$packerId = (string)Database::value("SELECT id FROM users WHERE username = 'packer'");
[$s, $j] = $packer->call('POST', "/api/users/$packerId/password", ['password' => 'Fresh-Lantern-48', 'current' => 'wrong']);
ok('changing your own password with a wrong current password is refused', $s === 403 && $j['error'] === 'bad_current', $j);
[$s, $j] = $packer->call('POST', "/api/users/$packerId/password", ['password' => 'Fresh-Lantern-48', 'current' => 'Rb4-Silver-Reed-62']);
ok('with the right current password it works', $s === 200, $j);
[$s] = $packer->call('GET', '/api/auth/me');
ok('the browser that changed it stays signed in', $s === 200, $s);
[$s] = $packerOther->call('GET', '/api/auth/me');
ok('the same user\'s other sessions are signed out', $s === 401, $s);
ok('the old password no longer works, the new one does', (new Client($port))->login('packer', 'Rb4-Silver-Reed-62') === 401 && (new Client($port))->login('packer', 'Fresh-Lantern-48') === 200);

// admin reset of someone else's password signs that user out; disabling a user signs them out immediately
$victim = new Client($port);
$victim->login('new1', 'long-enough-1');   // archived earlier: must still fail
ok('an archived user stays locked out', $victim->login('new1', 'long-enough-1') === 401);
[$s, $j] = $admin->call('POST', '/api/users', ['username' => 'temp1', 'name' => 'مؤقت', 'role' => 'pack', 'password' => 'Temp-Orchid-71']);
$tempId = $j['id'] ?? '';
$tempC = new Client($port);
ok('a new user logs in', $tempC->login('temp1', 'Temp-Orchid-71') === 200);
[$s] = $admin->call('PATCH', "/api/users/$tempId", ['active' => false]);
[$s2] = $tempC->call('GET', '/api/auth/me');
ok('disabling a user ends their open session on the very next request', $s === 200 && $s2 === 401, [$s, $s2]);

// ================= signed-in devices: listed per account, and any one of them can be signed out from Settings › users
$admin->call('POST', '/api/users', ['username' => 'dev1', 'name' => 'أجهزة', 'role' => 'pack', 'password' => 'Dev-Harbor-57']);
$devId = (string)Database::value("SELECT id FROM users WHERE username = 'dev1'");
$phone = new Client($port); $laptop = new Client($port);
$phone->login('dev1', 'Dev-Harbor-57'); $laptop->login('dev1', 'Dev-Harbor-57');
[$s, $j] = $admin->call('GET', "/api/users/$devId/devices");
ok('the manager sees both signed-in browsers of the account', $s === 200 && count($j['devices'] ?? []) === 2, $j);
[$s, $j2] = $phone->call('GET', "/api/users/$devId/devices");
$mine = array_values(array_filter($j2['devices'] ?? [], static fn($x) => $x['current']));
ok('the account sees its own browsers, this one marked', $s === 200 && count($mine) === 1, $j2);
[$s] = $packer->call('GET', "/api/users/$devId/devices");
ok('someone without the users permission cannot list another account\'s browsers', $s === 403, $s);
$other = array_values(array_filter($j2['devices'], static fn($x) => !$x['current']))[0]['id'] ?? '';
[$s] = $admin->call('POST', "/api/users/$devId/devices/logout", ['device' => $other]);
[$sl] = $laptop->call('GET', '/api/auth/me'); [$sp] = $phone->call('GET', '/api/auth/me');
ok('signing one browser out ends that one only', $s === 200 && $sl === 401 && $sp === 200, [$s, $sl, $sp]);
[$s, $j] = $admin->call('GET', "/api/users/$devId/devices");
ok('the signed-out browser leaves the list', count($j['devices'] ?? []) === 1, $j);
$phone->call('POST', '/api/auth/logout');
[$s, $j] = $admin->call('GET', "/api/users/$devId/devices");
ok('a browser that signs out by itself leaves the list too', count($j['devices'] ?? []) === 0, $j);

$admin->call('POST', '/api/users', ['username' => 'aged1', 'name' => 'قديم', 'role' => 'pack', 'password' => 'Aged-Pelican-83']);
$aged = new Client($port);
$aged->login('aged1', 'Aged-Pelican-83');
$sf = $tmp . '/storage/sessions/sess_' . $aged->sessionId();   // the app keeps sessions in its own folder
$data = (string)@file_get_contents($sf);
ok('the session file exists for the ageing test', $data !== '' && str_contains($data, 'seen|i:'), $sf);
file_put_contents($sf, preg_replace('/seen\|i:\d+;/', 'seen|i:' . (time() - 13 * 3600) . ';', $data));
[$s] = $aged->call('GET', '/api/auth/me');
ok('a session idle for more than 12 hours is signed out', $s === 401, $s);

// ================= «افتكرني على الجهاز ده»: a token for the browser; never the password
$admin->call('POST', '/api/users', ['username' => 'keep1', 'name' => 'متفتكر', 'role' => 'pack', 'password' => 'Keep-Lagoon-26']);
$keepId = (string)Database::value("SELECT id FROM users WHERE username = 'keep1'");
$jarGet = static function (Client $c, string $name): string { foreach (file($c->jarFile()) as $l) { if (preg_match('/\t' . $name . '\t(\S+)\s*$/', $l, $m)) { return $m[1]; } } return ''; };
$jarSet = static function (Client $c, string $name, string $value): void { file_put_contents($c->jarFile(), preg_replace('/(\t' . $name . '\t)\S+/', '${1}' . $value, (string)file_get_contents($c->jarFile()))); };
$lose = static function (Client $c) use ($tmp): void { @unlink($tmp . '/storage/sessions/sess_' . $c->sessionId()); };   // the server forgot the session
$rows = static fn(): int => (int)Database::value('SELECT COUNT(*) FROM login_remember WHERE user_id = ?', [$keepId]);
$in = static function (bool $keep) use ($port): Client { $c = new Client($port); [, $j] = $c->call('POST', '/api/auth/login', ['username' => 'keep1', 'password' => 'Keep-Lagoon-26', 'remember' => $keep]); $c->csrf = (string)($j['csrf'] ?? ''); return $c; };

$plain = $in(false);
ok('without the box: no token, and a lost session means the login form', $jarGet($plain, 'femini_keep') === '' && $rows() === 0);
$lose($plain); [$s] = $plain->call('GET', '/api/auth/me'); ok('  (401)', $s === 401, $s);

$k = $in(true); $t1 = $jarGet($k, 'femini_keep');
ok('with the box: the browser gets a token, HttpOnly', $t1 !== '' && str_contains((string)file_get_contents($k->jarFile()), '#HttpOnly_') && $rows() === 1);
$dbRow = json_encode(Database::one('SELECT * FROM login_remember WHERE user_id = ?', [$keepId]));
ok('the database has neither the token nor the password', !str_contains($dbRow, explode('.', $t1)[1] ?? '?') && !str_contains($dbRow, 'Lagoon'));
$lose($k); [$s, $j] = $k->call('GET', '/api/auth/me'); $t2 = $jarGet($k, 'femini_keep');
ok('a lost session comes back from the token, which is replaced', $s === 200 && $t2 !== '' && $t2 !== $t1 && ($j['csrf'] ?? '') === $k->csrf, [$s, $j]);
$lose($k); [$s] = $k->call('POST', '/api/auth/nothing', []);
ok('a tab still open can go on writing: same CSRF token (404 here, not 403)', $s === 404, $s);
$sf = $tmp . '/storage/sessions/sess_' . $k->sessionId();
file_put_contents($sf, preg_replace('/seen\|i:\d+;/', 'seen|i:' . (time() - 13 * 3600) . ';', (string)file_get_contents($sf)));
[$s] = $k->call('GET', '/api/auth/me'); ok('after 12 idle hours it is still signed in', $s === 200, $s);
[$s, $j] = $admin->call('GET', "/api/users/$keepId/devices");
ok('the devices list marks it as remembered', count(array_filter($j['devices'] ?? [], static fn($x) => $x['kept'] !== null)) === 1, $j);

$tab = $in(true); $old = $jarGet($tab, 'femini_keep'); $lose($tab); $tab->call('GET', '/api/auth/me');
$new = $jarGet($tab, 'femini_keep'); $jarSet($tab, 'femini_keep', $old); $lose($tab); [$s] = $tab->call('GET', '/api/auth/me');
ok('two tabs opening together both get in (the token before, within a minute)', $s === 200, $s);
Database::run('UPDATE login_remember SET rotated_at = DATE_SUB(rotated_at, INTERVAL 5 MINUTE) WHERE user_id = ?', [$keepId]);
$thief = $in(false); file_put_contents($thief->jarFile(), file_get_contents($tab->jarFile())); $lose($thief); $jarSet($thief, 'femini_keep', $old);
[$s] = $thief->call('GET', '/api/auth/me');
$jarSet($tab, 'femini_keep', $new); $lose($tab); [$s2] = $tab->call('GET', '/api/auth/me');
ok('a replaced token used later is refused, and ends that sign-in for whoever holds the new one', $s === 401 && $s2 === 401, [$s, $s2]);
[$s] = $k->call('GET', '/api/auth/me'); ok('  the account\'s other browsers are not touched', $s === 200, $s);

$x = $in(true); Database::run('UPDATE login_remember SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE device_id = ?', [explode('.', $jarGet($x, 'femini_keep'))[0]]);
$lose($x); [$s] = $x->call('GET', '/api/auth/me'); ok('an expired token is refused', $s === 401, $s);
$x = $in(true); $t = $jarGet($x, 'femini_keep'); $x->call('POST', '/api/auth/logout');
ok('signing out removes the cookie and the row', $jarGet($x, 'femini_keep') === '' && Database::value('SELECT COUNT(*) FROM login_remember WHERE device_id = ?', [explode('.', $t)[0]]) == 0);
$x = $in(true); $admin->call('POST', "/api/users/$keepId/devices/logout", ['device' => explode('.', $jarGet($x, 'femini_keep'))[0]]);
$lose($x); [$s] = $x->call('GET', '/api/auth/me'); ok('a manager signing the device out kills its token', $s === 401, $s);
$x = $in(true); [$s] = $x->call('POST', "/api/users/$keepId/password", ['password' => 'Keep-Harvest-90', 'current' => 'Keep-Lagoon-26']);
$lose($x); [$s1] = $x->call('GET', '/api/auth/me'); $lose($k); [$s2] = $k->call('GET', '/api/auth/me');
ok('changing the password: this browser stays remembered, the others do not', $s === 200 && $s1 === 200 && $s2 === 401, [$s, $s1, $s2]);
$admin->call('PATCH', "/api/users/$keepId", ['active' => false]); $lose($x); [$s] = $x->call('GET', '/api/auth/me');
ok('a disabled account cannot come back by its token', $s === 401, $s);

// ================= browser protections
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => 0], null, ['Origin: http://evil.example']);
ok('a write from another origin is refused (403 bad_origin)', $s === 403 && $j['error'] === 'bad_origin', $j);
[$s] = $admin->call('POST', '/api/sync/push', ['since' => (int)Database::value('SELECT rev FROM sync_state')], null, ['Origin: http://127.0.0.1:' . $port]);
ok('the same origin is accepted', $s === 200, $s);
$h = $admin->headers('/api/health');
ok('API responses: nosniff, no framing, a locked-down CSP, no caching', ($h['x-content-type-options'] ?? '') === 'nosniff' && ($h['x-frame-options'] ?? '') === 'DENY'
    && str_contains($h['content-security-policy'] ?? '', "default-src 'none'") && ($h['cache-control'] ?? '') === 'no-store', $h);
$h = $admin->headers('/');
ok('the app page has a CSP (no objects, no framing, same-origin connections) and X-Frame-Options', str_contains($h['content-security-policy'] ?? '', "object-src 'none'") && str_contains($h['content-security-policy'] ?? '', "connect-src 'self'")
    && str_contains($h['content-security-policy'] ?? '', "frame-ancestors 'none'") && ($h['x-frame-options'] ?? '') === 'DENY', $h);
$ch = curl_init("http://127.0.0.1:$port/.htaccess");
curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true]);
curl_exec($ch);
// public/app is the built browser app (static files); the server code (app/src) and config stay outside the web root
ok('only the public folder is served: server code and config are not under the web root', is_dir(dirname(__DIR__) . '/public') && !is_file(dirname(__DIR__) . '/public/config.php') && !is_dir(dirname(__DIR__) . '/public/app/src') && !is_dir(dirname(__DIR__) . '/public/src'));
curl_close($ch);

// ================= roles are editable on the server and take effect immediately
[$s] = $packer->call('PUT', '/api/roles/pack', ['perms' => ['scan', 'returns', 'pickup']]);
ok('a packer cannot edit roles (403)', $s === 403);
[$s, $j] = $admin->call('PUT', '/api/roles/admin', ['perms' => []]);
ok('the admin role is fixed (409)', $s === 409, $j);
[$s, $j] = $admin->call('PUT', '/api/roles/pack', ['perms' => ['scan', 'fly']]);
ok('an unknown permission is refused (422)', $s === 422, $j);
$rev = (int)Database::value('SELECT rev FROM sync_state');
[$s] = $packer->call('POST', '/api/sync/push', ['since' => $rev, 'coll' => ['pickups' => ['up' => [['id' => 'P7', 'date' => date('Y-m-d')]]]]]);
ok('before the change the packer cannot create a pickup', $s === 403, $s);
[$s] = $admin->call('PUT', '/api/roles/pack', ['perms' => ['scan', 'returns', 'pickup']]);
[$s2, $j2] = $packer->call('POST', '/api/sync/push', ['since' => $rev, 'coll' => ['pickups' => ['up' => [['id' => 'P7', 'date' => date('Y-m-d')]]]]]);
ok('right after the admin grants it, the same packer session can', $s === 200 && $s2 === 200, $j2);
$admin->call('PUT', '/api/roles/pack', ['perms' => ['scan', 'returns']]);

// ================= files: index for the browser, delta by id
[$s, $j] = $sup->call('GET', '/api/sync/pull?since=0&fileSince=0');
$keys = array_column($j['files'] ?? [], 'key');
ok('pull lists files by the browser\'s key (ph:, pk:)', in_array('ph:d1', $keys, true), $keys);
$maxId = max(array_column($j['files'], 'id'));
[$s, $j] = $sup->call('GET', "/api/sync/pull?since=0&fileSince=$maxId");
ok('and only the new ones after fileSince', $j['files'] === [], $j['files'] ?? null);
[$s, $j] = $up($packer, $tmp . '/note.png', 'doc_photo', 'ورقة.png', 'image/png');
ok('a packer (returns permission) can attach the paper photo of a return', $s === 201, $j);

// ================= preflight and logs
$checks = Femini\Preflight::run(false);
$names = array_column($checks, 1, 0);
ok('the preflight check runs and sees the database', ($names['الاتصال بقاعدة البيانات'] ?? '') === 'ok' && ($names['محرك InnoDB (transactions)'] ?? '') === 'ok', $names);
$log = (string)@file_get_contents($tmp . '/server.log');
ok('the server log has no PHP warnings, notices or deprecations', !preg_match('/(Warning|Notice|Deprecated|Fatal error)/', $log), substr($log, -600));

// ================= review fixes: actors, read-only accounts, admin-only actions, move validation, thumbnails
$revNow = static fn() => (int)Database::value('SELECT rev FROM sync_state');
// the actor of a move is the signed-in user, whatever the browser says
$midNext = (int)Database::value('SELECT MAX(id) FROM moves') + 1;
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [array_merge(mv($midNext), ['by' => 'FORGED NAME'])], 'meta' => ['mid' => $midNext + 1]]);
ok('a move pushed with a forged author is accepted but stamped with the real user', $s === 200 && Database::value('SELECT by_name FROM moves WHERE id = ?', [$midNext]) === 'موظف شحن', $j);
// documents cannot be filed under somebody else's name
$forged = ['id' => 'd77', 'type' => 'CLN', 'status' => 'draft', 'no' => null, 'date' => date('Y-m-d'), 'by' => 'المدير', 'hdr' => [], 'lines' => [], 'log' => []];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['docs' => ['up' => [$forged]]]]);
ok('a document created in somebody else\'s name is refused (403 forged_actor)', $s === 403 && $j['error'] === 'forged_actor', $j);
// correcting the employee on a confirmed scan sheet still works (the app lets you do it), editing its lines does not
$scn = ['id' => 'd78', 'type' => 'SCN', 'status' => 'done', 'no' => 'SCN-0078', 'date' => date('Y-m-d'), 'by' => 'مشرف', 'hdr' => ['emp' => 'عبدالله', 'refs' => []], 'lines' => [], 'log' => []];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['docs' => ['up' => [$scn]]]]);
ok('a scan document is confirmed', $s === 200, $j);
$renamed = $scn;
$renamed['hdr']['emp'] = 'محمود';
$renamed['log'][] = ['m' => 'اتغيّر اسم الموظف'];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['docs' => ['up' => [$renamed]]]]);
ok('the employee name on a confirmed scan sheet can still be corrected', $s === 200, $j);
// read-only accounts cannot write anything
$admin->call('POST', '/api/users', ['username' => 'viewer1', 'name' => 'مراجع', 'role' => 'view', 'password' => 'Viewer-Cactus-64']);
$viewer = new Client($port);
$viewer->login('viewer1', 'Viewer-Cactus-64');
[$s, $j] = $viewer->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['emps' => ['up' => ['x']]], 'audit' => [['t' => 1, 'm' => 'spam']]]);
ok('a read-only (view) account cannot push anything (403)', $s === 403 && $j['error'] === 'read_only', $j);
[$s, $j] = $up($viewer, $tmp . '/note.png', 'doc_photo', 'v.png', 'image/png');
ok('and cannot upload files (403)', $s === 403, $j);
[$s] = $viewer->call('GET', '/api/sync/pull?since=0');
ok('but it can read', $s === 200);
[$s, $j] = $up($sup, $tmp . '/note.png', 'other', 'v.png', 'image/png');
ok('the anonymous "other" upload kind no longer exists (422)', $s === 422, $j);
// logins are only visible to people who manage users
[$s, $j] = $packer->call('GET', '/api/sync/pull?since=0');
ok('a packer does not receive other people\'s login names', $s === 200 && !array_filter($j['users'], static fn($u) => isset($u['username'])), $j['users'][0] ?? null);
[$s, $j] = $admin->call('GET', '/api/sync/pull?since=0');
ok('an admin does', $s === 200 && isset($j['users'][0]['username']));
// move validation
foreach ([['sku', 'bad sku!'], ['sku', str_repeat('A', 41)], ['q', 5000000], ['id', 0]] as [$field, $value]) {
    $bad = mv($midNext + 5);
    $bad[$field] = $value;
    [$s] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$bad]]);
    ok("a move with a bad $field is refused (422)", $s === 422, $s);
}
// the "users" permission is not enough to become admin
$admin->call('PUT', '/api/roles/sup', ['perms' => ['scan', 'returns', 'users']]);
$adminId = (string)Database::value("SELECT id FROM users WHERE username = 'admin'");
$supId = (string)Database::value("SELECT id FROM users WHERE username = 'sup'");
[$s, $j] = $sup->call('PATCH', "/api/users/$supId", ['role' => 'admin']);
ok('a user manager cannot promote themselves to admin (403)', $s === 403 && $j['error'] === 'admin_only', $j);
[$s, $j] = $sup->call('POST', "/api/users/$adminId/password", ['password' => 'Takeover-Walrus-19']);
ok('nor reset the admin\'s password (403)', $s === 403 && $j['error'] === 'admin_only', $j);
[$s, $j] = $sup->call('PATCH', "/api/users/$adminId", ['active' => false]);
ok('nor disable the admin (403)', $s === 403, $j);
[$s, $j] = $sup->call('PUT', '/api/roles/pack', ['perms' => ['scan', 'returns', 'close']]);
ok('nor edit what roles can do (403)', $s === 403 && $j['error'] === 'admin_only', $j);
[$s, $j] = $sup->call('POST', '/api/users', ['username' => 'madebysup', 'name' => 'اتعمل', 'role' => 'admin', 'password' => 'Sneaky-Admin-Role-23']);
ok('nor create a new admin (403)', $s === 403, $j);
[$s, $j] = $sup->call('POST', '/api/users', ['username' => 'madebysup', 'name' => 'اتعمل', 'role' => 'pack', 'password' => 'Honest-Packer-Role-23']);
ok('but can create ordinary users (that is what the permission is for)', $s === 201, $j);
$admin->call('PUT', '/api/roles/sup', ['perms' => ['scan', 'returns', 'receive', 'internal', 'ship', 'count', 'pickup', 'cancel', 'catalog', 'supplies', 'close']]);
[$s, $j] = $admin->call('PATCH', "/api/users/$supId", ['name' => '   ']);
ok('a blank name is refused (422)', $s === 422, $j);
// thumbnails: a huge image must not crash the server (the original is kept, no display copy)
$w = 30000; $h = 30000;
$ihdr = pack('N', $w) . pack('N', $h) . "\x08\x00\x00\x00\x00";
$chunk = static fn(string $type, string $data) => pack('N', strlen($data)) . $type . $data . pack('N', crc32($type . $data));
file_put_contents($tmp . '/huge.png', "\x89PNG\r\n\x1a\n" . $chunk('IHDR', $ihdr) . $chunk('IDAT', gzcompress(str_repeat("\x00", 64))) . $chunk('IEND', ''));
[$s, $j] = $up($sup, $tmp . '/huge.png', 'doc_photo', 'huge.png', 'image/png');
ok('a gigantic image is stored without a display copy instead of crashing the server', $s === 201 && $j['file']['hasThumb'] === false, $j);
[$s, $body, $raw] = $sup->call('GET', '/api/files/' . ($j['file']['id'] ?? 0));
ok('and the original is still downloadable', $s === 200 && str_starts_with($raw, "\x89PNG"), $s);

// a phone photo taken in portrait carries EXIF "rotate 90°": the display copy must come out upright
if (function_exists('exif_read_data')) {
    $im = imagecreatetruecolor(40, 20);
    imagefill($im, 0, 0, imagecolorallocate($im, 200, 30, 30));
    ob_start();
    imagejpeg($im);
    $jpg = (string)ob_get_clean();
    $tiff = "II*\x00\x08\x00\x00\x00" . pack('v', 1) . pack('v', 0x0112) . pack('v', 3) . pack('V', 1) . pack('v', 6) . "\x00\x00" . pack('V', 0);
    $app1 = "\xFF\xE1" . pack('n', 2 + 6 + strlen($tiff)) . "Exif\x00\x00" . $tiff;
    file_put_contents($tmp . '/portrait.jpg', substr($jpg, 0, 2) . $app1 . substr($jpg, 2));
    [$s, $j] = $up($sup, $tmp . '/portrait.jpg', 'doc_photo', 'portrait.jpg', 'image/jpeg');
    [$s2, $b2, $raw2] = $sup->call('GET', '/api/files/' . ($j['file']['id'] ?? 0) . '?thumb=1');
    $dim = @getimagesizefromstring($raw2);
    ok('an EXIF-rotated phone photo gets an upright display copy (40x20 landscape → 20x40)', $s === 201 && $dim !== false && $dim[0] === 20 && $dim[1] === 40, $dim);
} else {
    echo "SKIP exif orientation test (exif extension missing)\n";
}

// ================= snapshot
$u = Femini\Auth\Auth::class;
$snap = Femini\Sync\Snapshot::build(['id' => $adminId, 'name' => 'المدير', 'perms' => ['*']]);
$S = $snap['state'];
ok('snapshot has the app state shape', $S['v'] === 3 && count($S['orders']) === 3 && $S['mid'] >= 9 && $S['roles']['admin']['perms'] && count($S['users']) >= 3 && $S['cur'] === $adminId && $S['lock'] === $yesterday && !$snap['empty'], array_keys($S));
ok('snapshot never contains password hashes', !str_contains(json_encode($S), '$2y$') && !str_contains(json_encode($S), 'pass_hash'));
ok('archived docs are not in the snapshot', !in_array('d2', array_column($S['docs'], 'id'), true));


// ================= moves belong to documents (round 2)
$packer->autoDoc = false;
$nid = (int)Database::value('SELECT MAX(id) FROM moves') + 1;
$m1 = mv($nid, 'SCN');
$m1['doc'] = 'SCN-0900';
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$m1], 'meta' => ['mid' => $nid + 1]]);
ok('a stock move with no document behind it is refused (409 orphan_moves)', $s === 409 && $j['error'] === 'orphan_moves', $j);
ok('and nothing was written', (int)Database::value('SELECT COUNT(*) FROM moves WHERE id = ?', [$nid]) === 0);
$d900 = ['id' => 'd900', 'type' => 'SCN', 'status' => 'done', 'no' => 'SCN-0900', 'date' => date('Y-m-d'), 'by' => 'موظف شحن', 'hdr' => ['emp' => 'e', 'refs' => []], 'lines' => [], 'log' => [], 'nMoves' => 2];
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$m1], 'coll' => ['docs' => ['up' => [$d900]]], 'meta' => ['mid' => $nid + 1]]);
ok('a document that declares 2 moves but arrives with 1 is refused', $s === 409 && $j['error'] === 'orphan_moves', $j);
$d900['nMoves'] = 1;
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$m1], 'coll' => ['docs' => ['up' => [$d900]]], 'meta' => ['mid' => $nid + 1]]);
ok('the same move together with its confirmed document is accepted', $s === 200, $j);
$m2 = mv($nid + 1, 'SCN');
$m2['doc'] = 'SCN-0900';
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$m2], 'meta' => ['mid' => $nid + 2]]);
ok('later moves cannot be added to an already confirmed document', $s === 409 && $j['error'] === 'orphan_moves', $j);
// small rows: the "by" of a log entry is the signed-in user
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['sup_log' => ['up' => [['id' => 'lg-forge', 'by' => 'المدير', 'item' => 'FLY', 'q' => 1, 'kind' => 'man']]]]]);
ok('a supply-log entry written in the admin\'s name is refused', $s === 403 && $j['error'] === 'forged_actor', $j);
$packer->autoDoc = true;

// ================= production orders (mfg): pickup makes the day's order, the factory only moves its state and writes notes
UserRepository::create('factory', 'المصنع', 'factory', 'Fk2-Cotton-Loom-57');   // here, so the user counts above stay as they were
$factory = new Client($port);
ok('the factory logs in (role created by default)', $factory->login('factory', 'Fk2-Cotton-Loom-57') === 200);
$mfgDay = date('Y-m-d');
$mfg = ['id' => "MFG-$mfgDay", 'day' => $mfgDay, 'at' => gmdate('c'), 'by' => 'مشرف', 'lines' => [['sku' => 'BR2-RED-L', 'qty' => 12, 'ready' => 0, 'open' => 2, 'rate' => 1.5, 'owed' => 0]], 'cover' => 7, 'target' => 14, 'pickups' => ['P1'], 'status' => 'new'];
[$s, $j] = $factory->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$mfg]]]]);
ok('the factory cannot make a production order (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$mfg]]]]);
ok('a packer cannot either (403)', $s === 403, $j);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$mfg]]]]);
ok('whoever uploads pickups makes it', $s === 200, $j);
$byDemand = $mfg + ['dm' => ['lead' => 1, 'target' => 7, 'cap' => 0, 'lasts' => 7, 'wanted' => 12, 'rates' => ['vendoor' => 1.5]]];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$byDemand]]]]);
ok('and makes it again by demand', $s === 200, $j);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$mfg]]]]);
ok('a page from before the update cannot put the old way back (409)', $s === 409, $j);
$mfg = $byDemand;
$started = $mfg + ['statusAt' => gmdate('c'), 'statusBy' => 'المصنع'];
$started['status'] = 'working';
$started['notes'] = [['at' => gmdate('c'), 'by' => 'المصنع', 'text' => 'بدأنا']];
[$s, $j] = $factory->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$started]]]]);
ok('the factory marks it started and writes a note', $s === 200, $j);
$more = $started;
$more['lines'][0]['qty'] = 5;
[$s, $j] = $factory->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$more]]]]);
ok('but cannot change the quantities (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['mfg' => ['up' => [$started + ['note' => 'x']]]]]);
ok('a packer cannot touch it (403)', $s === 403, $j);
[$s, $snapF] = $factory->call('GET', '/api/sync/pull?since=0');
$mfgRows = array_values(array_filter($snapF['coll']['mfg'] ?? [], static fn($r) => !$r['gone']));
ok('the factory reads it back as it saved it', $s === 200 && ($mfgRows[0]['row']['status'] ?? '') === 'working', $snapF['coll']['mfg'] ?? null);
ok('the notice of the day\'s order goes to the factory once', \Femini\Ops\Tick::mfgNotice($mfgDay) >= 1 && \Femini\Ops\Tick::mfgNotice($mfgDay) === 0);

// ================= the factory (المصنع / MRP): the admin's alone; to anyone else it does not exist. Ledgers written once.
$fx = static fn(Client $c, array $coll, array $meta = []) => $c->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => $coll] + ($meta ? ['meta' => $meta] : []));
[$s, $j] = $fx($admin, ['f_clients' => ['up' => [['id' => 'c1', 'name' => 'كرو سبورت', 'phone' => '', 'note' => '', 'own' => false, 'arch' => false]]]]);
ok('the admin adds a factory client', $s === 200, $j);
foreach (['factory' => $factory, 'warehouse supervisor' => $sup] as $who => $c) {
    [$s, $j] = $fx($c, ['f_clients' => ['up' => [['id' => 'c2', 'name' => 'تاني', 'phone' => '', 'note' => '', 'own' => false, 'arch' => false]]]]);
    ok("the $who cannot write to it (403), and the answer names nothing", $s === 403 && !str_contains(json_encode($j, JSON_UNESCAPED_UNICODE), 'مصنع') && !str_contains(json_encode($j), 'f_'), $j);
    [$s, $j] = $fx($c, ['f_clients' => ['gone' => ['c1']]]);
    ok("the $who cannot remove its rows (403, not the factory's message)", $s === 403 && !str_contains(json_encode($j, JSON_UNESCAPED_UNICODE), 'مصنع'), $j);
    [$s, $j] = $fx($c, [], ['f_st' => ['workers' => 1]]);
    ok("the $who cannot write its settings (403)", $s === 403, $j);
}
$fmv = ['id' => 'v1', 'date' => date('Y-m-d'), 'mt' => 'x1', 'q' => 50, 'k' => 'rcv', 'jb' => '', 'note' => '', 'by' => 'المدير', 't' => gmdate('c')];
[$s, $j] = $fx($admin, ['f_mmoves' => ['up' => [$fmv]]]);
ok('a material move under its own name is written', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_mmoves' => ['up' => [['q' => 500] + $fmv]]]);
ok('and is never changed after (409 immutable)', $s === 409 && $j['error'] === 'immutable', $j);
[$s, $j] = $fx($admin, ['f_mmoves' => ['up' => [['id' => 'v2', 'by' => 'المصنع'] + $fmv]]]);
ok('a material move in someone else\'s name is refused (403 forged_actor)', $s === 403 && $j['error'] === 'forged_actor', $j);
$fpy = ['id' => 'p1', 'cl' => 'c1', 'date' => date('Y-m-d'), 'amt' => 5000, 'k' => 'pay', 'note' => '', 'by' => 'المدير', 't' => gmdate('c'), 'arch' => false];
[$s, $j] = $fx($admin, ['f_pay' => ['up' => [$fpy]]]);
ok('the admin records a payment', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_pay' => ['up' => [['arch' => true] + $fpy]]]);
ok('a payment may be archived', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_pay' => ['up' => [['amt' => 1, 'arch' => true] + $fpy]]]);
ok('but its amount never changes (409 immutable)', $s === 409 && $j['error'] === 'immutable', $j);
// purchasing: suppliers and purchase orders are the factory's like the rest; a payment to a supplier is written once
[$s, $j] = $fx($admin, ['f_sup' => ['up' => [['id' => 's1', 'name' => 'مورد القماش', 'phone' => '', 'note' => '', 'open' => 0, 'arch' => false]]], 'f_po' => ['up' => [['id' => 'o1', 'no' => 1, 'sup' => 's1', 'date' => date('Y-m-d'), 'due' => '', 'lines' => [['mt' => 'x1', 'q' => 50, 'price' => 80, 'got' => 0]], 'st' => 'draft', 'note' => '', 'log' => [], 'arch' => false]]]]);
ok('the admin adds a supplier and a purchase order', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_po' => ['up' => [['id' => 'o1', 'no' => 1, 'sup' => 's1', 'date' => date('Y-m-d'), 'due' => '', 'lines' => [['mt' => 'x1', 'q' => 50, 'price' => 80, 'got' => 50]], 'st' => 'done', 'note' => '', 'log' => [], 'arch' => false]]]]);
ok('and the order changes as it is received', $s === 200, $j);
foreach (['factory' => $factory, 'warehouse supervisor' => $sup] as $who => $c) {
    [$s, $j] = $fx($c, ['f_sup' => ['up' => [['id' => 's2', 'name' => 'x', 'arch' => false]]]]);
    [$s2, $j2] = $fx($c, ['f_po' => ['up' => [['id' => 'o2', 'no' => 2, 'sup' => 's1', 'lines' => [], 'st' => 'draft']]]]);
    ok("the $who cannot write suppliers or purchase orders (403)", $s === 403 && $s2 === 403, [$j, $j2]);
}
$fsp = ['id' => 'sp1', 'sup' => 's1', 'date' => date('Y-m-d'), 'amt' => 2000, 'k' => 'pay', 'note' => '', 'by' => 'المدير', 't' => gmdate('c'), 'arch' => false];
[$s, $j] = $fx($admin, ['f_spay' => ['up' => [$fsp]]]);
ok('the admin pays a supplier', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_spay' => ['up' => [['amt' => 1] + $fsp]]]);
ok('a supplier payment never changes (409 immutable)', $s === 409 && $j['error'] === 'immutable', $j);
[$s, $j] = $fx($admin, ['f_spay' => ['up' => [['arch' => true] + $fsp]]]);
ok('but may be archived', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_spay' => ['up' => [['id' => 'sp2', 'by' => 'المصنع'] + $fsp]]]);
ok('a supplier payment in someone else\'s name is refused (403 forged_actor)', $s === 403 && $j['error'] === 'forged_actor', $j);
[$s, $j] = $factory->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['f_spay' => ['up' => [['id' => 'sp3', 'by' => 'المصنع'] + $fsp]]]]);
ok('the factory cannot pay a supplier (403)', $s === 403, $j);
// workers: the workers like the rest; their work tickets and pay are written once (may be archived), under the writer's name
$fwt = ['id' => 't1', 'date' => date('Y-m-d'), 'wk' => 'w1', 'k' => 'piece', 'jb' => 'j1', 'op' => 'تقفيل', 'q' => 50, 'rate' => 1, 'amt' => 50, 'min' => 33.33, 'note' => '', 'by' => 'المدير', 't' => gmdate('c'), 'arch' => false];
$fwp = ['id' => 'wp1', 'wk' => 'w1', 'date' => date('Y-m-d'), 'amt' => 100, 'k' => 'adv', 'note' => '', 'by' => 'المدير', 't' => gmdate('c'), 'arch' => false];
[$s, $j] = $fx($admin, ['f_wk' => ['up' => [['id' => 'w1', 'name' => 'أم محمد', 'phone' => '', 'sec' => 'sew', 'pay' => 'piece', 'day' => 0, 'note' => '', 'arch' => false]]], 'f_wt' => ['up' => [$fwt]], 'f_wpay' => ['up' => [$fwp]]]);
ok('the admin adds a worker, a work ticket and an advance', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_wt' => ['up' => [['q' => 500] + $fwt]]]);
[$s2, $j2] = $fx($admin, ['f_wpay' => ['up' => [['amt' => 1] + $fwp]]]);
ok('a work ticket and a worker payment never change (409 immutable)', $s === 409 && $s2 === 409 && $j['error'] === 'immutable' && $j2['error'] === 'immutable', [$j, $j2]);
[$s, $j] = $fx($admin, ['f_wt' => ['up' => [['arch' => true] + $fwt]]]);
ok('but a work ticket may be archived', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_wt' => ['up' => [['id' => 't2', 'by' => 'المصنع'] + $fwt]]]);
ok('a work ticket in someone else\'s name is refused (403 forged_actor)', $s === 403 && $j['error'] === 'forged_actor', $j);
foreach (['factory' => $factory, 'warehouse supervisor' => $sup] as $who => $c) {
    [$s, $j] = $fx($c, ['f_wk' => ['up' => [['id' => 'w2', 'name' => 'x', 'arch' => false]]]]);
    ok("the $who cannot write workers (403)", $s === 403, $j);
}
// sales: quotations and follow-ups are the factory's like the rest
[$s, $j] = $fx($admin, ['f_qt' => ['up' => [['id' => 'q1', 'no' => 1, 'cl' => 'c1', 'date' => date('Y-m-d'), 'valid' => '', 'lines' => [['md' => 'm1', 'q' => 100, 'price' => 300, 'note' => '']], 'st' => 'draft', 'why' => '', 'note' => '', 'log' => [], 'jobs' => [], 'arch' => false]]], 'f_act' => ['up' => [['id' => 'a1', 'cl' => 'c1', 'date' => date('Y-m-d'), 'k' => 'call', 'note' => 'اتصلت', 'next' => '', 'done' => false, 'by' => 'المدير', 't' => gmdate('c')]]]]);
ok('the admin adds a quotation and a follow-up', $s === 200, $j);
[$s, $j] = $fx($admin, ['f_act' => ['up' => [['id' => 'a1', 'cl' => 'c1', 'date' => date('Y-m-d'), 'k' => 'call', 'note' => 'اتصلت', 'next' => '', 'done' => true, 'by' => 'المدير', 't' => gmdate('c')]]]]);
ok('and marks the follow-up done', $s === 200, $j);
foreach (['factory' => $factory, 'warehouse supervisor' => $sup] as $who => $c) {
    [$s, $j] = $fx($c, ['f_qt' => ['up' => [['id' => 'q2', 'no' => 2, 'cl' => 'c1', 'lines' => [], 'st' => 'draft']]]]);
    [$s2, $j2] = $fx($c, ['f_act' => ['up' => [['id' => 'a2', 'cl' => 'c1', 'k' => 'call', 'note' => 'x']]]]);
    ok("the $who cannot write quotations or follow-ups (403)", $s === 403 && $s2 === 403, [$j, $j2]);
}
[$s, $j] = $fx($admin, ['f_clients' => ['gone' => ['c1']]]);
ok('the factory\'s rows are never removed, even by the admin (409)', $s === 409 && $j['error'] === 'immutable', $j);
[$s, $j] = $fx($admin, [], ['f_st' => ['workers' => 12, 'hours' => 8, 'eff' => 75, 'minCost' => 1.5, 'overhead' => 15, 'days' => 6]]);
ok('the admin saves the hall settings', $s === 200, $j);
[$s, $snapA] = $admin->call('GET', '/api/sync/pull?since=0');
ok('the admin reads its rows back', $s === 200 && count(array_filter($snapA['coll']['f_clients'] ?? [], static fn($r) => !$r['gone'])) === 1 && count($snapA['coll']['f_mmoves'] ?? []) === 1 && isset($snapA['meta']['f_st']), array_keys($snapA['coll']));
foreach (['factory' => $factory, 'warehouse supervisor' => $sup, 'packer' => $packer] as $who => $c) {
    [$s, $snapX] = $c->call('GET', '/api/sync/pull?since=0');
    $leak = array_values(array_filter(array_merge(array_keys($snapX['coll'] ?? []), array_keys($snapX['meta'] ?? [])), static fn($k) => str_starts_with((string)$k, 'f_')));
    ok("the $who's pull has nothing of it, not even the names", $s === 200 && $leak === [] && !str_contains(json_encode($snapX, JSON_UNESCAPED_UNICODE), 'كرو سبورت'), $leak);
}
$boot = \Femini\Sync\Snapshot::build(['id' => 'x', 'name' => 'x', 'role' => 'admin', 'perms' => ['*']])['state'];
ok('the admin\'s page boots with the factory (fcl, fmv, fpy, fst)', count($boot['fcl'] ?? []) === 1 && count($boot['fmv'] ?? []) === 1 && count($boot['fpy'] ?? []) === 1 && (($boot['fst']->workers ?? null) === 12), array_intersect_key($boot, array_flip(['fcl', 'fst'])));
$bootM = \Femini\Sync\Snapshot::build(['id' => 'y', 'name' => 'y', 'role' => 'manager', 'perms' => \Femini\Auth\Permissions::DEFAULT_ROLES['manager']['perms']])['state'];
ok('the admin\'s page boots with the workers (fwk, fwt, fwp)', count($boot['fwk'] ?? []) === 1 && count($boot['fwt'] ?? []) === 1 && count($boot['fwp'] ?? []) === 1, array_map('count', array_intersect_key($boot, array_flip(['fwk', 'fwt', 'fwp']))));
ok('the admin\'s page boots with the sales (fqt, fat)', count($boot['fqt'] ?? []) === 1 && count($boot['fat'] ?? []) === 1, array_map('count', array_intersect_key($boot, array_flip(['fqt', 'fat']))));
ok('the admin\'s page boots with the purchasing (fsu, fpo, fsp)', count($boot['fsu'] ?? []) === 1 && count($boot['fpo'] ?? []) === 1 && count($boot['fsp'] ?? []) === 1, array_map('count', array_intersect_key($boot, array_flip(['fsu', 'fpo', 'fsp']))));
ok('the manager\'s page boot has no factory key at all', array_values(array_intersect(array_keys($bootM), ['fcl', 'fmd', 'fmt', 'fmv', 'fjb', 'fpy', 'fst', 'fsu', 'fpo', 'fsp', 'fqt', 'fat', 'fwk', 'fwt', 'fwp'])) === [], array_keys($bootM));
ok('«صفحة التصنيع» exists and no role has it by default', isset(\Femini\Auth\Permissions::ALL['mrp']) && !array_filter(\Femini\Auth\Permissions::DEFAULT_ROLES, static fn($r) => in_array('mrp', $r['perms'], true)) && !Database::value("SELECT 1 FROM roles WHERE perms LIKE '%\"mrp\"%'"));
[$s, $j] = $sup->call('PUT', '/api/roles/factory', ['perms' => ['mfg', 'fdsend', 'mrp']]);
ok('only the admin gives it (403 for anyone else)', $s === 403, $j);
[$s, $j] = $admin->call('PUT', '/api/roles/factory', ['perms' => ['mfg', 'fdsend', 'mrp']]);
ok('the admin gives «صفحة التصنيع» to the factory\'s role', $s === 200, $j);
[$s, $snapF] = $factory->call('GET', '/api/sync/pull?since=0');
ok('the factory\'s role now reads the factory', $s === 200 && count(array_filter($snapF['coll']['f_clients'] ?? [], static fn($r) => !$r['gone'])) === 1 && isset($snapF['meta']['f_st']), array_keys($snapF['coll'] ?? []));
[$s, $j] = $fx($factory, ['f_jobs' => ['up' => [['id' => 'j1', 'no' => 1, 'cl' => 'c1', 'md' => 'm1', 'kind' => 'order', 'date' => date('Y-m-d'), 'due' => '', 'price' => 0, 'grid' => ['A|M' => 1], 'st' => 'new', 'cut' => 0, 'sewn' => 0, 'fin' => 0, 'dlv' => [], 'log' => [], 'note' => '', 'cx' => null, 'arch' => false]]]]);
ok('and writes in it', $s === 200, $j);
$bootMgr = \Femini\Sync\Snapshot::build(['id' => 'y', 'name' => 'y', 'role' => 'manager', 'perms' => \Femini\Auth\Permissions::DEFAULT_ROLES['manager']['perms']])['state'];
ok('nor in the roles of the page', !str_contains(json_encode($bootMgr['roles'] ?? []), 'mrp'), $bootMgr['roles']['factory'] ?? null);
[$s, $j] = $admin->call('PUT', '/api/roles/factory', ['perms' => ['mfg', 'fdsend']]);
[$s, $snapF] = $factory->call('GET', '/api/sync/pull?since=0');
ok('taken back, the factory is gone for it again', $s === 200 && !array_filter(array_keys($snapF['coll'] ?? []), static fn($k) => str_starts_with($k, 'f_')), array_keys($snapF['coll'] ?? []));

// ================= collections and the day close: the admin's alone (the sheets, their originals, and the right to upload one)
$stl = ['id' => 'STL-T1', 'date' => $mfgDay, 'source' => 'test', 'by' => 'المدير', 'rows' => [], 'totals' => ['due' => 0]];
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['settles' => ['up' => [$stl]]]]);
ok('a supervisor cannot upload a collection sheet (403)', $s === 403, $j);
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['settles' => ['up' => [$stl]]]]);
ok('the admin uploads it', $s === 200, $j);
[$s, $j] = $admin->call('POST', '/api/files', null, ['file' => new CURLFile($tmp . '/pk.csv', 'text/csv', 'تسوية.csv'), 'kind' => 'doc_file', 'owner_type' => 'doc', 'owner_id' => 'STL-T1']);
$stlFile = $j['file']['id'] ?? 0;
ok('with its original', $s === 201 && $stlFile > 0, $j);
[$s, $jA] = $admin->call('GET', '/api/sync/pull?since=0');
ok('the admin sees the sheet and its file', count($jA['coll']['settles']) >= 1 && in_array($stlFile, array_column($jA['files'], 'id'), true), $jA['coll']['settles']);
foreach (['supervisor' => $sup, 'packer' => $packer, 'factory' => $factory] as $who => $c) {
    [$s, $jS] = $c->call('GET', '/api/sync/pull?since=0');
    ok("$who: no collection sheets and no file of one in the pull", $s === 200 && $jS['coll']['settles'] === [] && !in_array($stlFile, array_column($jS['files'], 'id'), true), $jS['coll']['settles']);
    [$s] = $c->call('GET', "/api/files/$stlFile");
    ok("$who: the original cannot be downloaded (404)", $s === 404);
    [$s, $jL] = $c->call('GET', '/api/files?owner_type=doc&owner_id=STL-T1');
    ok("$who: and is not listed", $s === 200 && $jL['files'] === [], $jL);
}
[$s] = $admin->call('GET', "/api/files/$stlFile");
ok('the admin downloads it', $s === 200);

// ================= the manager («مدير»): everything but the admin's own (collections, the sheets, the admin's role and accounts)
UserRepository::create('boss', 'مدير التشغيل', 'manager', 'Mg3-Coral-Ridge-48');
$mgr = new Client($port);
ok('the manager logs in', $mgr->login('boss', 'Mg3-Coral-Ridge-48') === 200);
$admin->call('PUT', '/api/roles/factory', ['perms' => ['mfg', 'fdsend', 'mrp']]);
[$s, $j] = $mgr->call('GET', '/api/users');
$seen = json_encode($j['roles'] ?? [], JSON_UNESCAPED_UNICODE);
ok('whoever manages users (not the admin) never sees it on a role', $s === 200 && isset($j['roles']['factory']) && !str_contains($seen, 'mrp'), $j['roles']['factory'] ?? null);
$admin->call('PUT', '/api/roles/factory', ['perms' => ['mfg', 'fdsend']]);
[$s, $jR] = $admin->call('GET', '/api/users');
ok('the admin sees both roles: أدمن and مدير', ($jR['roles']['admin']['name'] ?? '') === 'أدمن' && ($jR['roles']['manager']['name'] ?? '') === 'مدير' && !in_array('*', $jR['roles']['manager']['perms'], true) && in_array('money', $jR['roles']['manager']['perms'], true) && in_array('settings', $jR['roles']['manager']['perms'], true), $jR['roles']);
[$s, $jU] = $mgr->call('GET', '/api/users');
ok('the manager manages users, but the admin\'s accounts and role are not there', $s === 200 && !isset($jU['roles']['admin']) && !in_array('admin', array_column($jU['users'], 'username'), true) && in_array('boss', array_column($jU['users'], 'username'), true), $jU);
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revNow(), 'meta' => ['costs' => ['BR2' => 120]]]);
ok('the admin sets a supply price', $s === 200, $j);
[$s, $jP] = $mgr->call('GET', '/api/sync/pull?since=0');
ok('the manager sees money: the supply prices come', isset($jP['meta']['costs']), array_keys($jP['meta'] ?? []));
$roleOf = array_column($jP['users'], 'role', 'name');
ok('in the app the admin is a manager to them, and the admin role is not listed', ($roleOf['المدير'] ?? '') === 'manager' && !isset($jP['roles']['admin']) && isset($jP['roles']['manager']), [$roleOf, array_keys($jP['roles'])]);
ok('no collection sheets for the manager', $jP['coll']['settles'] === []);
[$s, $j] = $mgr->call('POST', '/api/users', ['username' => 'boss2', 'name' => 'x', 'role' => 'admin', 'password' => 'Zz8-Quiet-Harbor-11']);
ok('the manager cannot make an admin (403), and the answer does not say why', $s === 403 && !str_contains((string)($j['message'] ?? ''), 'مدير'), $j);
$adminId = (string)Database::value("SELECT id FROM users WHERE username = 'admin'");
[$s] = $mgr->call('PATCH', "/api/users/$adminId", ['active' => false]);
ok('nor touch the admin\'s account (403)', $s === 403);
[$s] = $mgr->call('PUT', '/api/roles/manager', ['perms' => ['scan']]);
ok('nor change what a role may do (403)', $s === 403);
[$s, $j] = $mgr->call('POST', '/api/users', ['username' => 'sup2', 'name' => 'مشرف تاني', 'role' => 'sup', 'password' => 'Wd5-Maple-Stone-73']);
ok('but makes the other accounts', $s === 201, $j);
$nextId = (int)Database::value('SELECT COALESCE(MAX(id), 0) + 1 FROM moves');
[$s, $j] = $mgr->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [mv($nextId, 'OPN', 'BR2-RED-L', 3, 'EXT_OPEN', 'READY')]]);
ok('and enters an opening balance, like the admin', $s === 200, $j);
[$s] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'meta' => ['costs' => ['BR2' => 1]]]);
ok('a role without money cannot change a supply price (403)', $s === 403, $s);
[$s, $jS] = $sup->call('GET', '/api/sync/pull?since=0');
ok('nor gets them', !isset($jS['meta']['costs']), array_keys($jS['meta'] ?? []));
[$s, $jA] = $admin->call('GET', '/api/sync/pull?since=0');
ok('the admin still gets them', ($jA['meta']['costs']['v']['BR2'] ?? $jA['meta']['costs']['BR2'] ?? null) == 120, $jA['meta']['costs'] ?? null);

// ================= factory deliveries: the factory writes what it sent; the warehouse only answers it, once
$admin->call('POST', '/api/users', ['username' => 'fac1', 'name' => 'المصنع', 'role' => 'factory', 'password' => 'Fac-Lantern-48']);
$fac = new Client($port); $fac->login('fac1', 'Fac-Lantern-48');
$fd = ['id' => 'FD-T-1', 'day' => date('Y-m-d'), 'at' => gmdate('c'), 'by' => 'المصنع', 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 4]], 'note' => '', 'status' => 'sent', 'notes' => []];
[$s] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($fd, ['by' => $sup->userName])]]]]);
ok('the warehouse cannot write a delivery (403)', $s === 403, $s);
[$s, $j] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [$fd]]]]);
ok('the factory writes what it sent', $s === 200, $j);
[$s] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($fd, ['status' => 'full', 'recv' => ['at' => gmdate('c'), 'by' => 'المصنع', 'lines' => $fd['lines'], 'doc' => null]])]]]]);
ok('the factory cannot receive its own delivery (403)', $s === 403, $s);
$nextId = (int)Database::value('SELECT COALESCE(MAX(id), 0) + 1 FROM moves');
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [mv($nextId, 'RCV', 'BR2-BLK-L', 3, 'EXT_FACTORY', 'READY')], 'meta' => ['mid' => $nextId + 1]]);
ok('a receipt that answers no delivery is refused (422)', $s === 422 && ($j['error'] ?? '') === 'no_delivery', $j);
$sup->autoDoc = false;
$rdoc = ['id' => 'auto-RCV-FD1', 'type' => 'RCV', 'status' => 'done', 'no' => 'RCV-FD1', 'date' => date('Y-m-d'), 'by' => $sup->userName, 'hdr' => ['ref' => 'FD-T-1', 'delivery' => 'FD-T-1', 'declared' => 4, 'sent' => 4], 'lines' => [['sku' => 'BR2-BLK-L', 'qty' => 3]], 'log' => [], 'nMoves' => 1];
$m = mv($nextId, 'RCV', 'BR2-BLK-L', 3, 'EXT_FACTORY', 'READY'); $m['doc'] = 'RCV-FD1';
$got = array_merge($fd, ['status' => 'partial', 'recv' => ['at' => gmdate('c'), 'by' => $sup->userName, 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 3]], 'doc' => 'RCV-FD1'], 'notes' => [['at' => gmdate('c'), 'by' => $sup->userName, 'text' => 'ناقص قطعة']]]);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$m], 'meta' => ['mid' => $nextId + 1], 'coll' => ['docs' => ['up' => [$rdoc]], 'fdel' => ['up' => [$got]]]]);
ok('the warehouse receives part of it, and only that part moves', $s === 200, $j);
$tk = Database::one("SELECT * FROM tickets WHERE title LIKE 'فرق في التوريد%' ORDER BY id DESC LIMIT 1");
ok('the difference opened a ticket by itself, followed at the factory, saying what is missing', $tk !== null && $tk['follow'] === 'factory' && (json_decode((string)$tk['payload'], true)['section'] ?? '') === 'delivery' && str_contains((string)$tk['payload'], 'بعت 4، جه 3 (ناقص 1)'), $tk);
ok('and both sides are told, with the difference', (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'delivery' AND body LIKE ?", ['%ناقص 1%']) >= 1);
$sup->autoDoc = true;
[$s] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($got, ['status' => 'full'])]]]]);
ok('a delivery is answered once (409)', $s === 409, $s);
[$s] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($got, ['lines' => [['sku' => 'BR2-BLK-L', 'q' => 3]]])]]]]);
ok('nor can the factory change what it sent once received (409)', $s === 409, $s);
$reply = array_merge($got, ['notes' => array_merge($got['notes'], [['at' => gmdate('c'), 'by' => 'المصنع', 'text' => 'هتوصل بكرة']])]);
[$s, $j] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [$reply]]]]);
ok('the factory answers the note', $s === 200, $j);
[$s] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($reply, ['notes' => array_merge($reply['notes'], [['at' => gmdate('c'), 'by' => $sup->userName, 'text' => 'x']])])]]]]);
ok('but never in someone else\'s name (403)', $s === 403, $s);
// the warehouse's objection to what it received: the factory agrees, only the difference moves, never below zero
$push = static fn(Client $c, array $moves, array $row): array => $c->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => $moves, 'coll' => ['fdel' => ['up' => [$row]]]] + ($moves ? ['meta' => ['mid' => max(array_column($moves, 'id')) + 1]] : []));
$ready = static fn(string $sku): int => (int)Database::value("SELECT COALESCE(SUM(CASE WHEN to_loc = 'READY' THEN q ELSE 0 END), 0) - COALESCE(SUM(CASE WHEN from_loc = 'READY' THEN q ELSE 0 END), 0) FROM moves WHERE sku = ?", [$sku]);
$fx = ['id' => 'FD-T-FX', 'day' => date('Y-m-d'), 'at' => gmdate('c'), 'by' => 'المصنع', 'lines' => [['sku' => 'FIX-A', 'q' => 3]], 'note' => '', 'status' => 'sent', 'notes' => []];
$push($fac, [], $fx);
$sup->autoDoc = $fac->autoDoc = false;
$nextId = (int)Database::value('SELECT COALESCE(MAX(id), 0) + 1 FROM moves');
$fm = static function (int $id, string $sku, int $q, string $from, string $to, string $doc): array { $m = mv($id, 'RCV', $sku, $q, $from, $to); $m['doc'] = $doc; return $m; };
$fdoc = ['id' => 'auto-RCV-FX1', 'type' => 'RCV', 'status' => 'done', 'no' => 'RCV-FX1', 'date' => date('Y-m-d'), 'by' => $sup->userName, 'hdr' => ['ref' => 'FD-T-FX', 'delivery' => 'FD-T-FX', 'declared' => 3, 'sent' => 3], 'lines' => [['sku' => 'FIX-A', 'qty' => 3]], 'log' => [], 'nMoves' => 1];
$fgot = array_merge($fx, ['status' => 'full', 'recv' => ['at' => gmdate('c'), 'by' => $sup->userName, 'lines' => [['sku' => 'FIX-A', 'q' => 3]], 'doc' => 'RCV-FX1']]);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$fm($nextId, 'FIX-A', 3, 'EXT_FACTORY', 'READY', 'RCV-FX1')], 'meta' => ['mid' => $nextId + 1], 'coll' => ['docs' => ['up' => [$fdoc]], 'fdel' => ['up' => [$fgot]]]]);
ok('a delivery confirmed with a wrong model', $s === 200 && $ready('FIX-A') === 3, $j);
$ask = ['at' => gmdate('c'), 'by' => $sup->userName, 'lines' => [['sku' => 'FIX-B', 'q' => 3]], 'note' => 'الموديل غلط', 'state' => 'pending'];
[$s] = $push($fac, [], array_merge($fgot, ['fix' => array_merge($ask, ['by' => 'المصنع'])]));
ok('the factory cannot write the objection (403)', $s === 403, $s);
[$s] = $push($sup, [], array_merge($fgot, ['fix' => array_merge($ask, ['note' => ' '])]));
ok('an objection needs its reason (422)', $s === 422, $s);
[$s, $j] = $push($sup, [], array_merge($fgot, ['fix' => $ask]));
ok('the warehouse objects, nothing moves, and the factory is told', $s === 200 && $ready('FIX-A') === 3 && (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'delivery' AND title LIKE ?", ['اعتراض على التوريد%']) >= 1, $j);
$okRow = static fn(string $who): array => array_merge($fgot, ['status' => 'partial', 'recv' => array_merge($fgot['recv'], ['lines' => $ask['lines']]), 'fixes' => [['at' => $ask['at'], 'by' => $ask['by'], 'note' => $ask['note'], 'was' => $fgot['recv']['lines'], 'lines' => $ask['lines'], 'ok' => ['at' => gmdate('c'), 'by' => $who]]]]);
$both = [$fm($nextId + 1, 'FIX-A', 3, 'READY', 'EXT_FACTORY', 'RCV-FX1 (تعديل)'), $fm($nextId + 2, 'FIX-B', 3, 'EXT_FACTORY', 'READY', 'RCV-FX1 (تعديل)')];
[$s] = $push($sup, $both, $okRow($sup->userName));
ok('the warehouse cannot agree to its own objection (403)', $s === 403, $s);
[$s, $j] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => $both, 'meta' => ['mid' => $nextId + 3]]);
ok('the factory moves no stock without the agreed objection (409)', $s === 409 && ($j['error'] ?? '') === 'orphan_moves', $j);
[$s] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'moves' => [$fm($nextId + 1, 'FIX-B', 3, 'EXT_FACTORY', 'READY', 'RCV-FX2')], 'meta' => ['mid' => $nextId + 2]]);
ok('nor any other receipt (403)', $s === 403, $s);
[$s, $j] = $push($fac, [$both[1]], $okRow('المصنع'));
ok('nor half of it (409)', $s === 409 && ($j['error'] ?? '') === 'bad_receipt', $j);
[$s, $j] = $push($fac, $both, array_merge($okRow('المصنع'), ['recv' => array_merge($fgot['recv'], ['lines' => [['sku' => 'FIX-B', 'q' => 9]]])]));
ok('nor other numbers than the ones asked (422)', $s === 422, $j);
Database::run("INSERT INTO moves (id, t, on_date, type, doc, sku, q, from_loc, to_loc, by_name, note, rev) VALUES (?, 0, ?, 'SHP', 'SHP-FX', 'FIX-A', 1, 'READY', 'EXT_SHOP', 'x', '', 0)", [$nextId + 900, date('Y-m-d')]);
[$s, $j] = $push($fac, $both, $okRow('المصنع'));
ok('one piece left meanwhile: it would be -1, so it is refused and nothing changes (422)', $s === 422 && ($j['error'] ?? '') === 'negative_stock' && $ready('FIX-A') === 2 && $ready('FIX-B') === 0, $j);
Database::run('DELETE FROM moves WHERE id = ?', [$nextId + 900]);
[$s, $j] = $push($fac, $both, $okRow('المصنع'));
ok('the factory agrees: the wrong model goes to exactly zero and the right one enters', $s === 200 && $ready('FIX-A') === 0 && $ready('FIX-B') === 3, $j);
[$s] = $push($sup, [], array_merge($fx, ['fixes' => $okRow('المصنع')['fixes']]));
ok('a corrected receipt is not undone (409)', $s === 409, $s);
$ask2 = array_merge($ask, ['lines' => [['sku' => 'FIX-B', 'q' => 2]], 'note' => 'طلعوا 2']); $now2 = Database::value("SELECT payload FROM coll_rows WHERE coll = 'fdel' AND k = 'FD-T-FX'"); $now2 = json_decode((string)$now2, true);
[$s, $j] = $push($sup, [], array_merge($now2, ['fix' => $ask2]));
ok('still wrong: another objection', $s === 200, $j);
[$s] = $push($fac, [], array_merge($now2, ['fix' => array_merge($ask2, ['state' => 'rejected'])]));
ok('refusing needs a reason (422)', $s === 422, $s);
[$s, $j] = $push($fac, [], array_merge($now2, ['fix' => array_merge($ask2, ['state' => 'rejected', 'reply' => ['at' => gmdate('c'), 'by' => 'المصنع', 'text' => 'عدّينا 3']])]));
ok('the factory refuses it with the reason, and no stock moves', $s === 200 && $ready('FIX-B') === 3, $j);
[$s, $j] = $push($sup, [], $now2);
ok('and the warehouse closes it', $s === 200, $j);
$sup->autoDoc = $fac->autoDoc = true;
// a draft (مسودة): the factory saves what it wrote so far; no number, nothing to receive, the warehouse is not told until it is sent
$dr = ['id' => 'FD-T-DR', 'day' => date('Y-m-d'), 'at' => gmdate('c'), 'by' => 'المصنع', 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 2]], 'note' => '', 'status' => 'draft', 'notes' => []];
$told = (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'delivery'");
[$s] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($dr, ['by' => $sup->userName])]]]]);
ok('the warehouse cannot write a draft (403)', $s === 403, $s);
[$s] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($dr, ['no' => 50])]]]]);
ok('a draft has no number (422)', $s === 422, $s);
[$s, $j] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [$dr]]]]);
ok('the factory saves a draft, and nobody is told', $s === 200 && (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'delivery'") === $told, $j);
[$s] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($dr, ['status' => 'full', 'recv' => ['at' => gmdate('c'), 'by' => $sup->userName, 'lines' => $dr['lines'], 'doc' => null]])]]]]);
ok('a draft cannot be received (403/409)', in_array($s, [403, 409], true), $s);
$dr2 = array_merge($dr, ['lines' => [['sku' => 'BR2-BLK-L', 'q' => 5]]]);
[$s, $j] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [$dr2]]]]);
ok('the draft is carried on', $s === 200, $j);
$sentDr = array_merge($dr2, ['status' => 'sent', 'no' => 77]);
[$s, $j] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [$sentDr]]]]);
ok('then sent: it takes a number and the warehouse is told', $s === 200 && (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'delivery'") > $told, $j);
[$s] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [array_merge($sentDr, ['status' => 'draft', 'no' => null])]]]]);
ok('a sent delivery never goes back to a draft (409)', $s === 409, $s);
$dr3 = array_merge($dr, ['id' => 'FD-T-DR3']);
$fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [$dr3]]]]);
[$s, $j] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'coll' => ['fdel' => ['up' => [], 'gone' => ['FD-T-DR3']]]]);
ok('a draft can be deleted', $s === 200 && (int)Database::value("SELECT gone FROM coll_rows WHERE coll = 'fdel' AND k = 'FD-T-DR3'") === 1, $j);

// ================= «بداية جديدة»: everything archived (nothing deleted), the stock stays as the opening balance
$balNow = static fn() => Database::all("SELECT sku, loc, SUM(q) q FROM (SELECT sku, to_loc loc, q FROM moves UNION ALL SELECT sku, from_loc, -q FROM moves) x WHERE loc IN ('READY','DIRTY','FACTORY','SCRAP','LOST') GROUP BY sku, loc HAVING SUM(q) <> 0 ORDER BY sku, loc");
$before = $balNow();
$pkBefore = Database::all('SELECT id FROM pickups WHERE gone = 0');
$ordBefore = (int)Database::value('SELECT COUNT(*) FROM orders WHERE gone = 0');
$rtBefore = Database::all("SELECT ref FROM orders WHERE gone = 0 AND JSON_EXTRACT(payload, '$.rt') IS NOT NULL");
// a pickup archived before, whose order then came back through a return document only
$revA = $revNow();
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revA, 'coll' => [
    'archPk' => ['up' => [['p' => ['id' => 'PZ', 'label' => 'قديم', 'date' => date('Y-m-d')], 'orders' => [['ref' => 'Z1', 'wb' => 'WZ1', 'st' => 'done', 'lines' => ['BR2-BLK-L'], 'pk' => 'PZ', 'bad' => []]], 'by' => 'x', 'at' => 1]]],
    'docs' => ['up' => [['id' => 'rz', 'type' => 'RTN', 'status' => 'done', 'no' => 'RTN-Z1', 'date' => date('Y-m-d'), 'by' => 'المدير', 'hdr' => ['refs' => ['Z1']], 'lines' => [], 'log' => [], 'nMoves' => 0]]]]]);
ok('(setup) an archived pickup whose order came back', $s === 200, $j);
$rtBefore[] = ['ref' => 'Z1'];
[$s] = $sup->call('POST', '/api/admin/fresh-start', ['confirm' => 'أرشفة']);
ok('only the admin starts afresh (403)', $s === 403, $s);
[$s, $j] = $admin->call('GET', '/api/admin/fresh-start');
ok('the admin sees what would be archived first', $s === 200 && ($j['preview']['moves'] ?? 0) > 0 && ($j['preview']['orders'] ?? -1) === $ordBefore, $j);
[$s] = $admin->call('POST', '/api/admin/fresh-start', ['confirm' => 'نعم']);
ok('it needs the word «أرشفة» (422)', $s === 422, $s);
[$s, $j] = $admin->call('POST', '/api/admin/fresh-start', ['confirm' => 'أرشفة']);
ok('the admin starts afresh', $s === 200 && str_starts_with((string)($j['safety'] ?? ''), 'archive-'), $j);
ok('the stock is exactly what it was, as an opening balance', $balNow() == $before && (int)Database::value("SELECT COUNT(*) FROM moves WHERE type <> 'OPN'") === 0, [$before, $balNow()]);
ok('no documents, pickups or orders are left in view', (int)Database::value('SELECT COUNT(*) FROM docs') + (int)Database::value('SELECT COUNT(*) FROM pickups') + (int)Database::value('SELECT COUNT(*) FROM orders') === 0);
$arch = array_map(static fn($r) => json_decode($r['payload'], true), Database::all("SELECT payload FROM coll_rows WHERE coll = 'archPk' AND gone = 0"));
$archIds = array_map(static fn($a) => (string)$a['p']['id'], $arch);
$archOrders = array_merge(...array_map(static fn($a) => $a['orders'] ?? [], $arch));
ok('every pickup is in the archive, marked hidden, with all its orders', !array_diff(array_column($pkBefore, 'id'), $archIds) && count(array_filter($arch, static fn($a) => empty($a['fresh']))) === 0 && count($archOrders) >= $ordBefore, [$archIds, count($archOrders)]);
$rtAfter = array_column(array_filter($archOrders, static fn($o) => !empty($o['rt'])), 'ref');
ok('an order that already came back keeps that mark', !array_diff(array_column($rtBefore, 'ref'), $rtAfter), [$rtBefore, $rtAfter]);
[$s, $j] = $admin->call('GET', '/api/admin/restore/points');
ok('the whole old data is kept on the server, and can be put back', in_array(true, array_map(static fn($p) => str_starts_with($p['name'], 'archive-'), $j['points'] ?? []), true), $j);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'meta' => ['mid' => 999999]]);
ok('a page opened before it reloads before it can save', $s === 409 && ($j['error'] ?? '') === 'restored', $j);
// a scan finds an order of a hidden pickup, as a return does: whoever ships by scan (no «pickup») only marks it shipped
$ep = json_decode((string)Database::value("SELECT v FROM meta WHERE k='epoch'"), true)['id'] ?? null;
$pq = static fn(array $o, string $id = 'PQ') => ['p' => ['id' => $id, 'label' => 'قديم', 'date' => date('Y-m-d')], 'orders' => [array_merge(['ref' => 'Q1', 'wb' => 'WQ1', 'st' => 'open', 'lines' => ['BR2-BLK-L'], 'pk' => $id, 'sc' => null, 'bad' => []], $o)], 'by' => 'x', 'at' => 1, 'fresh' => 'fresh-' . date('Y-m-d')];
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['archPk' => ['up' => [$pq([])]]]]);
ok('(setup) a hidden pickup with an open order', $s === 200, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['archPk' => ['up' => [$pq(['lines' => ['BR2-BLK-M']])]]]]);
ok('whoever ships by scan cannot edit a hidden pickup (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['archPk' => ['up' => [$pq([], 'PQ2')]]]]);
ok('nor add one (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['archPk' => ['up' => [$pq(['st' => 'cx'])]]]]);
ok('nor cancel its order (403)', $s === 403, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['archPk' => ['up' => [$pq(['st' => 'done', 'sc' => ['by' => 'موظف شحن', 'at' => 1, 'date' => date('Y-m-d'), 'doc' => 'SCN-Q1']])]]]]);
ok('but ships its order', $s === 200 && json_decode((string)Database::value("SELECT payload FROM coll_rows WHERE coll = 'archPk' AND k = 'PQ'"), true)['orders'][0]['st'] === 'done', $j);

// ================= Amazon / noon orders kept for good, with their history
$amz = static fn(string $st) => ['amazon' => [
    ['amazon-order-id', 'order-item-id', 'purchase-date', 'last-updated-date', 'order-status', 'sku', 'quantity', 'product-name', 'buyer-name', 'ship-address-1', 'ship-city'],
    ['403-111', 'I1', '2026-12-10T08:00:00+00:00', '2026-12-10T09:00:00+00:00', $st, 'FC-BR2-L', '2', 'برا', 'سارة', 'شارع 9', 'القاهرة'],
], 'noon' => [['item_nr', 'partner_sku', 'status', 'order_timestamp', 'shipment_timestamp', 'customer_name'], ['NEG9-1', 'FC-BR1-M', 'processing', '12/11/2026 10:00', '', 'منى']]];
$r1 = \Femini\Market\MarketOrders::record($amz('Pending'), '2026-12-12 10:00:00');
ok('the first read keeps every order', $r1['new'] === 2, $r1);
$r2 = \Femini\Market\MarketOrders::record($amz('Pending'), '2026-12-12 10:10:00');
ok('the same sheet again changes nothing', $r2['new'] === 0 && $r2['changed'] === 0, $r2);
$s3 = $amz('Shipped'); $s3['amazon'][1][3] = '2026-12-12T11:00:00+00:00';
\Femini\Market\MarketOrders::record($s3, '2026-12-12 11:00:00');
$o = \Femini\Market\MarketOrders::one('AMAZON', '403-111');
$kinds = array_map(static fn($e) => $e['k'] . ':' . ($e['to'] ?? $e['status'] ?? ''), $o['events']);
ok('a change of state is kept with its time', $o['day'] === '2026-12-10' && in_array('status:Shipped', $kinds, true) && ($o['events'][1]['at'] ?? '') === '2026-12-12 11:00:00', $o['events']);
$cols = array_keys($o['lines']['I1']['raw']);
ok('no customer data is kept; the product name is', !array_intersect($cols, ['buyer-name', 'ship-address-1', 'ship-city']) && in_array('product-name', $cols, true), $cols);
\Femini\Market\MarketOrders::record(['amazon' => [$amz('x')['amazon'][0]], 'noon' => []], '2026-12-20 10:00:00');
[$s, $j] = $packer->call('GET', '/api/market/orders?q=403');
ok('an order the sheet no longer shows is still there, for anyone signed in', $s === 200 && ($j['orders'][0]['order'] ?? '') === '403-111' && ($j['orders'][0]['lines'][0]['status'] ?? '') === 'Shipped', $j);
[$s, $j] = $packer->call('GET', '/api/market/orders/NOON/NEG9');
ok('one order with its whole history', $s === 200 && ($j['order']['day'] ?? '') === '2026-12-11' && !isset($j['order']['lines']['NEG9-1']['raw']['customer_name']), $j);
[$s, $jP] = $packer->call('GET', '/api/market/orders/AMAZON/403-111');
[$s, $jA] = $admin->call('GET', '/api/market/orders/AMAZON/403-111');
ok('the price is for whoever sees money only', !isset($jP['order']['total']) && !isset($jP['order']['lines']['I1']['raw']['item-price']) && array_key_exists('total', $jA['order'] ?? []), [$jP['order']['lines']['I1']['raw'] ?? null, $jA['order']['total'] ?? 'missing']);

// ================= deliveries: a number each, the sender never confirms it, and both sides are told
UserRepository::create('boss3', 'مدير التوريد', 'manager', 'Mg7-Delta-Ridge-55');
$m3 = new Client($port); $m3->login('boss3', 'Mg7-Delta-Ridge-55');
$fd9 = ['id' => 'FD-T-9', 'no' => 9, 'day' => date('Y-m-d'), 'at' => gmdate('c'), 'by' => 'مدير التوريد', 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 2]], 'note' => '', 'status' => 'sent', 'notes' => []];
[$s, $j] = $m3->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => json_decode((string)Database::value("SELECT v FROM meta WHERE k='epoch'"), true)['id'] ?? null, 'coll' => ['fdel' => ['up' => [$fd9]]]]);
ok('the manager sends a delivery (#009)', $s === 200, $j);
$ep = json_decode((string)Database::value("SELECT v FROM meta WHERE k='epoch'"), true)['id'] ?? null;
[$s] = $fac->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['fdel' => ['up' => [array_merge($fd9, ['id' => 'FD-T-10', 'by' => 'المصنع'])]]]]);
ok('a number already taken is refused (409)', $s === 409, $s);
ok('whoever receives deliveries is told of the new one', (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'delivery' AND title LIKE ?", ['%#009%']) >= 1);
$self = array_merge($fd9, ['status' => 'full', 'recv' => ['at' => gmdate('c'), 'by' => 'مدير التوريد', 'lines' => $fd9['lines'], 'doc' => null]]);
[$s, $j] = $m3->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['fdel' => ['up' => [$self]]]]);
ok('the one who sent it cannot confirm it (403)', $s === 403 && str_contains((string)($j['message'] ?? ''), 'حد تاني'), $j);

// ================= «الرصيد لا يسمح»: no stock place goes below zero, whoever pushes and whatever their page believed
$ep = json_decode((string)Database::value("SELECT v FROM meta WHERE k='epoch'"), true)['id'] ?? null;
$readyOf = static fn(string $sku) => (int)Database::value("SELECT COALESCE(SUM(CASE WHEN to_loc='READY' THEN q ELSE 0 END),0) - COALESCE(SUM(CASE WHEN from_loc='READY' THEN q ELSE 0 END),0) FROM moves WHERE sku = ?", [$sku]);
$nm = (int)Database::value('SELECT COALESCE(MAX(id), 0) FROM moves') + 1;
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => [mv($nm, 'OPN', 'NEG-BLK-L', 2, 'EXT_OPEN', 'READY')], 'meta' => ['mid' => $nm + 1]]);
ok('two pieces on the shelf to start', $s === 200 && $readyOf('NEG-BLK-L') === 2, $j);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => [mv($nm + 1, 'SCN', 'NEG-BLK-L', 3)], 'meta' => ['mid' => $nm + 2]]);
ok('taking out more than the shelf holds is refused (422 negative_stock)', $s === 422 && ($j['error'] ?? '') === 'negative_stock' && str_contains((string)($j['message'] ?? ''), 'الرصيد لا يسمح'), $j);
ok('and nothing of it was saved', (int)Database::value('SELECT COUNT(*) FROM moves WHERE id = ?', [$nm + 1]) === 0 && $readyOf('NEG-BLK-L') === 2);
[$s, $j] = $packer->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => [mv($nm + 1, 'SCN', 'NEG-BLK-L', 1), mv($nm + 2, 'SCN', 'NEG-BLK-L', 1)], 'meta' => ['mid' => $nm + 3]]);
ok('exactly what is there can leave (two lines of the same variant add up)', $s === 200 && $readyOf('NEG-BLK-L') === 0, $j);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => [mv($nm + 3, 'SHP', 'NEG-BLK-L', 1, 'READY', 'EXT_SHOP')], 'meta' => ['mid' => $nm + 4]]);
ok('the shop supply cannot go below zero either', $s === 422 && ($j['error'] ?? '') === 'negative_stock', $j);
// a variant already negative from before the rule: what adds to it is fine, what takes from it is not
Database::run("INSERT INTO moves (id, t, on_date, type, doc, sku, q, from_loc, to_loc, by_name, note, rev) VALUES (?, 0, ?, 'SCN', 'OLD-1', 'NEG-RED-L', 3, 'READY', 'EXT_CH', 'old', '', 1)", [$nm + 50, date('Y-m-d')]);
[$s, $j] = $sup->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => [mv($nm + 4, 'CNT', 'NEG-RED-L', 3, 'EXT_ADJ', 'READY')], 'meta' => ['mid' => $nm + 5]]);
ok('a count still fixes a variant that was negative before the rule', $s === 200 && $readyOf('NEG-RED-L') === 0, $j);

// 009: every role that ships with the scan gets «swap» once; the manager gets «negdetail»; nothing else changes
Database::run("UPDATE roles SET perms = ? WHERE id = 'pack'", [json_encode(['scan', 'returns'])]);
Database::run("UPDATE roles SET perms = ? WHERE id = 'manager'", [json_encode(['money', 'scan', 'count'])]);
Database::run("UPDATE roles SET perms = ? WHERE id = 'factory'", [json_encode(['mfg'])]);
$sql009 = (string)file_get_contents(dirname(__DIR__) . '/sql/009_no_negative_stock.sql');
foreach (array_filter(array_map('trim', explode(';', (string)preg_replace('/^\s*--.*$/m', '', $sql009)))) as $q) {
    Database::run($q);
    Database::run($q);   // and running it twice changes nothing more
}
$permsOf = static fn(string $id) => json_decode((string)Database::value('SELECT perms FROM roles WHERE id = ?', [$id]), true);
ok('009 gives «swap» to the scan roles, once', $permsOf('pack') === ['scan', 'returns', 'swap'] && $permsOf('manager') === ['money', 'scan', 'count', 'swap', 'negdetail'], [$permsOf('pack'), $permsOf('manager')]);
ok('009 leaves a role without the scan alone', $permsOf('factory') === ['mfg'], $permsOf('factory'));

// ================= the size swap: one side asks, the other approves (the warehouse the manager's request, the manager the warehouse's)
[$s, $j] = $admin->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => [mv($nm + 5, 'OPN', 'NEG-BLK-M', 4, 'EXT_OPEN', 'READY')], 'meta' => ['mid' => $nm + 6]]);
foreach ([$admin, $packer, $mgr] as $c) {
    $c->autoDoc = false;
}
$swId = $nm + 6;
$swReq = static fn(string $id, string $by, string $side, int $q = 1): array => ['id' => $id, 'no' => null, 'type' => 'SWP', 'status' => 'draft', 'date' => date('Y-m-d'), 'by' => $by,
    'hdr' => ['review' => ['state' => 'pending', 'by' => $by, 'side' => $side, 'at' => gmdate('c'), 'notes' => []]], 'lines' => [['sku' => 'NEG-BLK-M', 'to' => 'NEG-BLK-L', 'q' => $q]], 'log' => []];
// the approval: a new confirmed document naming the request, with its two moves (out of one size, into the other)
$swApprove = function (Client $c, string $no, string $from, int $q = 1, ?array $asDoc = null) use (&$swId, $revNow, $ep): array {
    $a = mv($swId, 'SWP', 'NEG-BLK-M', $q, 'READY', 'EXT_ADJ'); $b = mv($swId + 1, 'SWP', 'NEG-BLK-L', $q, 'EXT_ADJ', 'READY');
    $a['doc'] = $no; $b['doc'] = $no;
    $doc = $asDoc ?? ['id' => "d$no", 'no' => $no, 'type' => 'SWP', 'status' => 'done', 'date' => date('Y-m-d'), 'by' => $c->userName, 'hdr' => ['fromDraft' => $from], 'lines' => [], 'log' => [], 'nMoves' => 2];
    $r = $c->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => [$a, $b], 'coll' => ['docs' => ['up' => [$doc]]], 'meta' => ['mid' => $swId + 2]]);
    if ($r[0] === 200) {
        $swId += 2;
    }
    return $r;
};
$swSend = static fn(Client $c, array $row): array => $c->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'coll' => ['docs' => ['up' => [$row]]]]);
[$s, $j] = $swApprove($admin, 'SWP-T1', '');
ok('a size swap is never recorded straight away, not even by the admin', $s === 422 && ($j['error'] ?? '') === 'swap_unapproved' && $readyOf('NEG-BLK-M') === 4, $j);
[$s, $j] = $swSend($mgr, $swReq('rqM', $mgr->userName, 'mgr'));
ok('the manager sends a size-swap request', $s === 200, $j);
[$s, $j] = $swApprove($mgr, 'SWP-T2', 'rqM');
ok('the manager cannot approve the manager\'s own request', $s === 403, $j);
[$s, $j] = $swApprove($admin, 'SWP-T2', 'rqM');
ok('nor can the admin (the same side)', $s === 403, $j);
[$s, $j] = $swApprove($packer, 'SWP-T2', 'rqM', 2);
ok('the warehouse cannot approve something other than what was asked', $s === 409 && ($j['error'] ?? '') === 'orphan_moves' && $readyOf('NEG-BLK-M') === 4, $j);
[$s, $j] = $swApprove($packer, 'SWP-T2', 'rqM');
ok('the warehouse (pack, «swap») approves the manager\'s request: the stock moves', $s === 200 && $readyOf('NEG-BLK-M') === 3, $j);
[$s, $j] = $swApprove($packer, 'SWP-T3', 'rqM');
ok('a request is approved once only', $s === 409 && ($j['error'] ?? '') === 'swap_done' && $readyOf('NEG-BLK-M') === 3, $j);
[$s, $j] = $swSend($packer, $swReq('rqX', $packer->userName, 'mgr'));
ok('the warehouse cannot send a request as the manager\'s side', $s === 403, $j);
[$s, $j] = $swSend($packer, $swReq('rqW', $packer->userName, 'wh'));
ok('the warehouse sends its own request', $s === 200, $j);
[$s, $j] = $swApprove($packer, 'SWP-T4', 'rqW');
ok('the warehouse cannot approve its own request', $s === 403 && $readyOf('NEG-BLK-M') === 3, $j);
[$s, $j] = $swApprove($mgr, 'SWP-T4', 'rqW');
ok('the manager approves the warehouse\'s request', $s === 200 && $readyOf('NEG-BLK-M') === 2, $j);
[$s, $j] = $swSend($mgr, $swReq('rqSelf', $mgr->userName, 'mgr'));
$self = array_merge($swReq('rqSelf', $mgr->userName, 'mgr'), ['no' => 'SWP-T5', 'status' => 'done', 'hdr' => ['fromDraft' => 'rqSelf'], 'nMoves' => 2]);
[$s, $j] = $swApprove($packer, 'SWP-T5', 'rqSelf', 1, $self);
ok('a request cannot turn itself into a confirmed swap', $s === 422 && ($j['error'] ?? '') === 'swap_unapproved' && $readyOf('NEG-BLK-M') === 2, $j);
[$s, $j] = $swSend($mgr, $swReq('rqBig', $mgr->userName, 'mgr', 9));
[$s, $j] = $swApprove($packer, 'SWP-T6', 'rqBig', 9);
ok('but not more than the size holds when it is approved', $s === 422 && ($j['error'] ?? '') === 'negative_stock', $j);
foreach ([$admin, $packer, $mgr] as $c) {
    $c->autoDoc = true;
}
// ================= a shop supply that arrived different is answered like a factory delivery: the moves must add up to what arrived
foreach ([$admin, $sup] as $c) {
    $c->autoDoc = false;
}
$shpMid = (int)Database::value('SELECT COALESCE(MAX(id), 0) FROM moves') + 1;
$shpMove = static function (string $doc, string $sku, int $q, bool $out) use (&$shpMid): array {
    return array_merge(mv(++$shpMid, 'SHP', $sku, $q, $out ? 'READY' : 'EXT_SHOP', $out ? 'EXT_SHOP' : 'READY'), ['doc' => $doc]);
};
$shpPush = static function ($who, array $doc, array $moves) use (&$shpMid, $revNow, $ep): array {
    return $who->call('POST', '/api/sync/push', ['since' => $revNow(), 'epoch' => $ep, 'moves' => $moves, 'coll' => ['docs' => ['up' => [$doc]]], 'meta' => ['mid' => $shpMid + 1]]);
};
$shpSent = static fn(string $id, string $no, string $sku, int $q): array => ['id' => $id, 'type' => 'SHP', 'status' => 'done', 'no' => $no, 'date' => date('Y-m-d'), 'by' => 'مشرف', 'hdr' => ['shop' => 'محل', 'delivered' => false], 'lines' => [['sku' => $sku, 'q' => $q]], 'log' => [], 'nMoves' => 1];
$shpAnswer = static function (array $doc, string $kind, array $lines, string $note = '', string $by = 'المدير'): array {
    $doc['hdr']['recv'] = ['kind' => $kind, 'at' => gmdate('c'), 'by' => $by, 'lines' => $lines, 'note' => $note];
    if ($kind === 'none') {
        $doc['status'] = 'reversed';
    } else {
        $doc['hdr']['delivered'] = ['by' => $by, 'at' => time()];
    }
    return $doc;
};
$shpA = $shpSent('dShA', 'SHP-0090', 'NEG-BLK-M', 2);
$shpB = $shpSent('dShB', 'SHP-0091', 'NEG-BLK-L', 1);
[$s, $j] = $shpPush($sup, $shpA, [$shpMove('SHP-0090', 'NEG-BLK-M', 2, true)]);
ok('a shop supply with its move is recorded', $s === 200, $j);
[$s, $j] = $shpPush($sup, $shpB, [$shpMove('SHP-0091', 'NEG-BLK-L', 1, true)]);
ok('and another', $s === 200 && $readyOf('NEG-BLK-M') === 0 && $readyOf('NEG-BLK-L') === 1, $j);
$got = [['sku' => 'NEG-BLK-M', 'q' => 1], ['sku' => 'NEG-BLK-L', 'q' => 1]];
$fix = static fn(): array => [$shpMove('SHP-0090 (استلام)', 'NEG-BLK-M', 1, false), $shpMove('SHP-0090 (استلام)', 'NEG-BLK-L', 1, true)];
[$s, $j] = $shpPush($sup, $shpAnswer($shpA, 'partial', $got, '', 'مشرف'), $fix());
ok('whoever recorded a supply cannot answer it', $s === 409 && $j['error'] === 'same_person', $j);
[$s, $j] = $shpPush($admin, $shpAnswer($shpA, 'partial', $got), []);
ok('an answer without its moves is refused', $s === 409 && $j['error'] === 'bad_receipt', $j);
[$s, $j] = $shpPush($admin, $shpA, $fix());
ok('and moves without an answer are refused', $s >= 400, $j);
[$s, $j] = $shpPush($admin, $shpAnswer($shpA, 'partial', $got), $fix());
ok('what actually arrived is saved with the difference moved', $s === 200 && $readyOf('NEG-BLK-M') === 1 && $readyOf('NEG-BLK-L') === 0, $j);
ok('and the difference opens a ticket for whoever sent it', (int)Database::value("SELECT COUNT(*) FROM tickets WHERE title LIKE '%SHP-0090%' AND payload LIKE '%\"section\":\"shop\"%'") === 1);
[$s, $j] = $shpPush($admin, $shpAnswer($shpA, 'full', [['sku' => 'NEG-BLK-M', 'q' => 2]]), []);
ok('a supply is answered once', $s === 409 && $j['error'] === 'immutable', $j);
[$s, $j] = $shpPush($admin, $shpAnswer($shpB, 'none', []), [$shpMove('SHP-0091 (عكس)', 'NEG-BLK-L', 1, false)]);
ok('none arrived needs a reason', $s === 422, $j);
[$s, $j] = $shpPush($admin, $shpAnswer($shpB, 'none', [], 'العربية رجعت'), [$shpMove('SHP-0091 (عكس)', 'NEG-BLK-L', 1, false)]);
ok('none arrived: the whole supply goes back', $s === 200 && $readyOf('NEG-BLK-L') === 1, $j);
$noted = $shpAnswer($shpB, 'none', [], 'العربية رجعت');
$noted['hdr']['recv'] = json_decode((string)Database::value("SELECT payload FROM docs WHERE id = 'dShB'"), true)['hdr']['recv'];
$noted['hdr']['notes'] = [['at' => gmdate('c'), 'by' => 'مشرف', 'text' => 'هبعته بكرة']];
[$s, $j] = $shpPush($sup, $noted, []);
ok('whoever sent it can add a note under it', $s === 200, $j);
$noted['hdr']['notes'] = [];
[$s, $j] = $shpPush($sup, $noted, []);
ok('but a note is never taken away', $s === 409, $j);
foreach ([$admin, $sup] as $c) {
    $c->autoDoc = true;
}
// ================= a backup bigger than the server's upload limit goes up in parts (a real one holds ~15 MB of photos)
$bk = ['app' => 'femini-stock', 'v' => 3, 'at' => 1797282263964, 'source' => 'test', 'rev' => 1,
    'state' => Femini\Sync\Snapshot::build(['id' => $adminId, 'name' => 'المدير', 'perms' => ['*']])['state'], 'photos' => (object)[], 'files' => [],
    'pad' => str_repeat('x', 3 * 1048576)];   // over PHP's default 2 MB upload limit
// the picture of a return is named by its number: a restore keeps the number
[$s, $j] = $rpUp($admin);
$rpId = (int)($j['file']['id'] ?? 0);
Database::run('UPDATE files SET uploaded_at = UTC_TIMESTAMP() + INTERVAL 1 DAY WHERE id = ?', [$rpId]);
$bk['at'] = time() * 1000;
$bk['photos'] = ['rp' => 'data:image/png;base64,' . base64_encode((string)file_get_contents($rpFile))];
$bk['files'] = [['kind' => 'ret_photo', 'ownerType' => 'mkret', 'ownerId' => 'T9', 'name' => 'order.png', 'data' => 'rp']];
// deliveries in every state come back as they were (a received one is not a «new» delivery)
$bk['state']['fdel'][] = ['id' => 'FD-RST-1', 'no' => 901, 'day' => date('Y-m-d'), 'at' => gmdate('c'), 'by' => 'المصنع', 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 2]], 'note' => '', 'status' => 'full', 'notes' => [],
    'recv' => ['at' => gmdate('c'), 'by' => 'مشرف', 'doc' => 'RCV-X', 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 2]]]];
$bk['state']['fdel'][] = ['id' => 'FD-RST-2', 'day' => date('Y-m-d'), 'at' => gmdate('c'), 'by' => 'المصنع', 'lines' => [['sku' => 'BR2-BLK-L', 'q' => 1]], 'note' => '', 'status' => 'draft', 'notes' => []];
$movesBefore = (int)Database::value('SELECT COUNT(*) FROM moves');
$raw = json_encode($bk, JSON_UNESCAPED_UNICODE); unset($bk);
$partsDir = sys_get_temp_dir() . '/femini-parts-' . bin2hex(random_bytes(4)); @mkdir($partsDir);
$tok = bin2hex(random_bytes(16)); $chunks = str_split($raw, 1048576); $nParts = count($chunks);
$sent = true;
foreach ($chunks as $i => $c) {
    file_put_contents("$partsDir/$i", $c);
    [$s, $j] = $admin->call('POST', '/api/admin/restore/part', null, ['token' => $tok, 'i' => (string)$i, 'n' => (string)$nParts, 'part' => new CURLFile("$partsDir/$i", 'application/octet-stream', 'part')]);
    $sent = $sent && $s === 200;
}
ok("a backup of " . round(strlen($raw) / 1048576, 1) . " MB goes up in $nParts parts", $sent && $nParts >= 3, $j ?? null);
[$s] = $sup->call('POST', '/api/admin/restore/part', null, ['token' => $tok, 'i' => '0', 'n' => (string)$nParts, 'part' => new CURLFile("$partsDir/0", 'application/octet-stream', 'part')]);
ok('only the admin sends backup parts (403)', $s === 403, $s);
[$s, $j] = $admin->call('POST', '/api/admin/restore/part', null, ['token' => '../../x', 'i' => '0', 'n' => '1', 'part' => new CURLFile("$partsDir/0", 'application/octet-stream', 'part')]);
ok('a bad upload name is refused (422)', $s === 422, $j);
[$s, $j] = $admin->call('POST', '/api/admin/restore', null, ['upload' => $tok, 'n' => (string)($nParts + 1), 'mode' => 'check']);
ok('a missing part is said out loud (422)', $s === 422 && ($j['error'] ?? '') === 'missing_part', $j);
[$s, $j] = $admin->call('POST', '/api/admin/restore', null, ['upload' => $tok, 'n' => (string)$nParts, 'name' => 'big.json', 'mode' => 'check']);
ok('the parts are checked as one backup', $s === 200 && ($j['summary']['moves'] ?? -1) === $movesBefore, $j['summary'] ?? $j);
[$s, $j] = $admin->call('POST', '/api/admin/restore', null, ['upload' => $tok, 'n' => (string)$nParts, 'name' => 'big.json', 'mode' => 'run', 'confirm' => 'استرجاع']);
ok('and restored from the same upload', $s === 200 && str_starts_with((string)($j['safety'] ?? ''), 'before-') && (int)Database::value('SELECT COUNT(*) FROM moves') === $movesBefore, $j);
ok('the picture of a return keeps the number the return names it by', $rpId > 0 && (int)Database::value("SELECT id FROM files WHERE kind = 'ret_photo' AND owner_id = 'T9'") === $rpId, $rpId);
$fdStatus = static fn(string $k) => json_decode((string)Database::value("SELECT payload FROM coll_rows WHERE coll = 'fdel' AND k = ? AND gone = 0", [$k]), true)['status'] ?? null;
ok('a received delivery and a draft come back as they were', $fdStatus('FD-RST-1') === 'full' && $fdStatus('FD-RST-2') === 'draft', [$fdStatus('FD-RST-1'), $fdStatus('FD-RST-2')]);
$facN = static fn(string $c) => (int)Database::value('SELECT COUNT(*) FROM coll_rows WHERE coll = ? AND gone = 0', [$c]);
$facSt = json_decode((string)Database::value("SELECT v FROM meta WHERE k = 'f_st'"), true);
ok('the factory comes back with the backup (clients, ledger, payments, settings)', $facN('f_clients') === 1 && $facN('f_mmoves') === 1 && $facN('f_pay') === 1 && ($facSt['workers'] ?? null) === 12, [$facN('f_clients'), $facN('f_mmoves'), $facN('f_pay'), $facSt]);
ok('and with its workers (workers, work tickets, worker pay)', $facN('f_wk') === 1 && $facN('f_wt') === 1 && $facN('f_wpay') === 1, [$facN('f_wk'), $facN('f_wt'), $facN('f_wpay')]);
ok('and with its sales (quotations, follow-ups)', $facN('f_qt') === 1 && $facN('f_act') === 1, [$facN('f_qt'), $facN('f_act')]);
ok('and with its purchasing (suppliers, purchase orders, supplier payments)', $facN('f_sup') === 1 && $facN('f_po') === 1 && $facN('f_spay') === 1, [$facN('f_sup'), $facN('f_po'), $facN('f_spay')]);
[$s, $j] = $admin->call('POST', '/api/admin/restore', null, ['upload' => $tok, 'n' => (string)$nParts, 'mode' => 'check']);
ok('the parts are removed after the restore', $s === 422 && ($j['error'] ?? '') === 'no_file', $j);
array_map('unlink', glob("$partsDir/*") ?: []); @rmdir($partsDir);

echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
