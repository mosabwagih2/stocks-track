<?php
declare(strict_types=1);

namespace Femini\Controllers;

use Femini\Auth\Auth;
use Femini\Http\Request;
use Femini\Http\Response;
use Femini\Market\SalesSheet;

/** GET /api/market/sheets: the Amazon / noon sales copy (see SalesSheet). ?fresh=1 reads the sheet now. Signed-in users only. */
final class MarketController
{
    public static function sheets(Request $req): never
    {
        Auth::requireUser();
        Response::json(['ok' => true] + SalesSheet::get(($req->query['fresh'] ?? '') === '1'));
    }
}
