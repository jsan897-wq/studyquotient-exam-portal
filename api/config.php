<?php
declare(strict_types=1);

return [
    // Public Google OAuth 2.0 Web Client ID (never put a Client Secret here).
    'google_client_id' => '194163506261-dir5liqe4dlafk4053du4ota8op6n144.apps.googleusercontent.com',

    // SQLite storage directory outside public_html on Hostinger so site file uploads preserve accounts.
    'primary_db_dir' => dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'studyquotients_data',
    'fallback_db_dir' => __DIR__ . DIRECTORY_SEPARATOR . 'data',
];
