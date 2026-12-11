<?php
declare(strict_types=1);

/**
 * Small test kit for tests/features.php: boots PHP's built-in server on the test database and drives the API over HTTP.
 * (tests/run.php keeps its own copy; this one adds Bearer calls and a raw body.)
 */

$pass = 0;
$fail = 0;
function ok(string $name, bool $cond, mixed $detail = null): void
{
    global $pass, $fail;
    $cond ? $pass++ : $fail++;
    echo ($cond ? 'PASS ' : 'FAIL ') . $name . ($cond ? '' : '  -> ' . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
}

function start_server(string $root, string $tmp): int
{
    $port = 8800 + random_int(0, 99);
    $proc = proc_open(
        ['php', '-S', "127.0.0.1:$port", '-t', $root . '/public', $root . '/tests/router.php'],
        [1 => ['file', $tmp . '/server-features.log', 'a'], 2 => ['file', $tmp . '/server-features.log', 'a']],
        $pipes, $root, ['FEMINI_CONFIG' => $tmp . '/config.php', 'FEMINI_TESTING' => '1'] + $_ENV + ['PATH' => getenv('PATH')]
    );
    register_shutdown_function(static function () use ($proc) { proc_terminate($proc); });
    for ($i = 0; $i < 50; $i++) {
        if (@file_get_contents("http://127.0.0.1:$port/api/health")) {
            break;
        }
        usleep(100000);
    }
    return $port;
}

final class Client
{
    public string $csrf = '';
    public string $userName = '';
    private string $jar;

    public function __construct(private int $port)
    {
        $this->jar = tempnam(sys_get_temp_dir(), 'fk');
    }

    /** @return array{0:int,1:array|null,2:string} */
    public function call(string $method, string $path, mixed $body = null, array $headers = [], ?string $raw = null): array
    {
        $ch = curl_init("http://127.0.0.1:{$this->port}$path");
        $h = array_merge($this->csrf !== '' ? ['X-CSRF-Token: ' . $this->csrf] : [], $headers);
        curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_COOKIEJAR => $this->jar, CURLOPT_COOKIEFILE => $this->jar]);
        if ($raw !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $raw);
        } elseif ($body !== null) {
            $h[] = 'Content-Type: application/json';
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_UNICODE));
        }
        curl_setopt($ch, CURLOPT_HTTPHEADER, $h);
        $out = (string)curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        return [$status, json_decode($out, true), $out];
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
