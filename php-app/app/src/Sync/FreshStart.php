<?php
declare(strict_types=1);

namespace Femini\Sync;

use Femini\Database;

/**
 * «بداية جديدة»: the whole system starts again as if new, with nothing deleted.
 *
 *  - Everything as it is now is kept first in a copy on the server (archive-….json.gz, never removed by the daily
 *    rotation): Settings › نسخ الأمان can put it all back, or download it.
 *  - The stock stays: every item's pieces in every state (ready, cleaning, at the factory, scrap, lost) come back as the
 *    opening balance («رصيد افتتاحي»), dated today.
 *  - Every pickup with its orders goes to the archive, marked «fresh»: hidden everywhere (not even in the ledger's archive
 *    list, and it cannot be restored), but a customer return finds its order there, as before. An order that already
 *    came back keeps that mark, so it is never returned twice.
 *  - Documents, drafts, day closes, production orders, factory deliveries, settlements and closed holds go (they are in
 *    the copy). Open holds stay: their pieces are still out and come back on them.
 *  - Kept as they are: the catalog, settings, users and roles, shops, employees, supplies, old pickups (returns' reference),
 *    Amazon / noon recipes and the sheet lines already posted (so a sheet is never posted twice), the closed-day lock and
 *    every counter (document and move numbers are never reused).
 *
 * It runs through Restore::run, so it is one transaction, refreshes every open page, and can itself be undone.
 */
final class FreshStart
{
    public const INSIDE = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST'];

    /** What it would do, for the screen to show before anything is done. */
    public static function preview(): array
    {
        $bal = self::balances();
        $pieces = [];
        foreach ($bal as $locs) {
            foreach ($locs as $loc => $q) {
                $pieces[$loc] = ($pieces[$loc] ?? 0) + $q;
            }
        }
        return [
            'moves' => (int)Database::value('SELECT COUNT(*) FROM moves'),
            'docs' => (int)Database::value('SELECT COUNT(*) FROM docs WHERE gone = 0'),
            'pickups' => (int)Database::value('SELECT COUNT(*) FROM pickups WHERE gone = 0'),
            'orders' => (int)Database::value('SELECT COUNT(*) FROM orders WHERE gone = 0'),
            'skus' => count($bal),
            'pieces' => $pieces,
        ];
    }

    /** @return array{summary:array,safety:string,rev:int,files:int,opening:int} */
    public static function run(array $user): array
    {
        @set_time_limit(300);
        $S = Snapshot::build($user)['state'];
        $now = gmdate('c');
        $nowMs = (int)(microtime(true) * 1000);
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('Africa/Cairo')))->format('Y-m-d');
        $tag = 'fresh-' . $today;

        // the opening balance: one move per item and state, numbered after every move there ever was
        $mid = max((int)($S['mid'] ?? 1), (int)Database::value('SELECT COALESCE(MAX(id), 0) + 1 FROM moves'));
        $moves = [];
        foreach (self::balances() as $sku => $locs) {
            foreach ($locs as $loc => $q) {
                $moves[] = ['id' => $mid++, 't' => $nowMs, 'date' => $today, 'sku' => (string)$sku, 'q' => abs($q),
                    'from' => $q > 0 ? 'EXT_OPEN' : $loc, 'to' => $q > 0 ? $loc : 'EXT_OPEN', 'type' => 'OPN', 'doc' => 'OPN-' . $today,
                    'by' => 'النظام', 'note' => 'رصيد افتتاحي (بداية جديدة)'];
            }
        }

        // every pickup and its orders to the archive (hidden: a reference for customer returns only). Rows are kept as the
        // server holds them (objects: an empty {} must stay an object)
        $arch = [];
        foreach ($S['archPk'] as $a) {
            $a = clone $a;
            $a->fresh ??= $tag;
            $arch[] = $a;
        }
        $byPk = [];
        foreach ($S['orders'] as $o) {
            $byPk[(string)($o->pk ?? '')][] = $o;
        }
        $taken = [];
        foreach ($arch as $a) {
            $taken[(string)($a->p->id ?? '')] = true;
        }
        foreach ($S['pickups'] as $p) {
            $id = (string)($p->id ?? '');
            if (isset($taken[$id])) {
                continue;
            }
            $taken[$id] = true;
            $arch[] = ['p' => $p, 'orders' => $byPk[$id] ?? [], 'by' => 'النظام', 'at' => $now, 'fresh' => $tag];
            unset($byPk[$id]);
        }
        foreach ($byPk as $pk => $orders) {   // orders whose pickup is not there (should not happen): kept under their pickup's id
            $id = $pk !== '' && !isset($taken[$pk]) ? (string)$pk : 'X' . $today . '-' . count($arch);
            $taken[$id] = true;
            $arch[] = ['p' => ['id' => $id, 'label' => 'أوردرات قديمة', 'date' => $today], 'orders' => $orders, 'by' => 'النظام', 'at' => $now, 'fresh' => $tag];
        }

        // an order that already came back (a confirmed return names it) carries that mark into the archive, even when the
        // order itself was not marked (pickups archived before their return): the return documents go, the mark stays
        $back = [];
        foreach ($S['docs'] as $d) {
            if (($d->type ?? '') === 'RTN' && ($d->status ?? '') === 'done') {
                foreach ((array)($d->hdr->refs ?? []) as $ref) {
                    $back[(string)$ref] ??= ['doc' => (string)($d->no ?? ''), 'date' => (string)($d->date ?? $today)];
                }
            }
        }
        foreach ($arch as $i => $a) {
            $a = (object)$a;
            $orders = [];
            foreach ((array)($a->orders ?? []) as $o) {
                $o = clone (object)$o;
                if (empty($o->rt) && isset($back[(string)($o->ref ?? '')])) {
                    $o->rt = (object)($back[(string)$o->ref] + ['exp' => count((array)($o->lines ?? []))]);
                }
                $orders[] = $o;
            }
            $a->orders = $orders;
            $arch[$i] = $a;
        }

        $S['moves'] = $moves;
        $S['mid'] = $mid;
        $S['archPk'] = $arch;
        $S['holds'] = array_values(array_filter($S['holds'], static fn($h) => ($h->status ?? '') === 'open'));
        foreach (['docs', 'pickups', 'orders', 'closes', 'archDocs', 'settles', 'mfg', 'fdel'] as $k) {
            $S[$k] = [];
        }
        unset($S['audit'], $S['roles'], $S['users'], $S['cur'], $S['actor']);

        $b = json_decode((string)json_encode(['app' => 'femini-stock', 'at' => $nowMs, 'source' => 'fresh-start', 'state' => $S, 'files' => []],
            JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION));
        $r = Restore::run($b, $user, 'بداية جديدة (أرشفة كل حاجة)', 'archive');
        return $r + ['opening' => count($moves)];
    }

    /** Each item's pieces in each state, from every move. @return array<string,array<string,int>> */
    private static function balances(): array
    {
        $in = implode(',', array_fill(0, count(self::INSIDE), '?'));
        $rows = Database::all(
            "SELECT sku, loc, SUM(q) AS q FROM (
                SELECT sku, to_loc AS loc, q FROM moves WHERE to_loc IN ($in)
                UNION ALL SELECT sku, from_loc AS loc, -q FROM moves WHERE from_loc IN ($in)
             ) x GROUP BY sku, loc HAVING SUM(q) <> 0 ORDER BY sku, loc",
            [...self::INSIDE, ...self::INSIDE]
        );
        $out = [];
        foreach ($rows as $r) {
            $out[(string)$r['sku']][(string)$r['loc']] = (int)$r['q'];
        }
        return $out;
    }
}
