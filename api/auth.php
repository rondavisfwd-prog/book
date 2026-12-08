<?php
/**
 * Admin authentication
 *   GET  /api/auth.php                          -> { ok, loggedIn, username }
 *   POST /api/auth.php {action:"login", username, password}
 *   POST /api/auth.php {action:"logout"}
 *   POST /api/auth.php {action:"change_password", currentPassword, newPassword}
 */

declare(strict_types=1);
require __DIR__ . '/db.php';

start_session();

if (method() === 'GET') {
    json_out([
        'ok' => true,
        'loggedIn' => !empty($_SESSION['admin_id']),
        'username' => $_SESSION['admin_user'] ?? null,
    ]);
}

if (method() !== 'POST') {
    fail('Method not allowed', 405);
}

$in = body();
$action = str_field($in, 'action', 32);

if ($action === 'login') {
    $username = str_field($in, 'username', 64);
    $password = (string) ($in['password'] ?? '');

    // Simple brute-force protection: max 8 failed attempts per 15 min per session.
    $now = time();
    $_SESSION['fail_times'] = array_values(array_filter(
        $_SESSION['fail_times'] ?? [],
        fn($t) => $t > $now - 900
    ));
    if (count($_SESSION['fail_times']) >= 8) {
        fail('Too many failed attempts. Please wait 15 minutes.', 429);
    }

    $stmt = db()->prepare('SELECT id, username, password_hash FROM admins WHERE username = ? LIMIT 1');
    $stmt->execute([$username]);
    $row = $stmt->fetch();

    if (!$row || !password_verify($password, $row['password_hash'])) {
        $_SESSION['fail_times'][] = $now;
        usleep(600000);
        fail('Invalid credentials. Please verify your administrative access details.', 401);
    }

    session_regenerate_id(true);
    $_SESSION['admin_id'] = (int) $row['id'];
    $_SESSION['admin_user'] = $row['username'];
    $_SESSION['fail_times'] = [];

    json_out(['ok' => true, 'loggedIn' => true, 'username' => $row['username']]);
}

if ($action === 'logout') {
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
    }
    session_destroy();
    json_out(['ok' => true, 'loggedIn' => false]);
}

if ($action === 'change_password') {
    require_admin();
    $current = (string) ($in['currentPassword'] ?? '');
    $new = (string) ($in['newPassword'] ?? '');

    if (strlen($new) < 8) {
        fail('New password must be at least 8 characters.');
    }

    $stmt = db()->prepare('SELECT password_hash FROM admins WHERE id = ?');
    $stmt->execute([$_SESSION['admin_id']]);
    $row = $stmt->fetch();
    if (!$row || !password_verify($current, $row['password_hash'])) {
        fail('Current password is incorrect.', 403);
    }

    $upd = db()->prepare('UPDATE admins SET password_hash = ? WHERE id = ?');
    $upd->execute([password_hash($new, PASSWORD_DEFAULT), $_SESSION['admin_id']]);
    json_out(['ok' => true]);
}

fail('Unknown action');
