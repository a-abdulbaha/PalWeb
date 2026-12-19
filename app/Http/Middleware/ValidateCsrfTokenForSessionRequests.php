<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Auth\AuthManager;
use Illuminate\Foundation\Http\Middleware\ValidateCsrfToken;
use Illuminate\Http\Request;

class ValidateCsrfTokenForSessionRequests extends ValidateCsrfToken
{
    private const NATIVE_WEBVIEW_ORIGINS = [
        'capacitor://localhost',
        'https://localhost',
    ];

    private const NATIVE_GUEST_AUTH_ROUTES = [
        'api/auth/signup',
        'api/auth/forgot-password',
        'api/auth/reset-password',
        'api/auth/reset-password/validate',
    ];

    public function __construct(
        \Illuminate\Contracts\Foundation\Application $app,
        \Illuminate\Contracts\Encryption\Encrypter $encrypter,
        private AuthManager $auth,
    ) {
        parent::__construct($app, $encrypter);
    }

    public function handle($request, Closure $next)
    {
        if ($request instanceof Request && (
            $this->usesBearerAuthentication($request)
            || $this->isNativeGuestAuthRequest($request)
        )) {
            return $next($request);
        }

        return parent::handle($request, $next);
    }

    private function isNativeGuestAuthRequest(Request $request): bool
    {
        return $request->isMethod('POST')
            && in_array($request->path(), self::NATIVE_GUEST_AUTH_ROUTES, true)
            && $request->header('X-Native-App') === '1'
            && in_array($request->headers->get('Origin'), self::NATIVE_WEBVIEW_ORIGINS, true)
            && $request->expectsJson();
    }

    private function usesBearerAuthentication(Request $request): bool
    {
        // Without a web session, the required Sanctum middleware authenticates
        // the bearer token and returns 401 for invalid or expired credentials.
        return $request->bearerToken()
            && in_array('auth:sanctum', $request->route()?->gatherMiddleware() ?? [], true)
            && ! $this->auth->guard('web')->check();
    }
}
