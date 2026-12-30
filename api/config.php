<?php
declare(strict_types=1);

return [
    // Public Google OAuth 2.0 Web Client ID (e.g. "1234567890-abc.apps.googleusercontent.com").
    // Never place a Google OAuth Client Secret in this repository.
    'google_client_id' => '',

    // Pre-seeded owner Google account email.
    'owner_email' => 'sjay467@gmail.com',

    // SQLite storage directory (outside public_html by default on Hostinger).
    'primary_db_dir' => dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'studyquotients_data',
    'fallback_db_dir' => __DIR__ . DIRECTORY_SEPARATOR . 'data',
];
