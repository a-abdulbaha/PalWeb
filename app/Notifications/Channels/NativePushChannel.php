<?php

namespace App\Notifications\Channels;

use App\Services\NativePushService;
use App\Support\NotificationLocale;
use Illuminate\Support\Facades\Log;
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
            try {
                $this->push->sendToDevice($device, $message);
            } catch (\Throwable $exception) {
                Log::warning('Native push delivery failed for a device.', [
                    'device_id' => $device->getKey(),
                    'platform' => $device->platform,
                    'exception_class' => $exception::class,
                ]);
            }
        }
    }
}
