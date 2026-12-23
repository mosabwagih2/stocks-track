<?php
declare(strict_types=1);

namespace Femini\Plan;

/**
 * The few things the browser's language does its own way, so the server's numbers come out the same as the page's:
 * days, rounding halves up, and the order of item codes.
 */
final class Js
{
    /** @var array<string,int> */
    private static array $days = [];
    /** @var array<int|string,string> */
    private static array $cairo = [];
    /** @var array<string,string> */
    private static array $keys = [];

    private static function dayNo(string $d): int
    {
        return self::$days[$d] ??= intdiv((int)gmmktime(0, 0, 0, (int)substr($d, 5, 2), (int)substr($d, 8, 2), (int)substr($d, 0, 4)), 86400);
    }

    public static function addDays(string $d, int $n): string
    {
        return gmdate('Y-m-d', (self::dayNo($d) + $n) * 86400);
    }

    public static function dayDiff(string $a, string $b): int
    {
        return self::dayNo($b) - self::dayNo($a);
    }

    public static function round(float|int $x): int
    {
        return (int)floor($x + 0.5);
    }

    /** a stored time (milliseconds, or a text date) as a Unix time; `null` when it cannot be read */
    private static function seconds(mixed $t): ?int
    {
        if (is_int($t) || is_float($t) || (is_string($t) && preg_match('/^\d+$/', $t))) {
            return (int)floor((float)$t / 1000);
        }
        $s = trim((string)(is_scalar($t) ? $t : ''));
        if ($s === '') {
            return null;
        }
        try {   // a date alone is UTC, a time without a zone is the browser's (Cairo), as the page reads them
            $tz = new \DateTimeZone(preg_match('/^\d{4}-\d{2}-\d{2}$/', $s) ? 'UTC' : 'Africa/Cairo');
            return (new \DateTimeImmutable($s, $tz))->getTimestamp();
        } catch (\Exception) {
            return null;
        }
    }

    /** The Cairo day of a stored time. A row without its time takes its own day (`$day`), or 2000-01-01, as in the app (v3.ts). */
    public static function cairoDay(mixed $t, mixed $day = null): string
    {
        $k = is_scalar($t) ? (string)$t : '';
        if ($k !== '' && isset(self::$cairo[$k])) {
            return self::$cairo[$k];
        }
        $s = self::seconds($t);
        if ($s === null) {
            return is_string($day) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $day) ? $day : '2000-01-01';
        }
        static $tz = null;
        $tz ??= new \DateTimeZone('Africa/Cairo');
        return self::$cairo[$k] = (new \DateTimeImmutable('@' . $s))->setTimezone($tz)->format('Y-m-d');
    }

    /** The Cairo day of a text date, or '' when it is not one. */
    public static function textDay(string $t): string
    {
        return self::seconds($t) === null ? '' : self::cairoDay($t);
    }

    public static function trim(mixed $v): string
    {
        if (is_bool($v)) {
            return $v ? 'true' : 'false';
        }
        if ((is_float($v) || (is_int($v) && abs($v) > 9007199254740991)) && abs((float)$v) < 1e21 && floor((float)$v) == (float)$v) {
            // a long number (an order line's id) as the browser writes it: the shortest digits, then zeros
            $e = explode('e', strtolower((string)json_encode((float)$v)));
            $m = str_replace('.0', '', $e[0]);
            if (isset($e[1])) {
                $dot = strpos($m, '.');
                $m = str_pad(str_replace('.', '', $m), ($dot === false ? strlen($m) : $dot) + (int)$e[1], '0');
            }
            return $m;
        }
        $s = is_scalar($v) ? (string)$v : '';
        return preg_replace('/^[\s\x{00A0}\x{FEFF}]+|[\s\x{00A0}\x{FEFF}]+$/u', '', $s) ?? trim($s);
    }

    /** a text as a number, 0 when it is not one */
    public static function num(mixed $v): float
    {
        return is_numeric($v) ? (float)$v : 0.0;
    }

    /** `localeCompare`: punctuation, digits, then letters whatever their case. `$numeric`: 2 before 10. */
    public static function cmp(string $a, string $b, bool $numeric = false): int
    {
        return $a === $b ? 0 : (strcmp(self::key($a, $numeric), self::key($b, $numeric)) <=> 0);
    }

    private static function key(string $s, bool $numeric): string
    {
        $id = ($numeric ? '1' : '0') . $s;
        if (isset(self::$keys[$id])) {
            return self::$keys[$id];
        }
        static $rank = null;
        if ($rank === null) {
            $rank = [];
            foreach (str_split(" _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~\$0123456789") as $i => $c) {
                $rank[$c] = chr($i + 2);
            }
            for ($i = 0; $i < 26; $i++) {
                $rank[chr(97 + $i)] = $rank[chr(65 + $i)] = chr(100 + $i);
            }
        }
        $out = '';
        $case = '';
        preg_match_all($numeric ? '/\d+|./us' : '/./us', $s, $m);
        foreach ($m[0] as $c) {
            if (strlen($c) > 1 && ctype_digit($c) || ($numeric && ctype_digit($c))) {
                $n = ltrim($c, '0');
                $out .= $rank['0'] . chr(strlen($n) + 1) . $n;
            } else {
                $out .= $rank[$c] ?? "\xF0" . $c;
            }
            $case .= ctype_upper($c) ? '1' : '0';
        }
        if (count(self::$keys) > 20000) {
            self::$keys = [];
        }
        return self::$keys[$id] = $out . "\0" . $case;
    }
}
