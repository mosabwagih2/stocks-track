<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Auth\Permissions;
use Femini\Files\FileStore;
use Femini\Http\HttpError;
use Femini\Market\SalesSheet;
use Femini\Plan\Pages;
use Femini\Plan\Sheet;
use Femini\Plan\State;
use Femini\Sync\Snapshot;

/**
 * The pages of the app as read-only tools for the AI link (Ops\Ai): the planner with everything on it, and a tool for each
 * other page. A tool is there only for an account that can open its page (the same rules as the app's access.ts); to any other
 * account it does not exist. The numbers are computed in Plan\Pages from the state that account itself gets.
 */
final class AiPages
{
    /** a factory-only account works on these two pages and nothing else */
    private const FACTORY_ONLY = ['production', 'deliveries'];

    /** tool => [method of Plan\Pages (or of this class), title, description, own arguments] */
    private static function defs(): array
    {
        $day = ['type' => 'string', 'description' => 'YYYY-MM-DD (Cairo)'];
        $text = static fn(string $d) => ['type' => 'string', 'description' => $d];
        $of = static fn(array $v, string $d = '') => ['type' => 'string', 'enum' => $v] + ($d !== '' ? ['description' => $d] : []);
        $int = static fn(string $d, int $min, int $max) => ['type' => 'integer', 'description' => $d, 'minimum' => $min, 'maximum' => $max];
        $range = ['from' => $day, 'to' => $day];
        $what = [
            'lead_days' => $int('Days the factory takes to deliver. Default: the system setting.', 0, 30),
            'cover_days' => $int('Days the order must last after it arrives. Default: the system setting.', 1, 30),
            'growth_percent' => $int('What if all demand changes by this percent. Default 0.', -50, 100),
            'model_growth_percent' => ['type' => 'object', 'description' => 'What if demand on a model changes, e.g. {"BR2": 50} for a campaign on BR2.', 'additionalProperties' => ['type' => 'integer', 'minimum' => -50, 'maximum' => 200]],
            'factory_limit' => $int('The most pieces the factory can make; 0 = no limit.', 0, 1000000),
            'count_open_production_orders' => ['type' => 'boolean', 'description' => 'false = as if the open production orders will never arrive. Default true.'],
        ];
        return [
            'planner' => ['planner', 'التخطيط', 'The whole planning page: what runs out before the factory delivers, what to order and why, what to chase, surplus, what changed in demand, the usual stock-levels rule against the planner, and forecast accuracy. Also answers what-if questions (a campaign, a slower factory, a factory limit). section: overview (cards and to-do), order, chase, over, changes, compare, accuracy, items (every item; filter by query/state) or all. The settings used are always given back.',
                ['section' => $of(['overview', 'order', 'chase', 'over', 'changes', 'compare', 'accuracy', 'items', 'all'], 'Default overview.')] + $what + ['query' => $text('items: part of the code, colour or size'), 'state' => $of(['late', 'order', 'ok', 'over', 'idle', 'check'], 'items: late = runs out before delivery, order = order today, over = surplus, idle = no demand, check = below zero, count it first')]],
            'planner_item' => ['plannerItem', 'حسبة صنف في التخطيط', 'One item of the planning page: the calculation behind its amount line by line, and the stock expected on the shelf each day if nothing new is ordered.',
                ['sku' => $text('item code, e.g. BR2-BLK-L'), 'days' => $int('days ahead (default 30)', 1, 60)] + $what],
            'today_page' => ['home', 'الصفحة الرئيسية (اليوم)', 'The home page for a day: orders asked, shipped, waiting for the scan or stuck for stock, late orders, Amazon and noon today, items below zero or running low, supplies low, approvals waiting, pieces moved, and the daily chart of every channel.', ['day' => $day, 'chart_days' => $int('days in the daily chart (default 14)', 1, 60)]],
            'late_orders' => ['late', 'الأوردرات المتأخرة', 'The late orders page: open orders of earlier pickups with days late, their pieces, and the items short in each.', ['show' => $of(['all', 'stuck', 'waiting_scan']), 'query' => $text('code, waybill, governorate or item')]],
            'orders_page' => ['orders', 'صفحة الأوردرات', 'The orders page. section: pickups (each pickup with its counts), list (orders with filters) or picking (pieces the open orders need against what is ready). For one order by its code use the orders tool.',
                ['section' => $of(['pickups', 'list', 'picking'], 'Default pickups.'), 'status' => $of(['open', 'shipped', 'cancelled', 'returned', 'stuck']), 'pickup' => $text('pickup id, e.g. P62'), 'query' => $text('code, waybill, governorate or item')] + $range],
            'documents' => ['documents', 'العمليات والمستندات', 'The operations page: documents of a period (receipts, scans, returns, stocktakes, shop supply …) with their pieces and approval, or one document by its number with its lines and stock moves.',
                ['number' => $text('e.g. RCV-0067'), 'type' => $text('SCN, RCV, RTN, CNT, SHP, SRT, CXL, SWP, FSD, FRC, CLN, LOS, HLD, MKS, MKR, MOV, OPN'), 'status' => $of(['draft', 'done', 'reversed'])] + $range],
            'holds' => ['holds', 'الهولد', 'Pieces taken out of the stock and expected back (photo samples, gifts …): who has them, what is still out, and for how long.', ['status' => $of(['open', 'closed'])]],
            'shop_supply' => ['shop', 'توريد المحل', 'What went to the shops and came back in a period, what is at the shops now, per shop, document and item.', $range],
            'deliveries' => ['deliveries', 'توريدات المصنع', 'The factory deliveries page: every delivery, what was sent and received, and the differences per item.', ['number' => $int('one delivery by its number', 1, 1000000), 'status' => $of(['sent', 'full', 'partial', 'none', 'draft'])] + $range],
            'production' => ['production', 'التصنيع', 'The production orders page: every order with asked, received and left, and what the factory still owes per item. Give a day for one order with all its lines.', ['day' => $day]],
            'marketplace' => ['market', 'أمازون ونون', 'The Amazon and noon page. section: summary (orders, pieces and states per channel), demand (per item on every channel, with what is needed), codes (sold codes with no pieces set yet), recipes (the pieces of each code), returns (coming back) or left_stock (what left the stock; show filters it).',
                ['section' => $of(['summary', 'demand', 'codes', 'recipes', 'returns', 'left_stock'], 'Default summary.'), 'show' => $of(['all', 'not_allowed_by_stock', 'returned', 'return_waiting_approval'])] + $range],
            'archive' => ['archive', 'الأرشيف', 'Archived pickups with their orders (give pickup for one), and archived drafts. The stock ledger itself is in the movements tool.', ['section' => $of(['pickups', 'documents']), 'pickup' => $text('archived pickup id')]],
            'stock_page' => ['stock', 'المخزون والخريطة', 'The stock pages: every item with its states, reserved pieces, pull per day, days it lasts and level (crit, warn, surplus). section: items, models or removed.', ['section' => $of(['items', 'models', 'removed'], 'Default items.'), 'query' => $text('code, colour or size'), 'level' => $of(['crit', 'warn', 'surplus', 'negative'])]],
            'supplies' => ['supplies', 'المستلزمات', 'Packing supplies: balance, use per day, days left and status, or the log of a period.', ['section' => $of(['items', 'log'], 'Default items.'), 'item' => $text('log: a supply id')] + $range],
            'insights' => ['insights', 'التحليلات', 'The analytics page for a period (default the last 14 days) and channel: demand by model, size, colour, product line and item, this period against the one before, this month against last month, stuck orders, out of stock, lasting under 3 days, not asked for in 14 days, and every day.', ['channel' => $of(['all', 'vendoor', 'store', 'amazon', 'noon'])] + $range],
            'lost_pieces' => ['lost', 'القطع المفقودة', 'Pieces missing from returned orders, the order each came from, and what was decided about them (compensated or written off).', ['undecided_only' => ['type' => 'boolean']] + $range],
            'stock_value' => ['value', 'قيمة المخزون', 'The value of the stock per model and state at the supply prices recorded now. Not a profit figure.', []],
            'shipping_team' => ['shippingTeam', 'أداء الشحن', 'Orders and pieces shipped by each employee in a period, work days and average per day.', $range],
            'team_activity' => ['activity', 'سجل النشاط', 'Who used the app in a period: sessions, device, time active and what they did (newest first).', ['user' => $text('part of a name'), 'events' => $int('last actions per session (default 15)', 0, 200)] + $range],
            'files' => ['files', 'الملفات', 'The files page: the names of uploaded sheets and photos, what each belongs to, and when it was uploaded. The files themselves are not given.', ['kind' => $of(['pickup', 'scan', 'cancel', 'doc_photo', 'doc_file']), 'query' => $text('part of the file name or document id')]],
            'inbox' => ['inbox', 'وصل من الواتساب', 'Files that arrived from WhatsApp and wait for action, or were handled lately: kind, status and time.', ['status' => $text('e.g. new')]],
            'collections' => ['collections', 'التحصيل وتقفيل الأيام', 'Collections. section: days (every shipping day: collected, returned, still out), day (the orders of one shipping day), settlements, settlement (one sheet by id) or closes (day closings).', ['section' => $of(['days', 'day', 'settlements', 'settlement', 'closes'], 'Default days.'), 'day' => $day, 'state' => $of(['collected', 'returned', 'pending']), 'id' => $text('settlement id, e.g. STL-0039')] + $range],
            'factory_page' => ['factory', 'صفحات المصنع', 'The factory pages. section: sales (orders, deliveries, samples and money), clients (balances and lateness; give client for its statement), materials (balances, needed for orders, moves) or models (cost and margin per piece).', ['section' => $of(['sales', 'clients', 'materials', 'models'], 'Default sales.'), 'client' => $text('sales: part of a client name. clients: a client id')]],
            'settings' => ['settings', 'الإعدادات', 'The settings in use: planning days, production levels, supply prices, shops, month targets, users and roles. Keys, passwords and links are never given.', []],
        ];
    }

    /** the tools with a list inside: they take limit and offset */
    private const NO_LIST = ['planner_item', 'shipping_team', 'settings'];

    /** the same rule as isFactoryOnly() in the app (hooks/mfg.ts) */
    public static function factoryOnly(array $user): bool
    {
        $p = $user['perms'] ?? [];
        return $p !== [] && array_diff($p, ['mfg', 'fdsend', 'mrp']) === [];
    }

    private static function allowed(array $user, string $tool): bool
    {
        if ($tool === 'factory_page') {
            return Permissions::can($user, 'mrp');
        }
        if (self::factoryOnly($user)) {
            return in_array($tool, self::FACTORY_ONLY, true);
        }
        return match ($tool) {
            'planner', 'planner_item' => Permissions::isManager($user),
            'team_activity' => Permissions::can($user, 'team'),
            'stock_value' => Permissions::can($user, 'money'),
            'collections' => Permissions::isAdmin($user),
            default => true,
        };
    }

    /** @return array<int,array<string,mixed>> the page tools this account may use, as MCP lists them */
    public static function tools(array $user): array
    {
        $out = [];
        foreach (self::defs() as $name => [, $title, $about, $args]) {
            if (!self::allowed($user, $name)) {
                continue;
            }
            if (!in_array($name, self::NO_LIST, true)) {
                $args += ['limit' => ['type' => 'integer', 'description' => 'rows per list (at most 500)', 'minimum' => 1, 'maximum' => 500], 'offset' => ['type' => 'integer', 'description' => 'rows to skip, for the next part of a list', 'minimum' => 0]];
            }
            $schema = ['type' => 'object', 'properties' => (object)$args];
            if ($name === 'planner_item') {
                $schema['required'] = ['sku'];
            }
            $out[] = ['name' => $name, 'title' => $title, 'annotations' => ['readOnlyHint' => true, 'openWorldHint' => false], 'description' => $about, 'inputSchema' => $schema];
        }
        return $out;
    }

    /** the answer of a page tool, or null when there is no such tool for this account */
    public static function call(array $user, string $name, array $a, string $today): ?array
    {
        $def = self::defs()[$name] ?? null;
        if ($def === null || !self::allowed($user, $name)) {
            return null;
        }
        foreach (['from', 'to', 'day', 'query', 'section', 'number', 'client', 'id', 'item', 'pickup', 'user', 'sku', 'status', 'type', 'kind', 'show', 'state', 'level', 'channel'] as $k) {
            if (isset($a[$k]) && !is_scalar($a[$k])) {
                throw Pages::bad("$k لازم يكون نص.");
            }
        }
        $own = ['activity', 'files', 'inbox'];
        if (in_array($def[0], $own, true)) {
            return self::{$def[0]}($user, $a, $today);
        }
        $note = '';
        $may = ['money' => Permissions::can($user, 'money'), 'admin' => Permissions::isAdmin($user), 'manager' => Permissions::isManager($user), 'retok' => Permissions::can($user, 'retok'),
            'swap' => Permissions::isManager($user) || Permissions::can($user, 'swap'), 'negdetail' => Permissions::isManager($user) || Permissions::can($user, 'negdetail'), 'name' => (string)$user['name']];
        self::roomy();
        $state = new State(Snapshot::build($user)['state'], $today, self::sheets($note));
        $pages = new Pages($state, $may, $note);
        return $def[0] === 'settings' ? $pages->settingsPage() + self::people($user) : $pages->{$def[0]}($a);
    }

    /** a page is worked out from the whole history: a host's small memory limit is raised for this one answer (never lowered) */
    private static function roomy(): void
    {
        $now = trim((string)ini_get('memory_limit'));
        $mb = (int)$now * match (strtolower(substr($now, -1))) { 'g' => 1024, 'm' => 1, 'k' => 1 / 1024, default => 1 / 1048576 };
        if ((int)$now !== -1 && $mb < 512) {
            @ini_set('memory_limit', '512M');
        }
    }

    /** the Amazon / noon sales sheet as the pages read it; without it the orders recorded here are counted, and the answer says so */
    private static function sheets(string &$note): ?array
    {
        if (!SalesSheet::configured()) {
            $note = 'شيت مبيعات أمازون ونون مش متوصل، فالمحسوب هو المتسجل خروجه هنا بس.';
            return null;
        }
        try {
            $s = SalesSheet::get();
        } catch (\Throwable) {
            $s = SalesSheet::cached();
            $note = $s === null ? 'مقدرتش أقرا شيت مبيعات أمازون ونون دلوقتي، فالمحسوب هو المتسجل خروجه هنا بس.' : 'دي آخر نسخة محفوظة من شيت أمازون ونون (' . (string)($s['at'] ?? '') . ').';
        }
        if ($s !== null) {
            try {
                Sheet::lines($s);   // a tab that lost a column cannot be read: the page says so and goes on without it
            } catch (\Throwable $e) {
                $note = $e->getMessage();
                return null;
            }
        }
        return $s;
    }

    // ---------------------------------------------------------------- pages read straight from their tables

    private static function days(array $a, string $today, int $back): array
    {
        $ok = static fn($v) => is_string($v) && State::isDay($v);
        $to = $ok($a['to'] ?? null) ? $a['to'] : $today;
        $from = $ok($a['from'] ?? null) ? $a['from'] : \Femini\Plan\Js::addDays($to, -$back);
        return [$from, $to];
    }

    private static function cut(array $rows, array $a, int $default): array
    {
        $n = max(1, min(500, (int)($a['limit'] ?? $default)));
        $at = max(0, (int)($a['offset'] ?? 0));
        $part = array_slice(array_values($rows), $at, $n);
        return ['total' => count($rows), 'shown' => count($part), 'offset' => $at, 'items' => $part];
    }

    private static function activity(array $user, array $a, string $today): array
    {
        [$from, $to] = self::days($a, $today, 0);
        $q = (string)($a['user'] ?? '');
        $n = max(0, min(200, (int)($a['events'] ?? 15)));
        $rows = array_filter(Activity::sessions($from, $to), static fn($s) => $q === '' || mb_stripos((string)$s['name'], $q) !== false);
        return ['from' => $from, 'to' => $to, 'sessions' => self::cut(array_map(static fn($s) => ['name' => $s['name'], 'device' => $s['device'], 'start' => $s['start'], 'last' => $s['last'], 'activeMinutes' => (int)round($s['active'] / 60), 'actions' => $s['n'],
            'lastActions' => $n ? array_map(static fn($e) => ['kind' => $e[0], 'what' => $e[1]], array_slice(array_filter($s['events'], static fn($e) => is_array($e) && isset($e[0], $e[1])), -$n)) : []], $rows), $a, 30)];
    }

    private static function files(array $user, array $a, string $today): array
    {
        $q = (string)($a['query'] ?? '');
        $kind = (string)($a['kind'] ?? '');
        $rows = array_filter(array_reverse(FileStore::index(0, $user)), static fn($f) => ($kind === '' || $f['kind'] === $kind) && ($q === '' || mb_stripos($f['name'] . ' ' . $f['ownerId'], $q) !== false));
        return ['files' => self::cut(array_map(static fn($f) => ['name' => $f['name'], 'kind' => $f['kind'], 'belongsTo' => $f['ownerType'] . ' ' . $f['ownerId'], 'size' => $f['size'], 'uploadedAt' => $f['uploadedAt']], $rows), $a, 60)];
    }

    /** who sent a file and what they wrote with it stay out: they are people's own messages */
    private static function inbox(array $user, array $a, string $today): array
    {
        $st = (string)($a['status'] ?? '');
        $rows = array_filter(Inbox::list($user), static fn($r) => $st === '' || $r['status'] === $st);
        return ['waiting' => count(array_filter($rows, static fn($r) => in_array($r['status'], ['new', 'busy'], true))), 'items' => self::cut(array_map(static fn($r) => ['kind' => $r['slot'], 'status' => $r['status'], 'fileName' => $r['fileName'], 'order' => $r['ref'], 'sentAt' => $r['sentAt'], 'doneBy' => $r['doneByName'], 'doneAt' => $r['doneAt']], $rows), $a, 40)];
    }

    /** users and roles as this account sees them, without login names; the month targets */
    private static function people(array $user): array
    {
        $roles = Snapshot::rolesForApp($user);
        $out = ['monthTargets' => Kv::get('targets', (object)[])];
        if (Permissions::can($user, 'users')) {
            $out['users'] = array_values(array_map(static fn($u) => ['name' => $u['name'], 'role' => $roles[$u['role']]['name'] ?? $u['role'], 'active' => $u['on']], array_filter(Snapshot::usersForApp($user), static fn($u) => !$u['arch'])));
            $out['roles'] = array_values(array_map(static fn($r) => ['name' => $r['name'], 'can' => array_values(array_map(static fn($p) => Permissions::ALL[$p] ?? $p, $r['perms']))], $roles));
        }
        return $out;
    }
}
