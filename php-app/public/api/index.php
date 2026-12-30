<?php
declare(strict_types=1);

/**
 * API front controller. All /api/* requests land here (see public/.htaccess).
 * Controllers throw HttpError; this file turns every failure into JSON and never leaks internals.
 */

require dirname(__DIR__, 2) . '/app/bootstrap.php';

use Femini\Auth\Auth;
use Femini\Config;
use Femini\Deploy;
use Femini\Controllers\AuthController;
use Femini\Controllers\FilesController;
use Femini\Controllers\MarketController;
use Femini\Controllers\OpsController;
use Femini\Controllers\RestoreController;
use Femini\Controllers\SyncController;
use Femini\Controllers\UsersController;
use Femini\Http\HttpError;
use Femini\Http\Request;
use Femini\Http\Response;
use Femini\Http\Router;
use Femini\Http\SecurityHeaders;

/** POST endpoints without the session's CSRF token. Their handlers never read the session; each checks its own secret. */
const CSRF_FREE = ['/api/auth/login', '/api/deploy/migrate', '/api/telegram/hook', '/api/inbox/hook', '/api/mcp'];

try {
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 64 * 1024 * 1024) {
        throw new HttpError(413, 'too_large', 'الطلب كبير قوي.');
    }
    $req = Request::fromGlobals();
    SecurityHeaders::api($req);
    Auth::startSession($req);

    $router = new Router();
    $router->add('GET',  '/api/health',            static fn() => Response::json(['ok' => true, 'time' => gmdate('c'), 'commit' => Deploy::commit(), 'pending' => count(Deploy::pending())]));
    // the deploy job (GitHub Actions) after cPanel pulled the new code: Bearer deploy.key from config.php
    $router->add('POST', '/api/deploy/migrate',    static function (Request $r) { Deploy::requireKey($r); Response::json(['ok' => true, 'applied' => Deploy::migrate(), 'commit' => Deploy::commit()]); });
    // the same from Settings, for an admin (when the deploy job is not set up)
    $router->add('GET',  '/api/admin/migrations',  static function () { Auth::requirePermission(Auth::requireUser(), '*'); Response::json(['ok' => true, 'pending' => Deploy::pending(), 'commit' => Deploy::commit()]); });
    $router->add('POST', '/api/admin/migrations',  static function () { Auth::requirePermission(Auth::requireUser(), '*'); Response::json(['ok' => true, 'applied' => Deploy::migrate()]); });
    $router->add('POST', '/api/auth/login',        [AuthController::class, 'login']);
    $router->add('POST', '/api/auth/logout',       [AuthController::class, 'logout']);
    $router->add('GET',  '/api/auth/me',           [AuthController::class, 'me']);
    $router->add('GET',  '/api/sync/pull',         [SyncController::class, 'pull']);
    $router->add('GET',  '/api/sync/rev',          [SyncController::class, 'rev']);
    $router->add('POST', '/api/sync/push',         [SyncController::class, 'push']);
    $router->add('GET',  '/api/users',             [UsersController::class, 'index']);
    $router->add('POST', '/api/users',             [UsersController::class, 'create']);
    $router->add('PATCH', '/api/users/{id}',       [UsersController::class, 'update']);
    $router->add('POST', '/api/users/{id}/password', [UsersController::class, 'password']);
    $router->add('GET',  '/api/users/{id}/devices', [UsersController::class, 'devices']);
    $router->add('POST', '/api/users/{id}/devices/logout', [UsersController::class, 'devicesLogout']);
    $router->add('PUT',  '/api/roles/{id}',        [UsersController::class, 'role']);
    $router->add('POST', '/api/files',             [FilesController::class, 'upload']);
    $router->add('GET',  '/api/files',             [FilesController::class, 'index']);
    $router->add('GET',  '/api/files/pack',        [FilesController::class, 'pack']);   // before {id}
    $router->add('GET',  '/api/files/{id}',        [FilesController::class, 'download']);
    $router->add('POST', '/api/admin/restore',     [RestoreController::class, 'restore']);
    $router->add('POST', '/api/admin/restore/part', [RestoreController::class, 'part']);
    $router->add('GET',  '/api/admin/restore/points', [RestoreController::class, 'points']);
    $router->add('POST', '/api/admin/restore/undo', [RestoreController::class, 'undo']);
    $router->add('GET',  '/api/admin/restore/points/{name}', [RestoreController::class, 'download']);
    $router->add('GET',  '/api/admin/fresh-start', [RestoreController::class, 'freshPreview']);
    $router->add('POST', '/api/admin/fresh-start', [RestoreController::class, 'fresh']);
    $router->add('POST', '/api/admin/backup',      [RestoreController::class, 'backupNow']);
    $router->add('GET',  '/api/market/orders',     [MarketController::class, 'orders']);
    $router->add('GET',  '/api/market/orders/{ch}/{order}', [MarketController::class, 'order']);
    $router->add('GET',  '/api/market/sheets',     [MarketController::class, 'sheets']);
    // operations features (app/src/Ops): notifications, Telegram, phone push, activity, tickets, attendance, overview, AI access
    $router->add('POST', '/api/inbox/hook',        [OpsController::class, 'inboxHook']);
    $router->add('GET',  '/api/inbox',             [OpsController::class, 'inbox']);
    $router->add('POST', '/api/inbox',             [OpsController::class, 'inboxAct']);
    $router->add('GET',  '/api/notices',           [OpsController::class, 'notices']);
    $router->add('POST', '/api/notices',           [OpsController::class, 'noticesSeen']);
    $router->add('GET',  '/api/telegram',          [OpsController::class, 'telegram']);
    $router->add('POST', '/api/telegram',          [OpsController::class, 'telegramAct']);
    $router->add('POST', '/api/telegram/hook',     [OpsController::class, 'telegramHook']);
    $router->add('GET',  '/api/push',              [OpsController::class, 'push']);
    $router->add('POST', '/api/push',              [OpsController::class, 'pushAct']);
    $router->add('GET',  '/api/activity',          [OpsController::class, 'activity']);
    $router->add('POST', '/api/activity',          [OpsController::class, 'activityReport']);
    $router->add('GET',  '/api/tickets',           [OpsController::class, 'tickets']);
    $router->add('POST', '/api/tickets',           [OpsController::class, 'ticketsAct']);
    $router->add('GET',  '/api/attendance',        [OpsController::class, 'attendance']);
    $router->add('POST', '/api/attendance',        [OpsController::class, 'attendanceAct']);
    $router->add('GET',  '/api/overview',          [OpsController::class, 'overview']);
    $router->add('POST', '/api/overview/targets',  [OpsController::class, 'targets']);
    $router->add('GET',  '/api/ai',                [OpsController::class, 'ai']);
    $router->add('POST', '/api/ai',                [OpsController::class, 'aiAct']);
    $router->add('POST', '/api/mcp',               [OpsController::class, 'mcp']);
    $router->add('GET',  '/api/mcp',               [OpsController::class, 'mcp']);
    $router->add('POST', '/api/mcp/{key}',         [OpsController::class, 'mcp']);
    $router->add('GET',  '/api/mcp/{key}',         [OpsController::class, 'mcp']);

    Auth::checkOrigin($req);
    // Login has no session yet; the others are called by machines that prove themselves another way
    // (the deploy key, Telegram's webhook secret, an AI assistant's key) and never use the browser's session cookie.
    if (!in_array(rtrim($req->path, '/'), CSRF_FREE, true) && !str_starts_with($req->path, '/api/mcp/')) {
        Auth::checkCsrf($req);
    }
    $router->dispatch($req);
} catch (HttpError $e) {
    Response::error($e->status, $e->errorCode, $e->getMessage(), $e->extra);
} catch (\Throwable $e) {
    error_log('[femini] ' . $e::class . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    $msg = Config::get('app.debug', false) ? $e->getMessage() : 'حصل خطأ في السيرفر.';
    Response::error(500, 'server_error', $msg);
}
