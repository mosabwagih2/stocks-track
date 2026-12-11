<?php
declare(strict_types=1);

/**
 * API tests for the operations features (deploy, backups, activity, tickets, notifications, overview, attendance, AI access).
 *   FEMINI_TEST_DB_HOST=127.0.0.1 php tests/features.php     (the same throw-away database as tests/run.php — it DROPS every table)
 */

require __DIR__ . '/env.php';
require __DIR__ . '/kit.php';

const DEPLOY_KEY = 'test-deploy-key-0123456789abcdef';
['root' => $root, 'tmp' => $tmp] = femini_test_env([
    'deploy' => ['key' => DEPLOY_KEY],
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

require __DIR__ . '/features-ops.php';

echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
