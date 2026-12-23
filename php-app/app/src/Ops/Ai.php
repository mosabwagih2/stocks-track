<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Auth\Permissions;
use Femini\Database;
use Femini\Http\HttpError;
use Femini\Http\Request;
use Femini\Http\Response;

/**
 * AI assistants (Claude, ChatGPT, or any app that speaks MCP) read the stock — read only, nothing is ever changed.
 * An admin makes a link in Settings: https://<site>/api/mcp/<key>. It is pasted once as a "custom connector" in
 * Claude (Settings → Connectors) or ChatGPT (Settings → Connectors / developer mode). The key can also be sent as
 * "Authorization: Bearer <key>" to https://<site>/api/mcp. Only a SHA-256 of the key is kept; a key acts as the account
 * that made it (money figures only if that account may see money) and can be switched off at any time.
 * Protocol: MCP over Streamable HTTP, answered as plain JSON (JSON-RPC 2.0), no server-sent events.
 */
final class Ai
{
    private const PROTOCOL = '2025-06-18';

    // ---------------------------------------------------------------- keys

    public static function create(array $user, string $label): array
    {
        $key = 'fmk_' . rtrim(strtr(base64_encode(random_bytes(30)), '+/', '-_'), '=');
        Database::run('INSERT INTO ai_keys (user_id, key_hash, label, created_at) VALUES (?,?,?,UTC_TIMESTAMP())',
            [$user['id'], hash('sha256', $key), mb_substr(trim($label) !== '' ? trim($label) : 'رابط الذكاء الاصطناعي', 0, 80)]);
        return ['id' => (int)Database::pdo()->lastInsertId(), 'key' => $key];
    }

    public static function list(): array
    {
        return array_map(static fn($r) => [
            'id' => (int)$r['id'], 'label' => $r['label'], 'by' => $r['name'], 'createdAt' => gmdate('c', strtotime($r['created_at'] . ' UTC')),
            'lastAt' => $r['last_at'] ? gmdate('c', strtotime($r['last_at'] . ' UTC')) : null,
        ], Database::all('SELECT k.*, u.name FROM ai_keys k JOIN users u ON u.id = k.user_id WHERE k.revoked_at IS NULL ORDER BY k.id DESC'));
    }

    public static function revoke(int $id): void
    {
        Database::run('UPDATE ai_keys SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND revoked_at IS NULL', [$id]);
    }

    /** The account behind a key, or a 401 that looks the same for a wrong and a switched-off key. */
    private static function userFor(string $key): array
    {
        $row = $key === '' ? null : Database::one(
            'SELECT k.id AS kid, k.last_at, u.id, u.username, u.name, u.role_id, r.perms FROM ai_keys k JOIN users u ON u.id = k.user_id JOIN roles r ON r.id = u.role_id
              WHERE k.key_hash = ? AND k.revoked_at IS NULL AND u.active = 1 AND u.arch = 0',
            [hash('sha256', $key)]
        );
        if ($row === null) {
            header('WWW-Authenticate: Bearer');
            throw new HttpError(401, 'bad_key', 'The link is wrong or was switched off.');
        }
        if ($row['last_at'] === null || strtotime($row['last_at'] . ' UTC') < time() - 300) {
            Database::run('UPDATE ai_keys SET last_at = UTC_TIMESTAMP() WHERE id = ?', [$row['kid']]);
        }
        return ['id' => $row['id'], 'username' => $row['username'], 'name' => $row['name'], 'role' => $row['role_id'], 'perms' => json_decode((string)$row['perms'], true) ?: []];
    }

    // ---------------------------------------------------------------- MCP endpoint

    public static function handle(Request $req, string $pathKey): never
    {
        $key = $pathKey !== '' ? $pathKey : (string)preg_replace('/^Bearer\s+/i', '', (string)$req->header('Authorization'));
        if ($req->method === 'GET') {
            header('Allow: POST');
            Response::json(['ok' => false, 'error' => 'method_not_allowed', 'message' => 'MCP: POST JSON-RPC here.'], 405);
        }
        $user = self::userFor($key);
        $msg = json_decode((string)file_get_contents('php://input'), true);
        if (!is_array($msg)) {
            Response::json(['jsonrpc' => '2.0', 'id' => null, 'error' => ['code' => -32700, 'message' => 'Parse error']], 400);
        }
        if (array_is_list($msg)) {   // a batch
            $out = [];
            foreach ($msg as $m) {
                $r = is_array($m) ? self::one($user, $m) : null;
                if ($r !== null) {
                    $out[] = $r;
                }
            }
            $out ? Response::json($out) : self::accepted();
        }
        $r = self::one($user, $msg);
        $r === null ? self::accepted() : Response::json($r);
    }

    private static function accepted(): never
    {
        http_response_code(202);
        exit;
    }

    private static function one(array $user, array $m): ?array
    {
        $id = $m['id'] ?? null;
        $method = (string)($m['method'] ?? '');
        if (!array_key_exists('id', $m)) {
            return null;   // a notification (notifications/initialized …): nothing to answer
        }
        try {
            $result = match ($method) {
                'initialize' => [
                    'protocolVersion' => is_string($m['params']['protocolVersion'] ?? null) ? $m['params']['protocolVersion'] : self::PROTOCOL,
                    'capabilities' => ['tools' => ['listChanged' => false]],
                    'serverInfo' => ['name' => 'femini-stock', 'title' => 'Fémini Stock', 'version' => '2.0'],
                    'instructions' => 'مخزن Fémini (ملابس داخلية نسائية، مصر). قراءة فقط. الأصناف بالكود MODEL-COLOR-SIZE. '
                        . 'الحالات: READY جاهز للبيع، DIRTY هالك نظافة، FACTORY عند المصنع، SCRAP هالك نهائي، LOST مفقود. '
                        . 'التواريخ بتوقيت القاهرة YYYY-MM-DD. مفيش أسماء أو أرقام مشترين في البيانات. '
                        . 'كل صفحة في السيستم ليها أداة بترجع اللي عليها. ابدأ بـ today_page للوضع النهارده، وبـ planner لأي سؤال عن التصنيع أو النواقص أو «لو حصل كذا». '
                        . 'خد الأرقام من الأدوات وما تخمنش. القوائم الطويلة بتيجي على أجزاء: total هو العدد كله، وكمّل بـ offset.',
                ],
                'ping' => (object)[],
                'tools/list' => ['tools' => array_merge(AiPages::factoryOnly($user) ? [] : self::tools(), AiPages::tools($user))],
                'tools/call' => self::call($user, (string)($m['params']['name'] ?? ''), (array)($m['params']['arguments'] ?? [])),
                default => throw new \DomainException('Method not found', -32601),
            };
            return ['jsonrpc' => '2.0', 'id' => $id, 'result' => $result];
        } catch (\DomainException $e) {
            return ['jsonrpc' => '2.0', 'id' => $id, 'error' => ['code' => $e->getCode() ?: -32602, 'message' => $e->getMessage()]];
        } catch (HttpError $e) {
            return ['jsonrpc' => '2.0', 'id' => $id, 'result' => ['content' => [['type' => 'text', 'text' => $e->getMessage()]], 'isError' => true]];
        }
    }

    private static function tools(): array
    {
        $ro = ['readOnlyHint' => true, 'openWorldHint' => false];
        $day = ['type' => 'string', 'description' => 'YYYY-MM-DD (Cairo)'];
        return [
            ['name' => 'stock_balance', 'title' => 'رصيد المخزون', 'annotations' => $ro,
             'description' => 'Current pieces per item code (SKU) and state (READY, DIRTY, FACTORY, SCRAP, LOST). Filter by text in the code (model, colour or size).',
             'inputSchema' => ['type' => 'object', 'properties' => ['query' => ['type' => 'string', 'description' => 'part of the item code, e.g. BR2 or BR2-BLK'], 'state' => ['type' => 'string', 'enum' => ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST']]]]],
            ['name' => 'orders', 'title' => 'أوردرات', 'annotations' => $ro,
             'description' => 'Look up orders by order code or waybill (several at once), or list orders by status. Shows the pieces, the pickup, the status and any open ticket.',
             'inputSchema' => ['type' => 'object', 'properties' => ['codes' => ['type' => 'array', 'items' => ['type' => 'string']], 'status' => ['type' => 'string', 'enum' => ['open', 'done', 'cx']], 'limit' => ['type' => 'integer']]]],
            ['name' => 'day_summary', 'title' => 'ملخص يوم', 'annotations' => $ro,
             'description' => 'What happened in the warehouse on a day (or a period): pieces moved per operation type, and per state.',
             'inputSchema' => ['type' => 'object', 'properties' => ['from' => $day, 'to' => $day]]],
            ['name' => 'movements', 'title' => 'حركات', 'annotations' => $ro,
             'description' => 'The stock ledger lines (every move of pieces) for an item code and/or a period and/or an operation type (RCV, SCN, RTN, SHP, CNT, CXL …). Newest first, at most 300.',
             'inputSchema' => ['type' => 'object', 'properties' => ['sku' => ['type' => 'string'], 'from' => $day, 'to' => $day, 'type' => ['type' => 'string']]]],
            ['name' => 'tickets', 'title' => 'تذاكر الأوردرات', 'annotations' => $ro,
             'description' => 'Order tickets (returns, shipping problems, lost or damaged pieces) with their timeline.',
             'inputSchema' => ['type' => 'object', 'properties' => ['status' => ['type' => 'string', 'enum' => ['open', 'closed']]]]],
            ['name' => 'attendance', 'title' => 'الحضور والانصراف', 'annotations' => $ro,
             'description' => 'Check in / out times, lateness and absences for a period (only for accounts allowed to see the team).',
             'inputSchema' => ['type' => 'object', 'properties' => ['from' => $day, 'to' => $day], 'required' => ['from', 'to']]],
            ['name' => 'search', 'title' => 'بحث', 'annotations' => $ro,
             'description' => 'Search item codes, orders, waybills and tickets by text. Returns ids to read with fetch.',
             'inputSchema' => ['type' => 'object', 'properties' => ['query' => ['type' => 'string']], 'required' => ['query']]],
            ['name' => 'fetch', 'title' => 'اقرأ', 'annotations' => $ro,
             'description' => 'Read one result of search by its id (sku:…, order:…, ticket:…).',
             'inputSchema' => ['type' => 'object', 'properties' => ['id' => ['type' => 'string']], 'required' => ['id']]],
        ];
    }

    private static function text(mixed $data): array
    {
        return ['content' => [['type' => 'text', 'text' => json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT)]], 'structuredContent' => is_array($data) && !array_is_list($data) ? $data : ['items' => $data]];
    }

    private static function day(mixed $v, string $fallback): string
    {
        return is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) ? $v : $fallback;
    }

    private static function call(array $user, string $name, array $a): array
    {
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('Africa/Cairo')))->format('Y-m-d');
        $page = AiPages::call($user, $name, $a, $today);
        if ($page !== null) {   // long answers: written once and without spaces
            return ['content' => [['type' => 'text', 'text' => json_encode($page, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE)]]];
        }
        if (AiPages::factoryOnly($user)) {   // the factory's account: its two pages only, the rest does not exist for it
            throw new \DomainException("Unknown tool: $name", -32602);
        }
        $money = Permissions::can($user, 'money');
        switch ($name) {
            case 'stock_balance':
                return self::text(self::balances((string)($a['query'] ?? ''), (string)($a['state'] ?? '')));
            case 'orders':
                return self::text(self::orders(array_map('strval', (array)($a['codes'] ?? [])), (string)($a['status'] ?? ''), (int)($a['limit'] ?? 50), $money));
            case 'day_summary':
                $from = self::day($a['from'] ?? null, $today);
                $to = self::day($a['to'] ?? null, $from);
                $rows = Database::all('SELECT type, from_loc, to_loc, SUM(q) AS q, COUNT(*) AS n FROM moves WHERE on_date BETWEEN ? AND ? GROUP BY type, from_loc, to_loc ORDER BY type', [$from, $to]);
                return self::text(['from' => $from, 'to' => $to, 'lines' => array_map(static fn($r) => ['type' => $r['type'], 'from' => $r['from_loc'], 'to' => $r['to_loc'], 'pieces' => (int)$r['q'], 'moves' => (int)$r['n']], $rows)]);
            case 'movements':
                $w = [];
                $p = [];
                if (($a['sku'] ?? '') !== '') {
                    $w[] = 'sku LIKE ?';
                    $p[] = '%' . strtoupper((string)$a['sku']) . '%';
                }
                if (($a['from'] ?? '') !== '' || ($a['to'] ?? '') !== '') {
                    $w[] = 'on_date BETWEEN ? AND ?';
                    $p[] = self::day($a['from'] ?? null, '2000-01-01');
                    $p[] = self::day($a['to'] ?? null, $today);
                }
                if (($a['type'] ?? '') !== '') {
                    $w[] = 'type = ?';
                    $p[] = strtoupper((string)$a['type']);
                }
                $rows = Database::all('SELECT on_date, type, doc, sku, q, from_loc, to_loc, by_name, note FROM moves' . ($w ? ' WHERE ' . implode(' AND ', $w) : '') . ' ORDER BY id DESC LIMIT 300', $p);
                return self::text($rows);
            case 'tickets':
                return self::text(array_map(static fn($t) => array_diff_key($t, ['openedBy' => 1, 'owner' => 1]), Tickets::list($user, (string)($a['status'] ?? ''))));
            case 'attendance':
                if (!Permissions::can($user, 'team')) {
                    throw new HttpError(403, 'forbidden', 'الحساب اللي عمل الرابط مش مسموح له يشوف الحضور.');
                }
                $r = Attendance::report($user, true, self::day($a['from'] ?? null, $today), self::day($a['to'] ?? null, $today));
                foreach ($r['days'] as &$d) {
                    unset($d['log']);
                }
                return self::text($r);
            case 'search':
                return self::text(['results' => self::search(trim((string)($a['query'] ?? '')))]);
            case 'fetch':
                return self::text(self::fetch((string)($a['id'] ?? ''), $user, $money));
        }
        throw new \DomainException("Unknown tool: $name", -32602);
    }

    /** Pieces per SKU and internal state, from the ledger. */
    private static function balances(string $q, string $state): array
    {
        $states = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST'];
        $args = [];
        $where = '';
        if ($q !== '') {
            $where = ' WHERE sku LIKE ?';
            $args[] = '%' . strtoupper($q) . '%';
        }
        $sql = 'SELECT sku, loc, SUM(d) AS n FROM (SELECT sku, to_loc AS loc, q AS d FROM moves' . $where . ' UNION ALL SELECT sku, from_loc AS loc, -q AS d FROM moves' . $where . ') x GROUP BY sku, loc HAVING n <> 0 ORDER BY sku';
        $rows = Database::all($sql, array_merge($args, $args));
        $out = [];
        foreach ($rows as $r) {
            if (!in_array($r['loc'], $states, true) || ($state !== '' && $r['loc'] !== $state)) {
                continue;
            }
            $out[$r['sku']][$r['loc']] = (int)$r['n'];
        }
        $list = [];
        foreach ($out as $sku => $by) {
            $list[] = ['sku' => $sku] + $by + ['total' => array_sum($by)];
        }
        return ['count' => count($list), 'items' => array_slice($list, 0, 500)];
    }

    private static function orderOut(array $r, array $tickets, bool $money): array
    {
        $o = json_decode((string)$r['payload'], true) ?: [];
        $out = ['ref' => $r['ref'], 'waybill' => $r['waybill'], 'status' => $r['status'], 'pickup' => $r['pickup_id'], 'pieces' => $o['lines'] ?? [], 'type' => $o['type'] ?? null, 'gov' => $o['gov'] ?? null];
        if ($money && isset($o['total'])) {
            $out['total'] = $o['total'];
        }
        $t = $tickets[strtoupper((string)$r['ref'])] ?? $tickets[strtoupper((string)$r['waybill'])] ?? null;
        if ($t) {
            $out['openTicket'] = $t['no'];
        }
        return $out;
    }

    private static function orders(array $codes, string $status, int $limit, bool $money): array
    {
        $tickets = Tickets::openByRef();
        $codes = array_values(array_filter(array_map('trim', $codes)));
        if ($codes) {
            $ph = implode(',', array_fill(0, count($codes), '?'));
            $rows = Database::all("SELECT * FROM orders WHERE gone = 0 AND (ref IN ($ph) OR waybill IN ($ph))", array_merge($codes, $codes));
        } else {
            $rows = Database::all('SELECT * FROM orders WHERE gone = 0' . (in_array($status, ['open', 'done', 'cx'], true) ? ' AND status = ?' : '') . ' ORDER BY ord DESC LIMIT ' . max(1, min(300, $limit)),
                in_array($status, ['open', 'done', 'cx'], true) ? [$status] : []);
        }
        $out = array_map(static fn($r) => self::orderOut($r, $tickets, $money), $rows);
        // Amazon / noon orders are not in the orders table: what the stock did with each of their lines is kept in "mkpost"
        foreach ($codes as $c) {
            $m = self::marketOrder($c);
            if ($m !== null) {
                $out[] = $m;
            }
        }
        return $out;
    }

    /** An Amazon / noon order the stock has seen (its lines that left, their pieces, and any return), or null. */
    private static function marketOrder(string $code): ?array
    {
        $like = '%"order":"' . addcslashes($code, '%_\\') . '"%';
        $lines = [];
        $ch = '';
        foreach (Database::all("SELECT payload FROM coll_rows WHERE coll = 'mkpost' AND gone = 0 AND payload LIKE ? LIMIT 50", [$like]) as $r) {
            $x = json_decode((string)$r['payload'], true);
            if (!is_array($x) || ($x['order'] ?? '') !== $code) {
                continue;
            }
            $ch = (string)($x['ch'] ?? '');
            $ret = $x['ret'] ?? null;
            $lines[] = [
                'code' => $x['code'] ?? '', 'orderDay' => $x['date'] ?? '', 'qty' => $x['qty'] ?? 0,
                'pieces' => $x['pieces'] ?? [], 'leftStockDoc' => $x['doc'] ?? '',
                'return' => is_array($ret) ? ['how' => $ret['how'] ?? '', 'doc' => $ret['doc'] ?? null, 'note' => $ret['note'] ?? '', 'pieces' => $ret['pieces'] ?? []] : null,
            ];
        }
        return $lines ? ['channel' => $ch === 'AMAZON' ? 'Amazon' : ($ch === 'NOON' ? 'noon' : $ch), 'order' => $code, 'lines' => $lines] : null;
    }

    private static function search(string $q): array
    {
        if (mb_strlen($q) < 2) {
            return [];
        }
        $like = '%' . $q . '%';
        $res = [];
        foreach (Database::all('SELECT DISTINCT sku FROM moves WHERE sku LIKE ? LIMIT 15', [strtoupper($like)]) as $r) {
            $res[] = ['id' => 'sku:' . $r['sku'], 'title' => 'صنف ' . $r['sku'], 'url' => '/stock?q=' . rawurlencode($r['sku'])];
        }
        foreach (Database::all('SELECT ref, waybill, status FROM orders WHERE gone = 0 AND (ref LIKE ? OR waybill LIKE ?) LIMIT 15', [$like, $like]) as $r) {
            $res[] = ['id' => 'order:' . $r['ref'], 'title' => 'أوردر ' . $r['ref'] . ($r['waybill'] ? ' · بوليصة ' . $r['waybill'] : '') . ' · ' . $r['status'], 'url' => '/orders?q=' . rawurlencode($r['ref'])];
        }
        $seen = [];
        foreach (Database::all("SELECT payload FROM coll_rows WHERE coll = 'mkpost' AND gone = 0 AND payload LIKE ? LIMIT 30", ['%"order":"%' . addcslashes($q, '%_\\') . '%']) as $r) {
            $x = json_decode((string)$r['payload'], true);
            $o = is_array($x) ? (string)($x['order'] ?? '') : '';
            if ($o === '' || isset($seen[$o]) || !str_contains($o, $q)) {
                continue;
            }
            $seen[$o] = true;
            $res[] = ['id' => 'order:' . $o, 'title' => (($x['ch'] ?? '') === 'NOON' ? 'نون' : 'أمازون') . ' · أوردر ' . $o, 'url' => '/insights?tab=market'];
        }
        foreach (Database::all('SELECT id, no, title FROM tickets WHERE no LIKE ? OR title LIKE ? OR refs LIKE ? LIMIT 15', [$like, $like, strtoupper($like)]) as $r) {
            $res[] = ['id' => 'ticket:' . $r['id'], 'title' => $r['no'] . ' · ' . $r['title'], 'url' => '/orders?tab=tickets&id=' . $r['id']];
        }
        return $res;
    }

    private static function fetch(string $id, array $user, bool $money): array
    {
        [$kind, $val] = array_pad(explode(':', $id, 2), 2, '');
        switch ($kind) {
            case 'sku':
                return ['id' => $id, 'title' => $val, 'balance' => self::balances($val, '')['items'],
                        'lastMoves' => Database::all('SELECT on_date, type, doc, q, from_loc, to_loc FROM moves WHERE sku = ? ORDER BY id DESC LIMIT 30', [$val])];
            case 'order':
                $o = self::orders([$val], '', 1, $money);
                return ['id' => $id, 'title' => 'أوردر ' . $val, 'order' => $o[0] ?? null];
            case 'ticket':
                foreach (Tickets::list($user, '') as $t) {
                    if ($t['id'] === (int)$val) {
                        return ['id' => $id, 'title' => $t['no'], 'ticket' => $t];
                    }
                }
                break;
        }
        throw new HttpError(404, 'not_found', 'مش لاقي ده.');
    }
}
