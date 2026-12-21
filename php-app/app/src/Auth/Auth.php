<?php
declare(strict_types=1);

namespace Femini\Auth;

use Femini\Config;
use Femini\Database;
use Femini\Http\HttpError;
use Femini\Http\Request;

/**
 * Session login, «افتكرني على الجهاز ده», CSRF token and brute-force protection.
 * The session only stores the user id; the user and the role's permissions are re-read from the
 * database on every request, so disabling a user or changing a role takes effect immediately.
 */
final class Auth
{
    private const MAX_FAILURES = 5;      // per username or per IP
    private const WINDOW_MINUTES = 15;
    /** A valid bcrypt hash of a random string: unknown usernames are verified against it so timing does not reveal them. */
    private const DUMMY_HASH = '$2y$12$R4dLSBVXmkqMeuSyAvUohumOWjaQhTuFcOEncYBuGaBAMpniQ3ccG';
    private const IDLE_SECONDS = 12 * 3600;        // signed out after 12 hours without a request
    private const ABSOLUTE_SECONDS = 7 * 86400;    // and always after 7 days
    // «افتكرني على الجهاز ده»: past the two limits above, such a browser gets a new session from its token instead of the login form
    private const KEEP_COOKIE = 'femini_keep';
    private const KEEP_SECONDS = 30 * 86400;       // 30 days without opening the app
    private const KEEP_MAX_SECONDS = 90 * 86400;   // and always the password again after 90 days
    private const KEEP_GRACE = 60;                 // the token before the current one is still taken for a minute

    public static function startSession(Request $req): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return;
        }
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        ini_set('session.gc_maxlifetime', (string)self::ABSOLUTE_SECONDS);
        // Own session folder: on shared hosting the default one is shared with other sites, whose cleanup would delete our sessions.
        $dir = rtrim((string)Config::get('app.storage_path', ''), '/') . '/sessions';
        if ($dir !== '/sessions' && (is_dir($dir) || @mkdir($dir, 0700, true))) {
            session_save_path($dir);
        }
        session_name('femini');
        session_set_cookie_params([
            'lifetime' => 0,
            'path'     => '/',
            'secure'   => $req->isHttps(),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        session_start();
    }

    /** @return array{id:string,username:string,name:string,role:string,perms:array<int,string>}|null */
    public static function user(): ?array
    {
        $id = $_SESSION['uid'] ?? null;
        if (!is_string($id)) {
            return self::resume();
        }
        $now = time();
        if ($now - (int)($_SESSION['seen'] ?? 0) > self::IDLE_SECONDS || $now - (int)($_SESSION['born'] ?? 0) > self::ABSOLUTE_SECONDS) {
            $back = self::resume();
            if ($back === null) {
                self::logout();
            }
            return $back;
        }
        $row = Database::one(
            'SELECT u.id, u.username, u.name, u.role_id, u.active, u.arch, u.pw_version, r.perms
               FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?',
            [$id]
        );
        // A disabled/archived user, or a password change, ends the session on the very next request.
        if ($row === null || !(int)$row['active'] || (int)$row['arch'] || (int)$row['pw_version'] !== (int)($_SESSION['pwv'] ?? -1)) {
            self::logout();
            return null;
        }
        if (!self::deviceAlive($id)) {   // signed out from Settings › users (or the row is gone)
            self::logout();
            return null;
        }
        $_SESSION['seen'] = $now;
        return [
            'id' => $row['id'], 'username' => $row['username'], 'name' => $row['name'],
            'role' => $row['role_id'], 'perms' => json_decode($row['perms'], true) ?: [],
        ];
    }

    /** After a sign-in with «افتكرني»: gives this browser its token. Only the token's hash is stored, never the password. */
    private static function remember(Request $req, string $userId, int $pwVersion): void
    {
        $did = self::deviceId();
        if ($did === null) {
            return;
        }
        $secret = bin2hex(random_bytes(32));
        $now = time();
        try {
            Database::run('DELETE FROM login_remember WHERE expires_at < UTC_TIMESTAMP()');   // keep the table small
            Database::run('INSERT INTO login_remember (device_id, user_id, hash, prev_hash, rotated_at, pw_version, csrf, expires_at, until_at) VALUES (?,?,?,NULL,?,?,?,?,?)',
                [$did, $userId, hash('sha256', $secret), self::utc($now), $pwVersion, self::csrfToken(), self::utc($now + self::KEEP_SECONDS), self::utc($now + self::KEEP_MAX_SECONDS)]);
            self::keepCookie($did . '.' . $secret, $now + self::KEEP_SECONDS, $req->isHttps());
        } catch (\PDOException) {
            // the table is not there yet (before the migration ran): an ordinary sign-in
        }
    }

    /** No live session: a browser that asked to be remembered gets a new one from its token. */
    private static function resume(): ?array
    {
        $raw = $_COOKIE[self::KEEP_COOKIE] ?? null;
        if (!is_string($raw)) {
            return null;
        }
        $https = Request::fromGlobals()->isHttps();
        if (!preg_match('/^([0-9a-f]{32})\.([0-9a-f]{64})$/', $raw, $m)) {
            self::keepCookie(null, 0, $https);
            return null;
        }
        [, $did, $secret] = $m;
        $hash = hash('sha256', $secret);
        $now = time();
        try {
            $row = Database::one(
                'SELECT r.*, u.pw_version AS user_pwv FROM login_remember r
                   JOIN login_devices d ON d.id = r.device_id AND d.user_id = r.user_id AND d.ended_at IS NULL
                   JOIN users u ON u.id = r.user_id AND u.active = 1 AND u.arch = 0
                  WHERE r.device_id = ?',
                [$did]
            );
            if ($row === null || (int)$row['pw_version'] !== (int)$row['user_pwv'] || (string)$row['expires_at'] <= self::utc($now)) {
                self::keepCookie(null, 0, $https);
                return null;
            }
            $current = hash_equals((string)$row['hash'], $hash);
            if ($current) {
                // a new token for the next time. "AND hash = ?": of two tabs at once only one replaces it, the other goes on with
                // the session it gets here and the cookie the first one set
                $next = bin2hex(random_bytes(32));
                $exp = min($now + self::KEEP_SECONDS, (int)strtotime($row['until_at'] . ' UTC'));
                $won = Database::run('UPDATE login_remember SET hash = ?, prev_hash = ?, rotated_at = ?, expires_at = ? WHERE device_id = ? AND hash = ?',
                    [hash('sha256', $next), $hash, self::utc($now), self::utc($exp), $did, $hash])->rowCount() === 1;
                if ($won) {
                    self::keepCookie($did . '.' . $next, $exp, $https);
                }
            } elseif (!hash_equals((string)($row['prev_hash'] ?? ''), $hash) || (string)$row['rotated_at'] < self::utc($now - self::KEEP_GRACE)) {
                // a token that was already replaced: somebody else holds a copy. This browser's sign-in ends for both.
                self::endDevices((string)$row['user_id'], $did, null, 'توكن دخول قديم اتستخدم تاني');
                self::keepCookie(null, 0, $https);
                return null;
            }
        } catch (\PDOException) {
            return null;   // the table is not there yet
        }
        session_regenerate_id(true);
        $_SESSION['uid'] = (string)$row['user_id'];
        $_SESSION['pwv'] = (int)$row['pw_version'];
        $_SESSION['born'] = $_SESSION['seen'] = $now;
        $_SESSION['did'] = $did;
        $_SESSION['dseen'] = 0;
        $_SESSION['csrf'] = (string)$row['csrf'];   // the same for every tab of this browser, also those still open from before
        return self::user();
    }

    private static function utc(int $t): string
    {
        return gmdate('Y-m-d H:i:s', $t);
    }

    private static function keepCookie(?string $value, int $expires, bool $https): void
    {
        setcookie(self::KEEP_COOKIE, $value ?? '', ['expires' => $value === null ? 1 : $expires, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
        if ($value === null) {
            unset($_COOKIE[self::KEEP_COOKIE]);
        } else {
            $_COOKIE[self::KEEP_COOKIE] = $value;
        }
    }

    /** The signed-in user changed their own password: this browser stays signed in (and remembered, if it was). */
    public static function passwordChanged(int $version): void
    {
        $_SESSION['pwv'] = $version;
        try {
            Database::run('UPDATE login_remember SET pw_version = ? WHERE device_id = ?', [$version, self::deviceId() ?? '']);
        } catch (\PDOException) {
        }
    }

    public static function requireUser(): array
    {
        $u = self::user();
        if ($u === null) {
            throw new HttpError(401, 'unauthenticated', 'لازم تسجّل دخول.');
        }
        return $u;
    }

    public static function requirePermission(array $user, string $perm): void
    {
        if (!Permissions::can($user, $perm)) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.', ['needs' => $perm]);
        }
    }

    public static function csrfToken(): string
    {
        if (empty($_SESSION['csrf'])) {
            $_SESSION['csrf'] = bin2hex(random_bytes(24));
        }
        return $_SESSION['csrf'];
    }

    /** A browser always sends Origin on cross-site writes; if it is present it must be this site. */
    public static function checkOrigin(Request $req): void
    {
        if (in_array($req->method, ['GET', 'HEAD', 'OPTIONS'], true)) {
            return;
        }
        $origin = $req->header('Origin');
        if ($origin === null || $origin === '' || $origin === 'null') {
            return;
        }
        $host = parse_url($origin, PHP_URL_HOST) . (($p = parse_url($origin, PHP_URL_PORT)) ? ':' . $p : '');
        if (!hash_equals(strtolower((string)$req->header('Host')), strtolower($host))) {
            throw new HttpError(403, 'bad_origin', 'الطلب جاي من موقع تاني.');
        }
    }

    /** Every state-changing request must carry the session's CSRF token. */
    public static function checkCsrf(Request $req): void
    {
        if (in_array($req->method, ['GET', 'HEAD', 'OPTIONS'], true)) {
            return;
        }
        if (!isset($_SESSION['uid'])) {
            self::user();   // a remembered browser whose session is gone: its session (and CSRF token) comes back first
        }
        $sent = $req->header('X-CSRF-Token') ?? '';
        $have = $_SESSION['csrf'] ?? '';
        if ($have === '' || !hash_equals($have, $sent)) {
            throw new HttpError(403, 'bad_csrf', 'الجلسة منتهية. حدّث الصفحة.');
        }
    }

    public static function login(Request $req, string $username, string $password, bool $remember = false): array
    {
        $username = trim($username);
        $ip = $req->ip();
        Database::run('DELETE FROM login_attempts WHERE at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)');   // keep the table small
        // one sign-in at a time per username: parallel guesses would otherwise all pass the lock-out check before the
        // first wrong one is counted. A long queue for one username is turned away.
        $lock = 'femini_login_' . md5(strtolower($username));
        if ((int)Database::value('SELECT GET_LOCK(?, 8)', [$lock]) !== 1) {
            throw new HttpError(429, 'too_many_attempts', 'محاولات كتير في نفس الوقت. جرّب بعد شوية.');
        }
        try {
            return self::loginLocked($req, $username, $password, $ip, $remember);
        } finally {
            Database::value('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }

    private static function loginLocked(Request $req, string $username, string $password, string $ip, bool $remember): array
    {
        self::assertNotLocked($username, $ip);

        $row = Database::one('SELECT id, pass_hash, pw_version, active, arch FROM users WHERE username = ?', [$username]);
        // Exactly one password_verify() on every path (a dummy hash when the user is unknown or has no password yet).
        $hash = $row['pass_hash'] ?? self::DUMMY_HASH;
        $match = password_verify($password, $hash);
        $valid = $match && $row !== null && $row['pass_hash'] !== null && (int)$row['active'] === 1 && (int)$row['arch'] === 0;

        Database::run('INSERT INTO login_attempts (username, ip, ok, at) VALUES (?,?,?,UTC_TIMESTAMP())', [$username, $ip, $valid ? 1 : 0]);
        if (!$valid) {
            throw new HttpError(401, 'bad_credentials', 'اسم المستخدم أو كلمة السر غلط.');
        }
        if (Passwords::needsRehash($hash)) {
            Database::run('UPDATE users SET pass_hash = ? WHERE id = ?', [Passwords::hash($password), $row['id']]);
        }
        self::forgetBrowser($req);   // whoever was remembered on this browser before
        session_regenerate_id(true);
        self::bindSession($row['id'], (int)$row['pw_version']);
        unset($_SESSION['csrf']);
        if ($remember) {
            self::remember($req, $row['id'], (int)$row['pw_version']);
        }
        return self::user() ?? throw new HttpError(401, 'bad_credentials', 'اسم المستخدم أو كلمة السر غلط.');
    }

    /** Ends the remembered sign-in this browser holds, if any. */
    private static function forgetBrowser(Request $req): void
    {
        $raw = $_COOKIE[self::KEEP_COOKIE] ?? null;
        if (!is_string($raw)) {
            return;
        }
        if (preg_match('/^([0-9a-f]{32})\.([0-9a-f]{64})$/', $raw, $m)) {
            try {
                $owner = Database::value('SELECT user_id FROM login_remember WHERE device_id = ? AND hash = ?', [$m[1], hash('sha256', $m[2])]);
                if (is_string($owner)) {
                    self::endDevices($owner, $m[1], null, 'دخول جديد من نفس المتصفح');
                }
            } catch (\PDOException) {
            }
        }
        self::keepCookie(null, 0, $req->isHttps());
    }

    /** Marks the session as belonging to a user at a given password version. */
    public static function bindSession(string $userId, int $pwVersion): void
    {
        $_SESSION['uid'] = $userId;
        $_SESSION['pwv'] = $pwVersion;
        $_SESSION['born'] = time();
        $_SESSION['seen'] = time();
        unset($_SESSION['did']);
        self::deviceAlive($userId);   // records this browser
    }

    /**
     * This browser's row in login_devices: made on the first request after a sign-in (or for a session from before the
     * table), its last_seen kept current (once a minute). False when it was ended: the browser is then signed out.
     */
    private static function deviceAlive(string $userId): bool
    {
        $did = $_SESSION['did'] ?? null;
        $now = gmdate('Y-m-d H:i:s');
        try {
            if (!is_string($did)) {
                $did = bin2hex(random_bytes(16));
                $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
                $header = \Femini\Config::get('app.proxy_header');
                if ($header && filter_var((string)($_SERVER[$header] ?? ''), FILTER_VALIDATE_IP)) {
                    $ip = (string)$_SERVER[$header];
                }
                Database::run('INSERT INTO login_devices (id, user_id, device, ip, created_at, last_seen) VALUES (?,?,?,?,?,?)',
                    [$did, $userId, mb_substr(\Femini\Ops\Activity::device((string)($_SERVER['HTTP_USER_AGENT'] ?? '')), 0, 120), mb_substr($ip, 0, 45), $now, $now]);
                $_SESSION['did'] = $did;
                $_SESSION['dseen'] = time();
                return true;
            }
            if (time() - (int)($_SESSION['dseen'] ?? 0) < 60) {
                // checked within the last minute: only whether it was ended meanwhile (one indexed read)
                return Database::value('SELECT ended_at IS NULL FROM login_devices WHERE id = ? AND user_id = ?', [$did, $userId]) == 1;
            }
            $alive = Database::value('SELECT ended_at IS NULL FROM login_devices WHERE id = ? AND user_id = ?', [$did, $userId]) == 1;
            if ($alive) {
                Database::run('UPDATE login_devices SET last_seen = ? WHERE id = ?', [$now, $did]);
                $_SESSION['dseen'] = time();
            }
            return $alive;
        } catch (\PDOException $e) {
            return true;   // the table is not there yet (before the migration ran): never lock everyone out for it
        }
    }

    /** The id of this browser's row in login_devices (null before the first request after sign-in). */
    public static function deviceId(): ?string
    {
        $did = $_SESSION['did'] ?? null;
        return is_string($did) ? $did : null;
    }

    /** Ends rows of a user: one device, or all but `keep` (null = all). Their browsers are signed out on the next request. */
    public static function endDevices(string $userId, ?string $only, ?string $keep, string $by): int
    {
        try {
            $sql = 'UPDATE login_devices SET ended_at = UTC_TIMESTAMP(), ended_by = ? WHERE user_id = ? AND ended_at IS NULL';
            $args = [mb_substr($by, 0, 80), $userId];
            if ($only !== null) { $sql .= ' AND id = ?'; $args[] = $only; }
            if ($keep !== null) { $sql .= ' AND id <> ?'; $args[] = $keep; }
            $n = Database::run($sql, $args)->rowCount();
        } catch (\PDOException $e) {
            return 0;
        }
        try {
            Database::run('DELETE r FROM login_remember r JOIN login_devices d ON d.id = r.device_id WHERE d.user_id = ? AND d.ended_at IS NOT NULL', [$userId]);
        } catch (\PDOException $e) {
            // not there yet; resume() refuses an ended browser anyway
        }
        return $n;
    }

    public static function logout(): void
    {
        $uid = $_SESSION['uid'] ?? null; $did = $_SESSION['did'] ?? null;
        if (is_string($uid) && is_string($did)) {
            self::endDevices($uid, $did, null, 'تسجيل خروج');
        }
        if (isset($_COOKIE[self::KEEP_COOKIE])) {
            self::keepCookie(null, 0, Request::fromGlobals()->isHttps());
        }
        $_SESSION = [];
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_destroy();
        }
    }

    /**
     * Throttling: 5 failures for the same username FROM THE SAME IP, 15 from one IP in total, 50 on one username overall.
     * (Locking by username alone would let anyone lock the real admin out just by typing wrong passwords.)
     */
    private static function assertNotLocked(string $username, string $ip): void
    {
        $since = sprintf('DATE_SUB(UTC_TIMESTAMP(), INTERVAL %d MINUTE)', self::WINDOW_MINUTES);
        $pair = (int)Database::value("SELECT COUNT(*) FROM login_attempts WHERE username = ? AND ip = ? AND ok = 0 AND at > $since", [$username, $ip]);
        $byIp = (int)Database::value("SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND ok = 0 AND at > $since", [$ip]);
        $byUser = (int)Database::value("SELECT COUNT(*) FROM login_attempts WHERE username = ? AND ok = 0 AND at > $since", [$username]);
        if ($pair >= self::MAX_FAILURES || $byIp >= self::MAX_FAILURES * 3 || $byUser >= self::MAX_FAILURES * 10) {
            throw new HttpError(429, 'too_many_attempts', 'محاولات كتير غلط. جرّب بعد ' . self::WINDOW_MINUTES . ' دقيقة.');
        }
    }
}
