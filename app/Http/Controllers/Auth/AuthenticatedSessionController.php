<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\LoginRequest;
use App\Http\Resources\UserAuthResource;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use App\Models\NativePushDevice;
use Laravel\Sanctum\Sanctum;

class AuthenticatedSessionController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        return response()->json([
            'user' => $request->user()
                ? new UserAuthResource($request->user())
                : null,
        ]);
    }

    public function store(LoginRequest $request): JsonResponse
    {
        $request->authenticate();

        $request->session()->regenerate();

        return response()->json([
            'user' => new UserAuthResource($request->user()),
            'csrf_token' => csrf_token(),
        ]);
    }

    public function destroy(Request $request): JsonResponse
    {
        $user = $request->user();
        $validated = $request->validate([
            'native_push_token' => ['nullable', 'string', 'max:512'],
            'browser_push_endpoint' => ['nullable', 'string', 'max:4096'],
        ]);
        if ($user && ! empty($validated['native_push_token'])) {
            NativePushDevice::query()
                ->where('user_id', $user->id)
                ->where('token', $validated['native_push_token'])
                ->delete();
        }
        if ($user && ! empty($validated['browser_push_endpoint'])) {
            $user->deletePushSubscription($validated['browser_push_endpoint']);
        }
        $accessToken = $user?->currentAccessToken();
        $tokenModel = Sanctum::personalAccessTokenModel();

        if ($accessToken instanceof $tokenModel) {
            $accessToken->delete();

            return response()->json([
                'user' => new UserAuthResource($user),
            ]);
        }

        Auth::guard('web')->logout();

        $request->session()->invalidate();

        $request->session()->regenerateToken();

        return response()->json([
            'user' => new UserAuthResource($user),
            'csrf_token' => csrf_token(),
        ]);
    }
}
