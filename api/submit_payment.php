<?php
/**
 * StudyQuotients.in — Payment Submission & Email Notification Handler
 * -------------------------------------------------------------------
 * - Receives UPI / Payment submission JSON from index.html
 * - Sends notification email TO:   sjay467@gmail.com
 * - Sends receipt email      FROM: support@studyquotients.in
 * - Logs every submission to a private CSV outside public_html
 *
 * NOTE: For best Gmail inbox deliverability on Hostinger, you can also
 * switch sendMailMessage() to authenticated SMTP using:
 *   Host: smtp.hostinger.com | Port: 465 (SSL) | User: support@studyquotients.in
 *   (or set up a Forwarder in hPanel from support@studyquotients.in -> sjay467@gmail.com)
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=UTF-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Method not allowed']);
    exit;
}

// ---- Configuration ----
const ADMIN_EMAIL   = 'sjay467@gmail.com';
const SUPPORT_EMAIL = 'support@studyquotients.in';
const SITE_NAME     = 'StudyQuotients.in';
const MERCHANT_UPI  = 'stdquotient@ptyes';

// Optional simple rate-limit check per IP (max 15 submissions per hour)
$rateFile = sys_get_temp_dir() . '/sq_pay_rate_' . md5($_SERVER['REMOTE_ADDR'] ?? 'unknown');
$now = time();
$hits = [];
if (is_file($rateFile)) {
    $rawHits = json_decode((string) file_get_contents($rateFile), true);
    if (is_array($rawHits)) {
        $hits = array_values(array_filter($rawHits, fn($ts) => is_int($ts) && ($now - $ts) < 3600));
    }
}
if (count($hits) >= 15) {
    http_response_code(429);
    echo json_encode(['ok' => false, 'error' => 'Too many submissions. Please try again later.']);
    exit;
}
$hits[] = $now;
@file_put_contents($rateFile, json_encode($hits));

// ---- Helpers ----
function cleanHeader(string $s, int $max = 180): string {
    $s = preg_replace('/[\r\n]+/', ' ', trim($s)) ?? '';
    return mb_substr($s, 0, $max, 'UTF-8');
}

function cleanText(string $s, int $max = 200): string {
    $s = strip_tags(trim($s));
    return mb_substr($s, 0, $max, 'UTF-8');
}

// ---- Read & Validate Input ----
$body = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($body)) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Invalid JSON payload']);
    exit;
}

$name     = cleanText((string) ($body['name'] ?? 'Student'), 100);
$email    = cleanHeader((string) ($body['email'] ?? ''), 150);
$phone    = cleanText((string) ($body['phone'] ?? ''), 20);
$plan     = cleanText((string) ($body['plan'] ?? 'StudyQuotients Plan'), 140);
$amount   = (float) ($body['amount'] ?? 0);
$method   = cleanText((string) ($body['method'] ?? 'UPI / QR'), 40);
$utr      = cleanText((string) ($body['utr'] ?? ''), 40);
$payerUpi = cleanText((string) ($body['payerUpi'] ?? ''), 100);
$refId    = cleanText((string) ($body['refId'] ?? ('SQ_' . strtoupper(bin2hex(random_bytes(4))))), 40);
$planKey  = cleanText((string) ($body['planKey'] ?? 'pro'), 40);

if ($amount <= 0 || $amount > 100000) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Invalid amount']);
    exit;
}
if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Invalid email address']);
    exit;
}

$timestampIst = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('d M Y, h:i A \I\S\T');
$amountFmt = '₹' . number_format($amount, ($amount == floor($amount) ? 0 : 2));
$planUrl = 'https://studyquotients.in/#plan=' . rawurlencode($planKey);

// ---- 1. Append private CSV backup (outside public_html) ----
$privateDir = dirname(__DIR__, 2) . '/private_orders';
if (!is_dir($privateDir)) {
    @mkdir($privateDir, 0750, true);
}
$csvPath = $privateDir . '/payments.csv';
$logged = false;
if ($fp = @fopen($csvPath, 'ab')) {
    if (filesize($csvPath) === 0) {
        fputcsv($fp, ['Timestamp (IST)', 'Ref ID', 'Plan', 'Amount (INR)', 'Method', 'Paid To UPI', 'UTR / Txn Ref', 'Student Name', 'Email', 'Phone', 'Payer UPI', 'IP']);
    }
    fputcsv($fp, [$timestampIst, $refId, $plan, $amount, $method, MERCHANT_UPI, $utr, $name, $email, $phone, $payerUpi, $_SERVER['REMOTE_ADDR'] ?? '']);
    fclose($fp);
    $logged = true;
}

// ---- 2. Send Admin Alert Email -> sjay467@gmail.com ----
$adminSubject = "New Payment Submitted: {$amountFmt} — {$plan} ({$refId})";
$adminMessage =
    "Hello,\r\n\r\n" .
    "A new payment submission has been received on " . SITE_NAME . ".\r\n\r\n" .
    "----------------------------------------\r\n" .
    "Reference ID : {$refId}\r\n" .
    "Plan / Item  : {$plan}\r\n" .
    "Amount       : {$amountFmt} INR\r\n" .
    "Method       : {$method}\r\n" .
    "Paid To UPI  : " . MERCHANT_UPI . "\r\n" .
    "UTR / Ref No : " . ($utr !== '' ? $utr : 'Not provided') . "\r\n" .
    "Date / Time  : {$timestampIst}\r\n" .
    "----------------------------------------\r\n" .
    "Student Name : {$name}\r\n" .
    "Email        : " . ($email !== '' ? $email : 'Not provided') . "\r\n" .
    "Phone        : " . ($phone !== '' ? $phone : 'Not provided') . "\r\n" .
    "Payer UPI ID : " . ($payerUpi !== '' ? $payerUpi : 'Not provided') . "\r\n" .
    "Plan Hub URL : {$planUrl}\r\n" .
    "----------------------------------------\r\n\r\n" .
    "Please verify the {$amountFmt} credit in your Paytm / Bank app for " . MERCHANT_UPI . " before granting permanent paid access.\r\n";

$headers = [
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'From: ' . SITE_NAME . ' <' . SUPPORT_EMAIL . '>',
    'X-Mailer: PHP/' . phpversion(),
];
if ($email !== '') {
    $headers[] = 'Reply-To: ' . cleanHeader($name) . ' <' . $email . '>';
} else {
    $headers[] = 'Reply-To: ' . SUPPORT_EMAIL;
}

$envelopeSender = '-f' . SUPPORT_EMAIL;
$adminMailSent = @mail(
    ADMIN_EMAIL,
    '=?UTF-8?B?' . base64_encode($adminSubject) . '?=',
    $adminMessage,
    implode("\r\n", $headers),
    $envelopeSender
);

// ---- 3. Send Receipt Confirmation to Student (if email provided) ----
$studentMailSent = false;
if ($email !== '') {
    $stuSubject = "We received your payment submission — {$plan} ({$refId})";
    $stuMessage =
        "Hi {$name},\r\n\r\n" .
        "Thank you for choosing " . SITE_NAME . "! We have received your payment details and our team is verifying it.\r\n\r\n" .
        "Reference ID : {$refId}\r\n" .
        "Plan / Item  : {$plan}\r\n" .
        "Amount       : {$amountFmt} INR\r\n" .
        "Paid To UPI  : " . MERCHANT_UPI . "\r\n" .
        "UTR / Ref No : " . ($utr !== '' ? $utr : 'Pending verification') . "\r\n" .
        "Date / Time  : {$timestampIst}\r\n\r\n" .
        "Your customized plan links hub:\r\n{$planUrl}\r\n\r\n" .
        "If you have any questions, simply reply to this email or contact " . SUPPORT_EMAIL . ".\r\n\r\n" .
        "Warm regards,\r\n" . SITE_NAME . " Team\r\n";

    $stuHeaders = [
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'From: ' . SITE_NAME . ' <' . SUPPORT_EMAIL . '>',
        'Reply-To: ' . SUPPORT_EMAIL,
        'X-Mailer: PHP/' . phpversion(),
    ];

    $studentMailSent = @mail(
        $email,
        '=?UTF-8?B?' . base64_encode($stuSubject) . '?=',
        $stuMessage,
        implode("\r\n", $stuHeaders),
        $envelopeSender
    );
}

echo json_encode([
    'ok' => true,
    'refId' => $refId,
    'logged' => $logged,
    'adminMailSent' => (bool) $adminMailSent,
    'studentMailSent' => (bool) $studentMailSent,
]);
