<?php
declare(strict_types=1);

/**
 * API tests for the operations features (deploy, backups, activity, tickets, notifications, overview, attendance, AI access).
 *   FEMINI_TEST_DB_HOST=127.0.0.1 php tests/features.php     (the same throw-away database as tests/run.php — it DROPS every table)
 */

require __DIR__ . '/env.php';
require __DIR__ . '/kit.php';

const DEPLOY_KEY = 'test-deploy-key-0123456789abcdef';
const INBOX_KEY = 'test-inbox-key-0123456789abcdefgh';
['root' => $root, 'tmp' => $tmp] = femini_test_env([
    'deploy' => ['key' => DEPLOY_KEY],
    'inbox' => ['key' => INBOX_KEY],
    'backup' => ['keep' => 3],
    'telegram' => ['token' => '123:test', 'bot' => 'femini_test_bot', 'secret' => 'tg-secret-xyz'],
]);
putenv('FEMINI_TESTING=1');

use Femini\Auth\UserRepository;
use Femini\Database;

UserRepository::create('admin', 'المدير', 'admin', 'Qx7-Lunar-Tide-91');
UserRepository::create('packer', 'موظف شحن', 'pack', 'Rb4-Silver-Reed-62');
UserRepository::create('viewer', 'مراجع', 'view', 'Vw3-Coral-Bay-48');

$port = start_server($root, $tmp);
$anon = new Client($port);
$admin = new Client($port);
$packer = new Client($port);
$viewer = new Client($port);
ok('admin logs in', $admin->login('admin', 'Qx7-Lunar-Tide-91') === 200);
ok('packer logs in', $packer->login('packer', 'Rb4-Silver-Reed-62') === 200);
ok('viewer logs in', $viewer->login('viewer', 'Vw3-Coral-Bay-48') === 200);

// ================= deploy
[$s, $j] = $anon->call('GET', '/api/health');
ok('health reports the commit and no pending migrations', $s === 200 && array_key_exists('commit', $j) && $j['pending'] === 0, $j);
[$s] = $anon->call('POST', '/api/deploy/migrate', null, ['Authorization: Bearer wrong-key-wrong-key-wrong-key']);
ok('deploy migrate with a wrong key looks like it does not exist (404)', $s === 404, $s);
[$s, $j] = $anon->call('POST', '/api/deploy/migrate', null, ['Authorization: Bearer ' . DEPLOY_KEY]);
ok('deploy migrate with the key works and has nothing to apply', $s === 200 && $j['applied'] === [], $j);
[$s] = $packer->call('GET', '/api/admin/migrations');
ok('a non-admin cannot see migrations (403)', $s === 403, $s);
[$s, $j] = $admin->call('GET', '/api/admin/migrations');
ok('admin sees no pending migrations', $s === 200 && $j['pending'] === [], $j);

// ================= inbox (sheets from WhatsApp)
$hook = static function (array $fields, string $key = INBOX_KEY, ?string $content = "DATE,QUANTITY,NAME,CODECONTENT,CODETYPE\n2026-12-19,1,,mo2671,6\n") use ($port): array {
    $tmpf = tempnam(sys_get_temp_dir(), 'ib');
    file_put_contents($tmpf, (string)$content);
    $ch = curl_init("http://127.0.0.1:$port/api/inbox/hook");
    $post = $fields + ($content === null ? [] : ['file' => new CURLFile($tmpf, 'text/csv', 'upload.csv')]);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_POSTFIELDS => $post, CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key]]);
    $out = (string)curl_exec($ch);
    $st = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    @unlink($tmpf);
    return [$st, json_decode($out, true)];
};
[$s] = $hook(['slot' => 'ops', 'msg_id' => 'M1', 'file_name' => 'scan.csv'], 'wrong-key-wrong-key-wrong-key-xx');
ok('inbox hook with a wrong key looks like it does not exist (404)', $s === 404, $s);
[$s] = $hook(['slot' => 'nope', 'msg_id' => 'M1', 'file_name' => 'scan.csv']);
ok('inbox hook refuses an unknown slot', $s === 422, $s);
[$s, $j] = $hook(['slot' => 'ops', 'msg_id' => 'M1', 'file_name' => 'QRbot 19-12.csv', 'group_name' => 'Femini G - Vendoor - Operation', 'sender' => 'Abdallah', 'sent_at' => '2026-12-19T13:50:31Z']);
ok('inbox hook keeps a scan file', $s === 201 && $j['dup'] === false && $j['id'] > 0, $j);
$opsId = (int)($j['id'] ?? 0);
[$s, $j] = $hook(['slot' => 'ops', 'msg_id' => 'M1', 'file_name' => 'QRbot 19-12.csv']);
ok('the same message twice is kept once', $s === 200 && $j['dup'] === true && $j['id'] === $opsId, $j);
[$s, $j] = $hook(['slot' => 'settle', 'msg_id' => 'M2', 'file_name' => 'تسوية 16-12-2026.csv']);
ok('inbox hook keeps a settlement', $s === 201, $j);
$stlId = (int)($j['id'] ?? 0);
[$s, $j] = $admin->call('GET', '/api/inbox');
ok('admin sees both items, the file name as sent', $s === 200 && count($j['list']) === 2 && $j['list'][1]['fileName'] === 'QRbot 19-12.csv' && $j['list'][1]['sender'] === 'Abdallah', $j);
[$s, $j] = $packer->call('GET', '/api/inbox');
ok('a packer sees the scan but never the settlement', $s === 200 && array_column($j['list'], 'id') === [$opsId], $j);
[$s, $j] = $viewer->call('GET', '/api/inbox');
ok('a read-only account sees nothing', $s === 200 && $j['list'] === [], $j);
$stlFile = (int)(Database::value('SELECT file_id FROM inbox WHERE id = ?', [$stlId]));
$opsFile = (int)(Database::value('SELECT file_id FROM inbox WHERE id = ?', [$opsId]));
[$s] = $packer->call('GET', "/api/files/$stlFile");
ok('a packer cannot download the settlement file', $s === 404, $s);
[$s, , $raw] = $packer->call('GET', "/api/files/$opsFile");
ok('a packer downloads the scan file', $s === 200 && str_contains($raw, 'CODECONTENT'), $s);
[$s, $j] = $packer->call('GET', "/api/files?owner_type=inbox&owner_id=x");
ok('inbox files are not listed by owner', $s === 200 && $j['files'] === [], $j);
[$s, $j] = $packer->call('POST', '/api/inbox', ['action' => 'done', 'id' => $stlId, 'result' => 'x']);
ok('a packer cannot touch the settlement (404)', $s === 404, $j);
[$s, $j] = $packer->call('POST', '/api/inbox', ['action' => 'done', 'id' => $opsId, 'result' => 'SCN-0001 · 85 أوردر']);
ok('the packer marks the scan done', $s === 200 && $j['item']['status'] === 'done' && $j['item']['result'] === 'SCN-0001 · 85 أوردر', $j);
[$s, $j] = $admin->call('POST', '/api/inbox', ['action' => 'dismiss', 'id' => $opsId, 'result' => 'late']);
ok('a second answer on a handled item keeps the first one', $s === 200 && $j['item']['status'] === 'done', $j);
[$s, $j] = $admin->call('POST', '/api/inbox', ['action' => 'claim', 'id' => $stlId]);
ok('the admin\'s page claims the settlement', $s === 200 && $j['item']['claimed'] === true && $j['item']['status'] === 'busy', $j);
[$s, $j] = $admin->call('POST', '/api/inbox', ['action' => 'claim', 'id' => $stlId]);
ok('a second page cannot claim it again', $s === 200 && $j['item']['claimed'] === false, $j);
[$s, $j] = $viewer->call('POST', '/api/inbox', ['action' => 'claim', 'id' => $opsId]);
ok('a read-only account cannot claim (404: it does not see it)', $s === 404, $j);
[$s, $j] = $admin->call('POST', '/api/inbox', ['action' => 'done', 'id' => $stlId, 'result' => 'STL-0001']);
ok('the admin records the settlement item', $s === 200 && $j['item']['status'] === 'done', $j);
// cancel requests: a message asking to cancel an order, with or without the waybill photo; seen by who may cancel only
[$s, $j] = $hook(['slot' => 'cancel', 'msg_id' => 'M3#gc8988', 'ref' => 'GC8988', 'caption' => 'gc8988 الغاء بعد اذنك'], INBOX_KEY, null);
ok('inbox hook keeps a cancel request without a photo', $s === 201 && $j['id'] > 0, $j);
$cxlId = (int)($j['id'] ?? 0);
[$s, $j] = $hook(['slot' => 'cancel', 'msg_id' => 'M3b#gc8988', 'ref' => 'gc8988', 'caption' => 'تم الغاء gc8988'], INBOX_KEY, null);
ok('a second message about the same waiting order joins its request', $s === 200 && $j['dup'] === true && $j['id'] === $cxlId, $j);
[$s] = $hook(['slot' => 'cancel', 'msg_id' => 'M4#x', 'ref' => 'hello'], INBOX_KEY, null);
ok('a cancel request needs an order code', $s === 422, $s);
[$s] = $hook(['slot' => 'ops', 'msg_id' => 'M5'], INBOX_KEY, null);
ok('a sheet still needs its file', $s === 422, $s);
[$s, $j] = $admin->call('GET', '/api/inbox');
$cxl = array_values(array_filter($j['list'] ?? [], static fn($x) => $x['id'] === $cxlId))[0] ?? [];
ok('the admin sees the cancel request with its code and no file', ($cxl['ref'] ?? '') === 'gc8988' && ($cxl['fileId'] ?? -1) === 0 && $cxl['slot'] === 'cancel', $cxl);
[$s, $j] = $packer->call('GET', '/api/inbox');
ok('a packer (no «cancel») does not see the cancel request', !in_array($cxlId, array_column($j['list'] ?? [], 'id'), true), $j);
[$s, $j] = $admin->call('POST', '/api/inbox', ['action' => 'done', 'id' => $cxlId, 'result' => 'اتلغى gc8988']);
ok('the admin closes the cancel request', $s === 200 && $j['item']['status'] === 'done', $j);
$n = (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'inbox'");
// a sheet uploaded by hand leaves the inbox by itself: the same content, or for returns a return that names it
$csv = "ref,wb\nhand1,1\n";
[$s, $j] = $hook(['slot' => 'ops', 'msg_id' => 'HAND-1', 'sent_at' => gmdate('c')], content: $csv);
$h1 = (int)($j['id'] ?? 0);
[$s, $j] = $hook(['slot' => 'returns', 'msg_id' => 'HAND-2', 'file_name' => 'مرتجعات Femini G 20-12-2026.csv', 'sent_at' => gmdate('c', time() - 60)], content: "a,b\nr2,2\n");
$h2 = (int)($j['id'] ?? 0);
[$s, $j] = $hook(['slot' => 'returns', 'msg_id' => 'HAND-3', 'file_name' => 'مرتجعات Femini G 20-12-2026.csv', 'sent_at' => gmdate('c', time() + 3600)], content: "a,b\nr3,3\n");
$h3 = (int)($j['id'] ?? 0);
$st = static fn(int $id): array => Database::one('SELECT status, result, done_by FROM inbox WHERE id = ?', [$id]) ?? [];
$admin->call('GET', '/api/inbox');
ok('(setup) three sheets wait', $h1 && $h2 && $h3 && $st($h1)['status'] === 'new' && $st($h2)['status'] === 'new', [$st($h1), $st($h2)]);
$sha = (string)Database::value('SELECT f.sha256 FROM inbox i JOIN files f ON f.id = i.file_id WHERE i.id = ?', [$h1]);
Database::run("INSERT INTO docs (id, doc_no, type, status, on_date, payload, gone, ord, rev) VALUES ('hd1', 'SCN-H1', 'SCN', 'reversed', UTC_DATE(), '{}', 0, 900001, 0), ('hd2', NULL, 'RTN', 'draft', UTC_DATE(), ?, 0, 900002, 0)",
    [json_encode(['id' => 'hd2', 'hdr' => ['sheets' => ['مرتجعات Femini G 20-12-2026 (1).csv'], 'review' => ['state' => 'pending', 'at' => gmdate('c')]]], JSON_UNESCAPED_UNICODE)]);
Database::run("INSERT INTO files (kind, owner_type, owner_id, orig_name, mime, size_bytes, sha256, path, uploaded_by, uploaded_at) VALUES ('scan', 'doc', 'hd1', 'x (1).csv', 'text/csv', 1, ?, 'x', 'x', UTC_TIMESTAMP())", [$sha]);
$admin->call('GET', '/api/inbox');
ok('a reversed scan does not answer its sheet', $st($h1)['status'] === 'new', $st($h1));
ok('a return sent with a sheet of that name closes the one that came before it', $st($h2)['status'] === 'done' && str_starts_with($st($h2)['result'], 'اترفع بإيد'), $st($h2));
ok('and not one that came after', $st($h3)['status'] === 'new', $st($h3));
Database::run("UPDATE docs SET status = 'done' WHERE id = 'hd1'");
$admin->call('GET', '/api/inbox');
ok('the same file kept with a scan closes it, with the document', $st($h1)['status'] === 'done' && $st($h1)['result'] === 'اترفع بإيد · SCN-H1', $st($h1));
[$s, $j] = $admin->call('POST', '/api/inbox', ['action' => 'done', 'id' => $h1, 'result' => 'SCN-H1 · 5']);
ok('the page that opened it says what it became', $s === 200 && $st($h1)['result'] === 'SCN-H1 · 5', $j);
$admin->call('POST', '/api/inbox', ['action' => 'reopen', 'id' => $h2]);
$admin->call('GET', '/api/inbox');
ok('one brought back stays', $st($h2)['status'] === 'new', $st($h2));
Database::run("DELETE FROM docs WHERE id IN ('hd1', 'hd2')");
Database::run("DELETE FROM files WHERE owner_id = 'hd1'");
Database::run('DELETE FROM inbox WHERE id IN (?, ?, ?)', [$h1, $h2, $h3]);
ok('a notice for the scan, none for the settlement', $n >= 1 && (int)Database::value("SELECT COUNT(*) FROM notices WHERE kind = 'inbox' AND dedupe = ?", ['inbox:' . $stlId]) === 0, $n);

require __DIR__ . '/features-ops.php';

echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
