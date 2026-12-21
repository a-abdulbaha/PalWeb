<?php

namespace App\Notifications\Channels;

use App\Services\NativePushService;
use App\Support\NotificationLocale;
use Illuminate\Notifications\Notification;

class NativePushChannel
{
    public function __construct(private NativePushService $push)
    {
    }

    public function send($notifiable, Notification $notification): void
    {
        foreach ($notifiable->nativePushDevices()->get() as $device) {
            $locale = NotificationLocale::resolve($notifiable->language, $device->locale);
            $message = $notification->toNativePush($notifiable, $locale);
            $this->push->sendToDevice($device, $message);
        }
    }
}
