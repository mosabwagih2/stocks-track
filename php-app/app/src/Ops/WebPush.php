<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Database;
use Femini\Http\HttpError;

/**
 * Phone / desktop notifications (Web Push) that arrive even when the app is closed.
 * Standard Web Push with OpenSSL only, no packages: VAPID (RFC 8292, ES256 JWT) and aes128gcm payload encryption (RFC 8291).
 * The VAPID key pair is made on first use and kept in server_kv (never in the code). Subscriptions are kept per account.
 * While testing (FEMINI_TESTING) nothing leaves the server: each request is appended to storage/push-outbox.jsonl.
 */
final class WebPush
{
    private static function b64u(string $bin): string
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    private static function unb64u(string $s): string
    {
        $r = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
        return $r === false ? '' : $r;
    }

    /** Uncompressed P-256 point (65 bytes) of an OpenSSL EC key. */
    private static function rawPublic(\OpenSSLAsymmetricKey $key): string
    {
        $d = openssl_pkey_get_details($key);
        $x = str_pad((string)($d['ec']['x'] ?? ''), 32, "\x00", STR_PAD_LEFT);
        $y = str_pad((string)($d['ec']['y'] ?? ''), 32, "\x00", STR_PAD_LEFT);
        return "\x04" . $x . $y;
    }

    private static function publicPem(string $raw65): string
    {
        $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $raw65;
        return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
    }

    private static function newKey(): \OpenSSLAsymmetricKey
    {
        $k = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        if ($k === false) {
            throw new \RuntimeException('OpenSSL cannot make an EC key');
        }
        return $k;
    }

    /** @return array{private:string,public:string} PEM private key, base64url public key */
    public static function vapid(): array
    {
        $v = Kv::get('push.vapid');
        if (is_array($v) && isset($v['private'], $v['public'])) {
            return $v;
        }
        $k = self::newKey();
        openssl_pkey_export($k, $pem);
        $v = ['private' => $pem, 'public' => self::b64u(self::rawPublic($k))];
        Kv::set('push.vapid', $v);
        return $v;
    }

    public static function subscribe(string $userId, array $sub, string $device): void
    {
        $ep = (string)($sub['endpoint'] ?? '');
        $p256 = (string)($sub['keys']['p256dh'] ?? '');
        $auth = (string)($sub['keys']['auth'] ?? '');
        if (!preg_match('#^https://[^\s]{10,2000}$#', $ep) || strlen(self::unb64u($p256)) !== 65 || strlen(self::unb64u($auth)) !== 16) {
            throw new HttpError(422, 'bad_sub', 'بيانات الإشعارات من المتصفح مش سليمة.');
        }
        $hash = hash('sha256', $ep);
        Database::run('DELETE FROM push_subs WHERE ep_hash = ?', [$hash]);
        Database::run('INSERT INTO push_subs (user_id, ep_hash, endpoint, p256dh, auth, device, created_at) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP())',
            [$userId, $hash, $ep, $p256, $auth, mb_substr($device, 0, 120)]);
    }

    public static function unsubscribe(string $userId, string $endpoint): void
    {
        Database::run('DELETE FROM push_subs WHERE user_id = ? AND ep_hash = ?', [$userId, hash('sha256', $endpoint)]);
    }

    /** @return array<int,array{device:string,at:string}> */
    public static function devices(string $userId): array
    {
        return array_map(static fn($r) => ['device' => (string)$r['device'], 'at' => (string)$r['created_at']],
            Database::all('SELECT device, created_at FROM push_subs WHERE user_id = ? ORDER BY id', [$userId]));
    }

    public static function notify(string $userId, string $title, string $body, string $url, int $tag = 0): int
    {
        $subs = Database::all('SELECT * FROM push_subs WHERE user_id = ?', [$userId]);
        $payload = json_encode(['title' => $title, 'body' => $body, 'url' => $url !== '' ? $url : '/', 'tag' => 'n' . $tag], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $n = 0;
        foreach ($subs as $s) {
            $code = self::send((string)$s['endpoint'], (string)$s['p256dh'], (string)$s['auth'], (string)$payload);
            if ($code === 404 || $code === 410) {
                Database::run('DELETE FROM push_subs WHERE id = ?', [$s['id']]);   // the phone dropped this subscription
            } elseif ($code >= 200 && $code < 300) {
                $n++;
            }
        }
        return $n;
    }

    /** RFC 8291 aes128gcm body for one subscription (public so the tests can check it against a reference decoder). */
    public static function encrypt(string $payload, string $p256dhB64u, string $authB64u): string
    {
        $uaPublic = self::unb64u($p256dhB64u);
        $authSecret = self::unb64u($authB64u);
        $as = self::newKey();
        $asPublic = self::rawPublic($as);
        $shared = openssl_pkey_derive(self::publicPem($uaPublic), $as);
        if ($shared === false) {
            throw new \RuntimeException('ECDH failed');
        }
        $ikm = hash_hkdf('sha256', $shared, 32, "WebPush: info\x00" . $uaPublic . $asPublic, $authSecret);
        $salt = random_bytes(16);
        $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\x00", $salt);
        $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\x00", $salt);
        $tag = '';
        $ct = openssl_encrypt($payload . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
        if ($ct === false) {
            throw new \RuntimeException('AES-GCM failed');
        }
        return $salt . pack('N', 4096) . chr(65) . $asPublic . $ct . $tag;
    }

    /** VAPID Authorization header for an endpoint. */
    public static function authHeader(string $endpoint): string
    {
        $v = self::vapid();
        $p = parse_url($endpoint);
        $aud = ($p['scheme'] ?? 'https') . '://' . ($p['host'] ?? '') . (isset($p['port']) ? ':' . $p['port'] : '');
        $host = (string)Kv::get('site.host', '');
        $claims = ['aud' => $aud, 'exp' => time() + 12 * 3600, 'sub' => $host !== '' ? 'https://' . $host : 'mailto:admin@example.com'];
        $data = self::b64u(json_encode(['typ' => 'JWT', 'alg' => 'ES256'])) . '.' . self::b64u(json_encode($claims, JSON_UNESCAPED_SLASHES));
        if (!openssl_sign($data, $der, $v['private'], OPENSSL_ALGO_SHA256)) {
            throw new \RuntimeException('VAPID signing failed');
        }
        return 'vapid t=' . $data . '.' . self::b64u(Der::ecdsaRaw($der)) . ', k=' . $v['public'];
    }

    /** @return int the push service's HTTP status (0 = no answer) */
    private static function send(string $endpoint, string $p256dh, string $auth, string $payload): int
    {
        $body = self::encrypt($payload, $p256dh, $auth);
        $headers = ['Authorization: ' . self::authHeader($endpoint), 'Content-Encoding: aes128gcm', 'Content-Type: application/octet-stream', 'TTL: 86400', 'Urgency: high'];
        if (getenv('FEMINI_TESTING') === '1') {
            $dir = rtrim((string)\Femini\Config::get('app.storage_path'), '/');
            file_put_contents($dir . '/push-outbox.jsonl', json_encode(['endpoint' => $endpoint, 'headers' => $headers, 'body' => base64_encode($body)]) . "\n", FILE_APPEND | LOCK_EX);
            return str_contains($endpoint, '/gone') ? 410 : 201;
        }
        $ch = curl_init($endpoint);
        curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_HTTPHEADER => $headers, CURLOPT_POSTFIELDS => $body]);
        curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        return $code;
    }
}
