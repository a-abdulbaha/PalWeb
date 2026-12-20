<?php

namespace App\Notifications\Channels;

use App\Services\NativePushService;
use Illuminate\Notifications\Notification;

class NativePushChannel
{
    public function __construct(private NativePushService $push)
    {
    }

    public function send($notifiable, Notification $notification): void
    {
        $message = $notification->toNativePush($notifiable);
        $this->push->send($notifiable, $message);
    }
}
