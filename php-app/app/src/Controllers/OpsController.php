<?php
declare(strict_types=1);

namespace Femini\Controllers;

use Femini\Auth\Auth;
use Femini\Auth\Permissions;
use Femini\Database;
use Femini\Deploy;
use Femini\Http\HttpError;
use Femini\Http\Request;
use Femini\Http\Response;
use Femini\Ops\Activity;
use Femini\Ops\Ai;
use Femini\Ops\Attendance;
use Femini\Ops\Inbox;
use Femini\Ops\Kv;
use Femini\Ops\Notify;
use Femini\Ops\Telegram;
use Femini\Ops\Tick;
use Femini\Ops\Tickets;
use Femini\Ops\WebAuthn;
use Femini\Ops\WebPush;
use Femini\Sync\Restore;

/** The operations features: notifications, Telegram, phone push, activity log, tickets, attendance, overview, AI access. */
final class OpsController
{
    private static function team(array $user): void
    {
        Auth::requirePermission($user, 'team');
    }

    private static function admin(array $user): void
    {
        if (!Permissions::isAdmin($user)) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.');
        }
    }

    /** Remembers the site's address (for links in Telegram and the phone-notification identity). */
    private static function host(Request $req): string
    {
        $h = strtolower((string)$req->header('Host'));
        if (preg_match('/^[a-z0-9.-]+(:\d+)?$/', $h) && $req->isHttps() && Kv::get('site.host') !== $h) {
            Kv::set('site.host', $h);
        }
        return $h;
    }

    // ------------------------------------------------------------------ notices

    /** GET /api/notices — the bell. Afterwards (response already sent) the background work runs if no cron does it. */
    public static function notices(Request $req): never
    {
        $user = Auth::requireUser();
        self::host($req);
        $data = ['ok' => true] + Notify::list($user['id'], !empty($req->query['more']) ? 150 : 40);
        $cronAlive = time() - (int)Kv::get('tick.cron', 0) < 900;
        if ($cronAlive) {
            Response::json($data);
        }
        self::respondThen($data, static function (): void {
            Kv::throttle('web', 120, static fn() => Tick::run(false));
        });
    }

    /** Sends the JSON, closes the connection when the server allows it, then runs $after. */
    private static function respondThen(array $data, callable $after): never
    {
        $body = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        http_response_code(200);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('Content-Length: ' . strlen((string)$body));
        echo $body;
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        } elseif (function_exists('litespeed_finish_request')) {
            litespeed_finish_request();
        } else {
            @ob_end_flush();
            @flush();
        }
        ignore_user_abort(true);
        try {
            $after();
        } catch (\Throwable $e) {
            error_log('[femini] tick: ' . $e->getMessage());
        }
        exit;
    }

    public static function noticesSeen(Request $req): never
    {
        $user = Auth::requireUser();
        $b = $req->json();
        Notify::seen($user['id'], isset($b['ids']) && is_array($b['ids']) ? $b['ids'] : null);
        Response::json(['ok' => true] + Notify::list($user['id']));
    }

    // ------------------------------------------------------------------ Telegram

    public static function telegram(Request $req): never
    {
        $user = Auth::requireUser();
        Response::json(['ok' => true] + Telegram::status($user['id']) + ['hookSet' => Kv::get('tg.host') !== null]);
    }

    public static function telegramAct(Request $req): never
    {
        $user = Auth::requireUser();
        $b = $req->json();
        switch ((string)($b['action'] ?? '')) {
            case 'link':
                Response::json(['ok' => true, 'url' => Telegram::linkUrl($user['id'])]);
            case 'unlink':
                Telegram::unlink($user['id']);
                Response::json(['ok' => true] + Telegram::status($user['id']));
            case 'test':
                if (!Telegram::status($user['id'])['linked']) {
                    throw new HttpError(409, 'not_linked', 'اربط تليجرام الأول.');
                }
                Telegram::notify($user['id'], 'تجربة إشعار', 'لو شايف الرسالة دي، الإشعارات شغّالة.', '/');
                Response::json(['ok' => true]);
            case 'setup':
                self::admin($user);
                $host = self::host($req);
                $r = Telegram::setup($host);
                Response::json(['ok' => true, 'set' => $r['ok'], 'bot' => $r['bot'], 'message' => $r['message']]);
        }
        throw new HttpError(422, 'bad_action', 'إجراء غير معروف.');
    }

    /** POST /api/telegram/hook — from Telegram only (its secret header). Always answers 200 so Telegram does not retry. */
    // ------------------------------------------------------------------ inbox (sheets from WhatsApp)

    /** POST /api/inbox/hook (the archiver, Bearer inbox.key; no session, no CSRF) */
    public static function inboxHook(Request $req): never
    {
        $r = Inbox::receive($req);
        Response::json(['ok' => true] + $r, $r['dup'] ? 200 : 201);
    }

    public static function inbox(Request $req): never
    {
        $user = Auth::requireUser();
        Response::json(['ok' => true, 'list' => Inbox::list($user)]);
    }

    public static function inboxAct(Request $req): never
    {
        $user = Auth::requireUser();
        $b = $req->json();
        Response::json(['ok' => true, 'item' => Inbox::act($user, (int)($b['id'] ?? 0), (string)($b['action'] ?? ''), (string)($b['result'] ?? ''))]);
    }

    public static function telegramHook(Request $req): never
    {
        if (!Telegram::configured() || !hash_equals(Telegram::secret(), (string)$req->header('X-Telegram-Bot-Api-Secret-Token'))) {
            throw new HttpError(404, 'not_found', 'Not found.');
        }
        try {
            Telegram::handle($req->json());
        } catch (\Throwable $e) {
            error_log('[femini] telegram hook: ' . $e->getMessage());
        }
        Response::json(['ok' => true]);
    }

    // ------------------------------------------------------------------ phone notifications

    public static function push(Request $req): never
    {
        $user = Auth::requireUser();
        self::host($req);
        Response::json(['ok' => true, 'publicKey' => WebPush::vapid()['public'], 'devices' => WebPush::devices($user['id'])]);
    }

    public static function pushAct(Request $req): never
    {
        $user = Auth::requireUser();
        self::host($req);
        $b = $req->json();
        switch ((string)($b['action'] ?? '')) {
            case 'subscribe':
                WebPush::subscribe($user['id'], (array)($b['sub'] ?? []), \Femini\Ops\Activity::device((string)$req->header('User-Agent')));
                break;
            case 'unsubscribe':
                WebPush::unsubscribe($user['id'], (string)($b['endpoint'] ?? ''));
                break;
            case 'test':
                $n = WebPush::notify($user['id'], 'تجربة إشعار', 'لو ظهر الإشعار ده، إشعارات الموبايل شغّالة.', '/');
                Response::json(['ok' => true, 'sent' => $n, 'devices' => WebPush::devices($user['id'])]);
            default:
                throw new HttpError(422, 'bad_action', 'إجراء غير معروف.');
        }
        Response::json(['ok' => true, 'devices' => WebPush::devices($user['id'])]);
    }

    // ------------------------------------------------------------------ activity

    public static function activityReport(Request $req): never
    {
        $user = Auth::requireUser();
        Activity::report($req, $user, $req->json());
        Response::json(['ok' => true]);
    }

    public static function activity(Request $req): never
    {
        $user = Auth::requireUser();
        self::team($user);
        $q = $req->query;
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('Africa/Cairo')))->format('Y-m-d');
        $list = Activity::sessions((string)($q['from'] ?? $today), (string)($q['to'] ?? $today), (string)($q['user'] ?? ''));
        if (empty($q['events'])) {
            foreach ($list as &$s) {
                unset($s['events']);
            }
        }
        Response::json(['ok' => true, 'sessions' => $list, 'online' => Activity::online(), 'users' => Database::all('SELECT id, name FROM users WHERE arch = 0 ORDER BY name')]);
    }

    // ------------------------------------------------------------------ tickets

    public static function tickets(Request $req): never
    {
        $user = Auth::requireUser();
        Response::json([
            'ok' => true, 'list' => Tickets::list($user, (string)($req->query['status'] ?? '')),
            'types' => Tickets::TYPES, 'follow' => Tickets::FOLLOW, 'outcomes' => Tickets::OUTCOMES, 'sections' => Tickets::SECTIONS, 'newTypes' => Tickets::NEW_TYPES, 'closeWith' => Tickets::CLOSE_WITH,
            'manager' => Tickets::manager($user), 'canOpen' => Tickets::canOpen($user),
            'people' => Database::all('SELECT id, name FROM users WHERE active = 1 AND arch = 0 ORDER BY name'),
        ]);
    }

    public static function ticketsAct(Request $req): never
    {
        $user = Auth::requireUser();
        $b = $req->json();
        $action = (string)($b['action'] ?? '');
        if ($action === 'create') {
            Response::json(['ok' => true, 'ticket' => Tickets::create($user, (array)($b['t'] ?? []), !empty($b['force']))], 201);
        }
        Response::json(['ok' => true, 'ticket' => Tickets::act($user, (int)($b['id'] ?? 0), $action, $b)]);
    }

    // ------------------------------------------------------------------ attendance

    public static function attendance(Request $req): never
    {
        $user = Auth::requireUser();
        $manager = Permissions::can($user, 'team');
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('Africa/Cairo')))->format('Y-m-d');
        $from = (string)($req->query['from'] ?? substr($today, 0, 8) . '01');
        $to = (string)($req->query['to'] ?? $today);
        Response::json(['ok' => true, 'me' => Attendance::me($user), 'manager' => $manager] + Attendance::report($user, $manager, $from, $to)
            + ($manager ? ['settings' => Attendance::settings(), 'devices' => self::devices(), 'seen' => self::seen()] : ['devices' => self::myDevices($user['id'])]));
    }

    /** Check in / out and "far from work" alerts go out right after the answer, not at the next cron run. */
    private static function sendNoticesAfter(): void
    {
        register_shutdown_function(static function (): void {
            if (function_exists('fastcgi_finish_request')) {
                fastcgi_finish_request();
            }
            try {
                Notify::deliver(20);
            } catch (\Throwable $e) {
                error_log('[femini] notices: ' . $e->getMessage());
            }
        });
    }

    private static function myDevices(string $uid): array
    {
        return Database::all('SELECT cred_id AS id, user_id AS user, device, created_at AS at, last_at AS used FROM webauthn_creds WHERE user_id = ? ORDER BY created_at', [$uid]);
    }

    private static function devices(): array
    {
        return Database::all('SELECT c.cred_id AS id, c.user_id AS user, u.name, c.device, c.created_at AS at, c.last_at AS used FROM webauthn_creds c JOIN users u ON u.id = c.user_id ORDER BY u.name, c.created_at');
    }

    /** Every phone / computer each person opened the system from (from the activity log), newest first. */
    private static function seen(): array
    {
        return array_map(static fn($r) => ['user' => $r['user_id'], 'name' => $r['name'], 'device' => $r['device'], 'first' => gmdate('c', strtotime($r['first'] . ' UTC')),
            'last' => gmdate('c', strtotime($r['last'] . ' UTC')), 'times' => (int)$r['times'], 'ips' => (int)$r['ips']],
            Database::all('SELECT s.user_id, u.name, s.device, MIN(s.started_at) AS first, MAX(s.last_at) AS last, COUNT(*) AS times, COUNT(DISTINCT s.ip) AS ips
                FROM activity_sessions s JOIN users u ON u.id = s.user_id GROUP BY s.user_id, u.name, s.device ORDER BY u.name, last DESC'));
    }

    public static function attendanceAct(Request $req): never
    {
        $user = Auth::requireUser();
        $b = $req->json();
        $action = (string)($b['action'] ?? '');
        switch ($action) {
            case 'in':
            case 'out':
                $bio = false;
                if (is_array($b['bio'] ?? null)) {
                    WebAuthn::verify($req, $user, $b['bio']);
                    $bio = true;
                }
                $loc = is_array($b['loc'] ?? null) ? $b['loc'] : null;
                $out = ['ok' => true] + Attendance::punch($user['id'], $action, $bio, 'app', $loc) + ['me' => Attendance::me($user)];
                self::sendNoticesAfter();
                Response::json($out);
            case 'where':   // the open app's location while checked in (only when a workplace is set)
                $at = Attendance::track($user['id'], (array)($b['loc'] ?? []));
                self::sendNoticesAfter();
                Response::json(['ok' => true, 'at' => $at, 'track' => Attendance::wantsLocation($user['id'])]);
            case 'bioOptions':
                Response::json(['ok' => true, 'options' => ($b['purpose'] ?? '') === 'register' ? WebAuthn::registerOptions($req, $user) : WebAuthn::punchOptions($req, $user)]);
            case 'bioRegister':
                WebAuthn::register($req, $user, (array)($b['cred'] ?? []));
                Response::json(['ok' => true, 'me' => Attendance::me($user)]);
            case 'bioRemove':   // one phone: the person's own, or anyone's for a manager
                $cred = Database::one('SELECT user_id FROM webauthn_creds WHERE cred_id = ?', [(string)($b['id'] ?? '')]);
                if ($cred === null) {
                    throw new HttpError(404, 'not_found', 'الموبايل ده مش متسجّل.');
                }
                if ($cred['user_id'] !== $user['id']) {
                    self::team($user);
                }
                Database::run('DELETE FROM webauthn_creds WHERE cred_id = ?', [(string)$b['id']]);
                Response::json(['ok' => true, 'devices' => Permissions::can($user, 'team') ? self::devices() : self::myDevices($user['id'])]);
            case 'bioReset':
                self::team($user);
                $uid = (string)($b['user'] ?? '');
                Database::run('DELETE FROM webauthn_creds WHERE user_id = ?', [$uid]);
                Response::json(['ok' => true, 'devices' => self::devices()]);
            case 'fix':
                self::team($user);
                Response::json(['ok' => true, 'rec' => Attendance::fix($user, (string)($b['user'] ?? ''), (string)($b['day'] ?? ''), (string)($b['in'] ?? ''), (string)($b['out'] ?? ''), (string)($b['note'] ?? ''))]);
            case 'settings':
                self::team($user);
                Response::json(['ok' => true, 'settings' => Attendance::saveSettings((array)($b['settings'] ?? []))]);
        }
        throw new HttpError(422, 'bad_action', 'إجراء غير معروف.');
    }

    // ------------------------------------------------------------------ overview

    public static function overview(Request $req): never
    {
        $user = Auth::requireUser();
        $isAdmin = Permissions::isAdmin($user);
        $team = Permissions::can($user, 'team');
        $tk = Database::one("SELECT COUNT(*) AS open, SUM(owner_id = ?) AS mine, SUM(updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 DAY)) AS stale, MIN(created_at) AS oldest FROM tickets WHERE status = 'open'", [$user['id']]);
        $out = [
            'ok' => true,
            'tickets' => ['open' => (int)$tk['open'], 'mine' => (int)$tk['mine'], 'stale' => (int)$tk['stale'],
                          'oldestDays' => $tk['oldest'] ? (int)floor((time() - strtotime($tk['oldest'] . ' UTC')) / 86400) : 0],
            'attendance' => Attendance::me($user),
            'targets' => Kv::get('targets', (object)[]),
            'telegram' => Telegram::status($user['id']),
        ];
        if ($team) {
            $today = (new \DateTimeImmutable('now', new \DateTimeZone('Africa/Cairo')))->format('Y-m-d');
            $r = Attendance::report($user, true, $today, $today);
            $out['team'] = ['in' => count(array_filter($r['days'], static fn($d) => $d['in'] !== null)), 'late' => count(array_filter($r['days'], static fn($d) => $d['late'] > 0)),
                            'tracked' => count($r['totals']), 'out' => count(array_filter($r['days'], static fn($d) => $d['out'] !== null))];
        }
        if ($isAdmin) {
            $points = Restore::points();
            $daily = array_values(array_filter($points, static fn($p) => str_starts_with($p['name'], 'daily-')));
            $out['admin'] = [
                'pending' => Deploy::pending(), 'commit' => Deploy::commit(),
                'backup' => ['last' => Kv::get('backup.last'), 'daily' => count($daily), 'newest' => $daily[0]['name'] ?? null],
                'cron' => (int)Kv::get('tick.cron', 0), 'telegramReady' => Telegram::configured(),
            ];
        }
        Response::json($out);
    }

    public static function targets(Request $req): never
    {
        $user = Auth::requireUser();
        self::admin($user);
        $in = (array)($req->json()['targets'] ?? []);
        $clean = [];
        foreach ($in as $k => $v) {
            if (is_string($k) && preg_match('/^[a-z][a-zA-Z]{1,30}$/', $k) && is_numeric($v)) {
                $clean[$k] = round((float)$v, 2);
            }
        }
        Kv::set('targets', (object)$clean);
        Response::json(['ok' => true, 'targets' => (object)$clean]);
    }

    // ------------------------------------------------------------------ AI assistants

    public static function ai(Request $req): never
    {
        $user = Auth::requireUser();
        self::admin($user);
        Response::json(['ok' => true, 'keys' => Ai::list(), 'base' => 'https://' . strtolower((string)$req->header('Host')) . '/api/mcp/']);
    }

    public static function aiAct(Request $req): never
    {
        $user = Auth::requireUser();
        self::admin($user);
        $b = $req->json();
        switch ((string)($b['action'] ?? '')) {
            case 'create':
                $k = Ai::create($user, (string)($b['label'] ?? ''));
                Response::json(['ok' => true, 'url' => 'https://' . strtolower((string)$req->header('Host')) . '/api/mcp/' . $k['key'], 'key' => $k['key'], 'keys' => Ai::list()]);
            case 'revoke':
                Ai::revoke((int)($b['id'] ?? 0));
                Response::json(['ok' => true, 'keys' => Ai::list()]);
        }
        throw new HttpError(422, 'bad_action', 'إجراء غير معروف.');
    }

    public static function mcp(Request $req, array $p = []): never
    {
        Ai::handle($req, (string)($p['key'] ?? ''));
    }
}
