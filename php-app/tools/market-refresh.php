<?php
declare(strict_types=1);

/**
 * CLI (cron, every 10 minutes): php tools/market-refresh.php — reads the Amazon / noon sales sheet and keeps the copy,
 * so the numbers are current whether anyone has the site open or not. Does nothing until config.php has 'market'.
 * Prints one line; exit code 1 when the sheet could not be read (the previous copy stays).
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require dirname(__DIR__) . '/app/bootstrap.php';

use Femini\Market\SalesSheet;

if (!SalesSheet::configured()) {
    echo "market: not configured\n";
    exit(0);
}
try {
    $d = SalesSheet::refresh();
    printf("market: ok %s amazon=%d noon=%d\n", $d['at'], max(0, count($d['amazon'] ?? []) - 1), max(0, count($d['noon'] ?? []) - 1));
} catch (\Throwable $e) {
    fwrite(STDERR, 'market: ' . $e->getMessage() . "\n");
    exit(1);
}
