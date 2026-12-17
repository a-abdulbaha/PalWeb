<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Auth\AuthManager;
use Illuminate\Foundation\Http\Middleware\ValidateCsrfToken;
use Illuminate\Http\Request;
use Laravel\Sanctum\HasApiTokens;
use Laravel\Sanctum\Sanctum;

class ValidateCsrfTokenForSessionRequests extends ValidateCsrfToken
{
    public function __construct(
        \Illuminate\Contracts\Foundation\Application $app,
        \Illuminate\Contracts\Encryption\Encrypter $encrypter,
        private AuthManager $auth,
    ) {
        parent::__construct($app, $encrypter);
    }

    public function handle($request, Closure $next)
    {
        if ($request instanceof Request && $this->hasValidBearerTokenForSanctumRoute($request)) {
            return $next($request);
        }

        return parent::handle($request, $next);
    }

    private function hasValidBearerTokenForSanctumRoute(Request $request): bool
    {
        if (! $request->bearerToken() || ! $request->route()) {
            return false;
        }

        $hasSanctumAuthentication = collect($request->route()->gatherMiddleware())
            ->contains(fn (string $middleware) => $middleware === 'auth:sanctum');

        if (! $hasSanctumAuthentication) {
            return false;
        }

        $tokenModel = Sanctum::personalAccessTokenModel();
        $accessToken = $tokenModel::findToken($request->bearerToken());

        if (! $accessToken || ! $this->isValidAccessToken($accessToken)) {
            return false;
        }

        $tokenable = $accessToken->tokenable;

        if (! $tokenable || ! in_array(HasApiTokens::class, class_uses_recursive($tokenable))) {
            return false;
        }

        $sessionUser = $this->auth->guard('web')->user();

        return ! $sessionUser || ($sessionUser::class === $tokenable::class && $sessionUser->getAuthIdentifier() === $tokenable->getAuthIdentifier());
    }

    private function isValidAccessToken(object $accessToken): bool
    {
        $expiration = config('sanctum.expiration');

        return (! $expiration || $accessToken->created_at->gt(now()->subMinutes($expiration)))
            && (! $accessToken->expires_at || ! $accessToken->expires_at->isPast());
    }
}
