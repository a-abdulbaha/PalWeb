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
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Laravel\Socialite\Facades\Socialite;
use Laravel\Socialite\Two\InvalidStateException;

class OAuthController extends Controller
{
    private const TRANSACTIONS_SESSION_KEY = 'discord_oauth_transactions';
    private const NATIVE_STATE_CACHE_PREFIX = 'discord-native-oauth-state:';
    private const NATIVE_HANDOFF_CACHE_PREFIX = 'discord-native-oauth-handoff:';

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
            $result = $this->resolveDiscordAccount(
                $transaction['intent'],
                $transaction['intent'] === 'link' ? $request->user() : null,
                $discordUser,
            );

            $outcome = $result['outcome'];

            if ($outcome === 'signed-in') {
                Auth::login($result['user']);
            }

            if (in_array($outcome, ['linked', 'signed-in'], true)) {
                $request->session()->regenerate();
            }
        } catch (\Throwable $e) {
            Log::warning('Discord OAuth account resolution failed.', ['exception' => $e::class]);
            $outcome = 'failed';
        }

        return $this->redirectWithOutcome($outcome);
    }

    public function nativeRedirect(Request $request): JsonResponse
    {
        abort_unless($request->header('X-Native-App') === '1', 403);

        $intent = $request->query('intent', 'sign-in');

        if (! in_array($intent, ['sign-in', 'link'], true)) {
            return response()->json(['success' => false, 'message' => __('oauth.discord.auth-failed')], 422);
        }

        $user = $request->user();

        if ($intent === 'link' && ! $user) {
            return response()->json(['success' => false, 'message' => __('auth.failed')], 401);
        }

        if ($intent === 'link' && $user->discord_id) {
            return response()->json(['success' => false, 'message' => __('oauth.discord.already-linked')], 409);
        }

        $redirectUri = config('services.discord.native_redirect');
        abort_if(! is_string($redirectUri) || $redirectUri === '', 500, 'Native Discord redirect URI is not configured.');

        $state = bin2hex(random_bytes(32));
        $provider = Socialite::driver('discord')
            ->redirectUrl($redirectUri)
            ->stateless()
            ->with(['state' => $state])
            ->scopes(['identify', 'email', 'guilds']);

        $authorizationUrl = $provider->redirect()->getTargetUrl();

        Cache::put($this->nativeStateCacheKey($state), [
            'intent' => $intent,
            'user_id' => $intent === 'link' ? $user->id : null,
            'created_at' => now()->timestamp,
        ], now()->addMinutes(10));

        return response()->json([
            'success' => true,
            'redirect_url' => $authorizationUrl,
            'state' => $state,
        ]);
    }

    public function nativeCallback(Request $request): RedirectResponse
    {
        $state = $request->query('state');

        if (! is_string($state)
            || ! preg_match('/^[a-f0-9]{64}$/', $state)
            || $request->query('iss') !== 'https://discord.com') {
            return $this->redirectToNativeCompletion('invalid-state');
        }

        $transaction = $this->pullOneTimeCacheEntry($this->nativeStateCacheKey($state));

        if (! is_array($transaction)
            || ! in_array($transaction['intent'] ?? null, ['sign-in', 'link'], true)
            || ($transaction['created_at'] ?? 0) < now()->subMinutes(10)->timestamp) {
            return $this->redirectToNativeCompletion('invalid-state', null, $state);
        }

        if ($request->has('error')) {
            return $this->redirectToNativeCompletion(
                $request->query('error') === 'access_denied' ? 'cancelled' : 'failed',
                null,
                $state,
            );
        }

        try {
            $discordUser = Socialite::driver('discord')
                ->redirectUrl(config('services.discord.native_redirect'))
                ->stateless()
                ->user();

            $initiatingUser = $transaction['intent'] === 'link'
                ? User::find($transaction['user_id'] ?? null)
                : null;

            $result = $this->resolveDiscordAccount($transaction['intent'], $initiatingUser, $discordUser);
        } catch (\Throwable $e) {
            Log::warning('Native Discord OAuth callback failed.', ['exception' => $e::class]);

            return $this->redirectToNativeCompletion('failed', null, $state);
        }

        if (! in_array($result['outcome'], ['linked', 'signed-in'], true)) {
            return $this->redirectToNativeCompletion($result['outcome'], null, $state);
        }

        $handoff = bin2hex(random_bytes(32));
        Cache::put($this->nativeHandoffCacheKey($handoff), [
            'user_id' => $result['user']->id,
            'intent' => $transaction['intent'],
        ], now()->addMinutes(3));

        return $this->redirectToNativeCompletion(null, $handoff, $state);
    }

    public function completeNative(Request $request): JsonResponse
    {
        abort_unless($request->header('X-Native-App') === '1', 403);

        $validated = $request->validate([
            'handoff' => ['required', 'string', 'regex:/^[a-f0-9]{64}$/'],
        ]);

        $handoff = $this->pullOneTimeCacheEntry($this->nativeHandoffCacheKey($validated['handoff']));

        if (! is_array($handoff) || ! in_array($handoff['intent'] ?? null, ['sign-in', 'link'], true)) {
            return response()->json([
                'success' => false,
                'outcome' => 'invalid-state',
                'message' => __('oauth.discord.invalid-state'),
            ], 410);
        }

        $user = User::find($handoff['user_id'] ?? null);

        if (! $user) {
            return response()->json([
                'success' => false,
                'outcome' => 'failed',
                'message' => __('oauth.discord.auth-failed'),
            ], 410);
        }

        $token = $user->createToken(
            'native-app',
            ['*'],
            now()->addMinutes(config('sanctum.expiration')),
        );
        $authenticatedUser = $user->withAccessToken($token->accessToken);

        return response()->json([
            'success' => true,
            'outcome' => $handoff['intent'] === 'link' ? 'linked' : 'signed-in',
            'token' => $token->plainTextToken,
            'user' => new UserAuthResource($authenticatedUser),
        ]);
    }

    private function resolveDiscordAccount(string $intent, ?User $initiatingUser, object $discordUser): array
    {
        if ($intent === 'link') {
            if (! $initiatingUser) {
                return ['outcome' => 'account-conflict', 'user' => null];
            }

            if ($initiatingUser->discord_id) {
                return ['outcome' => 'already-linked', 'user' => null];
            }

            $discordOwner = User::where('discord_id', $discordUser->getId())->first();

            if ($discordOwner && $discordOwner->isNot($initiatingUser)) {
                return ['outcome' => 'account-conflict', 'user' => null];
            }

            $this->updateUser($initiatingUser, $discordUser);
            $this->checkMembership($initiatingUser, $discordUser->token);

            return ['outcome' => 'linked', 'user' => $initiatingUser->fresh()];
        }

        $user = User::where('discord_id', $discordUser->getId())->first();

        if (! $user) {
            $email = $discordUser->getEmail();
            $user = $email ? User::where('email', $email)->first() : null;

            if (! $user) {
                return ['outcome' => 'no-account', 'user' => null];
            }

            if (($discordUser->getRaw()['verified'] ?? false) !== true) {
                return ['outcome' => 'email-unverified', 'user' => null];
            }

            if ($user->discord_id) {
                return ['outcome' => 'account-conflict', 'user' => null];
            }

            $this->updateUser($user, $discordUser);
            $this->checkMembership($user, $discordUser->token);
        }

        return ['outcome' => 'signed-in', 'user' => $user->fresh()];
    }

    private function nativeStateCacheKey(string $state): string
    {
        return self::NATIVE_STATE_CACHE_PREFIX.hash('sha256', $state);
    }

    private function nativeHandoffCacheKey(string $handoff): string
    {
        return self::NATIVE_HANDOFF_CACHE_PREFIX.hash('sha256', $handoff);
    }

    private function pullOneTimeCacheEntry(string $key): mixed
    {
        return Cache::lock($key.':lock', 5)->block(5, fn () => Cache::pull($key));
    }

    private function redirectToNativeCompletion(?string $outcome, ?string $handoff = null, ?string $state = null): RedirectResponse
    {
        $completionUrl = config('services.discord.native_completion');
        $fragment = array_filter([
            'outcome' => $outcome,
            'handoff' => $handoff,
            'state' => is_string($state) && preg_match('/^[a-f0-9]{64}$/', $state) ? $state : null,
        ]);

        return redirect()->away($completionUrl.'#'.http_build_query($fragment));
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
