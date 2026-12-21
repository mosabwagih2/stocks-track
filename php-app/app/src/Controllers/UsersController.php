<?php
declare(strict_types=1);

namespace Femini\Controllers;

use Femini\Auth\Auth;
use Femini\Database;
use Femini\Auth\Permissions;
use Femini\Auth\UserRepository;
use Femini\Http\HttpError;
use Femini\Http\Request;
use Femini\Http\Response;

/** User administration. Needs the "users" permission. Users are archived, never deleted. */
final class UsersController
{
    public static function index(Request $req): never
    {
        $me = Auth::requireUser();
        Auth::requirePermission($me, 'users');
        $users = UserRepository::all(); $roles = UserRepository::roles();
        if (!Permissions::isAdmin($me)) {   // the admin's role and accounts do not exist for anyone else
            $users = array_values(array_filter($users, static fn(array $u) => !UserRepository::isAdminRole($u['role'])));
            $roles = array_filter($roles, static fn(array $r) => !in_array('*', $r['perms'], true));
            $roles = array_map(static fn(array $r) => ['perms' => Permissions::shownTo($me, $r['perms'])] + $r, $roles);   // «صفحة التصنيع»: the admin's to see
        }
        Response::json(['ok' => true, 'users' => $users, 'roles' => $roles]);
    }

    /** Managing the admin role, or an admin account, is for admins only (the "users" permission is not enough). */
    private static function guardAdminTarget(array $me, ?string $targetUserId, ?string $newRole): void
    {
        if (Permissions::isAdmin($me)) {
            return;
        }
        if (($newRole !== null && UserRepository::isAdminRole($newRole)) || ($targetUserId !== null && UserRepository::isAdminUser($targetUserId))) {
            throw new HttpError(403, 'admin_only', 'دورك مش بيسمح بالإجراء ده.');
        }
    }

    public static function create(Request $req): never
    {
        $me = Auth::requireUser();
        Auth::requirePermission($me, 'users');
        $b = $req->json();
        self::guardAdminTarget($me, null, (string)($b['role'] ?? 'pack'));
        $id = UserRepository::create((string)($b['username'] ?? ''), (string)($b['name'] ?? ''), (string)($b['role'] ?? 'pack'), isset($b['password']) ? (string)$b['password'] : null);
        Response::json(['ok' => true, 'id' => $id], 201);
    }

    public static function update(Request $req, array $p): never
    {
        $me = Auth::requireUser();
        Auth::requirePermission($me, 'users');
        $b = $req->json();
        self::guardAdminTarget($me, $p['id'], isset($b['role']) ? (string)$b['role'] : null);
        UserRepository::update($p['id'], $b);
        Response::json(['ok' => true]);
    }

    /**
     * Own password: the current password is required. Someone else's: needs the "users" permission (admin reset).
     * Every other session of that user ends (the version in the session no longer matches).
     */
    public static function password(Request $req, array $p): never
    {
        $me = Auth::requireUser();
        $b = $req->json();
        $self = $me['id'] === $p['id'];
        if ($self) {
            if (!UserRepository::checkPassword($me['id'], (string)($b['current'] ?? ''))) {
                throw new HttpError(403, 'bad_current', 'كلمة السر الحالية غلط.');
            }
        } else {
            Auth::requirePermission($me, 'users');
            self::guardAdminTarget($me, $p['id'], null);
        }
        $version = UserRepository::setPassword($p['id'], (string)($b['password'] ?? ''));
        if ($self) {
            Auth::passwordChanged($version);     // keep this browser signed in; all others are signed out
        }
        Auth::endDevices($p['id'], null, $self ? Auth::deviceId() : null, 'تغيير كلمة السر');
        Response::json(['ok' => true]);
    }

    /**
     * GET /api/users/{id}/devices: the browsers signed in to an account (newest first), and which one is this one.
     * Own account: anyone. Someone else's: the "users" permission (an admin account: admins only).
     */
    public static function devices(Request $req, array $p): never
    {
        $me = Auth::requireUser();
        if ($me['id'] !== $p['id']) {
            Auth::requirePermission($me, 'users');
            self::guardAdminTarget($me, $p['id'], null);
        }
        $rows = Database::all(
            'SELECT d.id, d.device, d.ip, d.created_at, d.last_seen, r.expires_at AS kept
               FROM login_devices d LEFT JOIN login_remember r ON r.device_id = d.id AND r.expires_at > UTC_TIMESTAMP()
              WHERE d.user_id = ? AND d.ended_at IS NULL AND (d.last_seen > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY) OR r.device_id IS NOT NULL)
              ORDER BY d.last_seen DESC',
            [$p['id']]
        );
        $mine = Auth::deviceId();
        $out = array_map(static fn(array $r) => [
            'id' => $r['id'], 'device' => $r['device'], 'ip' => $r['ip'],
            'since' => str_replace(' ', 'T', (string)$r['created_at']) . 'Z', 'seen' => str_replace(' ', 'T', (string)$r['last_seen']) . 'Z',
            'current' => $r['id'] === $mine,
            'kept' => $r['kept'] === null ? null : str_replace(' ', 'T', (string)$r['kept']) . 'Z',   // «افتكرني»: until when
        ], $rows);
        Response::json(['ok' => true, 'devices' => $out]);
    }

    /** POST /api/users/{id}/devices/logout {device?: id}: signs one browser of the account out, or every other one (no id). */
    public static function devicesLogout(Request $req, array $p): never
    {
        $me = Auth::requireUser();
        if ($me['id'] !== $p['id']) {
            Auth::requirePermission($me, 'users');
            self::guardAdminTarget($me, $p['id'], null);
        }
        $one = $req->json()['device'] ?? null;
        $n = Auth::endDevices($p['id'], is_string($one) && $one !== '' ? $one : null, $one ? null : ($me['id'] === $p['id'] ? Auth::deviceId() : null), 'خروج بواسطة ' . $me['name']);
        Response::json(['ok' => true, 'ended' => $n]);
    }

    /** PUT /api/roles/{id} {perms:[...]} */
    public static function role(Request $req, array $p): never
    {
        $me = Auth::requireUser();
        if (!Permissions::isAdmin($me)) {      // changing what a role may do is an admin decision
            throw new HttpError(403, 'admin_only', 'دورك مش بيسمح بتعديل صلاحيات الأدوار.');
        }
        UserRepository::setRolePerms($p['id'], (array)($req->json()['perms'] ?? []));
        Response::json(['ok' => true]);
    }
}
