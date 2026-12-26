<?php
declare(strict_types=1);

namespace Femini\Sync;

use Femini\Auth\Permissions;
use Femini\Database;
use Femini\Http\HttpError;

/**
 * Business rules the SERVER enforces on every change, whatever the browser sends:
 * permissions per operation type, immutable confirmed documents (a closed day refuses nothing: closing records its report),
 * and shape checks on ledger rows.
 */
final class Rules
{
    // EXT_HOLD: pieces out on a hold (photoshoot, sample, gift), until they come back or are written off
    public const LOCATIONS = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST', 'EXT_CH', 'EXT_SHOP', 'EXT_FACTORY', 'EXT_OPEN', 'EXT_ADJ', 'EXT_OFF', 'EXT_HOLD', 'EXT_COMP'];
    // HLD: a hold (out / return / write-off), MOV: a direct state change
    public const MOVE_TYPES = ['RCV', 'RTN', 'SRT', 'SCN', 'SHP', 'CLN', 'FSD', 'FRC', 'CNT', 'LOS', 'CXL', 'OPN', 'SWP', 'HLD', 'MOV', 'MKS', 'MKR'];

    /** The most a counter (move ids, document ids...) may grow in one push. */
    private const MAX_COUNTER_JUMP = 100000;

    /** Fields of a confirmed document that may still change (delivery proof, attached files, history). */
    private const DOC_MUTABLE_HDR = ['delivered', 'file', 'shpRecv', 'emp', 'recv', 'notes'];   // 'recv', 'notes': a shop supply's answer and the notes under it (checkShopDelivery); 'emp': a scan sheet's employee name can be corrected (logged in the document's history)
    private const DOC_MUTABLE_TOP = ['log', 'photo'];

    /** @param bool $trustActors true only for the CLI import: documents keep the author recorded in the backup */
    public function __construct(
        private readonly array $user,
        private readonly string $lockDate,   // the last closed day; kept for callers, refuses nothing (closing records the report only)
        private readonly string $today,
        private readonly bool $trustActors = false
    ) {
    }

    /** @var array<string,true> deliveries written in the same push (a receipt may answer one sent a moment before) */
    private array $deliveriesInPush = [];

    /** @param array<int,string> $keys */
    public function expectDeliveries(array $keys): void
    {
        foreach ($keys as $k) {
            $this->deliveriesInPush[$k] = true;
        }
    }

    public function checkMove(array $m): void
    {
        $type = (string)($m['type'] ?? '');
        if (!in_array($type, self::MOVE_TYPES, true)) {
            throw new HttpError(422, 'bad_move', "نوع حركة غير معروف: $type");
        }
        if ($type === 'OPN') {
            if (!Permissions::isManager($this->user)) {
                throw new HttpError(403, 'forbidden', 'الرصيد الافتتاحي للمدير بس.', ['needs' => 'manager']);
            }
        } elseif ($type === 'SWP') {
            // a size swap moves stock only when it answers the other side's request (checkSwapDoc): the admin / a manager
            // and the warehouse (with «swap») may each post one, never on their own request
            if (!Permissions::isManager($this->user) && !Permissions::can($this->user, 'swap')) {
                throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بتبديل المقاس.', ['needs' => 'swap']);
            }
        } elseif ($type === 'RCV' && self::isFixDoc((string)($m['doc'] ?? '')) && Permissions::can($this->user, 'fdsend')) {
            // the factory agrees to the warehouse's objection: only with that delivery, and only its difference
            // (checkDeliveryFix, SyncService::checkMovesBelongToDocs, checkFixedReceipts)
        } else {
            // a customer return (RTN) and an Amazon / noon return (MKR) move stock only once someone who approves returns
            // confirms them: the warehouse sorts / counts them and they wait (a draft, or the mkpost row's «count»)
            $this->need(in_array($type, ['RTN', 'MKR'], true) ? 'retok' : Permissions::DOC[$type]);
        }
        $date = (string)($m['date'] ?? '');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            throw new HttpError(422, 'bad_move', 'تاريخ الحركة غلط.');
        }
        foreach (['from', 'to'] as $f) {
            if (!in_array($m[$f] ?? null, self::LOCATIONS, true)) {
                throw new HttpError(422, 'bad_move', 'مكان الحركة غلط.');
            }
        }
        if (!is_int($m['id'] ?? null) || $m['id'] < 1 || $m['id'] > 9007199254740991
            || !is_int($m['q'] ?? null) || $m['q'] === 0 || abs($m['q']) > 1000000
            || !is_string($m['sku'] ?? null) || !preg_match('/^[A-Za-z0-9_.-]{1,40}$/', $m['sku'])
            || !is_string($m['doc'] ?? null) || strlen($m['doc']) > 40) {
            throw new HttpError(422, 'bad_move', 'بيانات الحركة ناقصة أو غلط.');
        }
        // Each operation only uses its own places. (The CLI import of an old backup keeps whatever history it holds.)
        if (!$this->trustActors && !self::placesFit($type, (string)$m['from'], (string)$m['to'])) {
            throw new HttpError(422, 'bad_move', 'العملية دي ما بتنقلش القطع بين المكانين دول.');
        }
    }

    /** The pairs of places each move type uses, in either direction (a reversal goes the other way). */
    private static function placesFit(string $type, string $a, string $b): bool
    {
        $inside = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST'];
        $pair = static fn(string $x, string $y): bool => ($a === $x && $b === $y) || ($a === $y && $b === $x);
        $outsideAndInside = static fn(string $out, array $in): bool => ($a === $out && in_array($b, $in, true)) || ($b === $out && in_array($a, $in, true));
        return match ($type) {
            'RCV' => $pair('EXT_FACTORY', 'READY'),
            'SHP' => $pair('READY', 'EXT_SHOP'),
            // back from the shop: sound, to clean, or scrap
            'SRT' => $outsideAndInside('EXT_SHOP', ['READY', 'DIRTY', 'SCRAP']),
            'SCN', 'CXL' => $pair('READY', 'EXT_CH'),
            // Amazon / noon: out to the channel from the sales sheet, and back by hand, like a customer return (sound, to clean, scrap, or missing)
            'MKS' => $pair('READY', 'EXT_CH'),
            'MKR' => $outsideAndInside('EXT_CH', ['READY', 'DIRTY', 'SCRAP', 'LOST']),
            'FSD' => $pair('DIRTY', 'FACTORY') || $pair('SCRAP', 'EXT_FACTORY'),
            'FRC' => $pair('FACTORY', 'READY') || $pair('FACTORY', 'SCRAP'),
            // a lost piece: found, settled (paid for), or lost for good
            'LOS' => $pair('LOST', 'READY') || $pair('LOST', 'EXT_COMP') || $pair('LOST', 'EXT_OFF'),
            'SWP' => $pair('READY', 'EXT_ADJ'),
            'CLN', 'MOV' => $a !== $b && in_array($a, $inside, true) && in_array($b, $inside, true),
            'RTN' => $outsideAndInside('EXT_CH', ['READY', 'DIRTY', 'SCRAP', 'LOST'])
                || ($a !== $b && in_array($a, ['READY', 'DIRTY', 'SCRAP', 'LOST'], true) && in_array($b, ['READY', 'DIRTY', 'SCRAP', 'LOST'], true)),
            'CNT' => $outsideAndInside('EXT_ADJ', $inside),
            'OPN' => $outsideAndInside('EXT_OPEN', $inside),
            // a hold: out from READY, back into the warehouse, or written off
            'HLD' => $outsideAndInside('EXT_HOLD', $inside) || $pair('EXT_HOLD', 'EXT_OFF'),
            default => false,
        };
    }

    /** @param array<string,mixed>|null $existing the stored row's decoded payload, if any */
    public function checkDoc(array $doc, ?array $existing): void
    {
        $type = (string)($doc['type'] ?? '');
        $perm = Permissions::DOC[$type] ?? null;
        if ($perm === null) {
            throw new HttpError(422, 'bad_doc', "نوع مستند غير معروف: $type");
        }
        if ($type === 'SWP') {
            $this->checkSwapDoc($doc, $existing);
        }
        $this->checkDocLog($doc, $existing);
        if ($type === 'SHP') {
            $this->checkShopDelivery($doc, $existing);   // somebody else confirms a shop supply, once
        }
        $status = (string)($doc['status'] ?? '');
        if (in_array($type, ['RTN', 'MKR'], true) && !empty($doc['hdr']['mk']) && !$this->trustActors) {
            $this->checkMarketReturn($doc, $existing);
        }
        if ($type === 'MKR') {
            // an Amazon / noon return is counted by the warehouse and stored only when the approver confirms it
            $perm = 'retok';
        }
        if ($type === 'RTN') {
            // the warehouse sorts a return as a draft and sends it for approval; confirming (and undoing) it is the approver's
            if ($status === 'draft') {
                if (!Permissions::canAny($this->user, ['returns', 'retok'])) {
                    throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالمرتجع.', ['needs' => 'returns']);
                }
                $perm = Permissions::can($this->user, 'returns') ? 'returns' : 'retok';
            } else {
                $perm = 'retok';
            }
        }
        $allowed = (Permissions::isManager($this->user) || (($existing['status'] ?? '') === 'done' && Permissions::can($this->user, $perm))) ? ['draft', 'done', 'reversed'] : ['draft', 'done'];   // 'reversed' only exists in imported legacy data
        if ($type === 'SHP' && $status === 'reversed' && ($existing['status'] ?? '') === 'reversed') {
            $allowed[] = 'reversed';   // a supply that never arrived stays reversed, and still takes a note (checkShopNotes)
        }
        if (!in_array($status, $allowed, true)) {
            throw new HttpError(422, 'bad_doc', 'حالة المستند غير مسموحة.');
        }
        if ($existing === null && $type === 'RCV' && $status === 'done' && !$this->trustActors) {
            // a receipt only answers a delivery the factory sent (the warehouse cannot add one of its own)
            $del = (string)(($doc['hdr'] ?? [])['delivery'] ?? '');
            if ($del === '' || (!isset($this->deliveriesInPush[$del]) && Database::value("SELECT 1 FROM coll_rows WHERE coll = 'fdel' AND k = ? AND gone = 0 AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.status')), '') <> 'draft'", [$del]) === null)) {
                throw new HttpError(422, 'no_delivery', 'الاستلام لازم يكون على توريد المصنع بعته. افتح «توريدات المصنع».');
            }
        }
        if ($existing === null) {
            if ($type !== 'SWP') {   // a size swap was checked above (checkSwapDoc): the admin / a manager, or «swap»
                $this->need($perm);
            }
            // A document is signed by whoever creates it: it cannot be filed under somebody else's name.
            if (!$this->trustActors && ($doc['by'] ?? null) !== $this->user['name']) {
                throw new HttpError(403, 'forged_actor', 'اسم منفّذ المستند لازم يكون اسمك. حدّث الصفحة.');
            }
            if ($status === 'done') {
            }
            return;
        }
        // An admin may reverse (cancel) a confirmed document: only its status flips to 'reversed', nothing else changes.
        // The counter-moves are checked separately (filed under "<no> (عكس)" in the same push).
        if (($existing['status'] ?? '') === 'done' && $status === 'reversed' && (Permissions::isManager($this->user) || Permissions::can($this->user, $perm))) {
            $was = $existing;
            $was['status'] = 'reversed';
            if (self::core($was) === self::core($doc)) {
                return;
            }
        }
        if (in_array($existing['status'] ?? '', ['done', 'reversed'], true)) {
            // A confirmed document is frozen: only the delivery/file fields and its history may change.
            if ($status !== $existing['status'] || self::core($existing) !== self::core($doc)) {
                throw new HttpError(409, 'immutable', 'المستند اتأكد ومش بيتعدّل.', ['doc' => $doc['id'] ?? null]);
            }
            return;
        }
        if ($type !== 'SWP') {   // a size swap: checkSwapDoc
            $this->need($perm);
        }
        if ($status === 'done') {
        }
    }

    /** @var array<int,array{0:string,1:array,2:?array}> what happened to shop supplies in this push: ['recv' | 'note', document, note] */
    public array $shopEvents = [];

    /** Notes under a shop supply are only added, each signed by whoever writes it. */
    private function checkShopNotes(array $doc, ?array $existing): void
    {
        $was = array_values((array)(($existing['hdr'] ?? [])['notes'] ?? []));
        $now = array_values((array)(($doc['hdr'] ?? [])['notes'] ?? []));
        if (Collections::encode($was) === Collections::encode($now)) {
            return;
        }
        if (!Permissions::isManager($this->user)) {
            $this->need('ship');
        }
        if (count($now) <= count($was) || Collections::encode(array_slice($now, 0, count($was))) !== Collections::encode($was)) {
            throw new HttpError(409, 'immutable', 'الملاحظات بتتزوّد بس.');
        }
        foreach (array_slice($now, count($was)) as $n) {
            $text = is_array($n) ? ($n['text'] ?? null) : null;
            if (!is_string($text) || trim($text) === '' || mb_strlen($text) > 500 || !is_string($n['by'] ?? null)) {
                throw new HttpError(422, 'bad_doc', 'الملاحظة فاضية أو طويلة.');
            }
            $this->checkActorField($n['by'], null);
            $this->shopEvents[] = ['note', $doc, $n];
        }
    }

    private function checkShopReceipt(array $doc, ?array $existing): void
    {
        $hdr = $doc['hdr'] ?? [];
        $old = $existing['hdr'] ?? [];
        $status = (string)($doc['status'] ?? '');
        if (!empty($old['recv']) && $status !== ($existing['status'] ?? '')) {
            throw new HttpError(409, 'immutable', 'التوريد اترد عليه؛ ما يتعكسش.');
        }
        if (Collections::encode($hdr['recv'] ?? null) === Collections::encode($old['recv'] ?? null)) {
            return;
        }
        if ($existing === null || ($existing['by'] ?? '') === $this->user['name']) {
            throw new HttpError(409, 'same_person', 'اللي عمل التوريد مش بيأكّده: لازم حد تاني يأكّد التسليم للمحل.');
        }
        if (!empty($old['recv']) || !empty($old['delivered']) || ($existing['status'] ?? '') !== 'done') {
            throw new HttpError(409, 'immutable', 'التسليم متأكد قبل كده.');
        }
        if (!Permissions::isManager($this->user)) {
            $this->need('ship');
        }
        $r = is_array($hdr['recv'] ?? null) ? $hdr['recv'] : [];
        if (!is_string($r['by'] ?? null) || $r['by'] === '') {
            throw new HttpError(422, 'bad_doc', 'الرد على التوريد لازم يكون باسم اللي رد.');
        }
        $this->checkActorField($r['by'], null);
        $kind = $r['kind'] ?? '';
        $none = $kind === 'none';
        $lines = $r['lines'] ?? null;
        $ok = in_array($kind, ['full', 'partial', 'none'], true) && is_array($lines) && array_is_list($lines)
            && $none === ($lines === []) && $none === ($status === 'reversed') && $none === empty($hdr['delivered'])
            && (!$none || trim((string)($r['note'] ?? '')) !== '') && mb_strlen((string)($r['note'] ?? '')) <= 500;
        foreach ($ok ? $lines : [] as $l) {
            $ok = $ok && is_array($l) && is_string($l['sku'] ?? null) && is_int($l['q'] ?? null) && $l['q'] > 0;
        }
        if (!$ok) {
            throw new HttpError(422, 'bad_doc', 'الرد على التوريد ناقص أو غلط.');
        }
        $this->shopEvents[] = ['recv', $doc, null];
    }

    /**
     * A shop supply (SHP) is confirmed by somebody else: whoever recorded it cannot mark it delivered. The confirmer needs
     * «توريد للمحل» (or is a manager / the admin), signs it with their own name, and it is confirmed once.
     * The answer (hdr.recv) is like the warehouse's to a factory delivery: all of it, what actually arrived («partial»), or none
     * (with a reason; the supply is reversed). The stock moves with it are checked in SyncService::checkShopReceipts.
     */
    private function checkShopDelivery(array $doc, ?array $existing): void
    {
        if ($this->trustActors) {
            return;
        }
        $this->checkShopNotes($doc, $existing);
        $this->checkShopReceipt($doc, $existing);
        $was = $existing === null ? null : (($existing['hdr'] ?? [])['delivered'] ?? null);
        $now = ($doc['hdr'] ?? [])['delivered'] ?? null;
        if (empty($now) && empty($was)) {
            return;
        }
        if ($existing === null) {
            throw new HttpError(409, 'same_person', 'اللي عمل التوريد مش بيأكّده: لازم حد تاني يأكّد التسليم للمحل.');
        }
        if (Collections::encode($was) === Collections::encode($now)) {
            return;
        }
        if (!empty($was)) {
            throw new HttpError(409, 'immutable', 'التسليم متأكد قبل كده.');
        }
        if (($existing['status'] ?? '') !== 'done') {
            throw new HttpError(409, 'immutable', 'الإذن ده اتعكس.');
        }
        if (!Permissions::isManager($this->user)) {
            $this->need('ship');
        }
        $by = is_array($now) ? ($now['by'] ?? null) : null;
        if (!is_string($by) || $by === '') {
            throw new HttpError(422, 'bad_doc', 'تأكيد التسليم لازم يكون باسم اللي أكّده.');
        }
        $this->checkActorField($by, null);
        if (($existing['by'] ?? '') === $this->user['name']) {
            throw new HttpError(409, 'same_person', 'اللي عمل التوريد مش بيأكّده: لازم حد تاني يأكّد التسليم للمحل.');
        }
    }

    /** A new or changed "who did it" field must be the signed-in user (or the system's own marker). */
    private function checkActorField(mixed $by, mixed $oldBy): void
    {
        if ($this->trustActors || $by === null || $by === $oldBy) {
            return;
        }
        if ($by !== $this->user['name'] && !in_array($by, ['النظام', 'تلقائي'], true)) {
            throw new HttpError(403, 'forged_actor', 'اسم المنفّذ لازم يكون اسمك. حدّث الصفحة.');
        }
    }

    /** The side of a size swap a user is on: «mgr» (the admin / a manager) or «wh» (the warehouse, anyone else with «swap»). */
    private function swapSide(): string
    {
        return Permissions::isManager($this->user) ? 'mgr' : 'wh';
    }

    /**
     * A size swap is a request of one side approved by the other: the warehouse approves the manager's request, the manager
     * the warehouse's. The request is a draft whose hdr.review.side is its writer's side (whoever writes its lines owns it);
     * it is confirmed by a new document whose hdr.fromDraft names a pending request of the other side, once, and that moves
     * exactly what the request asked (SyncService::checkSwapMatchesRequest). Undoing a confirmed swap is a manager's.
     */
    private function checkSwapDoc(array $doc, ?array $existing): void
    {
        if (!Permissions::isManager($this->user) && !Permissions::can($this->user, 'swap')) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بتبديل المقاس.', ['needs' => 'swap']);
        }
        if ($this->trustActors) {
            return;
        }
        $status = (string)($doc['status'] ?? '');
        $sideOf = static fn(?array $d): ?string => is_array($d['hdr']['review'] ?? null) ? (($d['hdr']['review']['side'] ?? null) ?: null) : null;
        if ($status === 'reversed' && ($existing['status'] ?? '') !== 'reversed' && !Permissions::isManager($this->user)) {
            throw new HttpError(403, 'forbidden', 'عكس تبديل المقاس للمدير بس.', ['needs' => 'manager']);
        }
        if ($status === 'draft') {
            $linesChanged = $existing === null || Collections::encode($doc['lines'] ?? []) !== Collections::encode($existing['lines'] ?? []);
            $side = $sideOf($doc);
            if ($linesChanged || $side !== $sideOf($existing)) {
                if ($side !== null && $side !== $this->swapSide()) {
                    throw new HttpError(403, 'forbidden', 'طلب التبديل بيتبعت من جهة اللي كتبه: اللي بيعدّل الأصناف هو صاحب الطلب.', ['needs' => 'swap']);
                }
                if (($doc['by'] ?? null) !== $this->user['name']) {
                    throw new HttpError(403, 'forged_actor', 'طلب التبديل لازم يكون باسمك. حدّث الصفحة.');
                }
            }
            return;
        }
        if ($status !== 'done') {
            return;
        }
        if ($existing !== null) {
            if (($existing['status'] ?? '') === 'draft') {   // a request never confirms itself: the approval is a new document
                throw new HttpError(422, 'swap_unapproved', 'تبديل المقاس بيتسجل لما الطرف التاني يوافق على الطلب.');
            }
            return;
        }
        $id = (string)(($doc['hdr'] ?? [])['fromDraft'] ?? '');
        $row = $id === '' ? null : Database::one("SELECT status, payload FROM docs WHERE id = ? AND type = 'SWP' AND gone = 0", [$id]);
        $req = $row !== null && $row['status'] === 'draft' ? json_decode($row['payload'], true) : null;
        $review = is_array($req) ? ($req['hdr']['review'] ?? null) : null;
        if (!is_array($review) || ($review['state'] ?? '') !== 'pending' || !in_array($review['side'] ?? '', ['mgr', 'wh'], true)) {
            throw new HttpError(422, 'swap_unapproved', 'تبديل المقاس بيتسجل لما الطرف التاني يوافق على الطلب: المخزن يوافق على طلب المدير، والمدير يوافق على طلب المخزن.');
        }
        if ($review['side'] === $this->swapSide()) {
            throw new HttpError(403, 'forbidden', $review['side'] === 'mgr' ? 'طلب المدير بيوافق عليه المخزن، مش مدير.' : 'طلب المخزن بيوافق عليه المدير، مش المخزن.', ['needs' => $review['side'] === 'mgr' ? 'swap' : 'manager']);
        }
        if (Database::value("SELECT 1 FROM docs WHERE type = 'SWP' AND status <> 'draft' AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.hdr.fromDraft')) = ?", [$id]) !== null) {
            throw new HttpError(409, 'swap_done', 'طلب التبديل ده اتوافق عليه قبل كده.');
        }
    }

    /** History entries added to a document must carry the signed-in user's name. */
    private function checkDocLog(array $doc, ?array $existing): void
    {
        $old = [];
        foreach ((array)($existing['log'] ?? []) as $e) {
            $old[Collections::encode($e)] = true;
        }
        foreach ((array)($doc['log'] ?? []) as $e) {
            if (!isset($old[Collections::encode($e)]) && is_array($e)) {
                $this->checkActorField($e['by'] ?? null, null);
            }
        }
    }

    /** Archiving (the `gone` flag) is only allowed for drafts. */
    public function checkDocArchive(?array $existing): void
    {
        if ($existing !== null && in_array($existing['status'] ?? '', ['done', 'reversed'], true)) {
            throw new HttpError(409, 'immutable', 'المستند المؤكد مش بيتأرشف.');
        }
    }

    /**
     * A factory delivery (توريدات المصنع): only the factory («mfg») writes what it sent; the warehouse («receive») only answers
     * it once (all / part / none), and either side adds notes under its own name. A received delivery goes back to «sent»
     * only when its receipt is undone (receive). Mirrored in fake-server.ts.
     */
    /** what happened to deliveries in this push, for the notices sent once it is saved (SyncService) */
    public array $deliveryEvents = [];

    private function checkDelivery(array $row, ?array $old): void
    {
        $status = (string)($row['status'] ?? '');
        if (!in_array($status, ['sent', 'full', 'partial', 'none', 'draft'], true)) {
            throw new HttpError(422, 'bad_delivery', 'حالة التوريد غلط.');
        }
        $lines = $row['lines'] ?? null;
        if (!is_array($lines) || !$lines) {
            throw new HttpError(422, 'bad_delivery', 'التوريد فاضي.');
        }
        if ($this->trustActors) {
            return;   // a restore / import puts deliveries back as the backup holds them (received ones included)
        }
        $notesOld = [];
        foreach ((array)($old['notes'] ?? []) as $n) {
            $notesOld[Collections::encode($n)] = true;
        }
        $fresh = [];
        foreach ((array)($row['notes'] ?? []) as $n) {
            if (!isset($notesOld[Collections::encode($n)])) {
                $fresh[] = $n;
                $this->checkActorField(is_array($n) ? ($n['by'] ?? null) : null, null);
            }
        }
        if ($old !== null && $row === $old) {
            // taken away (the only push that sends a row unchanged): whoever sends deliveries, only while it waits
            $this->need('fdsend');
            if ($status !== 'sent' && $status !== 'draft') {
                throw new HttpError(409, 'immutable', 'التوريد اتستلم ومش بيتشال.');
            }
            return;
        }
        // a draft (مسودة): written by whoever sends deliveries, shared, with no number and no answer, until it is sent; then it
        // becomes a new delivery (its number checked, the warehouse told)
        $sending = $old !== null && ($old['status'] ?? '') === 'draft';
        if ($old === null || $sending) {
            $this->need('fdsend');
            $this->checkActorField($row['by'] ?? null, $old['by'] ?? null);
            if ($status !== 'sent' && $status !== 'draft') {
                throw new HttpError(422, 'bad_delivery', 'التوريد الجديد لازم يبدأ «مستني الاستلام».');
            }
            $no = $row['no'] ?? null;
            if ($status === 'draft') {
                if ($no !== null || isset($row['recv'])) {
                    throw new HttpError(422, 'bad_delivery', 'المسودة ما لهاش رقم ولا استلام.');
                }
                return;
            }
            if ($no !== null && (!is_int($no) || $no < 1 || Database::value("SELECT 1 FROM coll_rows WHERE coll = 'fdel' AND gone = 0 AND k <> ? AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.no')) = ?", [(string)($row['id'] ?? ''), (string)$no]) !== null)) {
                throw new HttpError(409, 'stale', 'رقم التوريد اتاخد؛ اتحدّث البيانات وابعته تاني.');
            }
            if (isset($row['recv'])) {
                throw new HttpError(422, 'bad_delivery', 'التوريد الجديد لسه ما اتستلمش.');
            }
            $this->deliveryEvents[] = ['new', $row, null];
            return;
        }
        if ($status === 'draft') {
            throw new HttpError(409, 'immutable', 'التوريد اتبعت؛ ما يرجعش مسودة.');
        }
        $core = static fn(array $r): string => Collections::encode([$r['id'] ?? null, $r['no'] ?? null, $r['by'] ?? null, $r['day'] ?? null, $r['lines'] ?? null, $r['note'] ?? null]);
        if ($core($old) !== $core($row)) {
            // what was sent: corrected by whoever sends deliveries while it waits, never after the warehouse answered
            $this->need('fdsend');
            if (($old['status'] ?? '') !== 'sent' || $status !== 'sent') {
                throw new HttpError(409, 'immutable', 'التوريد اتستلم ومش بيتعدّل.');
            }
        }
        if (!$this->checkDeliveryFix($row, $old, $status) && (($old['status'] ?? '') !== $status || Collections::encode($old['recv'] ?? null) !== Collections::encode($row['recv'] ?? null))) {
            if ($status === 'sent' && (!empty($old['fixes']) || !empty($row['fix']))) {
                throw new HttpError(409, 'immutable', 'الاستلام ده اتعدّل بموافقة المصنع، فما ينفعش يتعكس. لو لسه فيه غلط قدّم اعتراض جديد.');
            }
            $this->need('receive');
            if (!(($old['status'] ?? '') === 'sent' || $status === 'sent')) {
                throw new HttpError(409, 'immutable', 'التوريد اتستلم قبل كده.');
            }
            if ($status !== 'sent') {
                $by = is_array($row['recv'] ?? null) ? ($row['recv']['by'] ?? null) : null;
                $this->checkActorField($by, is_array($old['recv'] ?? null) ? ($old['recv']['by'] ?? null) : null);
                // who sent it never confirms it: another person receives it
                if (!$this->trustActors && $by !== null && $by === ($row['by'] ?? null)) {
                    throw new HttpError(403, 'forbidden', 'اللي بعت التوريد ما ينفعش يأكد استلامه؛ حد تاني من المخزن يأكده.');
                }
                $this->deliveryEvents[] = ['recv', $row, null];
            }
        }
        if ($fresh) {
            if (!Permissions::canAny($this->user, ['fdsend', 'receive'])) {
                throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بملاحظات التوريد.', ['needs' => 'receive']);
            }
            $this->deliveryEvents[] = ['note', $row, end($fresh)];
        }
    }

    /** the moves of an agreed objection are filed under «<receipt> (تعديل)»: domain/delivery.ts fixDoc */
    public const FIX_DOC = ' (تعديل)';
    public static function isFixDoc(string $doc): bool
    {
        return str_ends_with($doc, self::FIX_DOC);
    }

    /** @var array<string,array> deliveries whose objection was agreed to in this push, by their receipt's number */
    public array $fixedReceipts = [];

    /**
     * The warehouse's objection (الاعتراض) to a delivery it received: it writes what really came and why («receive»); nothing
     * moves. Somebody else at the factory («fdsend») agrees or refuses. Agreed: what stands as received becomes exactly what the
     * warehouse wrote, kept with who agreed (fixes), and only the difference moves (checkFixedReceipts); an item can go down
     * to zero, never below (checkNoNegative). True: agreed. Mirrored in fake-server.ts deliveryFix.
     */
    private function checkDeliveryFix(array $row, array $old, string $status): bool
    {
        $enc = static fn(mixed $v): string => Collections::encode($v);
        $was = $old['fix'] ?? null;
        $now = $row['fix'] ?? null;
        $before = array_values((array)($old['fixes'] ?? []));
        $after = array_values((array)($row['fixes'] ?? []));
        if ($enc($was) === $enc($now) && $enc($before) === $enc($after)) {
            return false;
        }
        $me = (string)$this->user['name'];
        $bad = static fn(string $m): HttpError => new HttpError(422, 'bad_delivery', $m);
        $text = static fn(mixed $t): bool => is_string($t) && trim($t) !== '' && mb_strlen($t) <= 500;
        $other = function () use ($was, $me): void {
            $this->need('fdsend');
            if (is_array($was) && ($was['by'] ?? null) === $me) {
                throw new HttpError(403, 'same_person', 'اللي قدّم الاعتراض ما ينفعش يوافق عليه؛ المصنع هو اللي يرد.');
            }
        };
        if ($enc($before) !== $enc($after)) {
            if (count($after) !== count($before) + 1 || $enc(array_slice($after, 0, -1)) !== $enc($before) || $now !== null || !is_array($was) || ($was['state'] ?? '') !== 'pending') {
                throw new HttpError(409, 'immutable', 'الاعتراض ده اترد عليه أو اتسحب.');
            }
            $other();
            $f = (array)end($after);
            $okBy = is_array($f['ok'] ?? null) ? ($f['ok']['by'] ?? null) : null;
            $this->checkActorField($okBy, null);
            $sum = static function (mixed $ls) use ($enc): string {
                $m = [];
                foreach ((array)$ls as $l) {
                    $m[(string)($l['sku'] ?? '')] = ($m[(string)($l['sku'] ?? '')] ?? 0) + (int)($l['q'] ?? 0);
                }
                ksort($m, SORT_STRING);
                return $enc($m);
            };
            $recv = is_array($old['recv'] ?? null) ? $old['recv'] : [];
            $same = is_string($okBy) && $okBy !== '' && ($f['by'] ?? null) === ($was['by'] ?? null) && ($f['at'] ?? null) === ($was['at'] ?? null)
                && ($f['note'] ?? null) === ($was['note'] ?? null) && $enc($f['lines'] ?? null) === $enc($was['lines'] ?? null) && $enc($f['was'] ?? null) === $enc($recv['lines'] ?? null);
            $recv['lines'] = $was['lines'];
            if (!$same || $enc($row['recv'] ?? null) !== $enc($recv) || $status !== ($sum($row['lines']) === $sum($was['lines']) ? 'full' : 'partial')) {
                throw $bad('الموافقة لازم تكون على اللي المخزن كتبه بالظبط.');
            }
            $this->fixedReceipts[(string)($recv['doc'] ?? '')] = $row;
            $this->deliveryEvents[] = ['fixok', $row, $f];
            return true;
        }
        if ($status === 'sent' && $now === null) {
            return false;   // the receipt is undone: its open objection goes with it
        }
        if (($old['status'] ?? '') !== $status || $enc($old['recv'] ?? null) !== $enc($row['recv'] ?? null)) {
            throw new HttpError(409, 'immutable', 'التوريد اتستلم قبل كده.');
        }
        if ($now === null) {   // taken back
            $this->need('receive');
            return false;
        }
        $wrong = $bad('الاعتراض ناقص أو غلط.');
        if (!is_array($now)) {
            throw $wrong;
        }
        if (($now['state'] ?? '') === 'pending') {
            $this->need('receive');
            if (($now['by'] ?? null) !== $me) {
                throw new HttpError(403, 'forged_actor', 'اسم المنفّذ لازم يكون اسمك. حدّث الصفحة.');
            }
            if (!in_array($status, ['full', 'partial'], true) || empty(((array)($old['recv'] ?? []))['doc'])) {
                throw $bad('الاعتراض بيبقى على توريد المخزن استلمه.');
            }
            $lines = $now['lines'] ?? null;
            $ok = $text($now['note'] ?? null) && !isset($now['reply']) && is_array($lines) && array_is_list($lines) && $lines !== [];
            foreach ($ok ? $lines : [] as $l) {
                $ok = $ok && is_array($l) && is_string($l['sku'] ?? null) && is_int($l['q'] ?? null) && $l['q'] > 0;
            }
            if (!$ok) {
                throw $wrong;
            }
            $this->deliveryEvents[] = ['fix', $row, $now];
            return false;
        }
        if (($now['state'] ?? '') === 'rejected' && is_array($was) && ($was['state'] ?? '') === 'pending') {
            $other();
            $reply = is_array($now['reply'] ?? null) ? $now['reply'] : [];
            $this->checkActorField($reply['by'] ?? null, null);
            $plain = $now;
            unset($plain['reply']);
            $plain['state'] = 'pending';
            if (!$text($reply['text'] ?? null) || !is_string($reply['by'] ?? null) || $reply['by'] === '' || $enc($plain) !== $enc($was)) {
                throw $wrong;
            }
            $this->deliveryEvents[] = ['fixno', $row, $now];
            return false;
        }
        throw $wrong;
    }

    /** An archived pickup changed by someone without «pickup»: only its orders' shipping (open <-> shipped, by «scan»). Mirrored in fake-server.ts. */
    private function checkArchivedShipping(array $row, ?array $old): void
    {
        if ($old === null || !Permissions::can($this->user, 'scan')) {
            $this->need('pickup');
        }
        $orders = static fn(array $r): array => array_values(array_map(static fn($o): array => (array)$o, (array)($r['orders'] ?? [])));
        $rest = static function (array $r) use ($orders): string {
            $r['orders'] = array_map(static function (array $o): array {
                unset($o['st'], $o['sc']);
                return $o;
            }, $orders($r));
            return Collections::encode($r);
        };
        $now = $orders($row);
        $was = $orders($old);
        $ok = count($now) === count($was) && $rest($row) === $rest($old);
        foreach ($now as $i => $o) {
            if (!$ok) {
                break;
            }
            $a = (string)($was[$i]['st'] ?? 'open');
            $b = (string)($o['st'] ?? 'open');
            if (($a !== $b || Collections::encode($was[$i]['sc'] ?? null) !== Collections::encode($o['sc'] ?? null)) && !(in_array($a, ['open', 'done'], true) && in_array($b, ['open', 'done'], true))) {
                $ok = false;
            }
        }
        if (!$ok) {
            throw new HttpError(403, 'forbidden', 'دورك بيسمح بشحن أوردرات البيك أب القديم بس، مش بتعديله.', ['needs' => 'pickup']);
        }
    }

    /**
     * A return of Amazon / noon orders being sent for approval, or confirmed at once: no line of it is back already or waits in
     * another return, and one recorded before the sales sheet says so («early») has the picture of its order. The admin alone
     * may leave the picture out. Mirrored in fake-server.ts.
     */
    private function checkMarketReturn(array $doc, ?array $existing): void
    {
        $sent = ($doc['status'] ?? '') === 'draft' && ($doc['hdr']['review']['state'] ?? '') === 'pending';
        $direct = ($doc['type'] ?? '') === 'MKR' && $existing === null && empty($doc['hdr']['fromDraft']);   // one that was sent was checked then
        if (!$sent && !$direct) {
            return;
        }
        $mk = (array)$doc['hdr']['mk'];
        $refs = array_map('strval', (array)($doc['hdr']['refs'] ?? []));
        $asked = is_array($existing['hdr']['review'] ?? null) ? (array)($existing['hdr']['mk'] ?? []) : [];   // already sent by the admin without one
        foreach ($refs as $ref) {
            $order = (string)($mk[$ref]['order'] ?? '');
            if (empty($mk[$ref]['early']) || Permissions::isAdmin($this->user) || (isset($asked[$ref]) && empty($asked[$ref]['photo']) && empty($mk[$ref]['photo']))) {
                continue;
            }
            $owner = mb_substr((string)preg_replace('/[^\w.-]/', '-', $order), 0, 64);
            if (!Database::value("SELECT 1 FROM files WHERE id = ? AND kind = 'ret_photo' AND owner_id = ?", [(int)($mk[$ref]['photo'] ?? 0), $owner])) {
                throw new HttpError(422, 'photo_needed', "الأوردر $order لسه مش مرتجع في الشيت: لازم ترفع صورته الأول.");
            }
        }
        if (!$sent) {
            return;   // the line itself says whether it came back before (coll «mkpost»)
        }
        foreach ($refs as $ref) {
            $post = json_decode((string)Database::value("SELECT payload FROM coll_rows WHERE coll = 'mkpost' AND k = ? AND gone = 0", [$ref]), true);
            if (is_array($post['ret'] ?? null)) {
                $order = (string)($mk[$ref]['order'] ?? '');
                $was = (string)($post['ret']['doc'] ?? '');
                throw new HttpError(409, 'returned_before', "الأوردر $order اتسجل له مرتجع قبل كده ($was).");
            }
        }
        foreach (Database::all("SELECT payload FROM docs WHERE type = 'RTN' AND status = 'draft' AND gone = 0 AND id <> ?", [(string)$doc['id']]) as $r) {
            $d = json_decode((string)$r['payload'], true);
            if (($d['hdr']['review']['state'] ?? '') === 'pending' && ($both = array_values(array_intersect($refs, array_map('strval', (array)($d['hdr']['refs'] ?? [])))))) {
                $order = (string)($mk[$both[0]]['order'] ?? '');
                throw new HttpError(409, 'return_waiting', "الأوردر $order في مرتجع تاني مستني موافقة.");
            }
        }
    }

    public function checkOrder(): void
    {
        if (!Permissions::canAny($this->user, ['scan', 'cancel', 'returns', 'pickup', 'receive'])) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بتعديل الأوردرات.', ['needs' => 'scan']);
        }
    }

    public function checkPickup(): void
    {
        $this->need('pickup');
    }

    public function checkRows(string $coll, array $row, ?array $old = null): void
    {
        if (in_array($coll, ['sup_log', 'closes', 'f_mmoves', 'f_pay', 'f_spay', 'f_wt', 'f_wpay'], true)) {
            $this->checkActorField($row['by'] ?? null, $old['by'] ?? null);
        }
        switch ($coll) {
            // the factory (المصنع / MRP) needs «mrp» (صفحة التصنيع); the materials' ledger and the payments are written once (a
            // payment may be archived). Mirrored in lovable-v2 fake-server.ts.
            case 'f_clients':
            case 'f_models':
            case 'f_mats':
            case 'f_jobs':
            case 'f_sup':
            case 'f_po':
            case 'f_qt':
            case 'f_act':
            case 'f_wk':
                $this->needFactory();
                break;
            case 'f_mmoves':
                $this->needFactory();
                $this->checkWrittenOnce($coll, $row, $old, []);
                break;
            case 'f_pay':
            case 'f_spay':
            case 'f_wt':
            case 'f_wpay':
                $this->needFactory();
                $this->checkWrittenOnce($coll, $row, $old, ['arch']);
                break;
            case 'sup_items':
                $this->need('supplies');
                break;
            case 'sup_log':
                if (!Permissions::canAny($this->user, ['supplies', 'scan'])) {
                    throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالمستلزمات.', ['needs' => 'supplies']);
                }
                break;
            case 'closes':
                if (empty($row['auto'])) {
                    $this->need('close');
                } elseif (!$this->trustActors && ($row['date'] ?? '') >= $this->today) {
                    throw new HttpError(422, 'bad_close', 'القفل التلقائي لأيام فاتت بس.');
                }
                break;
            case 'shops':
                $this->need('ship');
                break;
            case 'archPk':
                // hidden (archived) pickups: «pickup» changes them; whoever ships by scan only ships an order of one (or undoes that)
                if (!Permissions::can($this->user, 'pickup')) {
                    $this->checkArchivedShipping($row, $old);
                }
                break;
            case 'holds':
                $this->need('internal');
                break;
            case 'settles':
                // collections and the day close are the admin's alone (mirrored in fake-server.ts)
                if (!Permissions::isAdmin($this->user)) {
                    throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.');
                }
                break;
            case 'mfg':
                // The system makes the day's order from the browser of whoever runs the day (pickup). The factory (mfg) only
                // moves the state and adds notes: a new order, or changed lines, needs pickup. Mirrored in fake-server.ts.
                $same = is_array($old) && ($old['lines'] ?? null) == ($row['lines'] ?? null) && ($old['day'] ?? null) === ($row['day'] ?? null);
                if (!$same) {
                    $this->need('pickup');
                } elseif (!Permissions::canAny($this->user, ['mfg', 'pickup'])) {
                    throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بأوردرات التصنيع.', ['needs' => 'mfg']);
                }
                // an order made by demand (`dm`) is never made again by the old levels: a page left open from before the update tries
                if (is_array($old) && !empty($old['dm']) && empty($row['dm'])) {
                    throw new HttpError(409, 'old_page', 'أوردر التصنيع ده محسوب بمعدل الطلب. الصفحة عندك قديمة: حدّثها وجرّب تاني.');
                }
                break;
            case 'mkpost':
                // an Amazon / noon line comes back once, whoever says it first: the warehouse by hand, or after the sheet
                $was = is_array($old['ret'] ?? null) ? $old['ret'] : null;
                if ($was !== null && ($was['how'] ?? '') === 'received' && is_array($row['ret'] ?? null) && ($row['ret']['doc'] ?? null) !== ($was['doc'] ?? null)) {
                    $order = (string)($row['order'] ?? '');
                    $doc = (string)($was['doc'] ?? '');
                    throw new HttpError(409, 'returned_before', "الأوردر $order اتسجل له مرتجع قبل كده ($doc).");
                }
                break;
            case 'fdel':
                $this->checkDelivery($row, $old);
                break;
            case 'oldOrd':
                if (!Permissions::canAny($this->user, ['pickup', 'returns'])) {
                    throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالبيك أب القديم.', ['needs' => 'pickup']);
                }
                break;
            default: // emps, archDocs: any signed-in user
                break;
        }
    }

    /** The factory: without «mrp» (صفحة التصنيع) it does not exist, so the answer names nothing. */
    private function needFactory(): void
    {
        if (!Permissions::can($this->user, 'mrp')) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.');
        }
    }

    /** A ledger row of the factory: a later push may not change it, except the fields in $mutable. */
    private function checkWrittenOnce(string $coll, array $row, ?array $old, array $mutable): void
    {
        if ($old === null) {
            return;
        }
        foreach ($mutable as $f) {
            unset($row[$f], $old[$f]);
        }
        if (Collections::encode(self::sortKeys($row)) !== Collections::encode(self::sortKeys($old))) {
            throw new HttpError(409, 'immutable', 'الحركة دي اتسجلت ومينفعش تتعدّل. سجّل حركة تصحيح.', ['coll' => $coll]);
        }
    }

    /** @param mixed $new decoded new value; $old decoded current value (or null) */
    public function checkMeta(string $key, mixed $new, mixed $old): void
    {
        $perm = Collections::META[$key];
        if ($key === 'lock') {
            // Closing a day needs 'close'; the automatic midnight close (a date already in the past) is open to everyone.
            $isAuto = is_string($new) && $new < $this->today && (string)$old <= $new;
            if (!$isAuto) {
                $this->need('close');
            }
            return;
        }
        if ($perm !== null) {
            $this->need($perm);
        }
        if ($key === 'costs') {
            $this->need('money');   // supply prices: who changes them must be able to see them
        }
        if (in_array($key, Collections::COUNTERS, true)) {
            if (!is_int($new) || ($old !== null && $new < $old)) {
                throw new HttpError(409, 'counter_back', "العداد $key ما ينفعش يرجع لورا.");
            }
            // A counter can never be moved back, so a huge value would lock everybody out for good: allow normal growth only
            // (the CLI import, which restores a whole backup, is exempt).
            if (!$this->trustActors && $new > (int)$old + self::MAX_COUNTER_JUMP) {
                throw new HttpError(422, 'counter_jump', "العداد $key قفز قفزة غير طبيعية.");
            }
        }
        if ($key === 'seq') {
            foreach ((array)$old as $prefix => $n) {
                if (!is_array($new) || ($new[$prefix] ?? 0) < $n) {
                    throw new HttpError(409, 'counter_back', 'ترقيم المستندات ما ينفعش يرجع لورا.');
                }
            }
        }
    }

    private function need(string $perm): void
    {
        if (!Permissions::can($this->user, $perm)) {
            throw new HttpError(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.', ['needs' => $perm]);
        }
    }

    /** The immutable part of a document, for comparison. */
    private static function core(array $doc): string
    {
        $hdr = $doc['hdr'] ?? [];
        foreach (self::DOC_MUTABLE_HDR as $k) {
            unset($hdr[$k]);
        }
        $core = $doc;
        foreach (self::DOC_MUTABLE_TOP as $k) {
            unset($core[$k]);
        }
        $core['hdr'] = $hdr;
        return Collections::encode(self::sortKeys($core));
    }

    private static function sortKeys(mixed $v): mixed
    {
        if (!is_array($v)) {
            return $v;
        }
        $isList = array_is_list($v);
        $v = array_map([self::class, 'sortKeys'], $v);
        if (!$isList) {
            ksort($v);
        }
        return $v;
    }
}
