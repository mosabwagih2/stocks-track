<?php
declare(strict_types=1);

namespace Femini\Ops;

use Femini\Config;
use Femini\Database;
use Femini\Http\HttpError;

/**
 * Telegram: each account links its own chat once (a link to the bot → Start), then gets the same notices as the bell.
 * The chat has buttons for check in / check out and today's summary.
 *
 * config.php:  'telegram' => ['token' => '123:ABC…' (from @BotFather), 'bot' => 'bot_username' (optional), 'secret' => '…' (optional)]
 * Without a token everything here is switched off. The webhook is registered from Settings by an admin (setup()).
 * While testing (FEMINI_TESTING) nothing is sent to Telegram: messages are appended to storage/telegram-outbox.jsonl.
 */
final class Telegram
{
    public static function configured(): bool
    {
        return (string)Config::get('telegram.token', '') !== '';
    }

    /** The secret Telegram sends back in X-Telegram-Bot-Api-Secret-Token with every update. */
    public static function secret(): string
    {
        $s = (string)Config::get('telegram.secret', '');
        return $s !== '' ? $s : substr(hash_hmac('sha256', 'webhook', (string)Config::get('telegram.token', '')), 0, 48);
    }

    public static function botName(): string
    {
        $b = (string)Config::get('telegram.bot', '');
        if ($b !== '') {
            return ltrim($b, '@');
        }
        $cached = (string)Kv::get('tg.bot', '');
        if ($cached !== '') {
            return $cached;
        }
        $me = self::call('getMe', []);
        $name = (string)($me['result']['username'] ?? '');
        if ($name !== '') {
            Kv::set('tg.bot', $name);
        }
        return $name;
    }

    /** @return array{configured:bool,linked:bool,name:string,bot:string} */
    public static function status(string $userId): array
    {
        $row = Database::one('SELECT tg_name FROM telegram_links WHERE user_id = ?', [$userId]);
        return ['configured' => self::configured(), 'linked' => $row !== null, 'name' => (string)($row['tg_name'] ?? ''), 'bot' => self::configured() ? self::botName() : ''];
    }

    /** A one-time link (valid 30 minutes) that connects this account's Telegram chat. */
    public static function linkUrl(string $userId): string
    {
        if (!self::configured()) {
            throw new HttpError(409, 'not_configured', 'بوت تليجرام لسه مش متظبط على السيرفر.');
        }
        $code = bin2hex(random_bytes(12));
        $codes = array_filter((array)Kv::get('tg.codes', []), static fn($c) => is_array($c) && ($c['exp'] ?? 0) > time());
        $codes[$code] = ['uid' => $userId, 'exp' => time() + 1800];
        Kv::set('tg.codes', $codes);
        return 'https://t.me/' . self::botName() . '?start=' . $code;
    }

    public static function unlink(string $userId): void
    {
        Database::run('DELETE FROM telegram_links WHERE user_id = ?', [$userId]);
    }

    /** Admin: points Telegram at this server (call once after setting the token, or when the address changes). */
    public static function setup(string $host): array
    {
        if (!self::configured()) {
            throw new HttpError(409, 'not_configured', 'حط توكن البوت في config.php الأول.');
        }
        $r = self::call('setWebhook', [
            'url' => 'https://' . $host . '/api/telegram/hook',
            'secret_token' => self::secret(),
            'allowed_updates' => ['message', 'callback_query'],
            'drop_pending_updates' => true,
        ]);
        Kv::set('tg.host', $host);
        return ['ok' => (bool)($r['ok'] ?? false), 'bot' => self::botName(), 'message' => (string)($r['description'] ?? '')];
    }

    /** A notice → the account's chat, if linked. */
    public static function notify(string $userId, string $title, string $body, string $url): void
    {
        if (!self::configured()) {
            return;
        }
        $chat = Database::value('SELECT chat_id FROM telegram_links WHERE user_id = ?', [$userId]);
        if (!is_string($chat) || $chat === '') {
            return;
        }
        $text = '<b>' . self::esc($title) . '</b>' . ($body !== '' ? "\n" . self::esc($body) : '');
        $host = (string)Kv::get('tg.host', '');
        if ($url !== '' && $host !== '' && str_starts_with($url, '/')) {
            $text .= "\n" . '<a href="https://' . self::esc($host . $url) . '">افتح في البرنامج</a>';
        }
        self::send($chat, $text);
    }

    /** The webhook: /start <code> links, /stop unlinks, the buttons check in / out and show today. */
    public static function handle(array $update): void
    {
        $msg = $update['message'] ?? null;
        $cb = $update['callback_query'] ?? null;
        if (is_array($cb)) {
            $chat = (string)($cb['message']['chat']['id'] ?? '');
            self::call('answerCallbackQuery', ['callback_query_id' => (string)($cb['id'] ?? '')]);
            self::button($chat, (string)($cb['data'] ?? ''));
            return;
        }
        if (!is_array($msg)) {
            return;
        }
        $chat = (string)($msg['chat']['id'] ?? '');
        $text = trim((string)($msg['text'] ?? ''));
        if ($chat === '' || ($msg['chat']['type'] ?? 'private') !== 'private') {
            return;
        }
        if (preg_match('/^\/start(?:\s+([0-9a-f]{24}))?$/', $text, $m)) {
            if (empty($m[1])) {
                self::send($chat, self::linkedUser($chat) ? 'إنت مربوط بالفعل. اختار من الزراير تحت.' : 'افتح البرنامج ← الإعدادات ← تليجرام، واضغط «اربط تليجرام».', self::linkedUser($chat) ? self::keyboard() : null);
                return;
            }
            $codes = (array)Kv::get('tg.codes', []);
            $c = $codes[$m[1]] ?? null;
            unset($codes[$m[1]]);
            Kv::set('tg.codes', $codes);
            if (!is_array($c) || ($c['exp'] ?? 0) < time()) {
                self::send($chat, 'الرابط ده انتهى. اعمل رابط جديد من الإعدادات في البرنامج.');
                return;
            }
            $name = trim((string)($msg['from']['first_name'] ?? '') . ' ' . (string)($msg['from']['last_name'] ?? ''));
            Database::run('DELETE FROM telegram_links WHERE chat_id = ? OR user_id = ?', [$chat, $c['uid']]);
            Database::run('INSERT INTO telegram_links (user_id, chat_id, tg_name, linked_at) VALUES (?,?,?,UTC_TIMESTAMP())', [$c['uid'], $chat, mb_substr($name, 0, 80)]);
            $who = (string)Database::value('SELECT name FROM users WHERE id = ?', [$c['uid']]);
            self::send($chat, 'اتربط حساب <b>' . self::esc($who) . '</b>. هتوصلك هنا تنبيهات المخزن، وتقدر تسجّل حضورك من الزراير.', self::keyboard());
            return;
        }
        if ($text === '/stop') {
            Database::run('DELETE FROM telegram_links WHERE chat_id = ?', [$chat]);
            self::send($chat, 'اتفك الربط. مش هيوصلك حاجة تاني هنا.');
            return;
        }
        $map = ['✅ حضور' => 'in', '🏁 انصراف' => 'out', '📋 النهارده' => 'today'];
        if (isset($map[$text])) {
            self::button($chat, $map[$text]);
            return;
        }
        self::send($chat, 'اختار من الزراير تحت.', self::linkedUser($chat) ? self::keyboard() : null);
    }

    private static function button(string $chat, string $what): void
    {
        $uid = self::linkedUser($chat);
        if ($uid === null) {
            self::send($chat, 'الشات ده مش مربوط بحساب. اربطه من الإعدادات في البرنامج.');
            return;
        }
        try {
            if ($what === 'in' || $what === 'out') {
                $r = Attendance::punch($uid, $what, false, 'telegram');
                self::send($chat, self::esc($r['msg']), self::keyboard());
                return;
            }
            if ($what === 'today') {
                self::send($chat, self::esc(Attendance::todayLine($uid)), self::keyboard());
            }
        } catch (HttpError $e) {
            self::send($chat, self::esc($e->getMessage()), self::keyboard());
        }
    }

    private static function linkedUser(string $chat): ?string
    {
        $uid = Database::value(
            'SELECT t.user_id FROM telegram_links t JOIN users u ON u.id = t.user_id WHERE t.chat_id = ? AND u.active = 1 AND u.arch = 0',
            [$chat]
        );
        return is_string($uid) ? $uid : null;
    }

    private static function keyboard(): array
    {
        return ['keyboard' => [[['text' => '✅ حضور'], ['text' => '🏁 انصراف']], [['text' => '📋 النهارده']]], 'resize_keyboard' => true, 'is_persistent' => true];
    }

    public static function send(string $chat, string $html, ?array $markup = null): void
    {
        $body = ['chat_id' => $chat, 'text' => mb_substr($html, 0, 4000), 'parse_mode' => 'HTML', 'disable_web_page_preview' => true];
        if ($markup !== null) {
            $body['reply_markup'] = $markup;
        }
        self::call('sendMessage', $body);
    }

    private static function esc(string $s): string
    {
        return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    /** @return array<string,mixed> */
    private static function call(string $method, array $body): array
    {
        if (getenv('FEMINI_TESTING') === '1') {
            $dir = rtrim((string)Config::get('app.storage_path'), '/');
            file_put_contents($dir . '/telegram-outbox.jsonl', json_encode(['m' => $method] + $body, JSON_UNESCAPED_UNICODE) . "\n", FILE_APPEND | LOCK_EX);
            return $method === 'getMe' ? ['ok' => true, 'result' => ['username' => (string)Config::get('telegram.bot', 'test_bot')]] : ['ok' => true];
        }
        $ch = curl_init('https://api.telegram.org/bot' . Config::get('telegram.token') . '/' . $method);
        curl_setopt_array($ch, [
            CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
            CURLOPT_POSTFIELDS => json_encode($body, JSON_UNESCAPED_UNICODE),
        ]);
        $raw = curl_exec($ch);
        curl_close($ch);
        $d = is_string($raw) ? json_decode($raw, true) : null;
        return is_array($d) ? $d : ['ok' => false, 'description' => 'no answer from Telegram'];
    }
}
