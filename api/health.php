<?php
/** Quick check: open https://YOUR-DOMAIN/api/health.php -> {"ok":true,"database":"connected"} */

declare(strict_types=1);
require __DIR__ . '/db.php';

$tables = db()->query("SHOW TABLES")->fetchAll(PDO::FETCH_COLUMN);
$missing = array_values(array_diff(['admins', 'submissions', 'campaigns'], $tables));

json_out([
    'ok' => !$missing,
    'database' => 'connected',
    'missingTables' => $missing,
    'hint' => $missing ? 'Import database.sql in phpMyAdmin.' : null,
]);
