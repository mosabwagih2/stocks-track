<?php
declare(strict_types=1);

namespace Femini\Controllers;

use Femini\Auth\Auth;
use Femini\Files\FileStore;
use Femini\Http\Request;
use Femini\Http\Response;
use Femini\Sync\Snapshot;
use Femini\Sync\SyncService;

final class SyncController
{
    public static function pull(Request $req): never
    {
        $user = Auth::requireUser();
        $since = max(0, (int)($req->query['since'] ?? 0));
        $data = (new SyncService($user))->pull($since);
        $data['ok'] = true;
        $data['meta'] = (object)$data['meta'];   // an empty map must be {} in JSON
        $data['files'] = FileStore::index(max(0, (int)($req->query['fileSince'] ?? 0)), $user);
        $data['users'] = Snapshot::usersForApp($user);
        $data['roles'] = Snapshot::rolesForApp($user);
        Response::json($data);
    }

    /** Only the current revision: every open page asks this every few seconds and pulls only when it moved. */
    public static function rev(Request $req): never
    {
        Auth::requireUser();
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();   // never hold the session lock for a poll
        }
        Response::json(['ok' => true, 'rev' => (int)\Femini\Database::value('SELECT rev FROM sync_state WHERE id = 1')]);
    }

    public static function push(Request $req): never
    {
        $user = Auth::requireUser();
        $result = (new SyncService($user))->push($req->jsonObject());
        Response::json(['ok' => true] + $result);
    }
}
