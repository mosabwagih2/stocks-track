<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Http\HttpError;

/** The small part of CBOR (RFC 8949) that WebAuthn uses: integers, byte / text strings, arrays, maps, true/false/null. */
final class Cbor
{
    /** Decodes one item. With $prefix the bytes after it are ignored (a COSE key followed by extensions). */
    public static function decode(string $data, bool $prefix = false): mixed
    {
        $pos = 0;
        $v = self::item($data, $pos, 0);
        if (!$prefix && $pos !== strlen($data)) {
            throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.');
        }
        return $v;
    }

    private static function need(string $d, int $pos, int $n): void
    {
        if ($n < 0 || $pos + $n > strlen($d)) {
            throw new HttpError(422, 'bad_bio', 'بيانات البصمة ناقصة.');
        }
    }

    private static function item(string $d, int &$pos, int $depth): mixed
    {
        if ($depth > 16) {
            throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.');
        }
        self::need($d, $pos, 1);
        $b = ord($d[$pos++]);
        $major = $b >> 5;
        $info = $b & 0x1f;
        if ($major === 7) {
            return match ($info) {
                20 => false, 21 => true, 22, 23 => null,
                default => throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.'),
            };
        }
        $len = self::length($d, $pos, $info);
        switch ($major) {
            case 0:
                return $len;
            case 1:
                return -1 - $len;
            case 2:
            case 3:
                self::need($d, $pos, $len);
                $s = substr($d, $pos, $len);
                $pos += $len;
                return $s;
            case 4:
                $out = [];
                for ($i = 0; $i < $len; $i++) {
                    $out[] = self::item($d, $pos, $depth + 1);
                }
                return $out;
            case 5:
                $out = [];
                for ($i = 0; $i < $len; $i++) {
                    $k = self::item($d, $pos, $depth + 1);
                    if (!is_int($k) && !is_string($k)) {
                        throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.');
                    }
                    $out[$k] = self::item($d, $pos, $depth + 1);
                }
                return $out;
        }
        throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.');   // tags and floats are not used by WebAuthn
    }

    private static function length(string $d, int &$pos, int $info): int
    {
        if ($info < 24) {
            return $info;
        }
        $n = match ($info) { 24 => 1, 25 => 2, 26 => 4, 27 => 8, default => throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.') };
        self::need($d, $pos, $n);
        $v = 0;
        for ($i = 0; $i < $n; $i++) {
            $v = ($v << 8) | ord($d[$pos + $i]);
        }
        $pos += $n;
        if ($v < 0 || $v > 16 * 1024 * 1024) {
            throw new HttpError(422, 'bad_bio', 'بيانات البصمة مش سليمة.');
        }
        return $v;
    }
}
