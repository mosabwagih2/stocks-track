<?php
declare(strict_types=1);

namespace Femini\Sync;

use Femini\Auth\Permissions;
use Femini\Database;
use Femini\Ops\Notify;
use Femini\Ops\Tickets;
use Femini\Http\HttpError;

/**
 * Applies a client's change set atomically and serves "what changed since revision N".
 *
 * Concurrency model (optimistic):
 *  - Every committed change set gets the next global revision; touched rows are stamped with it.
 *  - A push carries `since`, the revision its author last saw. If any row it writes was changed by
 *    somebody else after `since`, the whole push is rejected with 409 and nothing is applied.
 *  - Pushes are serialized by locking the single `sync_state` row.
 */
final class SyncService
{
    /** @param bool $trustActors CLI import only: keep the authors recorded in a backup instead of the signed-in user */
    public function __construct(private readonly array $user, private readonly bool $trustActors = false)
    {
    }

    /**
     * @param \stdClass $req the request decoded WITH objects (see Request::jsonObject), so stored rows keep their exact shape
     * @return array{rev:int,prev:int}
     */
    public function push(\stdClass $req): array
    {
        if (!Permissions::canWrite($this->user)) {
            throw new HttpError(403, 'read_only', 'حسابك للقراءة فقط.');
        }
        $since = max(0, (int)($req->since ?? 0));
        return Database::transaction(function () use ($req, $since): array {
            $prev = (int)Database::value('SELECT rev FROM sync_state WHERE id = 1 FOR UPDATE');
            $rev = $prev + 1;
            // After a restore, a page opened before it still shows the old data: its saves are refused until it reloads.
            $epoch = json_decode((string)(Database::value("SELECT v FROM meta WHERE k = 'epoch'") ?? 'null'), true);
            if (!$this->trustActors && is_array($epoch) && ($req->epoch ?? null) !== ($epoch['id'] ?? null)) {
                throw new HttpError(409, 'restored', 'البيانات اترجعت من نسخة احتياطية. الصفحة هتتحدّث؛ أعد العملية بعدها.');
            }
            $lock = (string)json_decode((string)Database::value("SELECT v FROM meta WHERE k = 'lock'") ?: '""', true);
            $rules = new Rules($this->user, $lock, date('Y-m-d'), $this->trustActors);
            $ctx = new PushContext($rev, $since);

            $this->applyMoves((array)($req->moves ?? []), $rules, $ctx);
            if (!$this->trustActors) {
                $this->checkNoNegative($ctx);
            }
            $fdel = (array)(((array)($req->coll ?? []))['fdel'] ?? []);
            $rules->expectDeliveries(array_values(array_filter(array_map(static fn($r) => Collections::keyOf('fdel', json_decode((string)json_encode($r), true)), (array)($fdel['up'] ?? [])))));
            foreach ((array)($req->coll ?? []) as $name => $ops) {
                if (!is_string($name) || !Collections::isCollection($name)) {
                    throw new HttpError(422, 'bad_collection', 'Unknown collection.');
                }
                $this->applyCollection($name, (object)$ops, $rules, $ctx);
            }
            $this->applyMeta((array)($req->meta ?? []), $rules, $ctx);
            $this->applyAudit((array)($req->audit ?? []), $ctx);
            if (!$this->trustActors) {
                $this->checkMovesBelongToDocs($ctx, $rules);
                $this->checkShopReceipts($rules->shopEvents);
                $this->checkFixedReceipts($rules->fixedReceipts);
            }

            if ($ctx->conflicts) {
                throw new HttpError(409, 'stale', 'حد تاني عدّل نفس البيانات. اتحدّث البيانات.', ['conflicts' => $ctx->conflicts]);
            }
            if ($ctx->changed === 0) {
                return ['rev' => $prev, 'prev' => $prev];
            }
            Database::run('UPDATE sync_state SET rev = ? WHERE id = 1', [$rev]);
            $this->deliveryNotices($rules->deliveryEvents);   // saved with the push: a refused push sends nothing
            $this->shopNotices($rules->shopEvents);
            return ['rev' => $rev, 'prev' => $prev];
        });
    }

    /**
     * Factory deliveries tell the people concerned (the bell, then their phone / Telegram): a new one goes to whoever
     * receives deliveries; the warehouse's answer and every note go to both sides (and the admins). Never to the one who did it.
     */
    private function deliveryNotices(array $events): void
    {
        if (!$events || $this->trustActors) {
            return;
        }
        try {
            $me = (string)$this->user['id'];
            $both = array_values(array_diff(array_unique(array_merge(Notify::usersWith('fdsend'), Notify::usersWith('receive'))), [$me]));
            $label = static fn(array $r): string => isset($r['no']) ? sprintf('#%03d', (int)$r['no']) : (string)($r['id'] ?? '');
            $pcs = static fn(array $ls): int => array_sum(array_map(static fn($l) => (int)($l['q'] ?? 0), $ls));
            $state = ['full' => 'اتستلم كله', 'partial' => 'اتستلم مع تعديل', 'none' => 'ما اتستلمش', 'sent' => 'رجع مستني الاستلام'];
            foreach ($events as [$kind, $row, $note]) {
                $who = (string)($this->user['name'] ?? '');
                if ($kind === 'new') {
                    Notify::send(array_values(array_diff(Notify::usersWith('receive'), [$me])), 'delivery', 'توريد جديد ' . $label($row) . ' من ' . $who, $pcs((array)($row['lines'] ?? [])) . ' قطعة مستنية الاستلام', '/deliveries');
                } elseif ($kind === 'recv') {
                    $last = end($row['notes']) ?: null;
                    $note = is_array($last) && ($last['by'] ?? '') === $who ? trim((string)($last['text'] ?? '')) : '';
                    $diff = $row['status'] === 'partial' ? self::deliveryDiffText((array)($row['lines'] ?? []), (array)($row['recv']['lines'] ?? [])) : '';
                    $body = trim($diff . ($diff && $note ? "\n" : '') . $note);
                    Notify::send($both, 'delivery', 'التوريد ' . $label($row) . ': ' . ($state[$row['status']] ?? $row['status']) . ' (' . $who . ')', $body, '/deliveries');
                    if ($diff !== '') {
                        // received with changes: the difference is a ticket, followed by whoever sent the delivery (at the factory)
                        $owner = (string)(Database::value('SELECT id FROM users WHERE name = ? AND active = 1 AND arch = 0 ORDER BY id LIMIT 1', [(string)($row['by'] ?? '')]) ?? $me);
                        $extra = str_contains($diff, 'زيادة') || str_contains($diff, 'ما اتبعتش');
                        Tickets::create($this->user, ['type' => $extra ? 'wrong' : 'lost', 'section' => 'delivery', 'title' => 'فرق في التوريد ' . $label($row), 'refs' => '', 'follow' => 'factory', 'owner' => $owner,
                            'text' => $body], true);
                    }
                } elseif ($kind === 'fix') {
                    // the warehouse objects: the factory answers
                    Notify::send(array_values(array_diff(Notify::usersWith('fdsend'), [$me])), 'delivery', 'اعتراض على التوريد ' . $label($row) . ' من ' . $who . ' · مستني موافقتك',
                        trim((string)$note['note'] . "\n" . self::fixText((array)($row['recv']['lines'] ?? []), (array)$note['lines'])), '/deliveries');
                } elseif ($kind === 'fixok') {
                    Notify::send($both, 'delivery', 'المصنع وافق على تعديل التوريد ' . $label($row) . ' (' . $who . ')', self::fixText((array)$note['was'], (array)$note['lines']), '/deliveries');
                } elseif ($kind === 'fixno') {
                    Notify::send($both, 'delivery', 'المصنع رفض الاعتراض على التوريد ' . $label($row) . ' (' . $who . ')', (string)$note['reply']['text'], '/deliveries');
                } elseif ($kind === 'note' && is_array($note)) {
                    Notify::send($both, 'delivery', 'ملاحظة على التوريد ' . $label($row) . ' من ' . $who, (string)($note['text'] ?? ''), '/deliveries');
                }
            }
        } catch (\Throwable $e) {
            error_log('delivery notices: ' . $e->getMessage());   // a notice never stops a save
        }
    }

    /** What an objection changes: «BR1-RED-L: 4 ← 0». */
    private static function fixText(array $was, array $now): string
    {
        $m = [];
        foreach ($was as $l) { $m[(string)$l['sku']][0] = ($m[(string)$l['sku']][0] ?? 0) + (int)$l['q']; }
        foreach ($now as $l) { $m[(string)$l['sku']][1] = ($m[(string)$l['sku']][1] ?? 0) + (int)$l['q']; }
        $out = [];
        foreach ($m as $sku => $v) {
            if (($v[0] ?? 0) !== ($v[1] ?? 0)) { $out[] = "{$sku}: " . ($v[0] ?? 0) . ' ← ' . ($v[1] ?? 0); }
        }
        return implode("\n", $out);
    }

    /** What came against what was sent, as lines a person reads: «BR1-RED-L: بعت 4، جه 2 (ناقص 2)». */
    private static function deliveryDiffText(array $sent, array $got): string
    {
        $m = [];
        foreach ($sent as $l) { $k = (string)($l['sku'] ?? ''); $m[$k]['s'] = ($m[$k]['s'] ?? 0) + (int)($l['q'] ?? 0); }
        foreach ($got as $l) { $k = (string)($l['sku'] ?? ''); $m[$k]['g'] = ($m[$k]['g'] ?? 0) + (int)($l['q'] ?? 0); }
        $out = [];
        foreach ($m as $sku => $v) {
            $s = $v['s'] ?? 0; $g = $v['g'] ?? 0;
            if ($s === $g) { continue; }
            $out[] = $s === 0 ? "{$sku}: ما اتبعتش، جه {$g} (زيادة)" : "{$sku}: بعت {$s}، جه {$g} (" . ($g > $s ? 'زيادة ' . ($g - $s) : 'ناقص ' . ($s - $g)) . ')';
        }
        return implode("\n", $out);
    }

    /** Everything that changed after revision $since (or the whole state when $since is 0). */
    public function pull(int $since): array
    {
        $rev = (int)Database::value('SELECT rev FROM sync_state WHERE id = 1');
        $out = ['rev' => $rev, 'moves' => [], 'coll' => [], 'meta' => [], 'audit' => []];

        foreach (Database::all('SELECT * FROM moves WHERE rev > ? ORDER BY id', [$since]) as $r) {
            $out['moves'][] = [
                'id' => (int)$r['id'], 't' => (int)$r['t'], 'date' => $r['on_date'], 'sku' => $r['sku'], 'q' => (int)$r['q'],
                'from' => $r['from_loc'], 'to' => $r['to_loc'], 'type' => $r['type'], 'doc' => $r['doc'], 'by' => $r['by_name'], 'note' => $r['note'],
            ];
        }
        foreach (Collections::TABLES as $name => $def) {
            $out['coll'][$name] = $this->pullTable($def['table'], $since);
        }
        // Unit costs and prices are only for roles that may see money (or edit the settings): the browser hiding them is not enough.
        $seeMoney = Permissions::can($this->user, 'money');   // the settings alone never show money (supply prices)
        $factory = Permissions::can($this->user, 'mrp');   // «صفحة التصنيع»: the admin, and roles given it
        foreach (array_keys(Collections::ROWS) as $name) {
            if (Collections::isFactory($name) && !$factory) {   // without «mrp» the factory does not exist: never sent
                continue;
            }
            if ($name === 'settles' && !Permissions::isAdmin($this->user)) {   // collections and the day close are the admin's alone
                $out['coll'][$name] = [];
                continue;
            }
            $rows = [];
            foreach (Database::all('SELECT k, payload, gone, rev FROM coll_rows WHERE coll = ? AND rev > ? ORDER BY ord', [$name, $since]) as $r) {
                $rows[] = ['k' => $r['k'], 'row' => json_decode($r['payload']), 'gone' => (bool)$r['gone'], 'rev' => (int)$r['rev']];
            }
            $out['coll'][$name] = $rows;
        }
        foreach (Database::all('SELECT k, v, rev FROM meta WHERE rev > ?', [$since]) as $r) {
            if (($r['k'] === 'costs' && !$seeMoney) || (Collections::isFactory($r['k']) && !$factory)) {
                continue;
            }
            $out['meta'][$r['k']] = ['v' => json_decode($r['v']), 'rev' => (int)$r['rev']];
        }
        foreach (Database::all('SELECT t, by_name, msg FROM audit WHERE rev > ? ORDER BY id', [$since]) as $r) {
            $out['audit'][] = ['t' => (int)$r['t'], 'by' => $r['by_name'], 'm' => $r['msg']];
        }
        return $out;
    }

    // ------------------------------------------------------------------ pull helpers

    private function pullTable(string $table, int $since): array
    {
        $rows = [];
        foreach (Database::all("SELECT payload, gone, rev, " . ($table === 'orders' ? 'ref' : 'id') . " AS k FROM $table WHERE rev > ? ORDER BY ord", [$since]) as $r) {
            $rows[] = ['k' => $r['k'], 'row' => json_decode($r['payload']), 'gone' => (bool)$r['gone'], 'rev' => (int)$r['rev']];
        }
        return $rows;
    }

    // ------------------------------------------------------------------ push helpers

    private function applyMoves(array $moves, Rules $rules, PushContext $ctx): void
    {
        foreach ($moves as $obj) {
            $m = self::toArray($obj);
            if ($m === null) {
                throw new HttpError(422, 'bad_move', 'Malformed move.');
            }
            $rules->checkMove($m);
            $dup = Database::one('SELECT sku, q, from_loc, to_loc, doc FROM moves WHERE id = ?', [$m['id']]);
            if ($dup !== null) {
                // Re-sending the very same move (a retried request) is harmless; a different move with that id is a clash.
                $same = $dup['sku'] === $m['sku'] && (int)$dup['q'] === $m['q'] && $dup['from_loc'] === $m['from']
                    && $dup['to_loc'] === $m['to'] && $dup['doc'] === $m['doc'];
                if (!$same) {
                    $ctx->conflicts[] = ['coll' => 'moves', 'k' => (string)$m['id']];
                }
                continue;
            }
            Database::run(
                'INSERT INTO moves (id, t, on_date, type, doc, sku, q, from_loc, to_loc, by_name, note, rev) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                [$m['id'], (int)($m['t'] ?? 0), $m['date'], $m['type'], $m['doc'], $m['sku'], $m['q'], $m['from'], $m['to'],
                 // the actor is the signed-in user (the opening balance is written by 'النظام' and kept as is)
                 $this->trustActors || $m['type'] === 'OPN' ? mb_substr((string)($m['by'] ?? ''), 0, 80) : mb_substr($this->user['name'], 0, 80),
                 mb_substr((string)($m['note'] ?? ''), 0, 500), $ctx->rev]
            );
            $ctx->changed++;
            $ctx->inserted[] = ['sku' => $m['sku'], 'q' => $m['q'], 'from' => $m['from'], 'to' => $m['to']];
            if ($m['type'] !== 'OPN') {
                $ctx->newMoves[] = ['doc' => $m['doc'], 'type' => $m['type'], 'date' => $m['date']];
            }
        }
    }

    /**
     * «الرصيد لا يسمح»: no stock place may end below zero because of this push. The moves are already inserted, inside the
     * transaction that holds the sync_state lock, so two people pushing at once are checked one after the other on the real
     * totals. Only places this push takes pieces OUT of are checked: a count or a receipt can still fix a variant that was
     * negative before this rule. The CLI import / restore (trustActors) keeps whatever history it holds.
     * Mirrored in lovable-v2/src/femini/domain/ledger.ts `shortfalls` and fake-server.ts.
     */
    private function checkNoNegative(PushContext $ctx): void
    {
        $inside = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST'];
        $delta = [];
        foreach ($ctx->inserted as $m) {
            if (in_array($m['from'], $inside, true)) {
                $k = $m['sku'] . '|' . $m['from'];
                $delta[$k] = ($delta[$k] ?? 0) - $m['q'];
            }
            if (in_array($m['to'], $inside, true)) {
                $k = $m['sku'] . '|' . $m['to'];
                $delta[$k] = ($delta[$k] ?? 0) + $m['q'];
            }
        }
        $short = [];
        foreach ($delta as $k => $d) {
            if ($d >= 0) {
                continue;
            }
            [$sku, $loc] = explode('|', $k, 2);
            $after = (int)Database::value(
                'SELECT COALESCE(SUM(CASE WHEN to_loc = ? THEN q ELSE 0 END), 0) - COALESCE(SUM(CASE WHEN from_loc = ? THEN q ELSE 0 END), 0) FROM moves WHERE sku = ?',
                [$loc, $loc, $sku]
            );
            if ($after < 0) {
                $short[] = ['sku' => $sku, 'loc' => $loc, 'have' => $after - $d, 'after' => $after];
            }
        }
        if ($short) {
            $text = implode('، ', array_map(static fn(array $x) => "{$x['sku']} ({$x['loc']} {$x['have']})", $short));
            throw new HttpError(422, 'negative_stock', "الرصيد لا يسمح: $text", ['short' => $short]);
        }
    }

    /**
     * Stock moves are never free-floating: every new move must belong to a document that this SAME push confirms
     * (same type, same date, and exactly the number of moves the document declares), or, for a cancellation, to an
     * order this push cancels with that number. So nobody can post stock movements without a signed document behind them.
     */
    private function checkMovesBelongToDocs(PushContext $ctx, Rules $rules): void
    {
        $answered = [];
        foreach ($rules->shopEvents as [$kind, $d]) {
            if ($kind === 'recv') {
                $answered[(string)($d['no'] ?? '')] = true;
            }
        }
        $groups = [];
        foreach ($ctx->newMoves as $m) {
            $groups[$m['doc']][$m['type']][] = $m['date'];
        }
        foreach ($groups as $doc => $types) {
            $fail = static fn(string $why) => new HttpError(409, 'orphan_moves', "الحركات لازم تكون تابعة لمستند مؤكّد ($doc): $why", ['doc' => $doc]);
            if (count($types) !== 1) {
                throw $fail('رقم المستند مستخدم لنوعين');
            }
            $type = (string)array_key_first($types);
            $dates = $types[$type];
            if ($type === 'CXL') {
                foreach ($ctx->orders as $o) {
                    if (($o['st'] ?? '') === 'cx' && ($o['cx']['doc'] ?? null) === $doc) {
                        continue 2;
                    }
                }
                throw $fail('مفيش أوردر ملغي بالرقم ده');
            }
            // a hold's return or write-off is filed under the hold's number: its record is updated in this same push
            if ($type === 'HLD' && isset($ctx->holds[$doc])) {
                continue;
            }
            // the difference of an objection the factory agreed to: with that delivery only, on the receipt's own day
            if (Rules::isFixDoc((string)$doc)) {
                $no = substr((string)$doc, 0, -strlen(Rules::FIX_DOC));
                $row = Database::one('SELECT type, status, on_date FROM docs WHERE doc_no = ? AND gone = 0', [$no]);
                if ($type !== 'RCV' || !isset($rules->fixedReceipts[$no]) || $row === null || $row['type'] !== 'RCV' || $row['status'] !== 'done') {
                    throw $fail('تعديل الاستلام بيتسجل مع موافقة المصنع بس');
                }
                foreach ($dates as $d) {
                    if ($d !== $row['on_date']) {
                        throw $fail('تاريخ الحركة مش تاريخ المستند');
                    }
                }
                continue;   // its quantities: checkFixedReceipts
            }
            // a reversal files its counter-moves under "<no> (عكس)" and flips the document to "reversed"
            $isRev = str_ends_with($doc, ' (عكس)');
            // what arrived at the shop different from what was sent moves under "<no> (استلام)", with the answer to that supply only
            $isFix = str_ends_with($doc, ' (استلام)');
            $no = $isRev ? substr($doc, 0, -strlen(' (عكس)')) : ($isFix ? substr($doc, 0, -strlen(' (استلام)')) : $doc);
            if ($isFix && ($type !== 'SHP' || !isset($answered[$no]))) {
                throw $fail('فرق الاستلام بيتسجل مع الرد على التوريد بس');
            }
            $row = Database::one('SELECT type, status, rev, on_date, payload FROM docs WHERE doc_no = ? AND gone = 0', [$no]);
            if ($row === null || $row['type'] !== $type || $row['status'] !== ($isRev ? 'reversed' : 'done') || (int)$row['rev'] !== $ctx->rev) {
                throw $fail('مفيش مستند مؤكّد بالرقم ده في نفس الحفظ');
            }
            foreach ($dates as $d) {
                if (!$isRev && $d !== $row['on_date']) {
                    throw $fail('تاريخ الحركة مش تاريخ المستند');
                }
            }
            if ($isFix) {
                continue;   // its quantities: checkShopReceipts
            }
            $declared = json_decode($row['payload'], true)['nMoves'] ?? null;
            // A reversal may come in parts (orders moved to their real day later): count its distinct lines (sku, from, to);
            // each must mirror a line of the original and never exceed its quantity (checkReversalMirrorsOriginal).
            $total = $isRev
                ? (int)Database::value('SELECT COUNT(*) FROM (SELECT 1 FROM moves WHERE doc = ? GROUP BY sku, from_loc, to_loc) g', [$doc])
                : (int)Database::value('SELECT COUNT(*) FROM moves WHERE doc = ?', [$doc]);
            if (is_int($declared) && ($isRev ? $total > $declared : $declared !== $total)) {
                throw $fail("عدد الحركات ($total) مش زي اللي المستند معلنه ($declared)");
            }
            if ($isRev) {
                $this->checkReversalMirrorsOriginal($no, $doc, $fail);
            } elseif ($type === 'SWP') {
                $this->checkSwapMatchesRequest($doc, (array)json_decode($row['payload'], true), $fail);
            }
        }
    }

    /** An agreed objection: what entered the stock with the receipt and its corrections is exactly what stands as received. */
    private function checkFixedReceipts(array $fixed): void
    {
        foreach ($fixed as $no => $x) {
            $net = [];
            foreach (Database::all('SELECT sku, to_loc, SUM(q) AS q FROM moves WHERE doc IN (?, ?) GROUP BY sku, to_loc', [(string)$no, $no . Rules::FIX_DOC]) as $r) {
                $net[$r['sku']] = ($net[$r['sku']] ?? 0) + ($r['to_loc'] === 'READY' ? 1 : -1) * (int)$r['q'];
            }
            foreach ($x['recv']['lines'] as $l) {
                $net[$l['sku']] = ($net[$l['sku']] ?? 0) - $l['q'];
            }
            if (array_filter($net)) {
                throw new HttpError(409, 'bad_receipt', "حركات التعديل $no مش زي اللي المصنع وافق عليه.");
            }
        }
    }

    /** An answered shop supply: what left the stock for it, with the difference moved now, is exactly what arrived. */
    private function checkShopReceipts(array $events): void
    {
        foreach ($events as [$kind, $d]) {
            if ($kind !== 'recv') {
                continue;
            }
            $no = (string)$d['no'];
            $net = [];
            foreach (Database::all('SELECT sku, to_loc, SUM(q) AS q FROM moves WHERE doc IN (?, ?, ?) GROUP BY sku, to_loc', [$no, "$no (استلام)", "$no (عكس)"]) as $r) {
                $net[$r['sku']] = ($net[$r['sku']] ?? 0) + ($r['to_loc'] === 'EXT_SHOP' ? 1 : -1) * (int)$r['q'];
            }
            foreach ($d['hdr']['recv']['lines'] as $l) {
                $net[$l['sku']] = ($net[$l['sku']] ?? 0) - $l['q'];
            }
            if (array_filter($net)) {
                throw new HttpError(409, 'bad_receipt', "حركات التوريد $no مش زي اللي اتكتب إنه وصل.");
            }
        }
    }

    /**
     * Shop supplies tell the people concerned, as factory deliveries do: the answer and every note go to whoever handles shop
     * supplies (and the admins), never to the one who did it; a difference opens a ticket for whoever sent the supply.
     */
    private function shopNotices(array $events): void
    {
        if (!$events || $this->trustActors) {
            return;
        }
        try {
            $who = (string)($this->user['name'] ?? '');
            $to = array_values(array_diff(Notify::usersWith('ship'), [(string)$this->user['id']]));
            $state = ['full' => 'وصل كله', 'partial' => 'وصل مع تعديل', 'none' => 'ما وصلش'];
            foreach ($events as [$kind, $d, $note]) {
                $label = (string)$d['no'] . ' (' . (string)($d['hdr']['shop'] ?? '') . ')';
                $url = '/operations?tab=shops&doc=' . rawurlencode((string)$d['no']);
                if ($kind === 'note') {
                    Notify::send($to, 'delivery', "ملاحظة على توريد المحل $label من $who", (string)$note['text'], $url);
                    continue;
                }
                $r = $d['hdr']['recv'];
                $diff = $r['kind'] === 'partial' ? self::deliveryDiffText((array)($d['lines'] ?? []), $r['lines']) : '';
                $body = trim($diff . "\n" . trim((string)($r['note'] ?? '')));
                Notify::send($to, 'delivery', "توريد المحل $label: {$state[$r['kind']]} ($who)", $body, $url);
                if ($diff !== '') {
                    $owner = (string)(Database::value('SELECT id FROM users WHERE name = ? AND active = 1 AND arch = 0 ORDER BY id LIMIT 1', [(string)($d['by'] ?? '')]) ?? $this->user['id']);
                    Tickets::create($this->user, ['type' => str_contains($diff, 'زيادة') ? 'wrong' : 'lost', 'section' => 'shop', 'title' => "فرق في توريد المحل $label", 'refs' => '', 'follow' => 'shop', 'owner' => $owner, 'text' => $body], true);
                }
            }
        } catch (\Throwable $e) {
            error_log('shop notices: ' . $e->getMessage());   // a notice never stops a save
        }
    }

    /**
     * A size swap moves exactly what the approved request asked (Rules::checkSwapDoc): per sku, the same pieces out of and
     * into «ready».
     * @param callable(string):\Throwable $fail
     */
    private function checkSwapMatchesRequest(string $doc, array $payload, callable $fail): void
    {
        $id = (string)(($payload['hdr'] ?? [])['fromDraft'] ?? '');
        $req = $id === '' ? null : json_decode((string)Database::value("SELECT payload FROM docs WHERE id = ? AND type = 'SWP' AND status = 'draft'", [$id]), true);
        $want = [];
        foreach ((array)($req['lines'] ?? []) as $l) {
            $q = (int)($l['q'] ?? 0);
            $want[(string)($l['sku'] ?? '')] = ($want[(string)($l['sku'] ?? '')] ?? 0) - $q;
            $want[(string)($l['to'] ?? '')] = ($want[(string)($l['to'] ?? '')] ?? 0) + $q;
        }
        $got = [];
        foreach (Database::all('SELECT sku, from_loc, to_loc, SUM(q) AS q FROM moves WHERE doc = ? GROUP BY sku, from_loc, to_loc', [$doc]) as $r) {
            $q = (int)$r['q'];
            $got[$r['sku']] = ($got[$r['sku']] ?? 0) + ($r['to_loc'] === 'READY' ? $q : 0) - ($r['from_loc'] === 'READY' ? $q : 0);
        }
        $clean = static function (array $x): array {
            $x = array_filter($x, static fn($v) => $v !== 0);
            ksort($x);
            return $x;
        };
        if (!is_array($req) || $clean($want) !== $clean($got)) {
            throw $fail('التبديل لازم يكون زي الطلب اللي اتوافق عليه بالظبط');
        }
    }

    /**
     * A reversal ("<no> (عكس)") may only put back what the document moved: every counter-move must go the opposite way of a
     * move of the original document, and per sku and direction it may not exceed the original quantity. (The app can send
     * less, e.g. it skips orders that were already returned.) Without this, a reversal could be used to post any stock change.
     * @param callable(string):\Throwable $fail
     */
    private function checkReversalMirrorsOriginal(string $no, string $revDoc, callable $fail): void
    {
        $sql = 'SELECT sku, from_loc, to_loc, SUM(q) AS q FROM moves WHERE doc = ? GROUP BY sku, from_loc, to_loc';
        $orig = [];
        foreach (Database::all($sql, [$no]) as $r) {
            $orig[$r['sku'] . '|' . $r['from_loc'] . '|' . $r['to_loc']] = (int)$r['q'];
        }
        foreach (Database::all($sql, [$revDoc]) as $r) {
            $q = (int)$r['q'];
            $mirror = $r['sku'] . '|' . $r['to_loc'] . '|' . $r['from_loc'];
            if ($q <= 0 || !isset($orig[$mirror]) || $q > $orig[$mirror]) {
                throw $fail('حركة العكس لازم تكون عكس حركة من المستند الأصلي ومش أكتر منها');
            }
        }
    }

    private function applyCollection(string $name, \stdClass $ops, Rules $rules, PushContext $ctx): void
    {
        $nextOrd = $this->maxOrd($name) + 1;

        foreach ((array)($ops->up ?? []) as $obj) {
            $row = self::toArray($obj) ?? $obj;      // arrays for the rules and the key; the object is what gets stored
            $key = Collections::keyOf($name, $row);
            if ($key === null) {
                throw new HttpError(422, 'bad_row', "Row in $name has no valid key.");
            }
            $payload = Collections::encode($obj);
            if (strlen($payload) > Collections::MAX_ROW_BYTES) {
                throw new HttpError(413, 'row_too_big', "Row $key is too large.");
            }
            $existing = $this->fetchRow($name, $key);
            if ($existing !== null && (int)$existing['rev'] > $ctx->since) {
                if ($existing['payload'] !== $payload || (int)$existing['gone'] === 1) {
                    $ctx->conflicts[] = ['coll' => $name, 'k' => $key];
                }
                continue;
            }
            if ($existing !== null && $existing['payload'] === $payload && (int)$existing['gone'] === 0) {
                continue; // nothing changed
            }
            $decodedOld = $existing === null ? null : json_decode($existing['payload'], true);   // arrays: only used by the rules
            $this->checkRow($name, $row, $decodedOld, $rules);
            if ($name === 'orders') {
                $ctx->orders[] = json_decode($payload, true);
            }
            if ($name === 'holds') {
                $ctx->holds[$key] = true;
            }
            $this->writeRow($name, $key, $row, $payload, $existing === null ? $nextOrd++ : (int)$existing['ord'], $ctx->rev, $existing !== null);
            $ctx->changed++;
        }

        foreach ((array)($ops->gone ?? []) as $key) {
            if (!is_string($key)) {
                continue;
            }
            $existing = $this->fetchRow($name, $key);
            if ($existing === null || (int)$existing['gone'] === 1) {
                continue;
            }
            if ((int)$existing['rev'] > $ctx->since) {
                $ctx->conflicts[] = ['coll' => $name, 'k' => $key];
                continue;
            }
            $old = json_decode($existing['payload'], true);
            if ($name === 'docs') {
                $rules->checkDocArchive($old);
            } elseif ($name === 'orders') {
                $rules->checkOrder();
            } elseif ($name === 'pickups') {
                $rules->checkPickup();
            } else {
                if (Collections::isFactory($name)) {   // the factory's rows are archived, never removed («mrp» alone)
                    if (!Permissions::can($this->user, 'mrp')) {
                        throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.');
                    }
                    throw new HttpError(409, 'immutable', 'بيانات المصنع مبتتمسحش، بتتأرشف.', ['coll' => $name]);
                }
                $rules->checkRows($name, is_array($old) ? $old : [], $old);
            }
            $this->markGone($name, $key, $ctx->rev);
            $ctx->changed++;
        }
    }

    private function checkRow(string $name, mixed $row, mixed $old, Rules $rules): void
    {
        if ($name === 'docs') {
            $rules->checkDoc($row, is_array($old) ? $old : null);
        } elseif ($name === 'orders') {
            $rules->checkOrder();
        } elseif ($name === 'pickups') {
            $rules->checkPickup();
        } else {
            $rules->checkRows($name, is_array($row) ? $row : [], is_array($old) ? $old : null);
        }
    }

    private function applyMeta(array $meta, Rules $rules, PushContext $ctx): void
    {
        foreach ($meta as $key => $obj) {
            if (!is_string($key) || !array_key_exists($key, Collections::META)) {
                throw new HttpError(422, 'bad_meta', "Unknown setting: $key");
            }
            $json = Collections::encode($obj);
            $value = json_decode($json, true);
            if (strlen($json) > Collections::MAX_ROW_BYTES * 4) {
                throw new HttpError(413, 'row_too_big', "Value $key is too large.");
            }
            $existing = Database::one('SELECT v, rev FROM meta WHERE k = ? FOR UPDATE', [$key]);
            if ($existing !== null && (int)$existing['rev'] > $ctx->since) {
                if ($existing['v'] !== $json) {
                    $ctx->conflicts[] = ['coll' => 'meta', 'k' => $key];
                }
                continue;
            }
            if ($existing !== null && $existing['v'] === $json) {
                continue;
            }
            $rules->checkMeta($key, $value, $existing === null ? null : json_decode($existing['v'], true));
            if ($existing === null) {
                Database::run('INSERT INTO meta (k, v, rev, updated_by, updated_at) VALUES (?,?,?,?,UTC_TIMESTAMP())', [$key, $json, $ctx->rev, $this->user['id']]);
            } else {
                Database::run('UPDATE meta SET v = ?, rev = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE k = ?', [$json, $ctx->rev, $this->user['id'], $key]);
            }
            $ctx->changed++;
        }
    }

    private function applyAudit(array $entries, PushContext $ctx): void
    {
        foreach ($entries as $obj) {
            $e = self::toArray($obj);
            if ($e === null || !is_string($e['m'] ?? null)) {
                continue;
            }
            // The server writes the actor itself: the log cannot be forged from the browser.
            Database::run(
                'INSERT INTO audit (t, by_name, msg, rev) VALUES (?,?,?,?)',
                [(int)($e['t'] ?? 0), mb_substr($this->user['name'], 0, 80), mb_substr($e['m'], 0, 500), $ctx->rev]
            );
            $ctx->changed++;
        }
    }

    // ------------------------------------------------------------------ row storage

    /** @return array<string,mixed>|null */
    private function fetchRow(string $name, string $key): ?array
    {
        if (isset(Collections::TABLES[$name])) {
            $t = Collections::TABLES[$name];
            return Database::one("SELECT payload, gone, ord, rev FROM {$t['table']} WHERE {$t['key']} = ? FOR UPDATE", [$key]);
        }
        return Database::one('SELECT payload, gone, ord, rev FROM coll_rows WHERE coll = ? AND k = ? FOR UPDATE', [$name, $key]);
    }

    private function writeRow(string $name, string $key, mixed $row, string $payload, int $ord, int $rev, bool $exists): void
    {
        if (isset(Collections::TABLES[$name])) {
            $t = Collections::TABLES[$name];
            $cols = [];
            foreach ($t['cols'] as $col => $field) {
                $v = is_array($row) ? ($row[$field] ?? null) : null;
                $cols[$col] = is_scalar($v) ? (string)$v : null;
                if ($col === 'on_date' && $cols[$col] !== null && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $cols[$col])) {
                    $cols[$col] = null;
                }
            }
            if ($exists) {
                $set = implode(', ', array_map(static fn($c) => "$c = ?", array_merge(array_keys($cols), ['payload', 'gone', 'rev'])));
                Database::run("UPDATE {$t['table']} SET $set WHERE {$t['key']} = ?", array_merge(array_values($cols), [$payload, 0, $rev, $key]));
                return;
            }
            $names = array_merge([$t['key']], array_keys($cols), ['payload', 'gone', 'ord', 'rev']);
            Database::run(
                "INSERT INTO {$t['table']} (" . implode(',', $names) . ') VALUES (' . implode(',', array_fill(0, count($names), '?')) . ')',
                array_merge([$key], array_values($cols), [$payload, 0, $ord, $rev])
            );
            return;
        }
        if ($exists) {
            Database::run('UPDATE coll_rows SET payload = ?, gone = 0, rev = ? WHERE coll = ? AND k = ?', [$payload, $rev, $name, $key]);
            return;
        }
        Database::run('INSERT INTO coll_rows (coll, k, payload, gone, ord, rev) VALUES (?,?,?,0,?,?)', [$name, $key, $payload, $ord, $rev]);
    }

    private function markGone(string $name, string $key, int $rev): void
    {
        if (isset(Collections::TABLES[$name])) {
            $t = Collections::TABLES[$name];
            Database::run("UPDATE {$t['table']} SET gone = 1, rev = ? WHERE {$t['key']} = ?", [$rev, $key]);
            return;
        }
        Database::run('UPDATE coll_rows SET gone = 1, rev = ? WHERE coll = ? AND k = ?', [$rev, $name, $key]);
    }

    private function maxOrd(string $name): int
    {
        if (isset(Collections::TABLES[$name])) {
            return (int)Database::value('SELECT COALESCE(MAX(ord),0) FROM ' . Collections::TABLES[$name]['table']);
        }
        return (int)Database::value('SELECT COALESCE(MAX(ord),0) FROM coll_rows WHERE coll = ?', [$name]);
    }

    /** @return array<string,mixed>|null */
    private static function toArray(mixed $v): ?array
    {
        if (is_array($v)) {
            return $v;
        }
        return is_object($v) ? json_decode(json_encode($v), true) : null;
    }
}
