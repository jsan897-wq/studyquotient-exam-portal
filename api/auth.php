<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');

$config = require __DIR__ . '/config.php';

function json_response(int $status, array $payload): never {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function resolve_data_dir(array $config): string {
    $primary = (string)($config['primary_db_dir'] ?? '');
    if ($primary !== '') {
        if (!is_dir($primary)) {
            @mkdir($primary, 0750, true);
        }
        if (is_dir($primary) && is_writable($primary)) {
            return $primary;
        }
    }

    $fallback = (string)($config['fallback_db_dir'] ?? (__DIR__ . DIRECTORY_SEPARATOR . 'data'));
    if (!is_dir($fallback)) {
        @mkdir($fallback, 0750, true);
    }
    if (!is_dir($fallback) || !is_writable($fallback)) {
        json_response(500, ['ok' => false, 'error' => 'Server storage directory is not writable.']);
    }

    $htaccess = $fallback . DIRECTORY_SEPARATOR . '.htaccess';
    if (!file_exists($htaccess)) {
        @file_put_contents($htaccess, "Require all denied\nDeny from all\n");
    }
    return $fallback;
}

function open_db(string $dataDir, string $ownerEmail): PDO {
    $dbPath = $dataDir . DIRECTORY_SEPARATOR . 'accounts.sqlite';
    $pdo = new PDO('sqlite:' . $dbPath, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL;');
    $pdo->exec('PRAGMA busy_timeout = 5000;');
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uid TEXT NOT NULL UNIQUE,
            provider TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT "user",
            name TEXT NOT NULL DEFAULT "",
            email TEXT DEFAULT NULL UNIQUE,
            phone TEXT DEFAULT NULL UNIQUE,
            google_sub TEXT DEFAULT NULL UNIQUE,
            avatar_url TEXT NOT NULL DEFAULT "",
            password_hash TEXT NOT NULL DEFAULT "",
            progress_json TEXT NOT NULL DEFAULT "{}",
            created_at TEXT NOT NULL,
            last_login_at TEXT NOT NULL
        )'
    );

    if ($ownerEmail !== '') {
        $stmt = $pdo->prepare('SELECT id FROM accounts WHERE lower(email) = lower(:email) LIMIT 1');
        $stmt->execute([':email' => $ownerEmail]);
        if (!$stmt->fetch()) {
            $now = gmdate('c');
            $ins = $pdo->prepare(
                'INSERT INTO accounts (uid, provider, role, name, email, created_at, last_login_at)
                 VALUES (:uid, :provider, :role, :name, :email, :created_at, :last_login_at)'
            );
            $ins->execute([
                ':uid' => 'owner_' . bin2hex(random_bytes(8)),
                ':provider' => 'google',
                ':role' => 'owner',
                ':name' => 'StudyQuotients Owner',
                ':email' => strtolower($ownerEmail),
                ':created_at' => $now,
                ':last_login_at' => $now,
            ]);
        }
    }

    return $pdo;
}

function get_session_secret(string $dataDir): string {
    $keyFile = $dataDir . DIRECTORY_SEPARATOR . 'session_secret.key';
    if (file_exists($keyFile)) {
        $raw = trim((string)@file_get_contents($keyFile));
        if (strlen($raw) >= 32) {
            return $raw;
        }
    }
    $secret = bin2hex(random_bytes(32));
    @file_put_contents($keyFile, $secret);
    @chmod($keyFile, 0600);
    return $secret;
}

function b64url_encode(string $data): string {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function b64url_decode(string $data): string|false {
    $pad = strlen($data) % 4;
    if ($pad > 0) {
        $data .= str_repeat('=', 4 - $pad);
    }
    return base64_decode(strtr($data, '-_', '+/'), true);
}

function is_https_request(): bool {
    if (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') {
        return true;
    }
    if (!empty($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https') {
        return true;
    }
    return isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443;
}

function set_session_cookie(string $uid, string $secret): void {
    $payload = b64url_encode(json_encode([
        'uid' => $uid,
        'exp' => time() + (86400 * 30),
    ], JSON_THROW_ON_ERROR));
    $sig = b64url_encode(hash_hmac('sha256', $payload, $secret, true));
    $token = $payload . '.' . $sig;
    setcookie('sq_session', $token, [
        'expires' => time() + (86400 * 30),
        'path' => '/',
        'secure' => is_https_request(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function clear_session_cookie(): void {
    setcookie('sq_session', '', [
        'expires' => time() - 3600,
        'path' => '/',
        'secure' => is_https_request(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function current_session_uid(string $secret): ?string {
    $token = $_COOKIE['sq_session'] ?? '';
    if (!is_string($token) || !str_contains($token, '.')) {
        return null;
    }
    [$payloadB64, $sigB64] = explode('.', $token, 2);
    $expectedSig = b64url_encode(hash_hmac('sha256', $payloadB64, $secret, true));
    if (!hash_equals($expectedSig, $sigB64)) {
        return null;
    }
    $decoded = b64url_decode($payloadB64);
    if ($decoded === false) {
        return null;
    }
    $data = json_decode($decoded, true);
    if (!is_array($data) || empty($data['uid']) || empty($data['exp']) || (int)$data['exp'] < time()) {
        return null;
    }
    return (string)$data['uid'];
}

function sanitize_user(array $row): array {
    $progress = json_decode((string)($row['progress_json'] ?? '{}'), true);
    if (!is_array($progress)) {
        $progress = [];
    }
    return [
        'uid' => $row['uid'],
        'provider' => $row['provider'],
        'role' => $row['role'],
        'name' => $row['name'],
        'email' => $row['email'],
        'phone' => $row['phone'],
        'avatarUrl' => $row['avatar_url'],
        'progress' => $progress,
        'createdAt' => $row['created_at'],
        'lastLoginAt' => $row['last_login_at'],
    ];
}

function read_json_body(): array {
    $raw = file_get_contents('php://input');
    if (!is_string($raw) || trim($raw) === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function normalize_phone(string $input): string {
    $trimmed = trim($input);
    $hasPlus = str_starts_with($trimmed, '+');
    $digits = preg_replace('/\D+/', '', $trimmed) ?? '';
    if (strlen($digits) < 10 || strlen($digits) > 15) {
        return '';
    }
    return ($hasPlus ? '+' : '') . $digits;
}

function verify_google_id_token(string $idToken, string $expectedClientId): array {
    if ($expectedClientId === '') {
        json_response(400, ['ok' => false, 'error' => 'Google OAuth Client ID is not configured on the server yet.']);
    }
    if ($idToken === '' || strlen($idToken) > 4096) {
        json_response(400, ['ok' => false, 'error' => 'Invalid Google credential token.']);
    }

    $url = 'https://oauth2.googleapis.com/tokeninfo?id_token=' . rawurlencode($idToken);
    $raw = false;
    $status = 0;

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $raw = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => ['timeout' => 10, 'ignore_errors' => true]]);
        $raw = @file_get_contents($url, false, $ctx);
        $status = $raw !== false ? 200 : 500;
    }

    if (!is_string($raw) || $status !== 200) {
        json_response(401, ['ok' => false, 'error' => 'Google token verification failed.']);
    }

    $info = json_decode($raw, true);
    if (!is_array($info)) {
        json_response(401, ['ok' => false, 'error' => 'Invalid response from Google verification endpoint.']);
    }

    $aud = (string)($info['aud'] ?? '');
    $exp = (int)($info['exp'] ?? 0);
    $verified = ($info['email_verified'] ?? false);
    $isVerified = ($verified === true || $verified === 'true' || $verified === '1');
    $email = strtolower(trim((string)($info['email'] ?? '')));
    $sub = trim((string)($info['sub'] ?? ''));

    if ($aud !== $expectedClientId || !$isVerified || $email === '' || $sub === '' || $exp < time()) {
        json_response(401, ['ok' => false, 'error' => 'Google token audience, expiry, or verification check failed.']);
    }

    return [
        'sub' => $sub,
        'email' => $email,
        'name' => trim((string)($info['name'] ?? explode('@', $email)[0])),
        'picture' => trim((string)($info['picture'] ?? '')),
    ];
}

try {
    $dataDir = resolve_data_dir($config);
    $ownerEmail = strtolower(trim((string)($config['owner_email'] ?? 'sjay467@gmail.com')));
    $googleClientId = trim((string)($config['google_client_id'] ?? ''));
    $pdo = open_db($dataDir, $ownerEmail);
    $secret = get_session_secret($dataDir);

    $action = (string)($_GET['action'] ?? 'me');
    $uid = current_session_uid($secret);
    $currentUserRow = null;
    if ($uid !== null) {
        $stmt = $pdo->prepare('SELECT * FROM accounts WHERE uid = :uid LIMIT 1');
        $stmt->execute([':uid' => $uid]);
        $currentUserRow = $stmt->fetch() ?: null;
    }

    if ($_SERVER['REQUEST_METHOD'] === 'GET' && $action === 'me') {
        $count = (int)$pdo->query('SELECT COUNT(*) FROM accounts')->fetchColumn();
        json_response(200, [
            'ok' => true,
            'serverAvailable' => true,
            'storage' => 'hostinger-sqlite',
            'googleConfigured' => $googleClientId !== '',
            'ownerEmail' => $ownerEmail,
            'accountCount' => $count,
            'user' => $currentUserRow ? sanitize_user($currentUserRow) : null,
        ]);
    }

    if ($_SERVER['REQUEST_METHOD'] === 'GET' && $action === 'admin_accounts') {
        if (!$currentUserRow || $currentUserRow['role'] !== 'owner') {
            json_response(403, ['ok' => false, 'error' => 'Owner Google Sign-In required to view all saved Hostinger accounts.']);
        }
        $rows = $pdo->query(
            'SELECT uid, provider, role, name, email, phone, created_at, last_login_at
             FROM accounts ORDER BY id DESC LIMIT 200'
        )->fetchAll();
        json_response(200, ['ok' => true, 'accounts' => $rows]);
    }

    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        json_response(405, ['ok' => false, 'error' => 'Method not allowed.']);
    }

    $body = read_json_body();

    if ($action === 'logout') {
        clear_session_cookie();
        json_response(200, ['ok' => true]);
    }

    if ($action === 'google') {
        $credential = trim((string)($body['credential'] ?? ''));
        $g = verify_google_id_token($credential, $googleClientId);
        $now = gmdate('c');

        $stmt = $pdo->prepare('SELECT * FROM accounts WHERE google_sub = :sub OR lower(email) = lower(:email) LIMIT 1');
        $stmt->execute([':sub' => $g['sub'], ':email' => $g['email']]);
        $existing = $stmt->fetch();

        if ($existing) {
            $role = ($g['email'] === $ownerEmail) ? 'owner' : (string)$existing['role'];
            $upd = $pdo->prepare(
                'UPDATE accounts
                 SET provider = "google", role = :role, name = :name, email = :email,
                     google_sub = :sub, avatar_url = :pic, last_login_at = :now
                 WHERE id = :id'
            );
            $upd->execute([
                ':role' => $role,
                ':name' => $g['name'],
                ':email' => $g['email'],
                ':sub' => $g['sub'],
                ':pic' => $g['picture'],
                ':now' => $now,
                ':id' => $existing['id'],
            ]);
            $accountUid = (string)$existing['uid'];
        } else {
            $accountUid = 'g_' . bin2hex(random_bytes(8));
            $role = ($g['email'] === $ownerEmail) ? 'owner' : 'user';
            $ins = $pdo->prepare(
                'INSERT INTO accounts (uid, provider, role, name, email, google_sub, avatar_url, created_at, last_login_at)
                 VALUES (:uid, "google", :role, :name, :email, :sub, :pic, :created, :last)'
            );
            $ins->execute([
                ':uid' => $accountUid,
                ':role' => $role,
                ':name' => $g['name'],
                ':email' => $g['email'],
                ':sub' => $g['sub'],
                ':pic' => $g['picture'],
                ':created' => $now,
                ':last' => $now,
            ]);
        }

        $stmt = $pdo->prepare('SELECT * FROM accounts WHERE uid = :uid LIMIT 1');
        $stmt->execute([':uid' => $accountUid]);
        $row = $stmt->fetch();
        set_session_cookie($accountUid, $secret);
        json_response(200, ['ok' => true, 'user' => sanitize_user($row)]);
    }

    if ($action === 'email_register') {
        $name = trim((string)($body['name'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $password = (string)($body['password'] ?? '');

        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            json_response(400, ['ok' => false, 'error' => 'Please enter a valid email address.']);
        }
        if (strlen($password) < 6) {
            json_response(400, ['ok' => false, 'error' => 'Password must be at least 6 characters.']);
        }

        $stmt = $pdo->prepare('SELECT id FROM accounts WHERE lower(email) = lower(:email) LIMIT 1');
        $stmt->execute([':email' => $email]);
        if ($stmt->fetch()) {
            json_response(409, ['ok' => false, 'error' => 'An account with this email already exists. Please sign in instead.']);
        }

        $now = gmdate('c');
        $accountUid = 'em_' . bin2hex(random_bytes(8));
        $displayName = $name !== '' ? $name : explode('@', $email)[0];
        $hash = password_hash($password, PASSWORD_DEFAULT);

        $ins = $pdo->prepare(
            'INSERT INTO accounts (uid, provider, role, name, email, password_hash, created_at, last_login_at)
             VALUES (:uid, "email", "user", :name, :email, :hash, :created, :last)'
        );
        $ins->execute([
            ':uid' => $accountUid,
            ':name' => $displayName,
            ':email' => $email,
            ':hash' => $hash,
            ':created' => $now,
            ':last' => $now,
        ]);

        $stmt = $pdo->prepare('SELECT * FROM accounts WHERE uid = :uid LIMIT 1');
        $stmt->execute([':uid' => $accountUid]);
        $row = $stmt->fetch();
        set_session_cookie($accountUid, $secret);
        json_response(200, ['ok' => true, 'user' => sanitize_user($row)]);
    }

    if ($action === 'email_login') {
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $password = (string)($body['password'] ?? '');

        $stmt = $pdo->prepare('SELECT * FROM accounts WHERE lower(email) = lower(:email) LIMIT 1');
        $stmt->execute([':email' => $email]);
        $row = $stmt->fetch();

        if (!$row) {
            json_response(401, ['ok' => false, 'error' => 'No account found for that email.']);
        }
        if ((string)$row['password_hash'] === '') {
            json_response(401, ['ok' => false, 'error' => 'This email uses Google Sign-In. Please sign in with Google.']);
        }
        if (!password_verify($password, (string)$row['password_hash'])) {
            json_response(401, ['ok' => false, 'error' => 'Incorrect password.']);
        }

        $now = gmdate('c');
        $upd = $pdo->prepare('UPDATE accounts SET last_login_at = :now WHERE id = :id');
        $upd->execute([':now' => $now, ':id' => $row['id']]);
        $row['last_login_at'] = $now;

        set_session_cookie((string)$row['uid'], $secret);
        json_response(200, ['ok' => true, 'user' => sanitize_user($row)]);
    }

    if ($action === 'phone_register') {
        $name = trim((string)($body['name'] ?? ''));
        $phone = normalize_phone((string)($body['phone'] ?? ''));
        $pin = (string)($body['pin'] ?? '');

        if ($phone === '') {
            json_response(400, ['ok' => false, 'error' => 'Please enter a valid 10–15 digit phone number.']);
        }
        if (strlen($pin) < 4) {
            json_response(400, ['ok' => false, 'error' => 'PIN / Password must be at least 4 characters.']);
        }

        $stmt = $pdo->prepare('SELECT id FROM accounts WHERE phone = :phone LIMIT 1');
        $stmt->execute([':phone' => $phone]);
        if ($stmt->fetch()) {
            json_response(409, ['ok' => false, 'error' => 'An account with this phone number already exists. Please sign in instead.']);
        }

        $now = gmdate('c');
        $accountUid = 'ph_' . bin2hex(random_bytes(8));
        $displayName = $name !== '' ? $name : ('User ' . substr($phone, -4));
        $hash = password_hash($pin, PASSWORD_DEFAULT);

        $ins = $pdo->prepare(
            'INSERT INTO accounts (uid, provider, role, name, phone, password_hash, created_at, last_login_at)
             VALUES (:uid, "phone", "user", :name, :phone, :hash, :created, :last)'
        );
        $ins->execute([
            ':uid' => $accountUid,
            ':name' => $displayName,
            ':phone' => $phone,
            ':hash' => $hash,
            ':created' => $now,
            ':last' => $now,
        ]);

        $stmt = $pdo->prepare('SELECT * FROM accounts WHERE uid = :uid LIMIT 1');
        $stmt->execute([':uid' => $accountUid]);
        $row = $stmt->fetch();
        set_session_cookie($accountUid, $secret);
        json_response(200, ['ok' => true, 'user' => sanitize_user($row)]);
    }

    if ($action === 'phone_login') {
        $phone = normalize_phone((string)($body['phone'] ?? ''));
        $pin = (string)($body['pin'] ?? '');

        if ($phone === '') {
            json_response(400, ['ok' => false, 'error' => 'Please enter a valid phone number.']);
        }

        $stmt = $pdo->prepare('SELECT * FROM accounts WHERE phone = :phone LIMIT 1');
        $stmt->execute([':phone' => $phone]);
        $row = $stmt->fetch();

        if (!$row || !password_verify($pin, (string)$row['password_hash'])) {
            json_response(401, ['ok' => false, 'error' => 'Invalid phone number or PIN.']);
        }

        $now = gmdate('c');
        $upd = $pdo->prepare('UPDATE accounts SET last_login_at = :now WHERE id = :id');
        $upd->execute([':now' => $now, ':id' => $row['id']]);
        $row['last_login_at'] = $now;

        set_session_cookie((string)$row['uid'], $secret);
        json_response(200, ['ok' => true, 'user' => sanitize_user($row)]);
    }

    if ($action === 'sync_progress') {
        if (!$currentUserRow) {
            json_response(401, ['ok' => false, 'error' => 'Not signed in.']);
        }
        $progress = $body['progress'] ?? [];
        if (!is_array($progress)) {
            json_response(400, ['ok' => false, 'error' => 'Invalid progress payload.']);
        }
        $encoded = json_encode($progress, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (!is_string($encoded) || strlen($encoded) > 65536) {
            json_response(400, ['ok' => false, 'error' => 'Progress payload too large.']);
        }
        $upd = $pdo->prepare('UPDATE accounts SET progress_json = :p WHERE id = :id');
        $upd->execute([':p' => $encoded, ':id' => $currentUserRow['id']]);
        json_response(200, ['ok' => true]);
    }

    json_response(400, ['ok' => false, 'error' => 'Unknown action.']);
} catch (Throwable $e) {
    json_response(500, ['ok' => false, 'error' => 'Authentication service error.']);
}
