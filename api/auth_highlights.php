<?php
/**
 * StudyQuotients.in — Account-Specific Highlights API (uses existing api/auth.php session!)
 * -----------------------------------------------------------------------------------------
 * Authenticates via the EXISTING `sq_session` HMAC cookie set by api/auth.php
 * (Google Sign-In, Email, or Phone login) — NO separate account or login system.
 *
 * Actions:
 *   GET  ?action=me                -> current authenticated user from accounts.sqlite + highlights
 *   GET  ?action=list_highlights   -> list all highlights for signed-in user
 *   POST action=save_highlight     -> save highlight/note scoped to signed-in user's uid
 *   POST action=update_highlight   -> update note/color owned by signed-in user
 *   POST action=delete_highlight   -> delete highlight owned by signed-in user
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');

$config = require __DIR__ . '/config.php';

function respond(array $payload, int $status = 200): never {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function b64url_decode_str(string $data): string|false {
    $pad = strlen($data) % 4;
    if ($pad > 0) $data .= str_repeat('=', 4 - $pad);
    return base64_decode(strtr($data, '-_', '+/'), true);
}

function resolve_data_dir_hl(array $config): string {
    $primary = (string)($config['primary_db_dir'] ?? '');
    if ($primary !== '' && is_dir($primary) && is_writable($primary)) return $primary;
    $fallback = (string)($config['fallback_db_dir'] ?? (__DIR__ . DIRECTORY_SEPARATOR . 'data'));
    if (!is_dir($fallback)) @mkdir($fallback, 0750, true);
    return $fallback;
}

function get_authenticated_account(string $dataDir): ?array {
    $token = $_COOKIE['sq_session'] ?? '';
    if (!is_string($token) || !str_contains($token, '.')) return null;

    $keyFile = $dataDir . DIRECTORY_SEPARATOR . 'session_secret.key';
    if (!is_file($keyFile)) return null;
    $secret = trim((string)@file_get_contents($keyFile));
    if (strlen($secret) < 32) return null;

    [$payloadB64, $sigB64] = explode('.', $token, 2);
    $expected = rtrim(strtr(base64_encode(hash_hmac('sha256', $payloadB64, $secret, true)), '+/', '-_'), '=');
    if (!hash_equals($expected, $sigB64)) return null;

    $decoded = b64url_decode_str($payloadB64);
    if ($decoded === false) return null;
    $data = json_decode($decoded, true);
    if (!is_array($data) || empty($data['uid']) || empty($data['exp']) || (int)$data['exp'] < time()) return null;

    $dbPath = $dataDir . DIRECTORY_SEPARATOR . 'accounts.sqlite';
    if (!is_file($dbPath)) return null;
    try {
        $pdo = new PDO('sqlite:' . $dbPath, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $stmt = $pdo->prepare('SELECT uid, provider, name, email, phone, avatar_url FROM accounts WHERE uid = :uid LIMIT 1');
        $stmt->execute([':uid' => (string)$data['uid']]);
        $row = $stmt->fetch();
        if (!$row) return null;
        return [
            'uid'       => (string)$row['uid'],
            'provider'  => (string)$row['provider'],
            'name'      => (string)($row['name'] ?: ($row['email'] ?: ($row['phone'] ?: 'Account'))),
            'email'     => $row['email'],
            'phone'     => $row['phone'],
            'avatarUrl' => (string)($row['avatar_url'] ?? ''),
        ];
    } catch (Throwable) {
        return null;
    }
}

function readJsonLocked(string $path, array $default = []): array {
    if (!is_file($path)) return $default;
    $fp = @fopen($path, 'rb');
    if (!$fp) return $default;
    flock($fp, LOCK_SH);
    $raw = stream_get_contents($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    $d = json_decode((string)$raw, true);
    return is_array($d) ? $d : $default;
}

function writeJsonLocked(string $path, array $data): bool {
    $fp = @fopen($path, 'c+b');
    if (!$fp) return false;
    flock($fp, LOCK_EX);
    ftruncate($fp, 0);
    rewind($fp);
    $ok = fwrite($fp, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT)) !== false;
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    @chmod($path, 0640);
    return $ok;
}

function userHlPath(string $hlDir, string $uid): string {
    $safe = preg_replace('/[^a-zA-Z0-9_-]/', '', $uid) ?? 'invalid';
    return $hlDir . DIRECTORY_SEPARATOR . $safe . '.json';
}

function cleanStr(string $s, int $max = 1500): string {
    return mb_substr(trim(str_replace("\0", '', $s)), 0, $max, 'UTF-8');
}

$dataDir = resolve_data_dir_hl($config);
$hlDir   = $dataDir . DIRECTORY_SEPARATOR . 'highlights';
if (!is_dir($hlDir)) @mkdir($hlDir, 0750, true);

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$body   = ($method === 'POST') ? (json_decode((string)file_get_contents('php://input'), true) ?: []) : [];
$action = (string)($_GET['action'] ?? ($body['action'] ?? ''));

$user = get_authenticated_account($dataDir);
$ALLOWED_COLORS = ['yellow', 'green', 'blue', 'pink'];

switch ($action) {
    case 'me': {
        if (!$user) respond(['ok' => true, 'user' => null, 'highlights' => [], 'totalCount' => 0]);
        $list = readJsonLocked(userHlPath($hlDir, $user['uid']), []);
        respond(['ok' => true, 'user' => $user, 'highlights' => $list, 'totalCount' => count($list)]);
    }

    case 'list_highlights': {
        if (!$user) respond(['ok' => false, 'error' => 'Please sign in first.'], 401);
        $list = readJsonLocked(userHlPath($hlDir, $user['uid']), []);
        respond(['ok' => true, 'highlights' => $list, 'totalCount' => count($list)]);
    }

    case 'save_highlight': {
        if ($method !== 'POST') respond(['ok' => false, 'error' => 'POST required'], 405);
        if (!$user) respond(['ok' => false, 'error' => 'Please sign in first.'], 401);

        $text    = cleanStr((string)($body['text'] ?? ''), 2000);
        $note    = cleanStr((string)($body['note'] ?? ''), 1000);
        $page    = cleanStr((string)($body['page'] ?? 'index.html'), 160);
        $section = cleanStr((string)($body['section'] ?? ''), 140);
        $color   = strtolower(cleanStr((string)($body['color'] ?? 'yellow'), 16));
        if (!in_array($color, $ALLOWED_COLORS, true)) $color = 'yellow';

        if ($text === '' || mb_strlen($text) < 2) {
            respond(['ok' => false, 'error' => 'Select some text to highlight.'], 400);
        }

        $path = userHlPath($hlDir, $user['uid']);
        $list = readJsonLocked($path, []);
        if (count($list) >= 500) {
            respond(['ok' => false, 'error' => 'Highlight limit (500) reached.'], 400);
        }

        $item = [
            'id'        => 'hl_' . bin2hex(random_bytes(6)),
            'page'      => $page,
            'section'   => $section,
            'text'      => $text,
            'note'      => $note,
            'color'     => $color,
            'createdAt' => gmdate('c'),
        ];
        $list[] = $item;
        if (!writeJsonLocked($path, $list)) {
            respond(['ok' => false, 'error' => 'Could not save highlight.'], 500);
        }
        respond(['ok' => true, 'highlight' => $item, 'totalCount' => count($list)]);
    }

    case 'update_highlight': {
        if ($method !== 'POST') respond(['ok' => false, 'error' => 'POST required'], 405);
        if (!$user) respond(['ok' => false, 'error' => 'Please sign in first.'], 401);

        $id    = cleanStr((string)($body['id'] ?? ''), 60);
        $note  = isset($body['note']) ? cleanStr((string)$body['note'], 1000) : null;
        $color = isset($body['color']) ? strtolower(cleanStr((string)$body['color'], 16)) : null;

        $path = userHlPath($hlDir, $user['uid']);
        $list = readJsonLocked($path, []);
        $found = null;
        foreach ($list as &$it) {
            if (($it['id'] ?? '') === $id) {
                if ($note !== null) $it['note'] = $note;
                if ($color !== null && in_array($color, $ALLOWED_COLORS, true)) $it['color'] = $color;
                $found = $it;
                break;
            }
        }
        unset($it);
        if (!$found) respond(['ok' => false, 'error' => 'Highlight not found.'], 404);
        writeJsonLocked($path, $list);
        respond(['ok' => true, 'highlight' => $found]);
    }

    case 'delete_highlight': {
        if ($method !== 'POST') respond(['ok' => false, 'error' => 'POST required'], 405);
        if (!$user) respond(['ok' => false, 'error' => 'Please sign in first.'], 401);

        $id = cleanStr((string)($body['id'] ?? ''), 60);
        $path = userHlPath($hlDir, $user['uid']);
        $list = readJsonLocked($path, []);
        $next = array_values(array_filter($list, fn($h) => ($h['id'] ?? '') !== $id));
        if (count($next) === count($list)) respond(['ok' => false, 'error' => 'Highlight not found.'], 404);
        writeJsonLocked($path, $next);
        respond(['ok' => true, 'totalCount' => count($next)]);
    }

    default:
        respond(['ok' => false, 'error' => 'Unknown action'], 400);
}
