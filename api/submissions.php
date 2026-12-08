<?php
/**
 * Author submissions
 *   POST /api/submissions.php {action:"create", fullName, email, phone, genre, manuscriptStatus, source, notes?, estimatedBudget?}
 *        -> public (website forms)
 *   GET  /api/submissions.php                                   -> admin: list all
 *   POST /api/submissions.php {action:"update", id, status?, notes?}   -> admin
 *   POST /api/submissions.php {action:"delete", id}                     -> admin
 */

declare(strict_types=1);
require __DIR__ . '/db.php';

const STATUSES = ['New', 'In Review', 'Contacted', 'Contract Sent', 'Archived'];
const SOURCES = ['contact_page', 'hero_quick_eval', 'quote_dossier'];

function to_api(array $r): array
{
    return [
        'id' => $r['id'],
        'fullName' => $r['full_name'],
        'email' => $r['email'],
        'phone' => $r['phone'],
        'genre' => $r['genre'],
        'manuscriptStatus' => $r['manuscript_status'],
        'source' => $r['source'],
        'status' => $r['status'],
        'submittedAt' => gmdate('Y-m-d\TH:i:s\Z', strtotime($r['submitted_at'] . ' UTC')),
        'notes' => $r['notes'] ?? '',
        'estimatedBudget' => $r['estimated_budget'] ?? null,
    ];
}

function find_one(string $id): ?array
{
    $s = db()->prepare('SELECT * FROM submissions WHERE id = ?');
    $s->execute([$id]);
    $r = $s->fetch();
    return $r ? to_api($r) : null;
}

if (method() === 'GET') {
    require_admin();
    $rows = db()->query('SELECT * FROM submissions ORDER BY submitted_at DESC')->fetchAll();
    json_out(['ok' => true, 'data' => array_map('to_api', $rows)]);
}

if (method() !== 'POST') {
    fail('Method not allowed', 405);
}

$in = body();
$action = str_field($in, 'action', 32);

if ($action === 'create') {
    // Honeypot field for bots: real visitors never fill it.
    if (str_field($in, 'website', 200) !== '') {
        json_out(['ok' => true, 'data' => ['id' => 'BW-000000']]);
    }

    $fullName = str_field($in, 'fullName', 190);
    $email = str_field($in, 'email', 190);
    if ($fullName === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        fail('Please enter your full name and a valid email address.');
    }

    $source = str_field($in, 'source', 32, 'contact_page');
    if (!in_array($source, SOURCES, true)) {
        $source = 'contact_page';
    }

    $ip = substr((string) ($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
    $isAdmin = is_admin();

    // Basic anti-spam: max 15 public submissions per IP per hour.
    if (!$isAdmin && $ip !== '') {
        $c = db()->prepare('SELECT COUNT(*) FROM submissions WHERE ip_address = ? AND submitted_at > (UTC_TIMESTAMP() - INTERVAL 1 HOUR)');
        $c->execute([$ip]);
        if ((int) $c->fetchColumn() >= 15) {
            fail('Too many submissions from your connection. Please try again later.', 429);
        }
    }

    $budget = str_field($in, 'estimatedBudget', 64);
    $ins = db()->prepare(
        'INSERT INTO submissions
           (id, full_name, email, phone, genre, manuscript_status, source, status, notes, estimated_budget, ip_address, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, \'New\', ?, ?, ?, UTC_TIMESTAMP())'
    );

    // Generate a unique docket ID like BW-123456.
    for ($i = 0; $i < 6; $i++) {
        $id = 'BW-' . random_int(100000, 999999);
        try {
            $ins->execute([
                $id,
                $fullName,
                $email,
                str_field($in, 'phone', 64),
                str_field($in, 'genre', 120),
                str_field($in, 'manuscriptStatus', 190),
                $source,
                str_field($in, 'notes', 5000),
                $budget === '' ? null : $budget,
                $ip,
            ]);
            json_out(['ok' => true, 'data' => find_one($id)], 201);
        } catch (PDOException $e) {
            if ($e->getCode() !== '23000') { // not a duplicate key -> real error
                error_log('Brightwood insert failed: ' . $e->getMessage());
                fail('Could not save your submission. Please try again.', 500);
            }
        }
    }
    fail('Could not save your submission. Please try again.', 500);
}

if ($action === 'update') {
    require_admin();
    $id = str_field($in, 'id', 16);
    $sets = [];
    $vals = [];

    if (array_key_exists('status', $in)) {
        $status = str_field($in, 'status', 32);
        if (!in_array($status, STATUSES, true)) {
            fail('Invalid status');
        }
        $sets[] = 'status = ?';
        $vals[] = $status;
    }
    if (array_key_exists('notes', $in)) {
        $sets[] = 'notes = ?';
        $vals[] = str_field($in, 'notes', 5000);
    }
    if (!$sets) {
        fail('Nothing to update');
    }
    $vals[] = $id;
    $u = db()->prepare('UPDATE submissions SET ' . implode(', ', $sets) . ' WHERE id = ?');
    $u->execute($vals);

    $row = find_one($id);
    if (!$row) {
        fail('Submission not found', 404);
    }
    json_out(['ok' => true, 'data' => $row]);
}

if ($action === 'delete') {
    require_admin();
    $d = db()->prepare('DELETE FROM submissions WHERE id = ?');
    $d->execute([str_field($in, 'id', 16)]);
    json_out(['ok' => true]);
}

fail('Unknown action');
