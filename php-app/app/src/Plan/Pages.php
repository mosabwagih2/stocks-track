<?php
declare(strict_types=1);

namespace Femini\Plan;

use Femini\Http\HttpError;

/**
 * What each page of the warehouse shows, as plain data for an AI assistant (Ops\AiPages). Reads only, from the state the
 * account itself gets (Plan\State). Every answer is built field by field: a stored row is never passed on whole, so a new or
 * private field (a sheet's unread lines, a note on a settlement, a phone) does not leak by being there.
 */
final class Pages
{
    private const STATE = ['late' => 'هيخلص قبل التوريد', 'order' => 'اطلبه النهارده', 'ok' => 'كفاية', 'over' => 'زيادة', 'idle' => 'مفيش طلب عليه', 'check' => 'اجرده الأول'];
    private const TYPES = ['OPN' => 'رصيد افتتاحي', 'RCV' => 'توريدات المصنع', 'SCN' => 'شحن أوردرات', 'MOV' => 'تغيير حالة', 'CXL' => 'إلغاء أوردر', 'RTN' => 'مرتجعات العملاء', 'SRT' => 'مرتجع المحل', 'SHP' => 'توريد للمحل',
        'CNT' => 'جرد', 'CLN' => 'تصنيف حالة', 'FSD' => 'إرسال للمصنع', 'FRC' => 'استلام من المصنع', 'LOS' => 'معالجة المفقود', 'SWP' => 'تبديل مقاس', 'HLD' => 'هولد', 'MKS' => 'خروج أمازون/نون', 'MKR' => 'مرتجع أمازون/نون'];
    private const DELIVERY = ['sent' => 'مستني الاستلام', 'full' => 'اتستلم كله', 'partial' => 'اتستلم مع تعديل', 'none' => 'ما اتستلمش', 'draft' => 'مسودة'];
    private const HOLD = ['shoot' => 'عينات تصوير', 'sample' => 'عينة هترجع', 'gift' => 'هدية / إنفلونسر', 'other' => 'سبب آخر'];
    public const CHANNELS = ['vendoor', 'store', 'amazon', 'noon'];

    /** @param array{money:bool,admin:bool,manager:bool,retok:bool,swap:bool,negdetail:bool,name:string} $may what the account may see */
    public function __construct(private readonly State $s, private readonly array $may, private readonly string $sheetNote = '')
    {
    }

    // ---------------------------------------------------------------- arguments and lists

    public static function bad(string $why): HttpError
    {
        return new HttpError(422, 'bad_argument', $why);
    }

    private static function num(array $a, string $k, int $min, int $max, int|float $default): int|float
    {
        if (!isset($a[$k]) || $a[$k] === '') {
            return $default;
        }
        if (!is_numeric($a[$k]) || $a[$k] < $min || $a[$k] > $max) {
            throw self::bad("$k لازم يكون رقم من $min لـ $max.");
        }
        return Js::round((float)$a[$k]);
    }

    private static function pick(array $a, string $k, array $of, string $default = ''): string
    {
        $v = (string)($a[$k] ?? '');
        if ($v === '') {
            return $default;
        }
        return in_array($v, $of, true) ? $v : throw self::bad("$k: القيم المسموحة " . implode(' / ', $of));
    }

    private static function realDay(mixed $d): bool
    {
        return State::isDay($d) && checkdate((int)substr($d, 5, 2), (int)substr($d, 8, 2), (int)substr($d, 0, 4));
    }

    private function day(array $a, string $k, string $default): string
    {
        $v = $a[$k] ?? '';
        return $v === '' || $v === null ? $default : (self::realDay($v) ? $v : throw self::bad("$k لازم يكون تاريخ YYYY-MM-DD."));
    }

    /** @return array{0:string,1:string} the days asked, or the last `$days` */
    private function range(array $a, int $days = 14): array
    {
        $to = $this->day($a, 'to', $this->s->today);
        $from = $this->day($a, 'from', Js::addDays($to, 1 - $days));
        if ($from > $to || Js::dayDiff($from, $to) > 400) {
            throw self::bad('الفترة لازم تبدأ قبل ما تخلص، وتكون 400 يوم بالكتير.');
        }
        return [$from, $to];
    }

    /** a list cut to what was asked, always with how many there are */
    private static function list(array $rows, array $a, int $default = 50, ?callable $out = null): array
    {
        $rows = array_values($rows);
        $at = (int)self::num($a, 'offset', 0, 1000000, 0);
        $part = array_slice($rows, $at, (int)self::num($a, 'limit', 1, 500, $default));
        return ['total' => count($rows), 'shown' => count($part), 'offset' => $at, 'items' => $out ? array_map($out, $part) : $part];
    }

    private function item(string $sku): array
    {
        $k = $this->s->skus[$sku] ?? $this->s->archived[$sku] ?? null;
        return ['sku' => $sku] + ($k ? ['model' => $k['model'], 'color' => $k['color'], 'size' => $k['size']] : []);
    }

    private function model(string $sku): string
    {
        return ($this->s->skus[$sku] ?? $this->s->archived[$sku] ?? null)['model'] ?? '';
    }

    private function matches(string $sku, string $q): bool
    {
        return $q === '' || mb_stripos($sku . ' ' . $this->s->label($sku), $q) !== false;
    }

    /** pieces given as [item, count] lines, one line per item */
    private function lines(array $lines, string $k = 'q'): array
    {
        $by = [];
        foreach ($lines as $l) {
            $by[(string)$l['sku']] = ($by[(string)$l['sku']] ?? 0) + (int)($l[$k] ?? 0);
        }
        return array_map(fn($sku, $n) => $this->item((string)$sku) + ['pieces' => $n], array_keys($by), $by);
    }

    private static function r1(float|int $x): float
    {
        return round($x, 1);
    }

    /** a stored time as it is shown: ISO, UTC */
    private static function time(mixed $t): ?string
    {
        if (is_int($t) || is_float($t)) {
            return gmdate('Y-m-d\TH:i:s\Z', (int)floor($t / 1000));
        }
        return is_string($t) && $t !== '' ? $t : null;
    }

    private function pickupDay(array $o): string
    {
        return $this->s->pickups[$o['pickup']]['date'] ?? '';
    }

    // ---------------------------------------------------------------- the planner

    private function settings(array $a): array
    {
        $models = [];
        foreach ((array)($a['model_growth_percent'] ?? []) as $m => $n) {
            if (!isset($this->s->models[$m])) {
                throw self::bad("model_growth_percent: مفيش موديل اسمه «{$m}».");
            }
            if (!is_numeric($n) || $n < -50 || $n > 200) {
                throw self::bad('model_growth_percent لازم يكون من -50 لـ 200.');
            }
            if (Js::round((float)$n) !== 0) {
                $models[(string)$m] = Js::round((float)$n);
            }
        }
        return ['lead' => self::num($a, 'lead_days', 0, 30, $this->s->plan['cover']), 'target' => self::num($a, 'cover_days', 1, 30, $this->s->plan['target']), 'growth' => self::num($a, 'growth_percent', -50, 100, 0),
            'models' => $models, 'cap' => self::num($a, 'factory_limit', 0, 1000000, 0), 'skipOrders' => ($a['count_open_production_orders'] ?? true) === false];
    }

    private static function runsOut(array $r, string $today): string
    {
        return $r['ready'] - $r['open'] <= 0 ? 'خلص' : ($r['out'] === null ? 'بعد أكتر من 60 يوم' : ($r['out'] === 0 ? 'النهارده' : Js::addDays($today, $r['out'])));
    }

    private function planRow(array $r): array
    {
        $counted = $r['rate'] > 0 && $r['state'] !== 'check';
        $o = $this->item($r['sku']) + ['state' => $r['state'], 'stateText' => self::STATE[$r['state']], 'order' => $r['qty'], 'ready' => $r['ready'], 'reservedForOrders' => $r['open'], 'comingFromFactory' => $r['owed'],
            'demandPerDay' => self::r1($r['rate']), 'runsOut' => $counted ? self::runsOut($r, $this->s->today) : null, 'missingBeforeDelivery' => $r['missing'], 'returnsExpected' => $r['back'],
            'readyLastsDays' => $r['rate'] > 0 ? (int)floor(max(0, $r['ready']) / $r['rate']) : null, 'surplusOver60Days' => $r['surplus']];
        if ($this->may['money']) {
            $c = $this->s->cost($r['model']);
            $o['orderCost'] = $r['qty'] * $c;
            $o['surplusValue'] = $r['surplus'] * $c;
        }
        return $o;
    }

    private const PLAN_SECTIONS = ['overview', 'order', 'chase', 'over', 'changes', 'compare', 'accuracy', 'items', 'all'];

    /** the whole planning page: the cards, what to do now, the settings and what-if, and every tab */
    public function planner(array $a): array
    {
        $section = self::pick($a, 'section', self::PLAN_SECTIONS, 'overview');
        $set = $this->settings($a);
        $p = new Planner($this->s, $set);
        $out = ['today' => $this->s->today, 'settings' => ['lead_days' => $set['lead'], 'cover_days' => $set['target'], 'growth_percent' => $set['growth'], 'model_growth_percent' => (object)$set['models'], 'factory_limit' => $set['cap'], 'count_open_production_orders' => !$set['skipOrders'],
            'note' => 'اللي ما اتبعتش اتاخد من إعدادات السيستم. الصفحة بتحفظ «أيام التصنيع» و«تكفي كام يوم بعد الاستلام» على جهاز كل واحد، فلو الأرقام مختلفة عن الشاشة ابعت نفس الأيام اللي عليها.']];
        $b = $p->base;
        if ($b === null) {
            return $out + ['empty' => true, 'note' => 'لسه مفيش طلبات متسجلة يتحسب منها.'];
        }
        $what = $set['growth'] != 0 || $set['cap'] > 0 || $set['models'];
        $now = $p->plan();
        $usual = $what ? (new Planner($this->s, ['growth' => 0, 'models' => [], 'cap' => 0] + $set))->plan() : $now;
        $of = static fn(string ...$st) => array_values(array_filter($now['rows'], static fn($r) => in_array($r['state'], $st, true)));
        $sum = static fn(array $rows, string $k) => array_sum(array_column($rows, $k));
        $value = fn(array $rows, string $k) => array_sum(array_map(fn($r) => $r[$k] * $this->s->cost($r['model']), $rows));
        $late = $of('late');
        $buy = array_values(array_filter($now['rows'], static fn($r) => $r['qty'] > 0));
        $chase = array_values(array_filter($late, static fn($r) => $r['qty'] === 0));
        $check = $of('check');
        usort($check, static fn($x, $y) => $y['rate'] <=> $x['rate']);
        $over = array_values(array_filter($of('over', 'idle'), static fn($r) => $r['surplus'] > 0));
        $w = fn($r) => $r['surplus'] * ($this->may['money'] ? $this->s->cost($r['model']) : 1);
        usort($over, static fn($x, $y) => $w($y) <=> $w($x));
        $shifts = ['models' => $p->shifts('model'), 'sizes' => $p->shifts('size'), 'colors' => $p->shifts('color')];
        $row = fn($r) => $this->planRow($r);
        $has = static fn(string $s) => $section === $s || $section === 'all';
        if ($has('overview')) {
            $out['overview'] = [
                'history' => ['days' => $b['historyDays'], 'upTo' => $b['end'], 'daysSinceLastDemand' => $b['stale'], 'warning' => $b['stale'] > 3 ? 'آخر طلب متسجل قديم: ارفع الجديد قبل ما تاخد قرار.' : null],
                'cards' => [
                    'runsOutBeforeDelivery' => ['items' => count($late), 'missingPieces' => $sum($late, 'missing')],
                    'orderFromFactory' => ['pieces' => $now['total'], 'items' => count($buy)] + ($this->may['money'] ? ['cost' => $value($buy, 'qty')] : []),
                    'stillAtFactory' => ['pieces' => $sum($now['rows'], 'owed') + ($set['skipOrders'] ? $p->orders : 0), 'counted' => !($set['skipOrders'] && $p->orders > 0), 'openProductionOrdersPieces' => $p->orders],
                    'demandPerDay' => ['pieces' => Js::round($sum($now['rows'], 'rate')), 'byChannel' => array_map(static fn($c) => ['channel' => $c['ch'], 'perDay' => self::r1($c['rate']), 'lastDay' => $c['last']], $b['channels'])],
                    'returnsExpected' => ['pieces' => $sum($now['rows'], 'back'), 'withinDays' => $set['lead'] + $set['target']],
                    'surplusOver60Days' => ['pieces' => $sum($over, 'surplus'), 'items' => count($over)] + ($this->may['money'] ? ['value' => $value($over, 'surplus')] : []),
                ],
                'todo' => ['countFirst' => ['items' => count($check), 'first' => array_slice(array_column($check, 'sku'), 0, 3)], 'order' => ['pieces' => $now['total'], 'items' => count($buy), 'first' => array_slice(array_column($buy, 'sku'), 0, 3)],
                    'chaseFactory' => ['items' => count($chase), 'first' => array_slice(array_column($chase, 'sku'), 0, 3)], 'doNotMake' => ['items' => count($over), 'first' => array_slice(array_column($over, 'sku'), 0, 3)]],
                'whatIf' => $what ? ['wanted' => $now['wanted'], 'wantedNormally' => $usual['total'], 'missing' => $sum($late, 'missing'), 'missingNormally' => $sum($usual['rows'], 'missing'), 'factoryMakes' => $now['total'], 'lastsDaysAfterDelivery' => $now['lasts']] : null,
                'changesOutOfUsual' => count(array_filter(array_merge(...array_values($shifts)), static fn($x) => $x['real'])),
                'amazonAndNoon' => ['from' => $p->market] + ($this->sheetNote !== '' ? ['note' => $this->sheetNote] : []),
                'stockLevelsRule' => $this->s->plan['lv'],
            ];
        }
        if ($has('order')) {
            $out['order'] = self::list($buy, $a, 40, $row);
            $out['countFirst'] = self::list($check, $a, 40, $row);
        }
        if ($has('chase')) {
            $out['chase'] = self::list($chase, $a, 40, $row);
        }
        if ($has('over')) {
            $out['over'] = self::list($over, $a, 40, $row);
        }
        if ($has('changes')) {
            $out['changes'] = $shifts['models'] ? ['from' => Js::addDays($b['end'], -6), 'to' => $b['end'], 'against' => 'متوسط الأسبوع في الـ 3 أسابيع اللي قبلها'] + array_map(static fn($rows) => array_map(static fn($x) => ['name' => $x['key'], 'last7Days' => $x['now'], 'usualWeek' => $x['before'], 'difference' => $x['diff'], 'percent' => $x['pct'], 'outOfUsual' => $x['real']], $rows), $shifts) : ['note' => 'محتاج 4 أسابيع بيانات على الأقل'];
        }
        if ($has('compare')) {
            $c = $p->compare($usual['rows']);
            $by = array_column($usual['rows'], null, 'sku');
            $out['compare'] = ['rule' => $this->s->plan['lv'], 'ruleOrders' => $c['total'], 'ruleItems' => $c['items'], 'ofThemInItemsOverTwoMonths' => $c['slow'], 'slowItems' => $c['slowItems'], 'lessThanNeededInFastItems' => $c['under'],
                'plannerOrders' => $usual['total'], 'differences' => self::list($c['diff'], $a, 40, fn($x) => $this->item($x['sku']) + ['rule' => $x['levels'], 'planner' => $x['planner'], 'demandPerDay' => self::r1($by[$x['sku']]['rate']), 'ready' => $by[$x['sku']]['ready'], 'comingFromFactory' => $by[$x['sku']]['owed']])];
        }
        if ($has('accuracy')) {
            $t = $b['test'];
            $pc = static fn(float|int $x) => $t['weeks'] ? Js::round($x * 100) : null;
            $out['accuracy'] = ['weeksTested' => $t['weeks'], 'averageWeeklyErrorPercent' => ['wholeStock' => $pc($t['all']), 'model' => $pc($t['model']), 'item' => $pc($t['item'])], 'warning' => $t['weeks'] < 6 ? 'الأسابيع قليلة، فالأرقام مؤشر بس.' : null,
                'returnedShareOfShippedPercent' => Js::round(end($b['curve']) * 100), 'how' => [
                    'demandPerDay' => 'متوسط آخر 14 يوم وآخر 28 يوم، من فيندور وأمازون ونون والمحل.', 'runsOut' => 'أول يوم الجاهز والراجع مش هيكفوا فيه الطلب المتوقع.', 'missingBeforeDelivery' => 'القطع اللي هتتطلب ومش هتلاقيها لحد ما الجديد يوصل.',
                    'order' => 'الطلب مع الاحتياطي خلال أيام التوصيل والتغطية، ناقص المتاح والراجع المتوقع واللي عند المصنع.', 'surplusOver60Days' => 'الجاهز اللي هيفضل بعد بيع 60 يوم، حتى لو الطلب زاد.']];
        }
        if ($has('items')) {
            $q = (string)($a['query'] ?? '');
            $st = self::pick($a, 'state', array_keys(self::STATE));
            $out['items'] = self::list(array_filter($now['rows'], fn($r) => $this->matches($r['sku'], $q) && ($st === '' || $r['state'] === $st)), $a, 40, $row);
        }
        return $out;
    }

    /** one item of the planner: the sum behind its amount, and what stays on the shelf day by day */
    public function plannerItem(array $a): array
    {
        $sku = strtoupper(trim((string)($a['sku'] ?? '')));
        $set = $this->settings($a);
        $p = new Planner($this->s, $set);
        $fold = $this->s->fold();
        foreach (array_keys($this->s->skus) as $id) {
            $sku = strtoupper((string)$id) === $sku ? (string)$id : $sku;
        }
        $sku = $fold[$sku] ?? $sku;   // a size of a free-size model is counted as its one item
        $r = array_column($p->plan()['rows'], null, 'sku')[$sku] ?? null;
        if ($r === null) {
            throw new HttpError(404, 'not_found', 'مفيش صنف بالكود ده في التخطيط.');
        }
        $days = $set['lead'] + $set['target'];
        return ['item' => $this->planRow($r), 'calculation' => $r['state'] === 'check' ? ['note' => 'الرصيد بالسالب، يعني العدد غلط. اجرد الصنف الأول.'] : ['readyOnShelf' => $r['ready'], 'minusReservedForOrders' => $r['open'], 'plusFromFactory' => $r['owed'], 'factoryPiecesCountAfterDays' => $set['lead'],
                'plusReturnsExpected' => $r['back'], 'minusDemandWithReserve' => Js::round($r['rate'] * $r['band']['hi'] * $days), 'overDays' => $days, 'reservePercent' => Js::round(($r['band']['hi'] - 1) * 100), 'order' => $r['qty'], 'cutByFactoryLimit' => $set['cap'] > 0],
            'shelfWithoutNewOrder' => $r['rate'] > 0 && $r['state'] !== 'check' ? array_map(static fn($x) => ['day' => $x['day'], 'expected' => $x['mid'], 'ifDemandIsHigher' => $x['low'], 'ifDemandIsLower' => $x['high']], $p->projection($sku, (int)self::num($a, 'days', 1, 60, 30))) : [],
            'settings' => ['lead_days' => $set['lead'], 'cover_days' => $set['target'], 'growth_percent' => $set['growth'], 'model_growth_percent' => (object)$set['models'], 'factory_limit' => $set['cap'], 'count_open_production_orders' => !$set['skipOrders']]];
    }

    // ---------------------------------------------------------------- stock and supplies

    /** ready, reserved, pull and cover of an item, and how worrying it is (as the stock map colours it) */
    private function cell(array $k): array
    {
        $d = $this->s->derived();
        $ok = $d['days'] >= 3;
        $ready = $this->s->qty($k['id'], 'READY');
        $open = $d['openAll'][$k['id']] ?? 0;
        $v = $d['rateAll'][$k['id']] ?? 0;
        $limit = $ok ? (int)ceil($v * $this->s->plan['cover']) : $k['min'];
        $level = $open > $ready || ($ok && $v > 0 && $ready === 0) ? 'crit' : ($limit > 0 && $ready - $open <= $limit ? 'warn' : '');
        return ['ready' => $ready, 'open' => $open, 'rate' => $v, 'cover' => $v > 0 ? $ready / $v : null, 'level' => $level, 'surplus' => $ok && $v > 0 && $ready / $v > 60];
    }

    public function stock(array $a): array
    {
        $section = self::pick($a, 'section', ['items', 'models', 'removed'], 'items');
        $q = (string)($a['query'] ?? '');
        $tot = array_fill_keys(State::LOCS, 0);
        foreach ($this->s->balances as $by) {
            foreach ($by as $loc => $n) {
                $tot[$loc] += $n;
            }
        }
        $out = ['totals' => $tot, 'coverDaysOfSettings' => $this->s->plan['cover'], 'pullIsEstimated' => $this->s->derived()['days'] < 3];
        if ($section === 'removed') {
            return $out + ['removed' => self::list(array_filter($this->s->archived, fn($k) => $this->matches($k['id'], $q)), $a, 100, fn($k) => $this->item($k['id']) + $this->states($k['id']))];
        }
        if ($section === 'models') {
            $m = [];
            foreach ($this->s->skus as $k) {
                $m[$k['model']] ??= ['model' => $k['model'], 'name' => $this->s->models[$k['model']] ?? $k['model'], 'colors' => [], 'sizes' => [], 'items' => 0] + array_fill_keys(State::LOCS, 0) + ['pullPerDay' => 0.0];
                $e = &$m[$k['model']];
                $e['items']++;
                $e['colors'][$k['color']] = $e['sizes'][$k['size']] = true;
                foreach (State::LOCS as $loc) {
                    $e[$loc] += $this->s->qty($k['id'], $loc);
                }
                $e['pullPerDay'] += $this->s->derived()['rateAll'][$k['id']] ?? 0;
                unset($e);
            }
            $m = array_filter($m, static fn($x) => $q === '' || mb_stripos($x['model'] . ' ' . $x['name'], $q) !== false);
            usort($m, static fn($x, $y) => $y['pullPerDay'] <=> $x['pullPerDay'] ?: $y['READY'] <=> $x['READY']);
            return $out + ['models' => self::list($m, $a, 100, fn($x) => ['colors' => array_map('strval', array_keys($x['colors'])), 'sizes' => array_map('strval', array_keys($x['sizes'])), 'pullPerDay' => self::r1($x['pullPerDay'])] + $x + ($this->may['money'] ? ['supplyPrice' => $this->s->cost($x['model']) ?: null] : []))];
        }
        $level = self::pick($a, 'level', ['crit', 'warn', 'surplus', 'negative']);
        $rows = [];
        foreach ($this->s->skus as $k) {
            $c = $this->cell($k);
            if ($this->matches($k['id'], $q) && ($level === '' || $c['level'] === $level || ($level === 'surplus' && $c['surplus']) || ($level === 'negative' && $c['ready'] < 0))) {
                $rows[] = $this->item($k['id']) + $this->states($k['id']) + ['reservedForOrders' => $c['open'], 'pullPerDay' => self::r1($c['rate']), 'lastsDays' => $c['cover'] === null ? null : (int)floor($c['cover']), 'level' => $c['level'] ?: ($c['surplus'] ? 'surplus' : 'ok')];
            }
        }
        return $out + ['items' => self::list($rows, $a, 100)];
    }

    private function states(string $sku): array
    {
        $o = [];
        foreach (State::LOCS as $loc) {
            $o[$loc] = $this->s->qty($sku, $loc);
        }
        return $o;
    }

    private static function supplyKind(array $e): string
    {
        return (string)($e['kind'] ?? (!empty($e['doc']) ? (str_contains((string)$e['doc'], 'عكس') ? 'rev' : 'auto') : (str_contains((string)($e['why'] ?? ''), 'افتتاحي') ? 'open' : ($e['q'] > 0 ? 'rcv' : 'count'))));
    }

    /** @return array<int,array<string,mixed>> each supply with its balance, use per day over 7 days, and status */
    private function supplyRows(): array
    {
        $log = $this->s->raw['sup']['log'] ?? [];
        $from = Js::addDays($this->s->today, -6);
        $bal = $use = [];
        foreach ($log as $e) {
            $id = (string)$e['item'];
            $bal[$id] = ($bal[$id] ?? 0) + $e['q'];
            if ($e['date'] >= $from && $e['date'] <= $this->s->today) {
                $k = self::supplyKind($e);
                if ($k === 'auto' || $k === 'issue' || ($k === 'rev' && $e['q'] > 0 && !empty($e['doc']))) {
                    $use[$id] = ($use[$id] ?? 0) - $e['q'];
                }
            }
        }
        $out = [];
        foreach ($this->s->raw['sup']['items'] ?? [] as $i) {
            $b = $bal[$i['id']] ?? 0;
            $u = max(0, $use[$i['id']] ?? 0) / 7;
            $min = (float)($i['min'] ?? 0);
            $r = (array)($i['auto'] ?? []);
            if (!empty($r['model'])) {
                $r['model'] = $this->s->shown((string)$r['model']);
            }
            $out[] = ['id' => (string)$i['id'], 'name' => (string)($i['name'] ?? ''), 'unit' => (string)($i['unit'] ?? ''), 'balance' => $b, 'usePerDay' => $u, 'lastsDays' => $u > 0 ? $b / $u : null, 'minimum' => $min,
                'status' => $b <= 0 ? 'crit' : (($min && $b < $min) || ($u > 0 && $b / $u < 7) ? 'warn' : 'good'), 'packSize' => (int)($i['pack'] ?? 1) ?: 1, 'packName' => (string)($i['packName'] ?? ''), 'removed' => !empty($i['arch']),
                'usedAutomatically' => ($r['kind'] ?? 'none') === 'none' ? null : array_intersect_key($r, array_flip(['kind', 'qty', 'model', 'from', 'to']))];
        }
        return $out;
    }

    public function supplies(array $a): array
    {
        $section = self::pick($a, 'section', ['items', 'log'], 'items');
        $round = static fn($r) => ['usePerDay' => self::r1($r['usePerDay']), 'lastsDays' => $r['lastsDays'] === null ? null : (int)floor($r['lastsDays'])] + $r;
        if ($section === 'items') {
            return ['supplies' => self::list($this->supplyRows(), $a, 200, $round)];
        }
        [$from, $to] = $this->range($a, 30);
        $names = array_column($this->supplyRows(), 'name', 'id');
        $item = (string)($a['item'] ?? '');
        $rows = array_filter(array_reverse($this->s->raw['sup']['log'] ?? []), static fn($e) => $e['date'] >= $from && $e['date'] <= $to && ($item === '' || (string)$e['item'] === $item));
        usort($rows, static fn($x, $y) => strcmp($y['date'], $x['date']));
        return ['from' => $from, 'to' => $to, 'log' => self::list($rows, $a, 100, static fn($e) => ['date' => $e['date'], 'item' => (string)$e['item'], 'name' => $names[$e['item']] ?? '', 'quantity' => $e['q'], 'kind' => self::supplyKind($e), 'why' => (string)($e['why'] ?? ''), 'document' => (string)($e['doc'] ?? ''), 'by' => (string)($e['by'] ?? '')])];
    }

    // ---------------------------------------------------------------- orders

    private function shortText(array $o): array
    {
        return array_map(fn($x) => $this->item($x['sku']) + ['short' => $x['short']], $this->s->derived()['blocked'][$o['ref']] ?? []);
    }

    private function orderRow(array $o, bool $pieces = true): array
    {
        $day = $this->pickupDay($o);
        $r = ['code' => $o['ref'], 'waybill' => $o['waybill'], 'pickup' => $o['pickup'], 'pickupDay' => $day, 'type' => $o['type'], 'governorate' => $o['gov'], 'status' => $o['status'], 'pieces' => count($o['lines'])];
        if ($pieces) {
            $r['items'] = $this->lines(array_map(static fn($x) => ['sku' => $x, 'q' => 1], $o['lines']));
        }
        if ($o['unmapped']) {
            $r['unknownItems'] = $o['unmapped'];
        }
        if ($o['status'] === 'open') {
            $r['daysLate'] = $day !== '' && $day < $this->s->today ? Js::dayDiff($day, $this->s->today) : 0;
            $r['stuckForStock'] = isset($this->s->derived()['blocked'][$o['ref']]);
            $r['short'] = $this->shortText($o);
        }
        if ($o['shippedDay'] !== null) {
            $r += ['shippedOn' => $o['shippedDay'], 'shippedBy' => $o['shippedBy'], 'shipDocument' => $o['shipDoc']];
        }
        if ($o['returned']) {
            $r['returned'] = ['day' => $o['returned']['day'], 'document' => $o['returned']['doc']];
        }
        if ($o['cancel']) {
            $r['cancelled'] = ['day' => $o['cancel']['day'], 'by' => $o['cancel']['by'], 'reason' => $o['cancel']['reason'], 'afterShipping' => $o['cancel']['was'] === 'shipped', 'stockReturned' => $o['cancel']['returned']];
        }
        return $this->may['money'] ? $r + ['total' => $o['total']] : $r;
    }

    public function late(array $a): array
    {
        $late = $this->s->late();
        $blocked = $this->s->derived()['blocked'];
        $q = mb_strtolower((string)($a['query'] ?? ''));
        $f = self::pick($a, 'show', ['all', 'stuck', 'waiting_scan'], 'all');
        $short = $days = [];
        foreach ($late as $o) {
            $days[$this->pickupDay($o)] = ($days[$this->pickupDay($o)] ?? 0) + 1;
            foreach ($blocked[$o['ref']] ?? [] as $x) {
                $short[$x['sku']] ??= ['short' => 0, 'orders' => 0];
                $short[$x['sku']]['short'] += $x['short'];
                $short[$x['sku']]['orders']++;
            }
        }
        uasort($short, static fn($x, $y) => $y['short'] <=> $x['short']);
        $stuck = count(array_filter($late, static fn($o) => isset($blocked[$o['ref']])));
        $list = array_filter($late, fn($o) => ($f === 'all' || isset($blocked[$o['ref']]) === ($f === 'stuck')) && ($q === '' || str_contains(mb_strtolower($o['ref'] . "\n" . $o['waybill'] . "\n" . $o['gov'] . "\n" . implode("\n", $o['lines'])), $q)));
        return ['lateOrders' => count($late), 'pieces' => array_sum(array_map(static fn($o) => count($o['lines']), $late)), 'stuckForStock' => $stuck, 'waitingScanOnly' => count($late) - $stuck, 'oldestPickup' => $late ? $this->pickupDay($late[0]) : null,
            'byPickupDay' => array_map(static fn($d, $n) => ['day' => $d, 'orders' => $n], array_keys($days), $days), 'shortItems' => array_map(fn($sku, $x) => $this->item((string)$sku) + $x + ['ready' => $this->s->qty((string)$sku, 'READY')], array_keys($short), $short),
            'orders' => self::list($list, $a, 100, fn($o) => $this->orderRow($o))];
    }

    public function orders(array $a): array
    {
        $section = self::pick($a, 'section', ['pickups', 'list', 'picking'], 'pickups');
        $blocked = $this->s->derived()['blocked'];
        if ($section === 'picking') {
            $need = [];
            foreach ($this->s->open() as $o) {
                foreach ($o['lines'] as $x) {
                    $need[$x] = ($need[$x] ?? 0) + 1;
                }
            }
            arsort($need);
            $rows = array_map(fn($sku, $n) => $this->item((string)$sku) + ['needed' => $n, 'ready' => $this->s->qty((string)$sku, 'READY'), 'difference' => $this->s->qty((string)$sku, 'READY') - $n], array_keys($need), $need);
            return ['openOrders' => count($this->s->open()), 'neededPieces' => array_sum($need), 'shortItems' => count(array_filter($rows, static fn($r) => $r['difference'] < 0)), 'picking' => self::list($rows, $a, 200)];
        }
        if ($section === 'pickups') {
            $n = [];
            foreach ($this->s->orders as $o) {
                $n[$o['pickup']] ??= ['orders' => 0, 'pieces' => 0, 'open' => 0, 'shipped' => 0, 'cancelled' => 0, 'stuckForStock' => 0];
                $n[$o['pickup']]['orders']++;
                $n[$o['pickup']]['pieces'] += count($o['lines']);
                $n[$o['pickup']][$o['status']]++;
                $n[$o['pickup']]['stuckForStock'] += isset($blocked[$o['ref']]) ? 1 : 0;
            }
            $rows = array_values($this->s->pickups);
            usort($rows, static fn($x, $y) => strcmp($y['date'], $x['date']));
            return ['pickups' => self::list($rows, $a, 60, static fn($p) => $p + ($n[$p['id']] ?? ['orders' => 0]))];
        }
        $q = mb_strtolower((string)($a['query'] ?? ''));
        $st = self::pick($a, 'status', ['open', 'shipped', 'cancelled', 'returned', 'stuck']);
        $from = $this->day($a, 'from', '');
        $to = $this->day($a, 'to', '9999-12-31');
        $rows = array_filter($this->s->orders, function ($o) use ($q, $st, $from, $to, $blocked, $a) {
            $d = $this->pickupDay($o);
            return $d >= $from && $d <= $to && ($st === '' || $o['status'] === $st || ($st === 'returned' && $o['returned']) || ($st === 'stuck' && isset($blocked[$o['ref']])))
                && (($a['pickup'] ?? '') === '' || $o['pickup'] === (string)$a['pickup']) && ($q === '' || str_contains(mb_strtolower($o['ref'] . "\n" . $o['waybill'] . "\n" . $o['gov'] . "\n" . implode("\n", $o['lines'])), $q));
        });
        usort($rows, fn($x, $y) => strcmp($this->pickupDay($y), $this->pickupDay($x)));
        $paid = $this->may['admin'] ? $this->collected() : [];
        return ['orders' => self::list($rows, $a, 50, fn($o) => $this->orderRow($o) + ($this->may['admin'] ? ['collected' => isset($paid[$o['ref']]) ? ['day' => $paid[$o['ref']]['date'], 'supplyMoney' => $paid[$o['ref']]['due'], 'settlement' => $paid[$o['ref']]['stl']] : null] : []))];
    }

    // ---------------------------------------------------------------- operations

    private function docRow(array $d): array
    {
        $h = (array)($d['hdr'] ?? []);
        $r = ['id' => (string)$d['id'], 'number' => (string)($d['no'] ?? ''), 'type' => (string)$d['type'], 'typeText' => self::TYPES[$d['type']] ?? (string)$d['type'], 'status' => (string)($d['status'] ?? ''), 'date' => (string)($d['date'] ?? ''), 'by' => (string)($d['by'] ?? '')];
        foreach (['shop', 'employee', 'reason', 'note'] as $k) {
            if (is_scalar($h[$k] ?? null) && (string)$h[$k] !== '') {
                $r[$k] = (string)$h[$k];
            }
        }
        if (is_array($h['refs'] ?? null)) {
            $r['orders'] = count($h['refs']);
        }
        if ($d['type'] === 'SHP') {   // a shop supply: did it arrive, and what arrived
            $x = is_array($h['recv'] ?? null) ? $h['recv'] : null;
            $r['arrived'] = $x['kind'] ?? (empty($h['delivered']) ? 'waiting' : 'full');
            if ($x !== null) {
                $r['arrivedPieces'] = array_sum(array_column($x['lines'], 'q'));
                $r['receivedBy'] = (string)$x['by'];
            }
        }
        if (is_array($h['review'] ?? null)) {
            $r['approval'] = ['state' => (string)($h['review']['state'] ?? ''), 'sentBy' => (string)($h['review']['by'] ?? ''), 'at' => self::time($h['review']['at'] ?? null)];
        }
        return $r;
    }

    public function documents(array $a): array
    {
        $n = (string)($a['number'] ?? '');
        if ($n !== '') {
            foreach ($this->s->raw['docs'] ?? [] as $d) {
                if (strcasecmp((string)($d['no'] ?? ''), $n) !== 0 && (string)$d['id'] !== $n) {
                    continue;
                }
                $moves = array_values(array_filter($this->s->raw['moves'], static fn($m) => ($d['no'] ?? '') !== '' && ($m['doc'] === $d['no'] || str_starts_with((string)$m['doc'], $d['no'] . ' (عكس)') || $m['doc'] === $d['no'] . ' (استلام)')));
                $refs = array_map(static fn($x) => preg_replace('/^man:/', '', (string)$x), array_values(array_filter((array)($d['hdr']['refs'] ?? []), 'is_scalar')));
                return ['document' => $this->docRow($d) + ['orderCodes' => array_slice($refs, 0, 500)], 'lines' => array_map(fn($l) => $this->item((string)$l['sku']) + array_intersect_key($l, array_flip(['q', 'exp', 'r', 'd', 'x', 'to', 'from'])), array_values(array_filter((array)($d['lines'] ?? []), static fn($l) => is_array($l) && isset($l['sku'])))),
                    'linesMean' => 'q العدد، exp المتوقع، r سليم، d محتاج نظافة، x هالك', 'moves' => self::list($moves, $a, 200, fn($m) => $this->item($m['sku']) + ['pieces' => $m['q'], 'from' => $m['from'], 'to' => $m['to'], 'date' => $m['date'], 'document' => $m['doc']])];
            }
            throw new HttpError(404, 'not_found', 'مفيش مستند بالرقم ده.');
        }
        [$from, $to] = $this->range($a, 30);
        $type = self::pick($a, 'type', array_keys(self::TYPES));
        $st = self::pick($a, 'status', ['draft', 'done', 'reversed']);
        $pcs = [];
        foreach ($this->s->raw['moves'] as $m) {
            // a size swap writes each piece twice (the old size out, the new one in): only what came in is counted
            $pcs[$m['doc']] = ($pcs[$m['doc']] ?? 0) + ($m['type'] === 'SWP' && $m['to'] !== 'READY' ? 0 : $m['q']);
        }
        $rows = array_filter($this->s->raw['docs'] ?? [], static fn($d) => ($d['date'] ?? '') >= $from && ($d['date'] ?? '') <= $to && ($type === '' || $d['type'] === $type) && ($st === '' || ($d['status'] ?? '') === $st));
        $rows = array_reverse($rows);
        usort($rows, static fn($x, $y) => strcmp((string)$y['date'], (string)$x['date']));
        return ['from' => $from, 'to' => $to, 'documents' => self::list($rows, $a, 60, fn($d) => $this->docRow($d) + ['pieces' => ($d['status'] ?? '') === 'draft' ? array_sum(array_map(static fn($l) => is_array($l) ? (int)($l['q'] ?? $l['exp'] ?? 0) : 0, (array)($d['lines'] ?? []))) : $pcs[$d['no'] ?? ''] ?? 0])];
    }

    public function holds(array $a): array
    {
        $st = self::pick($a, 'status', ['open', 'closed']);
        $rows = [];
        foreach ($this->s->raw['holds'] ?? [] as $h) {
            if ($st !== '' && $h['status'] !== $st) {
                continue;
            }
            $left = [];
            foreach ($h['events'] ?? [] as $e) {
                foreach ($e['lines'] ?? [] as $l) {
                    $left[$l['sku']] = ($left[$l['sku']] ?? 0) + ($e['kind'] === 'out' ? $l['q'] : -$l['q']);
                }
            }
            $left = array_filter($left, static fn($n) => $n > 0);
            $out = Js::dayDiff(Js::cairoDay($h['at'], $h['date'] ?? null), $this->s->today);
            $rows[] = ['number' => $h['no'], 'who' => $h['who'], 'reason' => ($h['reason'] ?? '') === 'other' ? (string)($h['reasonText'] ?? '') : (self::HOLD[$h['reason'] ?? ''] ?? ''), 'note' => (string)($h['note'] ?? ''), 'date' => $h['date'], 'by' => $h['by'], 'status' => $h['status'],
                'taken' => $this->lines($h['lines'] ?? []), 'stillOut' => array_map(fn($s, $n) => $this->item((string)$s) + ['pieces' => $n], array_keys($left), $left), 'stillOutPieces' => array_sum($left), 'daysOut' => $out, 'overdue' => $h['status'] === 'open' && $out >= 7];
        }
        usort($rows, static fn($x, $y) => strcmp($y['date'], $x['date']));
        return ['stillOutPieces' => array_sum(array_column($rows, 'stillOutPieces')), 'overdue' => count(array_filter($rows, static fn($r) => $r['overdue'])), 'holds' => self::list($rows, $a, 60)];
    }

    /** what went to the shop and came back (by the document's date), and what is there now */
    public function shop(array $a): array
    {
        [$from, $to] = $this->range($a, 30);
        $money = $this->may['money'];
        $at = $atValue = 0;
        $docs = $shops = $items = [];
        foreach ($this->s->raw['moves'] as $m) {
            $no = State::supplyOf((string)$m['doc']);
            if ($fix = $no !== (string)$m['doc']) {   // a difference found on arrival changes what went out; it is not a return
                $m['q'] = $m['from'] === 'EXT_SHOP' ? -$m['q'] : $m['q'];
            }
            $out = $fix || ($m['from'] === 'READY' && $m['to'] === 'EXT_SHOP');
            if (!$out && $m['from'] !== 'EXT_SHOP') {
                continue;
            }
            $d = $this->s->docs[$no] ?? null;
            if ($d === null || $d['status'] === 'reversed') {
                continue;
            }
            $c = $this->s->cost($this->model($m['sku']));
            $shop = (string)($d['hdr']['shop'] ?? '') ?: 'بدون اسم';
            $shops[$shop] ??= ['shop' => $shop, 'out' => 0, 'back' => 0];
            $shops[$shop][$out ? 'out' : 'back'] += $m['q'];
            $at += $out ? $m['q'] : -$m['q'];
            $atValue += ($out ? $m['q'] : -$m['q']) * $c;
            if ($d['date'] < $from || $d['date'] > $to) {
                continue;
            }
            $docs[$d['no']] ??= ['number' => $d['no'], 'kind' => $out ? 'out' : 'back', 'shop' => $shop, 'date' => $d['date'], 'by' => (string)($d['by'] ?? ''), 'pieces' => 0, 'value' => 0, 'withoutPrice' => 0];
            $docs[$d['no']]['pieces'] += $m['q'];
            $docs[$d['no']]['value'] += $m['q'] * $c;
            $docs[$d['no']]['withoutPrice'] += $c > 0 ? 0 : $m['q'];
            $items[$m['sku']] ??= ['out' => 0, 'back' => 0];
            $items[$m['sku']][$out ? 'out' : 'back'] += $m['q'];
        }
        usort($docs, static fn($x, $y) => strcmp($y['date'], $x['date']) ?: strcmp($y['number'], $x['number']));
        $sum = static function (string $k) use ($docs, $money): array {
            $r = array_filter($docs, static fn($d) => $d['kind'] === $k);
            return ['documents' => count($r), 'pieces' => array_sum(array_column($r, 'pieces'))] + ($money ? ['value' => array_sum(array_column($r, 'value')), 'piecesWithoutPrice' => array_sum(array_column($r, 'withoutPrice'))] : []);
        };
        uasort($items, static fn($x, $y) => $y['out'] <=> $x['out']);
        return ['from' => $from, 'to' => $to, 'wentOut' => $sum('out'), 'cameBack' => $sum('back'), 'atShopNow' => ['pieces' => $at] + ($money ? ['value' => $atValue] : []), 'shopsAllTime' => array_values($shops),
            'documents' => self::list($docs, $a, 60, static fn($d) => $money ? $d : array_diff_key($d, ['value' => 1, 'withoutPrice' => 1])), 'items' => self::list(array_map(fn($s, $x) => $this->item((string)$s) + $x, array_keys($items), $items), $a, 60)];
    }

    /** @return array<string,int> every delivery's number: its own, or its place among those written before numbers */
    private function deliveryNumbers(): array
    {
        $all = array_filter($this->s->raw['fdel'] ?? [], static fn($d) => $d['status'] !== 'draft');
        $old = array_values(array_filter($all, static fn($d) => empty($d['no'])));
        usort($old, static fn($x, $y) => strcmp((string)$x['at'], (string)$y['at']));
        $n = [];
        foreach ($old as $i => $d) {
            $n[$d['id']] = $i + 1;
        }
        foreach ($all as $d) {
            if (!empty($d['no'])) {
                $n[$d['id']] = (int)$d['no'];
            }
        }
        return $n;
    }

    /** @return array<string,array{sent:int,got:int}> items whose count differs from what was sent */
    private static function diff(array $sent, array $got): array
    {
        $m = [];
        foreach ([['sent', $sent], ['got', $got]] as [$k, $lines]) {
            foreach ($lines as $l) {
                $m[$l['sku']] ??= ['sent' => 0, 'got' => 0];
                $m[$l['sku']][$k] += $l['q'];
            }
        }
        return array_filter($m, static fn($x) => $x['sent'] !== $x['got']);
    }

    public function deliveries(array $a): array
    {
        $from = $this->day($a, 'from', '');
        $to = $this->day($a, 'to', '9999-12-31');
        $st = self::pick($a, 'status', array_keys(self::DELIVERY));
        $no = $this->deliveryNumbers();
        $only = (int)self::num($a, 'number', 1, 1000000, 0);
        $rows = array_filter($this->s->raw['fdel'] ?? [], static fn($d) => $d['day'] >= $from && $d['day'] <= $to && ($st === '' || $d['status'] === $st) && ($only === 0 || ($no[$d['id']] ?? 0) === $only));
        $z = ['deliveries' => 0, 'sentPieces' => 0, 'waitingDeliveries' => 0, 'waitingPieces' => 0, 'receivedPieces' => 0, 'missingPieces' => 0, 'extraPieces' => 0, 'withDifference' => 0];
        $per = [];
        $add = static function (string $sku, string $k, int $n) use (&$per): void {
            $per[$sku] ??= ['sent' => 0, 'received' => 0, 'difference' => 0];
            $per[$sku][$k] += $n;
        };
        foreach ($rows as $d) {
            if ($d['status'] === 'draft') {
                continue;
            }
            $sent = array_sum(array_column($d['lines'], 'q'));
            $z['deliveries']++;
            $z['sentPieces'] += $sent;
            foreach ($d['lines'] as $l) {
                $add($l['sku'], 'sent', $l['q']);
            }
            if ($d['status'] === 'sent') {
                $z['waitingDeliveries']++;
                $z['waitingPieces'] += $sent;
                continue;
            }
            $got = $d['recv']['lines'] ?? [];
            $z['receivedPieces'] += array_sum(array_column($got, 'q'));
            foreach ($got as $l) {
                $add($l['sku'], 'received', $l['q']);
            }
            $diff = self::diff($d['lines'], $got);
            $z['withDifference'] += $diff ? 1 : 0;
            foreach ($diff as $sku => $x) {
                $z[$x['got'] < $x['sent'] ? 'missingPieces' : 'extraPieces'] += abs($x['got'] - $x['sent']);
                $add((string)$sku, 'difference', $x['got'] - $x['sent']);
            }
        }
        usort($rows, static fn($x, $y) => strcmp($y['day'], $x['day']) ?: strcmp((string)$y['at'], (string)$x['at']));
        uasort($per, static fn($x, $y) => $y['sent'] <=> $x['sent']);
        return ['summary' => $z, 'deliveries' => self::list($rows, $a, 12, fn($d) => ['number' => $no[$d['id']] ?? null, 'day' => $d['day'], 'by' => (string)($d['by'] ?? ''), 'status' => $d['status'], 'statusText' => self::DELIVERY[$d['status']] ?? $d['status'], 'note' => (string)($d['note'] ?? ''), 'sentPieces' => array_sum(array_column($d['lines'], 'q')), 'sent' => $this->lines($d['lines']),
                'received' => isset($d['recv']) ? ['by' => (string)($d['recv']['by'] ?? ''), 'at' => self::time($d['recv']['at'] ?? null), 'document' => $d['recv']['doc'] ?? null, 'pieces' => array_sum(array_column($d['recv']['lines'] ?? [], 'q')),
                    'differences' => array_map(fn($s, $x) => $this->item((string)$s) + $x, array_keys($x = self::diff($d['lines'], $d['recv']['lines'] ?? [])), $x)] : null,
                'notes' => array_map(static fn($n) => ['by' => (string)($n['by'] ?? ''), 'at' => self::time($n['at'] ?? null), 'text' => (string)($n['text'] ?? '')], $d['notes'] ?? [])]),
            'items' => self::list(array_map(fn($s, $x) => $this->item((string)$s) + $x, array_keys($per), $per), $a, 60)];
    }

    public function production(array $a): array
    {
        $p = $this->s->production();
        $day = $this->day($a, 'day', '');
        $rows = $this->s->raw['mfg'] ?? [];
        usort($rows, static fn($x, $y) => strcmp((string)$y['day'], (string)$x['day']));
        $head = static fn($o) => ['id' => $o['id'], 'day' => $o['day'], 'by' => (string)($o['by'] ?? ''), 'status' => (string)($o['status'] ?? ''), 'statusChangedAt' => self::time($o['statusAt'] ?? null), 'items' => count($o['lines'] ?? [])] + ['asked' => $p['sum'][$o['id']]['asked'], 'received' => $p['sum'][$o['id']]['got'], 'left' => $p['sum'][$o['id']]['left']];
        if ($day !== '') {
            foreach ($rows as $o) {
                if ($o['day'] === $day) {
                    return ['order' => $head($o) + ['notes' => array_map(static fn($n) => ['by' => (string)($n['by'] ?? ''), 'at' => self::time($n['at'] ?? null), 'text' => (string)($n['text'] ?? '')], $o['notes'] ?? [])],
                        'lines' => self::list($o['lines'] ?? [], $a, 300, fn($l) => $this->item($l['sku']) + ['asked' => $l['qty'], 'urgent' => !empty($l['urgent']), 'received' => $g = $p['got'][$o['id']][$l['sku']] ?? 0, 'left' => ($o['status'] ?? '') === 'closed' ? 0 : max(0, $l['qty'] - $g), 'readyNow' => $this->s->qty($l['sku'], 'READY')])];
                }
            }
            throw new HttpError(404, 'not_found', 'مفيش أوردر تصنيع في اليوم ده.');
        }
        $owed = $p['owed'];
        arsort($owed);
        return ['atFactoryPieces' => array_sum($owed), 'receivedOnOrders' => array_sum(array_column($p['sum'], 'got')), 'levels' => $this->s->plan['lv'], 'orders' => self::list($rows, $a, 60, $head),
            'atFactoryByItem' => self::list(array_map(fn($s, $n) => $this->item((string)$s) + ['left' => $n, 'readyNow' => $this->s->qty((string)$s, 'READY')], array_keys($owed), $owed), $a, 100)];
    }

    // ---------------------------------------------------------------- Amazon and noon

    public function market(array $a): array
    {
        $section = self::pick($a, 'section', ['summary', 'demand', 'codes', 'recipes', 'returns', 'left_stock'], 'summary');
        $s = $this->s;
        $posts = array_column($s->raw['mkpost'] ?? [], null, 'id');
        $note = $this->sheetNote !== '' ? ['sheet' => $this->sheetNote] : [];
        $pieces = fn(array $ps) => array_map(fn($x) => $this->item((string)$x['sku']) + ['pieces' => $x['qty']] + (isset($x['to']) ? ['to' => (string)$x['to']] : []), $ps);
        if ($section === 'recipes') {
            return ['recipes' => self::list($s->raw['mkrec'] ?? [], $a, 100, static fn($r) => ['channel' => $r['ch'], 'code' => $r['family'], 'versions' => array_map(static fn($v) => ['from' => $v['from'], 'by' => (string)($v['by'] ?? ''), 'pieces' => array_map(static fn($l) => ['model' => $s->shown((string)$l['model']), 'color' => $l['color'], 'count' => $l['qty']], $v['lines'])], $r['versions'])])];
        }
        if ($section === 'left_stock') {
            $rows = array_reverse(array_values($posts));
            usort($rows, static fn($x, $y) => strcmp((string)$y['date'], (string)$x['date']));
            $f = self::pick($a, 'show', ['all', 'not_allowed_by_stock', 'returned', 'return_waiting_approval'], 'all');
            $rows = array_filter($rows, static fn($p) => match ($f) {
                'not_allowed_by_stock' => !empty($p['wait']), 'returned' => !empty($p['ret']), 'return_waiting_approval' => ($p['count']['state'] ?? '') === 'pending', default => true
            });
            return ['lines' => self::list($rows, $a, 60, fn($p) => ['channel' => $p['ch'], 'order' => $p['order'], 'orderDay' => $p['date'], 'quantity' => $p['qty']] + (empty($p['wait']) || $this->may['negdetail'] ? ['code' => $p['code'], 'pieces' => $pieces($p['pieces'] ?? [])] : []) + [ 'document' => (string)($p['doc'] ?? ''), 'beforeStockCount' => !empty($p['pre']), 'waitingStock' => !empty($p['wait']),
                'return' => !empty($p['ret']) ? ['how' => $p['ret']['how'], 'document' => $p['ret']['doc'] ?? null, 'pieces' => $pieces($p['ret']['pieces'] ?? []), 'note' => (string)($p['ret']['note'] ?? '')] : null, 'returnCount' => !empty($p['count']) ? ['state' => $p['count']['state'], 'by' => (string)$p['count']['by'], 'pieces' => $pieces($p['count']['pieces'] ?? [])] : null])] + $note;
        }
        if (!$s->lines) {
            return ['empty' => true, 'note' => 'شيت مبيعات أمازون ونون مش متاح دلوقتي.'] + $note;
        }
        if ($section === 'codes') {
            return ['codesWaitingForPieces' => self::list(Sheet::unconfirmed($s->lines, $s->recipes), $a, 100, static fn($x) => ['channel' => $x['ch'], 'code' => $x['family'], 'sizes' => $x['sizes'], 'lines' => $x['lines'], 'title' => $x['title'], 'example' => $x['example'], 'lastDay' => $x['last']])] + $note;
        }
        if ($section === 'returns') {
            return ['comingBack' => self::list(Sheet::returns($s->lines, $s->refunds, $posts), $a, 60, fn($r) => ['channel' => $r['ch'], 'order' => $r['order'], 'code' => $r['code'], 'kind' => $r['kind'], 'quantity' => $r['qty'], 'of' => $r['of'], 'pieces' => $pieces($r['pieces']), 'status' => $r['status'], 'day' => $r['date'], 'reason' => $r['reason'], 'countState' => $r['count']])] + $note;
        }
        if ($section === 'demand') {
            $d = $s->derived();
            $dm = $d['market'];
            $from = Js::addDays($s->today, -13);
            $shop = $store = [];
            foreach ($s->orders as $o) {
                $day = $this->pickupDay($o);
                if ($o['status'] !== 'cancelled' && $day !== '' && $day >= $from && $day <= $s->today) {
                    foreach ($o['lines'] as $x) {
                        $shop[$x] = ($shop[$x] ?? 0) + 1;
                    }
                }
            }
            foreach ($s->store as $x) {
                if ($x['date'] >= $from && $x['date'] <= $s->today) {
                    $store[$x['sku']] = ($store[$x['sku']] ?? 0) + $x['qty'];
                }
            }
            $rows = [];
            foreach (array_keys($dm['velocity'] + $dm['pending']) as $sku) {
                $sku = (string)$sku;
                $rate = ($dm['velocity'][$sku] ?? 0) + ($d['velocity'][$sku] ?? 0) + ($d['store'][$sku] ?? 0);
                $free = $s->qty($sku, 'READY') - ($dm['pending'][$sku] ?? 0) - ($d['demand'][$sku] ?? 0);
                $rows[] = $this->item($sku) + ['amazon' => $dm['byCh']['AMAZON'][$sku] ?? 0, 'noon' => $dm['byCh']['NOON'][$sku] ?? 0, 'vendoor' => $shop[$sku] ?? 0, 'store' => $store[$sku] ?? 0, 'perDay' => $rate, 'ready' => $s->qty($sku, 'READY'), 'reserved' => $dm['pending'][$sku] ?? 0,
                    'lastsDays' => $rate > 0 ? max(0, $free) / $rate : null, 'needed' => max(0, (int)ceil($rate * $s->plan['target'] - $free))];
            }
            usort($rows, static fn($x, $y) => $y['needed'] <=> $x['needed'] ?: $y['perDay'] <=> $x['perDay']);
            return ['days' => 14, 'coverDays' => $s->plan['target'], 'items' => self::list($rows, $a, 100, static fn($r) => ['perDay' => self::r1($r['perDay']), 'lastsDays' => $r['lastsDays'] === null ? null : (int)floor($r['lastsDays'])] + $r)] + $note;
        }
        [$from, $to] = $this->range($a);
        $c = Sheet::counts($s->lines, $from, $to, $s->recipes);
        $m = $s->market();
        return ['from' => $from, 'to' => $to, 'channels' => array_map(fn($x) => ['orders' => $x['orders'], 'pieces' => $x['pieces'], 'linesWithUnknownCode' => $x['unknown'], 'byState' => $x['byState']] + ($this->may['money'] ? ['sales' => $x['priced'] ? $x['sales'] : null] : []), $c),
            'today' => Sheet::dayFlow($s->lines, $s->recipes, $s->today), 'codesWaitingForPieces' => count(Sheet::unconfirmed($s->lines, $s->recipes)), 'comingBack' => count(Sheet::returns($s->lines, $s->refunds, $posts)), 'linesNotAllowedByStock' => count(array_filter($posts, static fn($p) => !empty($p['wait']))),
            'linesWithoutSize' => count($m['noSize']), 'itemsNotInCatalog' => (object)$m['missing']] + $note;
    }

    // ---------------------------------------------------------------- the home page and the analytics

    /** orders asked by pickup day and shipped by scan day, day by day (Vendoor) */
    private function vendoorDays(string $from, string $to): array
    {
        $rows = [];
        for ($d = $from; $d <= $to; $d = Js::addDays($d, 1)) {
            $rows[$d] = ['req' => 0, 'pcs' => 0, 'ship' => 0, 'shipPcs' => 0, 'cancelled' => 0];
        }
        foreach ($this->s->orders as $o) {
            $p = $this->pickupDay($o);
            if ($o['status'] === 'cancelled') {
                if (isset($rows[$p])) {
                    $rows[$p]['cancelled']++;
                }
                continue;
            }
            if (isset($rows[$p])) {
                $rows[$p]['req']++;
                $rows[$p]['pcs'] += count($o['lines']);
            }
            if ($o['status'] === 'shipped' && isset($rows[$o['shippedDay'] ?? ''])) {
                $rows[$o['shippedDay']]['ship']++;
                $rows[$o['shippedDay']]['shipPcs'] += count($o['lines']);
            }
        }
        return $rows;
    }

    private function window(string $from, string $to): array
    {
        $r = $this->vendoorDays($from, $to);
        $sum = static fn(string $k) => array_sum(array_column($r, $k));
        return ['from' => $from, 'to' => $to, 'orders' => $sum('req'), 'pieces' => $sum('pcs'), 'shipped' => $sum('ship'), 'shippedPieces' => $sum('shipPcs'), 'cancelled' => $sum('cancelled'), 'shipRatePercent' => $sum('req') ? Js::round(min($sum('ship'), $sum('req')) / $sum('req') * 100) : 0];
    }

    /** asked and left per day for every channel */
    private function daily(string $from, string $to): array
    {
        $v = $this->vendoorDays($from, $to);
        $mk = $this->s->lines ? Sheet::daily($this->s->lines, $this->s->recipes, $from, Js::dayDiff($from, $to) + 1) : null;
        $st = [];
        foreach ($this->s->store as $p) {
            $st[$p['date']]['pcs'] = ($st[$p['date']]['pcs'] ?? 0) + $p['qty'];
            $st[$p['date']]['docs'][$p['doc']] = true;
        }
        $out = [];
        foreach ($v as $d => $r) {
            $o = ['day' => $d, 'vendoor' => ['orders' => $r['req'], 'pieces' => $r['pcs'], 'shippedOrders' => $r['ship'], 'shippedPieces' => $r['shipPcs']], 'store' => ['documents' => count($st[$d]['docs'] ?? []), 'pieces' => $st[$d]['pcs'] ?? 0]];
            foreach ($mk ? ['AMAZON' => 'amazon', 'NOON' => 'noon'] : [] as $ch => $k) {
                $o[$k] = ['orders' => $mk[$d]['req'][$ch], 'pieces' => $mk[$d]['pcs'][$ch], 'shippedOrders' => $mk[$d]['ship'][$ch], 'shippedPieces' => $mk[$d]['shipPcs'][$ch]];
            }
            $out[] = $o;
        }
        return $out;
    }

    /** Amazon / noon orders that left, each credited to who shipped that day (two people or nobody: the supervisor) */
    private function marketShippers(string $from, string $to): array
    {
        $who = [];
        $sup = '';
        foreach ($this->s->orders as $o) {
            if ($o['status'] === 'shipped' && $o['shippedBy'] && $o['shippedDay'] !== null) {
                $who[$o['shippedDay']][$o['shippedBy']] = true;
                $sup = $sup === '' && preg_match('/abdallah|عبد\s*الله/iu', $o['shippedBy']) ? $o['shippedBy'] : $sup;
            }
        }
        $sup = $sup ?: 'Abdallah';
        return array_map(static fn($x) => $x + ['by' => count($who[$x['day']] ?? []) === 1 ? (string)array_key_first($who[$x['day']]) : $sup], $this->s->lines ? Sheet::left($this->s->lines, $this->s->recipes, $from, $to) : []);
    }

    /** returns and size swaps waiting for someone's approval */
    private function approvals(): array
    {
        $todo = $mine = [];
        $side = $this->may['manager'] ? 'mgr' : 'wh';
        foreach ($this->s->raw['docs'] ?? [] as $d) {
            $r = $d['hdr']['review'] ?? null;
            if (($d['status'] ?? '') !== 'draft' || !is_array($r) || !in_array($r['state'] ?? '', ['pending', 'rejected'], true)) {
                continue;
            }
            $x = ['kind' => self::TYPES[$d['type']] ?? $d['type'], 'document' => (string)$d['id'], 'by' => (string)($r['by'] ?? ''), 'at' => self::time($r['at'] ?? null), 'sentBackToFix' => $r['state'] === 'rejected'];
            if ($d['type'] === 'RTN') {
                $x['kind'] = !empty($d['hdr']['mk']) ? self::TYPES['MKR'] : $x['kind'];
                $x['orders'] = count($d['hdr']['refs'] ?? []);
                if ($r['state'] === 'pending' && $this->may['retok']) {
                    $todo[] = $x;
                } elseif ($x['by'] === $this->may['name']) {
                    $mine[] = $x;
                }
            } elseif ($d['type'] === 'SWP' && $this->may['swap'] && !empty($r['side'])) {
                $x['pieces'] = array_sum(array_map(static fn($l) => (int)($l['q'] ?? 0), $d['lines'] ?? []));
                if ($r['side'] === $side) {
                    $mine[] = $x;
                } elseif ($r['state'] === 'pending') {
                    $todo[] = $x;
                }
            }
        }
        foreach ($this->s->raw['mkpost'] ?? [] as $p) {
            if (!empty($p['ret']) || ($p['count']['state'] ?? '') !== 'pending' || !empty($p['count']['draft'])) {
                continue;
            }
            $x = ['kind' => self::TYPES['MKR'], 'channel' => $p['ch'], 'order' => $p['order'], 'by' => (string)$p['count']['by'], 'at' => self::time($p['count']['at'] ?? null), 'pieces' => array_sum(array_column($p['count']['pieces'], 'qty'))];
            if ($this->may['retok']) {
                $todo[] = $x;
            } elseif ($x['by'] === $this->may['name']) {
                $mine[] = $x;
            }
        }
        $old = static fn($x, $y) => strcmp((string)$x['at'], (string)$y['at']);
        usort($todo, $old);
        usort($mine, $old);
        return ['waitingForThisAccount' => $todo, 'sentByThisAccount' => $mine];
    }

    public function home(array $a): array
    {
        $day = $this->day($a, 'day', $this->s->today);
        $s = $this->s;
        $blocked = $s->derived()['blocked'];
        $orders = array_values(array_filter($s->orders, fn($o) => $o['status'] !== 'cancelled' && $this->pickupDay($o) === $day));
        $n = static fn(array $os) => ['orders' => count($os), 'pieces' => array_sum(array_map(static fn($o) => count($o['lines']), $os))];
        $done = array_filter($orders, static fn($o) => $o['status'] === 'shipped');
        $open = array_filter($orders, static fn($o) => $o['status'] === 'open');
        $team = [];
        $add = static function (string $by, int $orders, int $mk, int $pcs) use (&$team): void {
            $team[$by] ??= ['name' => $by, 'orders' => 0, 'amazonNoonOrders' => 0, 'pieces' => 0];
            $team[$by]['orders'] += $orders;
            $team[$by]['amazonNoonOrders'] += $mk;
            $team[$by]['pieces'] += $pcs;
        };
        foreach ($done as $o) {
            if ($o['shippedBy']) {
                $add($o['shippedBy'], 1, 0, count($o['lines']));
            }
        }
        foreach ($this->marketShippers($day, $day) as $x) {
            $add($x['by'], 0, 1, $x['pieces']);
        }
        $m = array_fill_keys(['shipped', 'returned', 'received', 'amazonNoonShipped', 'amazonNoonReturned'], 0);
        $end = ['ready' => 0, 'damagedOrLost' => 0];
        foreach ($s->raw['moves'] as $x) {
            if ($x['date'] > $day) {
                continue;
            }
            foreach ([[$x['to'], 1], [$x['from'], -1]] as [$loc, $sign]) {
                $end['ready'] += $loc === 'READY' ? $sign * $x['q'] : 0;
                $end['damagedOrLost'] += $loc === 'SCRAP' || $loc === 'LOST' ? $sign * $x['q'] : 0;
            }
            if ($x['date'] !== $day) {
                continue;
            }
            $m['shipped'] += $x['to'] === 'EXT_CH' && $x['type'] !== 'MKS' ? $x['q'] : ($x['from'] === 'EXT_CH' && $x['type'] === 'SCN' ? -$x['q'] : 0);
            $m['returned'] += $x['type'] === 'RTN' && str_starts_with($x['from'], 'EXT_') && $x['to'] !== 'LOST' ? $x['q'] : 0;
            // less what an objection to a receipt took back out (domain/reports.ts)
            $m['received'] += $x['type'] === 'RCV' ? ($x['to'] === 'READY' ? $x['q'] : (str_ends_with((string)$x['doc'], ' (تعديل)') ? -$x['q'] : 0)) : 0;
            $m['amazonNoonShipped'] += $x['type'] === 'MKS' && $x['to'] === 'EXT_CH' ? $x['q'] : 0;
            $m['amazonNoonReturned'] += $x['type'] === 'MKR' && $x['from'] === 'EXT_CH' && $x['to'] !== 'LOST' ? $x['q'] : 0;
        }
        $ok = $s->derived()['days'] >= 3;
        $byModel = $neg = $low = [];
        foreach ($s->derived()['rateAll'] as $sku => $v) {
            $byModel[$this->model((string)$sku)] = ($byModel[$this->model((string)$sku)] ?? 0) + $v;
        }
        foreach ($s->skus as $k) {
            $c = $this->cell($k);
            $row = $this->item($k['id']) + ['ready' => $c['ready'], 'reservedForOrders' => $c['open'], 'pullPerDay' => self::r1($c['rate'])];
            if ($c['ready'] < 0) {
                $neg[] = $row;
            }
            if ($c['level'] === 'warn' && ($ok || ($byModel[$k['model']] ?? 0) > 0 || $c['open'] > 0)) {
                $low[] = $row + ['lastsDays' => $c['cover'] === null ? null : (int)floor($c['cover'])];
            }
        }
        $late = $s->late();
        $lateDays = array_count_values(array_map(fn($o) => $this->pickupDay($o), $late));
        ksort($lateDays);
        $lock = (string)($s->raw['lock'] ?? '');
        $days = (int)self::num($a, 'chart_days', 1, 60, 14);
        $cut = (int)self::num($a, 'limit', 1, 500, 40);
        return ['day' => $day, 'dayClosed' => $lock !== '' && $day <= $lock, 'closedUpTo' => $lock ?: null,
            'vendoor' => ['requested' => $n($orders), 'shipped' => $n($done), 'waitingScan' => $n(array_filter($open, static fn($o) => !isset($blocked[$o['ref']]))), 'stuckForStock' => $n(array_filter($open, static fn($o) => isset($blocked[$o['ref']]))), 'note' => 'أوردرات بيك أب اليوم ده بحالتها دلوقتي.'],
            'lateFromEarlierDays' => $n($late) + ['stuckForStock' => count(array_filter($late, static fn($o) => isset($blocked[$o['ref']]))), 'byPickupDay' => (object)$lateDays], 'amazonAndNoon' => $s->lines ? Sheet::dayFlow($s->lines, $s->recipes, $day) : null,
            'stockMoves' => $m, 'stockAtEndOfDay' => $end, 'shippingTeam' => array_values($team),
            'needsAction' => ['belowZero' => count($neg), 'stuckOrders' => count($blocked), 'openNotShipped' => count($s->open()) - count($blocked), 'runningLow' => count($low), 'suppliesLow' => count($sup = array_values(array_filter($this->supplyRows(), static fn($r) => !$r['removed'] && $r['status'] !== 'good')))],
            'belowZero' => array_slice($neg, 0, $cut), 'runningLow' => array_slice($low, 0, $cut), 'suppliesLow' => array_map(static fn($r) => ['name' => $r['name'], 'balance' => $r['balance'], 'status' => $r['status'], 'lastsDays' => $r['lastsDays'] === null ? null : (int)floor($r['lastsDays'])], $sup),
            'approvals' => $this->approvals(), 'daily' => $this->daily(Js::addDays($s->today, 1 - $days), $s->today)];
    }

    public static function line(string $model): string
    {
        $m = preg_replace('/^FC-/', '', strtoupper($model));
        return str_starts_with($m, 'PAN') ? 'بانتي' : (str_starts_with($m, 'BR') ? 'برا' : (str_starts_with($m, 'SH') ? 'شورت' : 'موديلات أخرى'));
    }

    /** last day each item was asked for on a pickup, the shop or the marketplaces, and the ready stock nobody asked for in 14 days */
    private function stagnant(bool $vendoor, array $other): array
    {
        $last = [];
        $see = function (string $sku, string $day) use (&$last): void {
            if ($day !== '' && $day <= $this->s->today && $day > ($last[$sku] ?? '')) {
                $last[$sku] = $day;
            }
        };
        foreach ($other as $p) {
            $see($p['sku'], $p['date']);
        }
        foreach ($vendoor ? $this->s->orders : [] as $o) {
            if ($o['status'] !== 'cancelled') {
                foreach ($o['lines'] as $x) {
                    $see($x, $this->pickupDay($o));
                }
            }
        }
        $out = [];
        foreach ($this->s->skus as $k) {
            $ready = $this->s->qty($k['id'], 'READY');
            $l = $last[$k['id']] ?? '';
            $idle = $l !== '' ? Js::dayDiff($l, $this->s->today) : null;
            if ($ready > 0 && ($idle === null || $idle >= 14)) {
                $out[] = $this->item($k['id']) + ['ready' => $ready, 'lastAsked' => $l ?: null, 'idleDays' => $idle];
            }
        }
        usort($out, static fn($x, $y) => $y['ready'] <=> $x['ready']);
        return $out;
    }

    public function insights(array $a): array
    {
        [$from, $to] = $this->range($a);
        $ch = self::pick($a, 'channel', ['all', ...self::CHANNELS], 'all');
        $s = $this->s;
        $on = static fn(string $c) => $ch === 'all' || $ch === $c;
        $mk = array_values(array_filter($s->market()['pieces'], static fn($p) => $p['state'] !== 'cancel' && $on(strtolower($p['ch']))));
        $store = $on('store') ? $s->store : [];
        $by = [];
        $add = static function (string $sku, string $c, int $n) use (&$by): void {
            $by[$sku] ??= array_fill_keys(self::CHANNELS, 0);
            $by[$sku][$c] += $n;
        };
        foreach ($on('vendoor') ? $s->orders : [] as $o) {
            $d = $this->pickupDay($o);
            if ($o['status'] !== 'cancelled' && $d >= $from && $d <= $to) {
                foreach ($o['lines'] as $x) {
                    $add($x, 'vendoor', 1);
                }
            }
        }
        foreach ($mk as $p) {
            if ($p['date'] >= $from && $p['date'] <= $to) {
                $add($p['sku'], strtolower($p['ch']), $p['qty']);
            }
        }
        foreach ($store as $p) {
            if ($p['date'] >= $from && $p['date'] <= $to) {
                $add($p['sku'], 'store', $p['qty']);
            }
        }
        $group = ['models' => [], 'sizes' => [], 'colors' => [], 'productLines' => []];
        $chan = array_fill_keys(self::CHANNELS, 0);
        foreach ($by as $sku => $x) {
            $n = array_sum($x);
            foreach ($x as $c => $v) {
                $chan[$c] += $v;
            }
            $k = $s->skus[$sku] ?? null;   // items taken out of the catalog are in the total only, as on the page
            foreach ($k ? ['models' => $k['model'], 'sizes' => $k['size'], 'colors' => $k['color'], 'productLines' => self::line($k['model'])] : [] as $g => $v) {
                $group[$g][$v] = ($group[$g][$v] ?? 0) + $n;
            }
        }
        $total = array_sum($chan);
        $share = static function (array $g): array {
            arsort($g);
            $total = array_sum($g);
            return array_map(static fn($k, $n) => ['name' => (string)$k, 'pieces' => $n, 'percent' => $total ? round($n / $total * 100, 1) : 0], array_keys($g), $g);
        };
        $d = $s->derived();
        $dm = Sheet::demand($mk, $s->today, 14, Js::addDays($s->today, -3));
        $rate = static fn(string $x) => ($on('vendoor') ? $d['velocity'][$x] ?? 0 : 0) + ($on('store') ? $d['store'][$x] ?? 0 : 0) + ($dm['velocity'][$x] ?? 0);
        uasort($by, static fn($x, $y) => array_sum($y) <=> array_sum($x));
        $top = array_map(function ($sku, $x) use ($rate) {
            $sku = (string)$sku;
            $v = $rate($sku);
            $r = $this->s->qty($sku, 'READY');
            return $this->item($sku) + ['pieces' => array_sum($x)] + $x + ['ready' => $r, 'pullPerDay' => self::r1($v), 'lastsDays' => $v > 0 ? (int)floor($r / $v) : null];
        }, array_keys($by), $by);
        $out = $low = [];
        foreach ($s->skus as $k) {
            $r = $s->qty($k['id'], 'READY');
            $v = $d['rateAll'][$k['id']] ?? 0;
            if ($r <= 0 && ($d['openAll'][$k['id']] ?? 0) > 0) {
                $out[] = $this->item($k['id']) + ['ready' => $r, 'waitingPieces' => $d['openAll'][$k['id']]];
            } elseif ($r > 0 && $v > 0 && $r / $v < 3) {
                $low[] = $this->item($k['id']) + ['ready' => $r, 'pullPerDay' => self::r1($v), 'lastsDays' => $r / $v];
            }
        }
        usort($out, static fn($x, $y) => $y['waitingPieces'] <=> $x['waitingPieces']);
        usort($low, static fn($x, $y) => $x['lastsDays'] <=> $y['lastsDays']);
        $stuck = [];
        foreach ($d['blocked'] as $miss) {
            foreach ($miss as $x) {
                $stuck[$x['sku']] = ($stuck[$x['sku']] ?? 0) + 1;
            }
        }
        arsort($stuck);
        $n = Js::dayDiff($from, $to) + 1;
        $first = substr($s->today, 0, 8) . '01';
        $prevLast = Js::addDays($first, -1);
        $prevFirst = substr($prevLast, 0, 8) . '01';
        $month = function (string $x, string $y): array {   // the shop's orders with Amazon and noon
            $w = $this->window($x, $y);
            $m = Sheet::window($this->s->lines, $x, $y);
            $o = $w['orders'] + $m['orders'];
            $sh = $w['shipped'] + $m['shipped'];
            $c = $w['cancelled'] + $m['cancelled'];
            return ['from' => $x, 'to' => $y, 'orders' => $o, 'shipped' => $sh, 'cancelled' => $c, 'shipRatePercent' => $o ? Js::round(min($sh, $o) / $o * 100) : 0, 'cancelRatePercent' => $o + $c ? Js::round($c / ($o + $c) * 100) : 0];
        };
        $dead = $this->stagnant($on('vendoor'), array_merge($mk, $store));
        return ['from' => $from, 'to' => $to, 'channel' => $ch, 'pieces' => $total, 'piecesByChannel' => $chan, 'vendoorThisPeriod' => $this->window($from, $to), 'vendoorPeriodBefore' => $this->window(Js::addDays($from, -$n), Js::addDays($from, -1)),
            'thisMonth' => $month($first, $s->today), 'sameDaysLastMonth' => $month($prevFirst, substr($prevFirst, 0, 8) . sprintf('%02d', min((int)substr($s->today, 8, 2), (int)substr($prevLast, 8, 2)))), 'lastMonthWhole' => $month($prevFirst, $prevLast)]
            + array_map($share, $group) + ['items' => self::list($top, $a, 40), 'stuckOrders' => ['orders' => count($d['blocked']), 'itemsStoppingThem' => array_map(fn($k, $v) => $this->item((string)$k) + ['orders' => $v], array_slice(array_keys($stuck), 0, 40), array_slice(array_values($stuck), 0, 40))],
                'outOfStockWithOrdersWaiting' => self::list($out, $a, 40), 'lastsUnder3Days' => self::list($low, $a, 40, static fn($r) => ['lastsDays' => self::r1($r['lastsDays'])] + $r), 'notAskedFor14Days' => ['pieces' => array_sum(array_column($dead, 'ready'))] + self::list($dead, $a, 40), 'daily' => $this->daily($from, $to)];
    }

    /** the stock's value at the supply prices recorded now, per model and state (accounts that see money only) */
    public function value(array $a): array
    {
        $m = $unknown = $neg = [];
        foreach ($this->s->balances as $sku => $by) {
            $sku = (string)$sku;
            if (min($by) < 0) {
                $neg[] = $sku;
            }
            $model = $this->model($sku);
            if ($model === '') {
                $unknown[] = $sku;
                continue;
            }
            $m[$model] ??= ['model' => $model, 'name' => $this->s->models[$model] ?? $model, 'supplyPrice' => $this->s->cost($model) ?: null] + array_fill_keys(State::LOCS, 0);
            foreach ($by as $loc => $n) {
                $m[$model][$loc] += $n;
            }
        }
        $tot = [];
        foreach (State::LOCS as $loc) {
            $tot[$loc] = ['pieces' => array_sum(array_column($m, $loc)), 'value' => array_sum(array_map(static fn($r) => $r[$loc] * ($r['supplyPrice'] ?? 0), $m)), 'modelsWithoutPrice' => count(array_filter($m, static fn($r) => $r[$loc] !== 0 && $r['supplyPrice'] === null))];
        }
        usort($m, static fn($x, $y) => $y['READY'] * ($y['supplyPrice'] ?? 0) <=> $x['READY'] * ($x['supplyPrice'] ?? 0));
        return ['asOf' => $this->s->today, 'note' => 'بسعر التوريد المتسجل دلوقتي، مش سعر البيع ولا الربح.', 'byState' => $tot, 'models' => self::list($m, $a, 100, static fn($r) => $r + ['readyValue' => $r['supplyPrice'] === null ? null : $r['READY'] * $r['supplyPrice']]), 'itemsBelowZero' => $neg, 'itemsNotInCatalog' => $unknown];
    }

    /** orders whose return came back short, and what was decided about the missing pieces */
    public function lost(array $a): array
    {
        // the archived orders too: a return can be of an order whose pickup was archived
        $byRef = [];
        foreach ($this->s->raw['archPk'] ?? [] as $x) {
            foreach ($x['orders'] ?? [] as $o) {
                $byRef[(string)$o['ref']] = State::order($o);
            }
        }
        $byRef = array_column($this->s->orders, null, 'ref') + $byRef;
        $clean = static fn($r) => (string)preg_replace('/^man:/', '', (string)$r);
        $out = $covered = $lost = $rest = [];
        foreach ($this->s->raw['moves'] as $m) {
            if ($m['to'] === 'LOST') {
                $lost[$m['doc']][$m['sku']] = ($lost[$m['doc']][$m['sku']] ?? 0) + $m['q'];
            }
        }
        foreach ($this->s->raw['docs'] ?? [] as $d) {
            if (!in_array($d['type'], ['RTN', 'MKR'], true) || $d['status'] !== 'done') {
                continue;
            }
            $base = ['document' => $d['no'], 'day' => $d['date'], 'by' => (string)($d['by'] ?? '')];
            if (is_array($d['hdr']['parcels'] ?? null)) {
                foreach ($d['hdr']['parcels'] as $p) {
                    $items = array_map(static fn($i) => ['sku' => (string)$i['sku'], 'missing' => ($i['st'] ?? '') === 'm'], $p['items'] ?? []);
                    $n = count(array_filter($items, static fn($i) => $i['missing']));
                    if (!$n) {
                        continue;
                    }
                    $ref = $clean($p['ref'] ?? '');
                    $out[] = ['order' => $ref, 'waybill' => (string)(!empty($p['wb']) && $p['wb'] !== $ref ? $p['wb'] : ($byRef[$ref]['waybill'] ?? ''))] + $base + ['items' => $items];
                    $covered[$d['no']] = ($covered[$d['no']] ?? 0) + $n;
                }
                continue;
            }
            // a return of this app keeps, for each order, how many pieces of an item are missing (domain/lost.ts)
            $marked = array_filter((array)($d['hdr']['marks'] ?? []), static fn($m) => (bool)array_filter((array)$m, static fn($x) => ($x['l'] ?? 0) > 0 && empty($x['as'])));
            if (!$marked || empty($lost[$d['no']])) {
                continue;
            }
            $pool = $lost[$d['no']];
            foreach ($marked as $key => $m) {
                $mk = $d['hdr']['mk'][$key] ?? null;   // Amazon / noon: the order is in the return itself
                $ref = $mk ? (string)$mk['order'] : $clean($key);
                $items = array_map(static fn($s) => ['sku' => $s, 'missing' => false], $mk ? $mk['lines'] : ($byRef[$ref]['lines'] ?? []));
                $n = 0;
                foreach ($m as $sku => $x) {
                    $sku = (string)$sku;
                    $left = empty($x['as']) ? min(max(0, (int)($x['l'] ?? 0)), $pool[$sku] ?? 0) : 0;
                    if (!$left) {
                        continue;
                    }
                    $pool[$sku] -= $left;
                    $n += $left;
                    foreach ($items as &$i) {
                        if ($left > 0 && $i['sku'] === $sku && !$i['missing']) {
                            $i['missing'] = true;
                            $left--;
                        }
                    }
                    unset($i);
                    for (; $left > 0; $left--) {
                        $items[] = ['sku' => $sku, 'missing' => true];
                    }
                }
                if ($n) {
                    $out[] = ['order' => $ref, 'waybill' => $mk ? $ref : ($byRef[$ref]['waybill'] ?? '')] + $base + ['items' => $items];
                    $covered[$d['no']] = ($covered[$d['no']] ?? 0) + $n;
                }
            }
            $rest[$d['no']] = $pool;
        }
        [$from, $to] = [$this->day($a, 'from', ''), $this->day($a, 'to', '9999-12-31')];
        $extra = $settled = [];
        $decided = ['compensated' => ['pieces' => 0, 'value' => 0], 'writtenOff' => ['pieces' => 0, 'value' => 0]];
        foreach (array_reverse($this->s->raw['moves']) as $m) {
            if ($m['to'] === 'LOST') {
                $extra[$m['doc']][] = $m;
            }
            if ($m['from'] === 'LOST') {
                $settled[$m['sku']] = ($settled[$m['sku']] ?? 0) + $m['q'];
                $k = ['EXT_COMP' => 'compensated', 'EXT_OFF' => 'writtenOff'][$m['to']] ?? null;
                if ($k && $m['date'] >= $from && $m['date'] <= $to) {
                    $decided[$k]['pieces'] += $m['q'];
                    $decided[$k]['value'] += $m['q'] * $this->s->cost($this->model($m['sku']));
                }
            }
        }
        foreach ($extra as $doc => $ms) {
            $left = array_sum(array_column($ms, 'q')) - ($covered[$doc] ?? 0);
            foreach ($ms as $m) {
                if ($left <= 0) {
                    break;
                }
                $ref = preg_match('/·\s*(\S+)\s*$/u', (string)$m['note'], $x) ? $x[1] : '';
                $q = min($m['q'], $left, isset($rest[$doc]) ? ($rest[$doc][$m['sku']] ?? 0) : $left);
                if (!$q) {
                    continue;
                }
                $left -= $q;
                if (isset($rest[$doc])) {
                    $rest[$doc][$m['sku']] -= $q;
                }
                $out[] = ['order' => isset($byRef[$ref]) ? $ref : '', 'waybill' => $byRef[$ref]['waybill'] ?? '', 'document' => (string)$doc, 'day' => $m['date'], 'by' => (string)$m['by'], 'items' => array_fill(0, $q, ['sku' => $m['sku'], 'missing' => true])];
            }
        }
        usort($out, static fn($x, $y) => strcmp($x['day'], $y['day']) ?: strcmp($x['document'], $y['document']));
        foreach ($out as &$r) {
            foreach ($r['items'] as &$i) {
                $i['settled'] = $i['missing'] && ($settled[$i['sku']] ?? 0) > 0;
                $settled[$i['sku']] = ($settled[$i['sku']] ?? 0) - ($i['settled'] ? 1 : 0);
            }
            unset($i);
            $r['missing'] = $this->lines(array_map(static fn($i) => $i + ['q' => 1], array_filter($r['items'], static fn($i) => $i['missing'])));
            $r['stillUndecided'] = count(array_filter($r['items'], static fn($i) => $i['missing'] && !$i['settled']));
            $r['orderPieces'] = count($r['items']);
            unset($r['items']);
        }
        unset($r);
        $now = array_filter(array_map(static fn($b) => $b['LOST'] ?? 0, $this->s->balances));
        $rows = array_filter($out, static fn($r) => $r['day'] >= $from && $r['day'] <= $to && (empty($a['undecided_only']) || $r['stillUndecided'] > 0));
        return ['lostNow' => ['pieces' => array_sum($now), 'items' => array_map(fn($s, $n) => $this->item((string)$s) + ['pieces' => $n], array_keys($now), $now)], 'decidedInPeriod' => $this->may['money'] ? $decided : array_map(static fn($x) => ['pieces' => $x['pieces']], $decided), 'orders' => self::list($rows, $a, 60)];
    }

    public function shippingTeam(array $a): array
    {
        [$from, $to] = $this->range($a, 30);
        $m = [];
        $add = static function (string $by, string $day, string $k, int $pcs) use (&$m): void {
            $m[$by] ??= ['vendoor' => 0, 'amazonNoon' => 0, 'pieces' => 0, 'days' => []];
            $m[$by][$k]++;
            $m[$by]['pieces'] += $pcs;
            $m[$by]['days'][$day] = true;
        };
        foreach ($this->s->orders as $o) {
            if ($o['status'] === 'shipped' && $o['shippedBy'] && $o['shippedDay'] !== null && $o['shippedDay'] >= $from && $o['shippedDay'] <= $to) {
                $add($o['shippedBy'], $o['shippedDay'], 'vendoor', count($o['lines']));
            }
        }
        foreach ($this->marketShippers($from, $to) as $x) {
            $add($x['by'], $x['day'], 'amazonNoon', $x['pieces']);
        }
        $rows = array_map(static fn($k, $x) => ['name' => (string)$k, 'orders' => $x['vendoor'] + $x['amazonNoon'], 'vendoor' => $x['vendoor'], 'amazonNoon' => $x['amazonNoon'], 'pieces' => $x['pieces'], 'workDays' => count($x['days']), 'ordersPerDay' => Js::round(($x['vendoor'] + $x['amazonNoon']) / max(1, count($x['days'])))], array_keys($m), $m);
        usort($rows, static fn($x, $y) => $y['orders'] <=> $x['orders']);
        return ['from' => $from, 'to' => $to, 'orders' => array_sum(array_column($rows, 'orders')), 'team' => $rows, 'note' => 'الموظف هو اللي على ملف الإسكان. أوردرات أمازون ونون بتتحسب للي شحن فيندور يوم خروجها، ولو اتنين أو محدش بتتحسب للمشرف. الأوردرات المؤرشفة مش داخلة.'];
    }

    public function archive(array $a): array
    {
        $section = self::pick($a, 'section', ['pickups', 'documents'], 'pickups');
        if ($section === 'documents') {
            return ['documents' => self::list(array_reverse($this->s->raw['archDocs'] ?? []), $a, 60, fn($x) => $this->docRow((array)$x['d']) + ['archivedBy' => (string)($x['by'] ?? ''), 'archivedAt' => self::time($x['at'] ?? null)])];
        }
        $id = (string)($a['pickup'] ?? '');
        $rows = $this->s->raw['archPk'] ?? [];
        foreach ($id !== '' ? $rows : [] as $x) {
            if ((string)$x['p']['id'] === $id) {
                $day = (string)($x['p']['date'] ?? '');
                return ['pickup' => State::pickup($x['p']), 'orders' => self::list($x['orders'] ?? [], $a, 100, fn($o) => ['pickupDay' => $day] + array_diff_key($this->orderRow(State::order($o)), ['daysLate' => 1, 'stuckForStock' => 1, 'short' => 1]))];
            }
        }
        if ($id !== '') {
            throw new HttpError(404, 'not_found', 'مفيش بيك أب مؤرشف بالرقم ده.');
        }
        usort($rows, static fn($x, $y) => strcmp((string)($y['p']['date'] ?? ''), (string)($x['p']['date'] ?? '')));
        return ['pickups' => self::list($rows, $a, 60, static function ($x) {
            $o = array_map([State::class, 'order'], $x['orders'] ?? []);
            $n = array_count_values(array_column($o, 'status'));
            return State::pickup($x['p']) + ['orders' => count($o), 'pieces' => array_sum(array_map(static fn($r) => count($r['lines']), $o)), 'open' => $n['open'] ?? 0, 'shipped' => $n['shipped'] ?? 0, 'cancelled' => $n['cancelled'] ?? 0, 'archivedBy' => (string)($x['by'] ?? ''), 'archivedAt' => self::time($x['at'] ?? null)];
        })];
    }

    // ---------------------------------------------------------------- collections (the admin's alone)

    /** @return array<int,array<string,mixed>> the settlement sheets, by day */
    private function settles(): array
    {
        $s = $this->s->raw['settles'] ?? [];
        usort($s, static fn($x, $y) => strcmp((string)$x['date'], (string)$y['date']) ?: strcmp((string)$x['id'], (string)$y['id']));
        return $s;
    }

    /** @return array<string,array{stl:string,date:string,due:int|float}> orders collected */
    private function collected(): array
    {
        $out = [];
        foreach ($this->settles() as $s) {
            foreach ($s['rows'] as $r) {
                if ($r['type'] === 'collect') {
                    $out[$r['ref']] ??= ['stl' => $s['id'], 'date' => $r['date'] ?: $s['date'], 'due' => 0];
                    $out[$r['ref']]['due'] += $r['supply'];
                }
            }
        }
        return $out;
    }

    /** every order counted on the day it left; a day closes when all of it is collected or came back */
    private function warehouseDays(string $from, string $to): array
    {
        $by = [];
        foreach ($this->settles() as $s) {
            foreach ($s['rows'] as $r) {
                $e = $by[$r['ref']] ?? ['collect' => false, 'ret' => false, 'due' => 0, 'on' => '', 'retOn' => ''];
                if ($r['type'] === 'collect') {
                    $e['collect'] = true;
                    $e['on'] = $e['on'] ?: ($r['date'] ?: $s['date']);
                }
                if ($r['type'] === 'return' || $r['type'] === 'partial') {
                    $e['ret'] = true;
                    $e['retOn'] = $e['retOn'] ?: ($r['date'] ?: $s['date']);
                }
                $e['due'] += $r['type'] === 'collect' || $r['type'] === 'adjust' ? ($r['supply'] ?: 0) : 0;
                $by[$r['ref']] = $e;
            }
        }
        $days = [];
        $marks = $this->s->returnMarks();
        foreach ($this->s->orders as $o) {
            $day = $o['shippedDay'];
            if ($day === null || $o['status'] === 'cancelled' || ($o['status'] !== 'shipped' && !$o['returned']) || $day < $from || $day > $to) {
                continue;
            }
            $m = $by[$o['ref']] ?? null;
            $st = $m && $m['collect'] ? 'collected' : (($m && $m['ret']) || $o['returned'] ? 'returned' : 'pending');
            $on = $st === 'collected' ? $m['on'] : ($st === 'returned' ? (($m['retOn'] ?? '') ?: ($o['returned']['day'] ?? '')) : '');
            $w = ['order' => $o['ref'], 'waybill' => $o['waybill'], 'pieces' => count($o['lines']), 'state' => $st, 'value' => $st === 'pending' ? array_sum(array_map(fn($x) => $this->s->cost($this->model($x)), $o['lines'])) : $o['total'], 'supplyMoney' => $m['due'] ?? 0, 'closedOn' => $on];
            $days[$day] ??= ['day' => $day, 'orders' => 0, 'pieces' => 0, 'collected' => 0, 'returned' => 0, 'pending' => 0, 'collectedPieces' => 0, 'returnedPieces' => 0, 'pendingPieces' => 0, 'collectedValue' => 0, 'returnedValue' => 0, 'pendingValue' => 0, 'supplyMoney' => 0, 'list' => []];
            $kept = $o['returned'] ? array_sum(State::kept($o['lines'], $marks[$o['ref']] ?? [])) : 0;
            $days[$day]['orders']++;
            $days[$day]['pieces'] += $w['pieces'];
            $days[$day][$st]++;
            // a partial delivery: what came back is returned, what the customer kept is collected
            if ($kept) {
                $w['cameBack'] = $w['pieces'] - $kept;
                $days[$day]['collectedPieces'] += $kept;
                $days[$day]['returnedPieces'] += $w['cameBack'];
            } else {
                $days[$day][$st . 'Pieces'] += $w['pieces'];
            }
            $days[$day][$st . 'Value'] += $w['value'];
            $days[$day]['supplyMoney'] += $w['supplyMoney'];
            $days[$day]['list'][] = $w;
        }
        krsort($days);
        return array_map(function ($d) {
            $age = Js::dayDiff($d['day'], $this->s->today);
            return ['closedOn' => $d['pending'] ? null : (max(array_column($d['list'], 'closedOn')) ?: $d['day']), 'openDays' => $d['pending'] ? $age : null, 'lateness' => !$d['pending'] || $age < 7 ? 'none' : ($age >= 10 ? 'very_late' : 'late')] + $d;
        }, array_values($days));
    }

    public function collections(array $a): array
    {
        $section = self::pick($a, 'section', ['days', 'day', 'settlements', 'settlement', 'closes'], 'days');
        if ($section === 'days') {
            [$from, $to] = $this->range($a, 30);
            $d = $this->warehouseDays($from, $to);
            $sum = static fn(string $k) => array_sum(array_column($d, $k));
            return ['from' => $from, 'to' => $to, 'totals' => array_combine($k = ['orders', 'pieces', 'collected', 'returned', 'pending', 'collectedPieces', 'returnedPieces', 'pendingPieces', 'pendingValue', 'supplyMoney'], array_map($sum, $k)), 'openDays' => count(array_filter($d, static fn($x) => $x['pending'] > 0)),
                'days' => self::list($d, $a, 60, static fn($x) => array_diff_key($x, ['list' => 1])), 'note' => 'كل أوردر على يوم خروجه. supplyMoney هو التوريد المتحصّل، وpendingValue قطع لسه برا بسعر التوريد. أوردر التسليم الجزئي قطعه بتتقسم: اللي رجع في returnedPieces واللي العميل أخده في collectedPieces.'];
        }
        if ($section === 'day') {
            $day = $this->day($a, 'day', '');
            if ($day === '') {
                throw self::bad('ابعت day.');
            }
            $x = $this->warehouseDays($day, $day)[0] ?? throw new HttpError(404, 'not_found', 'مفيش أوردرات خرجت في اليوم ده.');
            $st = self::pick($a, 'state', ['collected', 'returned', 'pending']);
            return ['day' => array_diff_key($x, ['list' => 1]), 'orders' => self::list(array_filter($x['list'], static fn($w) => $st === '' || $w['state'] === $st), $a, 100)];
        }
        if ($section === 'closes') {
            $rows = array_reverse($this->s->raw['closes'] ?? []);
            usort($rows, static fn($x, $y) => strcmp((string)$y['date'], (string)$x['date']));
            return ['closes' => self::list($rows, $a, 60, static fn($c) => ['day' => $c['date'], 'status' => ($c['status'] ?? '') === 'reopened' ? 'reopened' : 'closed', 'by' => (string)($c['by'] ?? ''), 'automatic' => !empty($c['auto']), 'requested' => (int)($c['snap']['pcsIn'] ?? 0), 'shipped' => (int)($c['snap']['shipP'] ?? 0), 'returned' => (int)($c['snap']['ret'] ?? 0), 'received' => (int)($c['snap']['rcv'] ?? 0), 'ready' => (int)($c['snap']['ready'] ?? 0), 'damaged' => (int)($c['snap']['bad'] ?? 0)])];
        }
        $of = array_column($this->s->orders, null, 'ref');
        $row = static fn($r) => ['order' => $r['ref'], 'type' => $r['type'], 'pieces' => $r['pieces'] ?? (isset($of[$r['ref']]) ? count($of[$r['ref']]['lines']) : null), 'supplyMoney' => $r['supply'], 'day' => $r['date'] ?? '', 'inSystem' => isset($of[$r['ref']])];
        $head = static function ($s) use ($of): array {
            $o = ['id' => $s['id'], 'date' => $s['date'], 'by' => (string)($s['by'] ?? ''), 'supplyMoney' => $due = $s['totals']['due'] ?? 0] + (abs(($sum = array_sum(array_column($s['rows'], 'supply'))) - $due) > 0.005 ? ['rowsAddUpTo' => $sum] : []);
            foreach (['collect', 'return', 'partial'] as $t) {
                $rs = array_filter($s['rows'], static fn($r) => $r['type'] === $t);
                $o[$t] = ['orders' => count($rs), 'pieces' => array_sum(array_map(static fn($r) => max(0, $r['pieces'] ?? count($of[$r['ref']]['lines'] ?? [])), $rs)), 'supplyMoney' => array_sum(array_column($rs, 'supply')), 'orderValue' => array_sum(array_map(static fn($r) => $of[$r['ref']]['total'] ?? 0, $rs))];
            }
            $blind = count(array_filter($s['rows'], static fn($r) => $r['type'] !== 'adjust' && !isset($r['pieces']) && !isset($of[$r['ref']])));   // archived or old orders: their pieces are not in the counts, as on the page
            return $o + ($blind ? ['ordersWithoutPieceCount' => $blind] : []) + ['corrections' => array_sum(array_column(array_filter($s['rows'], static fn($r) => $r['type'] === 'adjust'), 'supply'))];
        };
        if ($section === 'settlement') {
            foreach ($this->settles() as $s) {
                if ((string)$s['id'] === (string)($a['id'] ?? '')) {
                    return ['settlement' => $head($s), 'rows' => self::list($s['rows'], $a, 100, $row)];
                }
            }
            throw new HttpError(404, 'not_found', 'مفيش تسوية بالرقم ده. هاته من section=settlements.');
        }
        [$from, $to] = [$this->day($a, 'from', ''), $this->day($a, 'to', '9999-12-31')];
        $in = array_filter(array_reverse($this->settles()), static fn($s) => $s['date'] >= $from && $s['date'] <= $to);
        return ['supplyMoneyOfThese' => array_sum(array_map(static fn($s) => $s['totals']['due'] ?? 0, $in)), 'settlements' => self::list($in, $a, 60, $head), 'note' => 'supplyMoney هو التوريد من الشيت، وorderValue قيمة الأوردرات في السيستم (الأوردر المؤرشف مش محسوب فيها).'];
    }

    // ---------------------------------------------------------------- the factory (accounts with «صفحة التصنيع»)

    public function factory(array $a): array
    {
        $f = new Factory($this->s->raw, $this->s->today);
        switch (self::pick($a, 'section', ['sales', 'clients', 'materials', 'models'], 'sales')) {
            case 'clients':
                return $f->clients((string)($a['client'] ?? ''));
            case 'materials':
                $m = $f->materials();
                return ['materials' => self::list($m['materials'], $a, 100), 'moves' => self::list($m['moves'], $a, 60)] + $m;
            case 'models':
                return ['models' => self::list($f->models(), $a, 40)];
        }
        $s = $f->sales((string)($a['client'] ?? ''));
        return ['totals' => $s['totals'], 'money' => $s['money'], 'orders' => self::list($s['orders'], $a, 40), 'deliveries' => self::list($s['deliveries'], $a, 40), 'samples' => $s['samples']];
    }

    // ---------------------------------------------------------------- settings

    public function settingsPage(): array
    {
        $o = ['planning' => ['coverDays' => $this->s->plan['cover'], 'targetDays' => $this->s->plan['target'], 'productionLevels' => $this->s->plan['lv']], 'closedUpTo' => ($this->s->raw['lock'] ?? '') ?: null, 'shops' => array_values(array_map('strval', $this->s->raw['shops'] ?? []))];
        if ($this->may['money']) {
            $o['supplyPrices'] = array_map(fn($m, $n) => ['model' => (string)$m, 'name' => $n, 'price' => $this->s->cost((string)$m) ?: null], array_keys($this->s->models), $this->s->models);
        }
        return $o;
    }
}
