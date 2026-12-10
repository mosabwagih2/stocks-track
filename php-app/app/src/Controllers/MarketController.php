<?php
declare(strict_types=1);

namespace Femini\Controllers;

use Femini\Auth\Auth;
use Femini\Config;
use Femini\Http\HttpError;
use Femini\Http\Request;
use Femini\Http\Response;

/**
 * Amazon and noon sales from the owner's sales report sheet, for the shortage forecast. Read only: nothing here writes stock.
 *
 * The sheet stays private: a Google Apps Script web app attached to it returns its tabs as JSON when called with a secret key.
 * The address and the key live in config.php (never in the browser):
 *   'market' => ['url' => 'https://script.google.com/macros/s/…/exec', 'key' => 'a long random string'],
 * The script answers {"amazon": [[header…], [row…]…], "noon": [[header…]…]} (the raw cells of each tab, header row first).
 * The answer is kept for a few minutes so every open page does not call Google.
 */
final class MarketController
{
    private const CACHE_SECONDS = 600;

    public static function sheets(Request $req): never
    {
        Auth::requireUser();
        $url = trim((string)Config::get('market.url', ''));
        $key = (string)Config::get('market.key', '');
        if ($url === '' || !preg_match('#^https://script\.google(usercontent)?\.com/#', $url)) {
            throw new HttpError(503, 'market_not_configured', 'ربط شيت المبيعات لسه ما اتعملش.');
        }
        $cache = rtrim((string)Config::get('app.storage_path', ''), '/') . '/market-cache.json';
        $fresh = ($req->query['fresh'] ?? '') === '1';
        if (!$fresh && is_file($cache) && time() - (int)filemtime($cache) < self::CACHE_SECONDS) {
            $data = json_decode((string)file_get_contents($cache), true);
            if (is_array($data)) {
                Response::json(['ok' => true] + $data);
            }
        }
        $body = self::fetch($url . (str_contains($url, '?') ? '&' : '?') . 'key=' . rawurlencode($key));
        $got = json_decode($body, true);
        if (!is_array($got) || !empty($got['error'])) {
            throw new HttpError(502, 'market_bad_answer', 'شيت المبيعات رد بحاجة مش مفهومة' . (is_array($got) && is_string($got['error'] ?? null) ? ': ' . mb_substr($got['error'], 0, 120) : '.'));
        }
        $data = ['at' => gmdate('c')];
        foreach (['amazon', 'noon'] as $tab) {
            $rows = $got[$tab] ?? null;
            if (is_array($rows)) {
                $data[$tab] = array_values(array_filter($rows, 'is_array'));
            }
        }
        if (!isset($data['amazon']) && !isset($data['noon'])) {
            throw new HttpError(502, 'market_bad_answer', 'شيت المبيعات ما رجّعش تابة أمازون ولا نون.');
        }
        @file_put_contents($cache, json_encode($data, JSON_UNESCAPED_UNICODE), LOCK_EX);
        Response::json(['ok' => true] + $data);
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
