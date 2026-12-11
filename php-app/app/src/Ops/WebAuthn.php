<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Database;
use Femini\Http\HttpError;
use Femini\Http\Request;

/**
 * Fingerprint / Face ID (WebAuthn passkeys), verified here with OpenSSL. The fingerprint never leaves the phone: the phone
 * signs a one-time challenge after the person unlocks it, and the server checks the signature with the key registered
 * for that person. A person may register several phones (up to MAX_DEVICES); the manager sees them all and can remove any.
 * Supported keys: ES256 (-7) and RS256 (-257), which every phone uses.
 */
final class WebAuthn
{
    public const MAX_DEVICES = 5;
    private const TTL = 300;

    public static function rpId(Request $req): string
    {
        return strtolower((string)preg_replace('/:\d+$/', '', (string)$req->header('Host')));
    }

    private static function origins(Request $req): array
    {
        $host = strtolower((string)$req->header('Host'));
        $o = ['https://' . $host];
        if (preg_match('/^(localhost|127\.0\.0\.1)(:\d+)?$/', $host)) {
            $o[] = 'http://' . $host;   // local tests only
        }
        return $o;
    }

    private static function b64u(string $bin): string
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    private static function unb64u(string $s): string
    {
        $r = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
        if ($r === false) {
            throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.');
        }
        return $r;
    }

    private static function challenge(string $purpose): string
    {
        $c = random_bytes(32);
        $_SESSION['wa'] = ['c' => self::b64u($c), 'p' => $purpose, 'exp' => time() + self::TTL];
        return self::b64u($c);
    }

    /** Options for navigator.credentials.create() (register this phone). */
    public static function registerOptions(Request $req, array $user): array
    {
        $have = Database::all('SELECT cred_id FROM webauthn_creds WHERE user_id = ?', [$user['id']]);
        if (count($have) >= self::MAX_DEVICES) {
            throw new HttpError(409, 'too_many_devices', 'عندك ' . self::MAX_DEVICES . ' موبايلات متسجّلة. شيل واحد قديم الأول.');
        }
        return [
            // a phone that is already registered says so instead of making a second key
            'excludeCredentials' => array_map(static fn($c) => ['type' => 'public-key', 'id' => $c['cred_id']], $have),
            'challenge' => self::challenge('reg'),
            'rp' => ['id' => self::rpId($req), 'name' => 'Fémini Stock'],
            'user' => ['id' => self::b64u($user['id']), 'name' => $user['username'], 'displayName' => $user['name']],
            'pubKeyCredParams' => [['type' => 'public-key', 'alg' => -7], ['type' => 'public-key', 'alg' => -257]],
            'authenticatorSelection' => ['authenticatorAttachment' => 'platform', 'userVerification' => 'required', 'residentKey' => 'preferred'],
            'attestation' => 'none',
            'timeout' => self::TTL * 1000,
        ];
    }

    /** Options for navigator.credentials.get() (prove it is you, on the registered phone). */
    public static function punchOptions(Request $req, array $user): array
    {
        $creds = Database::all('SELECT cred_id FROM webauthn_creds WHERE user_id = ?', [$user['id']]);
        if (!$creds) {
            throw new HttpError(409, 'no_device', 'سجّل موبايلك للبصمة الأول.');
        }
        return [
            'challenge' => self::challenge('get'),
            'rpId' => self::rpId($req),
            'allowCredentials' => array_map(static fn($c) => ['type' => 'public-key', 'id' => $c['cred_id']], $creds),
            'userVerification' => 'required',
            'timeout' => self::TTL * 1000,
        ];
    }

    private static function clientData(Request $req, string $json, string $type): void
    {
        $cd = json_decode($json, true);
        $want = $_SESSION['wa'] ?? null;
        unset($_SESSION['wa']);   // a challenge is used once
        if (!is_array($cd) || !is_array($want) || ($want['exp'] ?? 0) < time()) {
            throw new HttpError(422, 'bio_expired', 'انتهى وقت البصمة. جرّب تاني.');
        }
        if (($cd['type'] ?? '') !== $type || ($want['p'] ?? '') !== ($type === 'webauthn.create' ? 'reg' : 'get')) {
            throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.');
        }
        if (!hash_equals((string)$want['c'], (string)($cd['challenge'] ?? ''))) {
            throw new HttpError(422, 'bad_bio', 'البصمة مش لنفس الطلب. جرّب تاني.');
        }
        if (!in_array((string)($cd['origin'] ?? ''), self::origins($req), true)) {
            throw new HttpError(422, 'bad_bio', 'البصمة جاية من موقع تاني.');
        }
    }

    /** @return array{rpIdHash:string,flags:int,count:int,rest:string} */
    private static function authData(string $ad): array
    {
        if (strlen($ad) < 37) {
            throw new HttpError(422, 'bad_bio', 'بيانات البصمة ناقصة.');
        }
        return ['rpIdHash' => substr($ad, 0, 32), 'flags' => ord($ad[32]), 'count' => unpack('N', substr($ad, 33, 4))[1], 'rest' => substr($ad, 37)];
    }

    private static function checkFlags(Request $req, array $a): void
    {
        if (!hash_equals(hash('sha256', self::rpId($req), true), $a['rpIdHash'])) {
            throw new HttpError(422, 'bad_bio', 'البصمة متسجلة لموقع تاني.');
        }
        if (!($a['flags'] & 0x01) || !($a['flags'] & 0x04)) {   // user present + user verified (finger / face / PIN of the phone)
            throw new HttpError(422, 'bio_not_verified', 'الموبايل ما أكّدش البصمة. جرّب تاني.');
        }
    }

    /** Saves this phone's key for the user. $in: {id, clientDataJSON, attestationObject} (base64url), device label. */
    public static function register(Request $req, array $user, array $in): void
    {
        if ((int)Database::value('SELECT COUNT(*) FROM webauthn_creds WHERE user_id = ?', [$user['id']]) >= self::MAX_DEVICES) {
            throw new HttpError(409, 'too_many_devices', 'عندك ' . self::MAX_DEVICES . ' موبايلات متسجّلة. شيل واحد قديم الأول.');
        }
        self::clientData($req, self::unb64u((string)($in['clientDataJSON'] ?? '')), 'webauthn.create');
        $att = Cbor::decode(self::unb64u((string)($in['attestationObject'] ?? '')));
        if (!is_array($att) || !is_string($att['authData'] ?? null)) {
            throw new HttpError(422, 'bad_bio', 'بيانات التسجيل مش سليمة.');
        }
        $a = self::authData($att['authData']);
        self::checkFlags($req, $a);
        if (!($a['flags'] & 0x40) || strlen($a['rest']) < 18) {
            throw new HttpError(422, 'bad_bio', 'التسجيل من غير مفتاح.');
        }
        $len = unpack('n', substr($a['rest'], 16, 2))[1];
        $credId = substr($a['rest'], 18, $len);
        $cose = Cbor::decode(substr($a['rest'], 18 + $len), true);
        [$pem, $alg] = self::coseToPem(is_array($cose) ? $cose : []);
        $id = self::b64u($credId);
        if ($id === '' || strlen($id) > 255) {
            throw new HttpError(422, 'bad_bio', 'معرّف المفتاح مش سليم.');
        }
        Database::run('INSERT INTO webauthn_creds (cred_id, user_id, public_key, alg, sign_count, device, created_at) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP())',
            [$id, $user['id'], $pem, $alg, $a['count'], mb_substr((string)($in['device'] ?? ''), 0, 120)]);
    }

    /** Checks a fingerprint / Face ID answer for this user. $in: {id, clientDataJSON, authenticatorData, signature}. */
    public static function verify(Request $req, array $user, array $in): void
    {
        $cred = Database::one('SELECT * FROM webauthn_creds WHERE cred_id = ? AND user_id = ?', [(string)($in['id'] ?? ''), $user['id']]);
        if ($cred === null) {
            throw new HttpError(403, 'unknown_device', 'الموبايل ده مش المتسجّل لحسابك.');
        }
        $cdj = self::unb64u((string)($in['clientDataJSON'] ?? ''));
        self::clientData($req, $cdj, 'webauthn.get');
        $ad = self::unb64u((string)($in['authenticatorData'] ?? ''));
        $a = self::authData($ad);
        self::checkFlags($req, $a);
        $sig = self::unb64u((string)($in['signature'] ?? ''));
        $ok = openssl_verify($ad . hash('sha256', $cdj, true), $sig, (string)$cred['public_key'], OPENSSL_ALGO_SHA256);
        if ($ok !== 1) {
            throw new HttpError(403, 'bad_signature', 'البصمة ما اتأكدتش.');
        }
        $stored = (int)$cred['sign_count'];
        if ($stored > 0 && $a['count'] > 0 && $a['count'] <= $stored) {
            throw new HttpError(403, 'cloned', 'المفتاح ده اتستخدم من جهاز تاني. كلّم المدير.');
        }
        Database::run('UPDATE webauthn_creds SET sign_count = ?, last_at = UTC_TIMESTAMP() WHERE cred_id = ?', [$a['count'], $cred['cred_id']]);
    }

    /** @return array{0:string,1:int} PEM public key and COSE algorithm */
    private static function coseToPem(array $k): array
    {
        $kty = $k[1] ?? null;
        $alg = (int)($k[3] ?? 0);
        if ($kty === 2 && $alg === -7 && ($k[-1] ?? null) === 1 && is_string($k[-2] ?? null) && is_string($k[-3] ?? null)
            && strlen($k[-2]) === 32 && strlen($k[-3]) === 32) {
            $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . "\x04" . $k[-2] . $k[-3];
            return [self::pem($der), -7];
        }
        if ($kty === 3 && $alg === -257 && is_string($k[-1] ?? null) && is_string($k[-2] ?? null)) {
            $rsa = Der::seq(Der::int($k[-1]) . Der::int($k[-2]));
            $der = Der::seq(Der::seq(hex2bin('06092a864886f70d010101') . "\x05\x00") . Der::bitString($rsa));
            return [self::pem($der), -257];
        }
        throw new HttpError(422, 'bad_bio', 'نوع مفتاح الموبايل مش مدعوم.');
    }

    private static function pem(string $der): string
    {
        $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
        if (openssl_pkey_get_public($pem) === false) {
            throw new HttpError(422, 'bad_bio', 'مفتاح الموبايل مش سليم.');
        }
        return $pem;
    }
}
