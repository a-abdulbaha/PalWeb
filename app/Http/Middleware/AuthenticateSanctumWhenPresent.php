<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Auth\AuthManager;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class AuthenticateSanctumWhenPresent
{
    public function __construct(private AuthManager $auth) {}

    public function handle(Request $request, Closure $next): Response
    {
        if ($this->auth->guard('sanctum')->user()) {
            $this->auth->shouldUse('sanctum');
        }

        return $next($request);
    }
}
