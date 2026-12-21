<?php

namespace App\Providers;

use App\Notifications\Channels\LocalizedWebPushChannel;
use Minishlink\WebPush\WebPush;
use NotificationChannels\WebPush\ReportHandler;
use NotificationChannels\WebPush\ReportHandlerInterface;
use NotificationChannels\WebPush\WebPushServiceProvider;

class LocalizedWebPushServiceProvider extends WebPushServiceProvider
{
    public function boot(): void
    {
        parent::boot();

        $this->app->when(LocalizedWebPushChannel::class)
            ->needs(WebPush::class)
            ->give(fn (): WebPush => (new WebPush(
                $this->webPushAuth(), [], 30, config('webpush.client_options', [])
            ))
                ->setReuseVAPIDHeaders(true)
                ->setAutomaticPadding(config('webpush.automatic_padding')));

        $this->app->when(LocalizedWebPushChannel::class)
            ->needs(ReportHandlerInterface::class)
            ->give(ReportHandler::class);
    }
}
