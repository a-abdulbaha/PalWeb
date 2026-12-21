<?php

namespace App\Notifications\Channels;

use App\Support\NotificationLocale;
use Illuminate\Notifications\Notification;
use NotificationChannels\WebPush\WebPushChannel;

class LocalizedWebPushChannel extends WebPushChannel
{
    public function send(mixed $notifiable, Notification $notification): void
    {
        $subscriptions = $notifiable->routeNotificationFor('WebPush', $notification);
        if ($subscriptions->isEmpty()) {
            return;
        }

        $messages = [];
        foreach ($subscriptions as $subscription) {
            $locale = NotificationLocale::resolve($notifiable->language, $subscription->locale);
            $message = $notification->toWebPush($notifiable, $notification, $locale);
            $messages[$subscription->endpoint] = $message;

            $this->webPush->queueNotification(new \Minishlink\WebPush\Subscription(
                $subscription->endpoint,
                $subscription->public_key,
                $subscription->auth_token,
                $subscription->content_encoding,
            ), json_encode($message->toArray()), $message->getOptions());
        }

        foreach ($this->webPush->flush() as $report) {
            $subscription = $this->findSubscription($subscriptions, $report);
            if ($subscription) {
                $this->reportHandler->handleReport($report, $subscription, $messages[$subscription->endpoint]);
            }
        }
    }
}
