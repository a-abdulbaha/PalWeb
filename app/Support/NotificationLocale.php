<?php

namespace App\Support;

class NotificationLocale
{
    private const SUPPORTED = ['en', 'es', 'ar'];

    public static function resolve(?string $userLocale, ?string $deviceLocale = null): string
    {
        return self::normalize($userLocale)
            ?? self::normalize($deviceLocale)
            ?? 'en';
    }

    private static function normalize(?string $locale): ?string
    {
        if (! $locale) {
            return null;
        }

        $locale = strtolower(str_replace('_', '-', $locale));
        $locale = explode('-', $locale)[0];

        return in_array($locale, self::SUPPORTED, true) ? $locale : null;
    }
}
