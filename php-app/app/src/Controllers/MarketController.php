<?php
declare(strict_types=1);

namespace Femini\Controllers;

use Femini\Auth\Auth;
use Femini\Auth\Permissions;
use Femini\Http\Request;
use Femini\Http\Response;
use Femini\Http\HttpError;
use Femini\Market\MarketOrders;
use Femini\Market\SalesSheet;

/** GET /api/market/sheets: the Amazon / noon sales copy (see SalesSheet). ?fresh=1 reads the sheet now. Signed-in users only. */
final class MarketController
{
    public static function sheets(Request $req): never
    {
        Auth::requireUser();
        Response::json(['ok' => true] + SalesSheet::get(($req->query['fresh'] ?? '') === '1'));
    }

    /** GET /api/market/orders?q=&ch=&limit=: the Amazon / noon orders kept on the server, newest first */
    public static function orders(Request $req): never
    {
        $user = Auth::requireUser();
        Response::json(['ok' => true, 'orders' => MarketOrders::list(trim((string)($req->query['q'] ?? '')), (string)($req->query['ch'] ?? ''), (int)($req->query['limit'] ?? 200), Permissions::can($user, 'money'))]);
    }

    /** GET /api/market/orders/{ch}/{order}: one order with every line, every kept column and its whole history */
    public static function order(Request $req, array $p): never
    {
        $user = Auth::requireUser();
        $o = MarketOrders::one(strtoupper((string)($p['ch'] ?? '')), (string)($p['order'] ?? ''), Permissions::can($user, 'money'));
        if ($o === null) {
            throw new HttpError(404, 'not_found', 'الأوردر ده مش متسجل.');
        }
        Response::json(['ok' => true, 'order' => $o]);
    }
}
