<?php

return [

    'discord' => [
        'client_id' => env('DISCORD_CLIENT_ID'),
        'client_secret' => env('DISCORD_CLIENT_SECRET'),
        'redirect' => env('DISCORD_REDIRECT_URI'),
        'native_redirect' => env(
            'DISCORD_NATIVE_REDIRECT_URI',
            rtrim(env('APP_URL', 'https://palweb.app'), '/').'/api/auth/discord/native/callback',
        ),
        'native_completion' => env(
            'CAPACITOR_OAUTH_COMPLETION_URI',
            rtrim(env('APP_URL', 'https://palweb.app'), '/').'/auth/discord/complete',
        ),
        'allow_gif_avatars' => (bool) env('DISCORD_AVATAR_GIF', true),
        'avatar_default_extension' => env('DISCORD_EXTENSION_DEFAULT', 'png'), // only pick from jpg, png, webp
    ],

];
