<?php
declare(strict_types=1);

/**
 * CLI (cron, every 5 minutes):  php tools/tick.php
 * Sends notices to Telegram and phones, makes today's automatic backup, and checks the alerts (see app/src/Ops/Tick.php).
 * cPanel → Cron Jobs → Common Settings "Once Per Five Minutes" →
 *   /usr/local/bin/php /home/<user>/stocks-track/php-app/tools/tick.php >/dev/null 2>&1
 * Prints one line; exit code 1 on an error.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require dirname(__DIR__) . '/app/bootstrap.php';

try {
    @set_time_limit(240);
    $r = \Femini\Ops\Tick::run(true);
    echo 'tick: ' . json_encode($r, JSON_UNESCAPED_UNICODE) . "\n";
} catch (\Throwable $e) {
    fwrite(STDERR, 'tick: ' . $e->getMessage() . "\n");
    exit(1);
}
