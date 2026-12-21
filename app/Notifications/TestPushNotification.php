<?php

namespace App\Notifications;

use App\Notifications\Channels\LocalizedWebPushChannel;
use App\Notifications\Channels\NativePushChannel;
use Illuminate\Notifications\Notification;
use NotificationChannels\WebPush\WebPushMessage;

class TestPushNotification extends Notification
{
    public function via($notifiable): array
    {
        return [LocalizedWebPushChannel::class, NativePushChannel::class];
    }

    public function toWebPush($notifiable, $notification, string $locale = 'en'): WebPushMessage
    {
        return (new WebPushMessage)
            ->title(__('notifications.test_push.title', [], $locale))
            ->icon('/icons/icon-192.png')
            ->body(__('notifications.test_push.body', [], $locale))
            ->action(__('notifications.test_push.action', [], $locale), 'open_palweb')
            ->data(['url' => '/'])
            ->options(['TTL' => 300]);
    }

    public function toNativePush($notifiable, string $locale = 'en'): array
    {
        return [
            'title' => __('notifications.test_push.title', [], $locale),
            'body' => __('notifications.test_push.body', [], $locale),
            'data' => ['url' => '/'],
        ];
    }
}
