<?php
declare(strict_types=1);

namespace Femini\Ops;

/** Just enough DER (ASN.1) to build public keys and to turn an ECDSA signature into the raw r||s form JWT wants. */
final class Der
{
    public static function len(int $n): string
    {
        if ($n < 0x80) {
            return chr($n);
        }
        $b = '';
        while ($n > 0) {
            $b = chr($n & 0xff) . $b;
            $n >>= 8;
        }
        return chr(0x80 | strlen($b)) . $b;
    }

    public static function seq(string $body): string
    {
        return "\x30" . self::len(strlen($body)) . $body;
    }

    /** An unsigned big-endian integer. */
    public static function int(string $bytes): string
    {
        $bytes = ltrim($bytes, "\x00");
        if ($bytes === '' || (ord($bytes[0]) & 0x80)) {
            $bytes = "\x00" . $bytes;
        }
        return "\x02" . self::len(strlen($bytes)) . $bytes;
    }

    public static function bitString(string $body): string
    {
        return "\x03" . self::len(strlen($body) + 1) . "\x00" . $body;
    }

    /** ECDSA DER signature (SEQUENCE { r INTEGER, s INTEGER }) → r||s, each padded to $size bytes. */
    public static function ecdsaRaw(string $der, int $size = 32): string
    {
        $pos = 0;
        $read = static function () use (&$der, &$pos): array {
            $tag = ord($der[$pos++]);
            $len = ord($der[$pos++]);
            if ($len & 0x80) {
                $n = $len & 0x7f;
                $len = 0;
                for ($i = 0; $i < $n; $i++) {
                    $len = ($len << 8) | ord($der[$pos++]);
                }
            }
            $v = substr($der, $pos, $len);
            $pos += $len;
            return [$tag, $v];
        };
        [$tag, $body] = $read();
        if ($tag !== 0x30) {
            throw new \RuntimeException('not an ECDSA signature');
        }
        $der = $body;
        $pos = 0;
        [, $r] = $read();
        [, $s] = $read();
        $fix = static fn(string $x) => str_pad(substr(ltrim($x, "\x00"), -$size), $size, "\x00", STR_PAD_LEFT);
        return $fix($r) . $fix($s);
    }
}
