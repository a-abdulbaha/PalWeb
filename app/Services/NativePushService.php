<?php

namespace App\Services;

use App\Models\NativePushDevice;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use RuntimeException;

class NativePushService
{
    public function sendToDevice(NativePushDevice $device, array $message): void
    {
        $project = config('services.firebase.project_id');
        if ($device->platform === 'ios') {
            $payload = [
                'aps' => ['alert' => ['title' => $message['title'], 'body' => $message['body']], 'sound' => 'default'],
                ...($message['data'] ?? []),
            ];
            $response = $this->sendWithRetry(fn () => Http::withToken($this->apnsToken())
                ->withOptions(['version' => '2.0'])
                ->withHeaders([
                    'apns-topic' => config('services.apns.topic'),
                    'apns-push-type' => 'alert',
                    'apns-priority' => '10',
                ])
                ->acceptJson()
                ->connectTimeout(5)
                ->timeout(15)
                ->post($this->apnsEndpoint().'/3/device/'.$device->token, $payload));
        } else {
            $payload = ['message' => [
                'token' => $device->token,
                'notification' => ['title' => $message['title'], 'body' => $message['body']],
                'data' => array_map('strval', $message['data'] ?? []),
                'android' => ['priority' => 'HIGH', 'notification' => ['channel_id' => 'palweb_reminders', 'icon' => 'ic_stat_palweb']],
            ]];
            if (! $project) throw new RuntimeException('Firebase project is not configured.');
            $response = $this->sendWithRetry(fn () => Http::withToken($this->firebaseToken())->acceptJson()
                ->connectTimeout(5)
                ->timeout(15)
                ->post("https://fcm.googleapis.com/v1/projects/{$project}/messages:send", $payload));
        }

        if ($response->successful()) {
            return;
        }

        $errorCode = $device->platform === 'ios'
            ? $response->json('reason')
            : $response->json('error.details.0.errorCode');
        if (in_array($errorCode, ['UNREGISTERED', 'BadDeviceToken', 'DeviceTokenNotForTopic'], true)) {
            $device->delete();
            return;
        }

        $response->throw();
    }

    /** Retry only network failures and provider responses that may recover. */
    private function sendWithRetry(callable $send): Response
    {
        for ($attempt = 1; ; $attempt++) {
            try {
                $response = $send();
            } catch (ConnectionException $exception) {
                if ($attempt >= 3) {
                    throw $exception;
                }

                usleep(250_000 * $attempt);
                continue;
            }

            if ((! $response->serverError() && $response->status() !== 429) || $attempt >= 3) {
                return $response;
            }

            usleep(250_000 * $attempt);
        }
    }

    private function firebaseToken(): string
    {
        $email = config('services.firebase.client_email');
        $privateKey = str_replace('\\n', "\n", config('services.firebase.private_key') ?? '');
        if (! $email || ! $privateKey) throw new RuntimeException('Firebase messaging credentials are not configured.');
        return Cache::remember('firebase.messaging.access_token', now()->addMinutes(50), fn () => $this->createServiceAccountToken(
            $email,
            $privateKey,
            'https://www.googleapis.com/auth/firebase.messaging',
            'https://oauth2.googleapis.com/token',
        ));
    }

    private function apnsToken(): string
    {
        $keyId = config('services.apns.key_id');
        $teamId = config('services.apns.team_id');
        $privateKey = str_replace('\\n', "\n", config('services.apns.private_key') ?? '');
        if (! $keyId || ! $teamId || ! $privateKey || ! config('services.apns.topic')) {
            throw new RuntimeException('APNs or Firebase messaging credentials are not configured.');
        }

        return Cache::remember('apns.messaging.access_token', now()->addMinutes(50), function () use ($keyId, $teamId, $privateKey) {
            $encode = fn (string $value) => rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
            $unsigned = $encode(json_encode(['alg' => 'ES256', 'kid' => $keyId], JSON_THROW_ON_ERROR)).'.'.$encode(json_encode([
                'iss' => $teamId,
                'iat' => time(),
            ], JSON_THROW_ON_ERROR));
            if (! openssl_sign($unsigned, $signature, $privateKey, OPENSSL_ALGO_SHA256)) {
                throw new RuntimeException('Unable to sign APNs credentials.');
            }
            $parts = unpack('H*', $signature)[1];
            $raw = '';
            foreach (str_split($parts, 2) as $byte) $raw .= chr(hexdec($byte));
            // OpenSSL returns DER ECDSA signatures; APNs JWT requires fixed-width r || s.
            $offset = 2;
            if (ord($raw[$offset++]) !== 0x02) throw new RuntimeException('Invalid APNs signature.');
            $rLength = ord($raw[$offset++]);
            $r = substr($raw, $offset, $rLength);
            $offset += $rLength;
            if (ord($raw[$offset++]) !== 0x02) throw new RuntimeException('Invalid APNs signature.');
            $sLength = ord($raw[$offset++]);
            $s = substr($raw, $offset, $sLength);
            $r = str_pad(ltrim($r, "\0"), 32, "\0", STR_PAD_LEFT);
            $s = str_pad(ltrim($s, "\0"), 32, "\0", STR_PAD_LEFT);
            return $unsigned.'.'.$encode($r.$s);
        });
    }

    private function createServiceAccountToken(string $email, string $privateKey, string $scope, string $endpoint): string
    {
        $now = time();
        $encode = fn (string $value) => rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
        $header = $encode(json_encode(['alg' => 'RS256', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
        $claims = $encode(json_encode(['iss' => $email, 'scope' => $scope, 'aud' => $endpoint, 'iat' => $now, 'exp' => $now + 3600], JSON_THROW_ON_ERROR));
        $unsigned = "{$header}.{$claims}";
        if (! openssl_sign($unsigned, $signature, $privateKey, OPENSSL_ALGO_SHA256)) throw new RuntimeException('Unable to sign Firebase messaging credentials.');
        return Http::asForm()->post($endpoint, [
            'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            'assertion' => $unsigned.'.'.$encode($signature),
        ])->throw()->json('access_token');
    }

    private function apnsEndpoint(): string
    {
        return config('services.apns.environment') === 'sandbox'
            ? 'https://api.sandbox.push.apple.com'
            : 'https://api.push.apple.com';
    }

}
