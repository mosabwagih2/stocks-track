<?php
declare(strict_types=1);

namespace Femini\Market;

use Femini\Config;
use Femini\Http\HttpError;

/**
 * Amazon and noon sales from the owner's sales report sheet, for the shortage forecast. Read only: nothing here writes stock.
 *
 * The sheet stays private: a Google Apps Script web app attached to it returns its tabs as JSON when called with a secret key.
 * The address and the key live in config.php (never in the browser):
 *   'market' => ['url' => 'https://script.google.com/macros/s/…/exec', 'key' => 'a long random string'],
 * The script answers {"amazon": [[header…], [row…]…], "noon": […], "refund": […]} (the raw cells of each tab, header row first;
 * refund is Amazon's returns tab, optional).
 *
 * A cron job reads it every 10 minutes (tools/market-refresh.php); the copy is kept in storage and pages read that copy.
 */
final class SalesSheet
{
    /** a page reads Google itself only when the cron's copy is older than this (the cron stopped, or never ran) */
    public const MAX_AGE = 600;

    public static function configured(): bool
    {
        $url = trim((string)Config::get('market.url', ''));
        return $url !== '' && (bool)preg_match('#^https://script\.google(usercontent)?\.com/#', $url);
    }

    private static function cacheFile(): string
    {
        return rtrim((string)Config::get('app.storage_path', ''), '/') . '/market-cache.json';
    }

    /** @return array{at:string,amazon?:array,noon?:array} the kept copy when it is fresh enough, otherwise the sheet read now */
    public static function get(bool $fresh = false): array
    {
        if (!self::configured()) {
            throw new HttpError(503, 'market_not_configured', 'ربط شيت المبيعات لسه ما اتعملش.');
        }
        $file = self::cacheFile();
        if (!$fresh && is_file($file) && time() - (int)filemtime($file) < self::MAX_AGE + 60) {
            $data = json_decode((string)file_get_contents($file), true);
            if (is_array($data)) {
                return $data;
            }
        }
        return self::refresh();
    }

    /** the last copy the cron kept, however old, without calling Google (null when there is none) */
    public static function cached(): ?array
    {
        $file = self::cacheFile();
        if (!self::configured() || !is_file($file)) {
            return null;
        }
        $data = json_decode((string)file_get_contents($file), true);
        return is_array($data) ? $data : null;
    }

    /** reads the sheet now and keeps the copy */
    public static function refresh(): array
    {
        $url = trim((string)Config::get('market.url', ''));
        $key = (string)Config::get('market.key', '');
        $body = self::fetch($url . (str_contains($url, '?') ? '&' : '?') . 'key=' . rawurlencode($key));
        $got = json_decode($body, true);
        if (!is_array($got) || !empty($got['error'])) {
            throw new HttpError(502, 'market_bad_answer', 'شيت المبيعات رد بحاجة مش مفهومة' . (is_array($got) && is_string($got['error'] ?? null) ? ': ' . mb_substr($got['error'], 0, 120) : '.'));
        }
        $data = ['at' => gmdate('c')];
        foreach (['amazon', 'noon', 'refund'] as $tab) {
            $rows = $got[$tab] ?? null;
            if (is_array($rows)) {
                $data[$tab] = array_values(array_filter($rows, 'is_array'));
            }
        }
        if (!isset($data['amazon']) && !isset($data['noon'])) {
            throw new HttpError(502, 'market_bad_answer', 'شيت المبيعات ما رجّعش تابة أمازون ولا نون.');
        }
        @file_put_contents(self::cacheFile(), json_encode($data, JSON_UNESCAPED_UNICODE), LOCK_EX);
        try {
            MarketOrders::record($data);   // every order kept for good, with what changed since the last read
        } catch (\Throwable $e) {
            error_log('market orders: ' . $e->getMessage());   // the copy is kept all the same (before the update the table is not there yet)
        }
        return $data;
    }

    private static function fetch(string $url): string
    {
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 5, CURLOPT_TIMEOUT => 45, CURLOPT_CONNECTTIMEOUT => 10]);
            $body = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            curl_close($ch);
        } else {
            $ctx = stream_context_create(['http' => ['timeout' => 45, 'follow_location' => 1, 'ignore_errors' => true]]);
            $body = @file_get_contents($url, false, $ctx);
            $code = $body === false ? 0 : 200;
        }
        if (!is_string($body) || $code >= 400 || $code === 0) {
            throw new HttpError(502, 'market_unreachable', 'مقدرتش أوصل لشيت المبيعات دلوقتي. جرّب تاني بعد شوية.');
        }
        return $body;
    }
}
