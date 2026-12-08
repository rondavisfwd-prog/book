<?php
/**
 * BookTok campaigns (admin only)
 *   GET  /api/campaigns.php                         -> list
 *   POST /api/campaigns.php {action:"create", ...}  -> add
 *   POST /api/campaigns.php {action:"delete", id}   -> remove
 */

declare(strict_types=1);
require __DIR__ . '/db.php';

require_admin();

const PLATFORMS = ['TikTok', 'Instagram Reels', 'YouTube Shorts'];
const CAMPAIGN_STATUSES = ['Active', 'Viral Surge', 'Completed', 'Draft'];

function to_api(array $r): array
{
    return [
        'id' => 'btc-' . $r['id'],
        'bookTitle' => $r['book_title'],
        'creatorHandle' => $r['creator_handle'],
        'platform' => $r['platform'],
        'videoHook' => $r['video_hook'] ?? '',
        'viewsCount' => (int) $r['views_count'],
        'likesCount' => (int) $r['likes_count'],
        'conversionClicks' => (int) $r['conversion_clicks'],
        'campaignStatus' => $r['campaign_status'],
        'dateLaunched' => $r['date_launched'],
    ];
}

if (method() === 'GET') {
    $rows = db()->query('SELECT * FROM campaigns ORDER BY date_launched DESC, id DESC')->fetchAll();
    json_out(['ok' => true, 'data' => array_map('to_api', $rows)]);
}

if (method() !== 'POST') {
    fail('Method not allowed', 405);
}

$in = body();
$action = str_field($in, 'action', 32);

if ($action === 'create') {
    $title = str_field($in, 'bookTitle', 190);
    $handle = str_field($in, 'creatorHandle', 120);
    if ($title === '' || $handle === '') {
        fail('Book title and creator handle are required.');
    }
    $platform = str_field($in, 'platform', 32, 'TikTok');
    if (!in_array($platform, PLATFORMS, true)) {
        $platform = 'TikTok';
    }
    $status = str_field($in, 'campaignStatus', 32, 'Active');
    if (!in_array($status, CAMPAIGN_STATUSES, true)) {
        $status = 'Active';
    }
    $date = str_field($in, 'dateLaunched', 10);
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
        $date = gmdate('Y-m-d');
    }

    $ins = db()->prepare(
        'INSERT INTO campaigns (book_title, creator_handle, platform, video_hook, views_count, likes_count, conversion_clicks, campaign_status, date_launched)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    $ins->execute([
        $title,
        $handle,
        $platform,
        str_field($in, 'videoHook', 2000),
        max(0, (int) ($in['viewsCount'] ?? 0)),
        max(0, (int) ($in['likesCount'] ?? 0)),
        max(0, (int) ($in['conversionClicks'] ?? 0)),
        $status,
        $date,
    ]);
    $s = db()->prepare('SELECT * FROM campaigns WHERE id = ?');
    $s->execute([db()->lastInsertId()]);
    json_out(['ok' => true, 'data' => to_api($s->fetch())], 201);
}

if ($action === 'delete') {
    $id = (int) preg_replace('/\D/', '', str_field($in, 'id', 32));
    $d = db()->prepare('DELETE FROM campaigns WHERE id = ?');
    $d->execute([$id]);
    json_out(['ok' => true]);
}

fail('Unknown action');
