<?php

namespace App\Http\Controllers\Auth;

use App\Events\UserNotificationSent;
use App\Http\Controllers\Controller;
use App\Http\Resources\UserAuthResource;
use App\Models\Badge;
use App\Models\User;
use GuzzleHttp\Client;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Log;
use Laravel\Socialite\Facades\Socialite;
use Laravel\Socialite\Two\InvalidStateException;

class OAuthController extends Controller
{
    private const TRANSACTIONS_SESSION_KEY = 'discord_oauth_transactions';

    public function redirect(Request $request): JsonResponse
    {
        $intent = $request->query('intent', 'sign-in');

        if (! in_array($intent, ['sign-in', 'link'], true)) {
            return response()->json([
                'success' => false,
                'message' => __('oauth.discord.auth-failed'),
            ], 422);
        }

        $user = $request->user();

        if ($intent === 'link' && ! $user) {
            return response()->json([
                'success' => false,
                'message' => __('auth.failed'),
            ], 401);
        }

        if ($intent === 'link' && $user->discord_id) {
            return response()->json([
                'success' => false,
                'message' => __('oauth.discord.already-linked'),
            ], 409);
        }

        $redirect = Socialite::driver('discord')
            ->scopes(['identify', 'email', 'guilds'])
            ->redirect();

        parse_str((string) parse_url($redirect->getTargetUrl(), PHP_URL_QUERY), $authorizationQuery);
        $state = $authorizationQuery['state'] ?? null;

        if (! is_string($state) || $state === '') {
            throw new \RuntimeException('Discord OAuth state was not generated.');
        }

        $transactions = $request->session()->get(self::TRANSACTIONS_SESSION_KEY, []);
        $transactions = array_filter($transactions, fn ($transaction) =>
            ($transaction['created_at'] ?? 0) >= now()->subMinutes(10)->timestamp
        );
        $transactions[$state] = [
            'intent' => $intent,
            'user_id' => $intent === 'link' ? $user->id : null,
            'created_at' => now()->timestamp,
        ];
        $request->session()->put(self::TRANSACTIONS_SESSION_KEY, $transactions);

        return response()->json([
            'success' => true,
            'redirect_url' => $redirect->getTargetUrl(),
        ]);
    }

    public function callback(Request $request): RedirectResponse
    {
        $state = $request->query('state');
        $transactions = $request->session()->get(self::TRANSACTIONS_SESSION_KEY, []);
        $transaction = is_string($state) ? ($transactions[$state] ?? null) : null;

        if (! is_array($transaction)
            || ($transaction['created_at'] ?? 0) < now()->subMinutes(10)->timestamp
            || $request->query('iss') !== 'https://discord.com') {
            return $this->redirectWithOutcome('invalid-state');
        }

        unset($transactions[$state]);
        $request->session()->put(self::TRANSACTIONS_SESSION_KEY, $transactions);

        if ($request->has('error')) {
            $sessionState = $request->session()->pull('state');

            if (! is_string($sessionState) || ! hash_equals($sessionState, $state)) {
                return $this->redirectWithOutcome('invalid-state');
            }

            return $this->redirectWithOutcome(
                $request->query('error') === 'access_denied' ? 'cancelled' : 'failed',
            );
        }

        try {
            $discordUser = Socialite::driver('discord')->user();
        } catch (InvalidStateException) {
            return $this->redirectWithOutcome('invalid-state');
        } catch (\Throwable $e) {
            Log::warning('Discord OAuth callback failed.', ['exception' => $e::class]);

            return $this->redirectWithOutcome('failed');
        }

        try {
            $outcome = $transaction['intent'] === 'link'
                ? $this->linkDiscordAccount($request, $transaction, $discordUser)
                : $this->signInWithDiscord($request, $discordUser);
        } catch (\Throwable $e) {
            Log::warning('Discord OAuth account resolution failed.', ['exception' => $e::class]);
            $outcome = 'failed';
        }

        return $this->redirectWithOutcome($outcome);
    }

    private function linkDiscordAccount(Request $request, array $transaction, object $discordUser): string
    {
        $user = $request->user();

        if (! $user || $user->id !== ($transaction['user_id'] ?? null)) {
            return 'account-conflict';
        }

        if ($user->discord_id) {
            return 'already-linked';
        }

        $discordOwner = User::where('discord_id', $discordUser->getId())->first();

        if ($discordOwner && $discordOwner->isNot($user)) {
            return 'account-conflict';
        }

        $this->updateUser($user, $discordUser);
        $this->checkMembership($user, $discordUser->token);
        $request->session()->regenerate();

        return 'linked';
    }

    private function signInWithDiscord(Request $request, object $discordUser): string
    {
        $user = User::where('discord_id', $discordUser->getId())->first();

        if (! $user) {
            $email = $discordUser->getEmail();
            $user = $email ? User::where('email', $email)->first() : null;

            if (! $user) {
                return 'no-account';
            }

            if (($discordUser->getRaw()['verified'] ?? false) !== true) {
                return 'email-unverified';
            }

            if ($user->discord_id) {
                return 'account-conflict';
            }

            $this->updateUser($user, $discordUser);
            $this->checkMembership($user, $discordUser->token);
        }

        Auth::login($user);
        $request->session()->regenerate();

        return 'signed-in';
    }

    private function redirectWithOutcome(string $outcome): RedirectResponse
    {
        return redirect('/?discord_oauth='.$outcome);
    }

    protected function updateUser($user, $discordUser): void
    {
        $user->update([
            'discord_id' => $discordUser->id,
            'discord_token' => $discordUser->token,
            'discord_refresh_token' => $discordUser->refreshToken,
        ]);
    }

    protected function checkMembership($user, $token): void
    {
        try {
            $badge = Badge::where('key', 'joined_discord')->first();

            if (! $badge) {
                return;
            }

            $client = new Client;
            $response = $client->get('https://discord.com/api/users/@me/guilds', [
                'headers' => [
                    'Authorization' => 'Bearer '.$token,
                ],
            ]);

            $guilds = json_decode($response->getBody()->getContents(), true);
            $isMember = collect($guilds)->contains('id', '808771806945214474');

            if (! $isMember || $user->badges()->whereKey($badge->id)->exists()) {
                return;
            }

            $user->badges()->attach($badge);

            UserNotificationSent::dispatch($user->id, [
                'key' => 'badge.notifications.awarded',
                'params' => [
                    'badge' => $badge->title,
                ]
            ]);

        } catch (\Throwable $e) {
            Log::warning('Failed to check Discord guild membership: '.$e->getMessage(), [
                'user_id' => $user->id,
                'exception' => $e,
            ]);
        }
    }

    public function revoke(Request $request): JsonResponse
    {
        $user = $request->user();

        abort_unless($user, 401);

        if (! $user->password) {
            return response()->json([
                'success' => false,
                'message' => __('oauth.discord.no-password'),
            ], 422);
        }

        $token = $user->discord_token;

        if (! $token) {
            return response()->json([
                'success' => false,
                'message' => __('oauth.discord.no-token'),
            ], 422);
        }

        try {
            $client = new Client;
            $response = $client->post('https://discord.com/api/oauth2/token/revoke', [
                'form_params' => [
                    'token' => $token,
                    'client_id' => config('settings.discord_client_id'),
                    'client_secret' => config('settings.discord_client_secret'),
                ],
                'headers' => [
                    'Content-Type' => 'application/x-www-form-urlencoded',
                ],
            ]);

            if ($response->getStatusCode() !== 200) {
                return response()->json([
                    'success' => false,
                    'message' => __('oauth.discord.connection-failed'),
                ], 502);
            }

            $user->update([
                'discord_id' => null,
                'discord_token' => null,
                'discord_refresh_token' => null,
            ]);

            return response()->json([
                'success' => true,
                'message' => __('oauth.discord.revoke-success'),
                'user' => new UserAuthResource($user->fresh()),
            ]);

        } catch (\Throwable $e) {
            Log::error('Failed to disconnect Discord account: '.$e->getMessage(), [
                'user_id' => $user->id,
                'exception' => $e,
            ]);

            return response()->json([
                'success' => false,
                'message' => __('oauth.discord.revoke-failed'),
            ], 500);
        }
    }
}
