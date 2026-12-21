<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Notification;
use NotificationChannels\WebPush\WebPushMessage;
use App\Notifications\Channels\LocalizedWebPushChannel;
use App\Notifications\Channels\NativePushChannel;

class CardReviewReminder extends Notification
{
    use Queueable;

    public function __construct(
        protected int $dueCount = 0,
    ) {
    }

    public function via($notifiable): array
    {
        return [LocalizedWebPushChannel::class, NativePushChannel::class];
    }

    public function toWebPush($notifiable, $notification, string $locale = 'en'): WebPushMessage
    {
        return (new WebPushMessage)
            ->title(__('notifications.card_review_reminder.title', [], $locale))
            ->icon('/icons/icon-192.png')
            ->body(trans_choice('notifications.card_review_reminder.body', $this->dueCount, ['count' => $this->dueCount], $locale))
            ->action(__('notifications.card_review_reminder.action', [], $locale), 'card_dealer')
            ->data(['url' => '/academy/card-dealer'])
            ->options([
                'TTL' => 3600,
            ]);
    }

    public function toNativePush($notifiable, string $locale = 'en'): array
    {
        return [
            'title' => __('notifications.card_review_reminder.title', [], $locale),
            'body' => trans_choice('notifications.card_review_reminder.body', $this->dueCount, ['count' => $this->dueCount], $locale),
            'data' => ['url' => '/academy/card-dealer'],
        ];
    }
}
