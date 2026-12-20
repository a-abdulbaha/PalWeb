<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\StorePasswordRequest;
use App\Http\Requests\Auth\UpdatePasswordRequest;
use App\Http\Resources\UserAuthResource;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;

class NewPasswordController extends Controller
{
    public function validateResetToken(Request $request): JsonResponse
    {
        abort_if($request->user('sanctum'), 409);

        $credentials = $request->validate([
            'email' => ['required', 'email'],
            'token' => ['required', 'string'],
        ]);

        $broker = Password::broker();
        $user = $broker->getUser(['email' => $credentials['email']]);

        return response()->json([
            'valid' => $user !== null && $broker->tokenExists($user, $credentials['token']),
        ]);
    }

    public function store(StorePasswordRequest $request): JsonResponse
    {
        abort_if($request->user('sanctum'), 409);

        $nativeToken = null;
        $nativeUser = null;
        $resetUser = null;

        $status = Password::reset(
            $request->only('email', 'token') + ['password' => $request->password],
            function ($user) use ($request, &$nativeToken, &$nativeUser, &$resetUser) {
                $user->forceFill([
                    'password' => Hash::make($request->password),
                    'remember_token' => Str::random(60),
                ])->save();

                $user->tokens()->delete();
                $resetUser = $user;

                if ($request->header('X-Native-App') === '1') {
                    $token = $user->createToken(
                        'native-app',
                        ['*'],
                        now()->addMinutes(config('sanctum.expiration')),
                    );
                    $nativeToken = $token->plainTextToken;
                    $nativeUser = $user->withAccessToken($token->accessToken);

                } else {
                    Auth::login($user);
                }
            }
        );

        if ($status !== Password::PASSWORD_RESET) {
            return response()->json([
                'success' => false,
                'errors' => [
                    'token' => [__($status)],
                ],
            ], 422);
        }

        event(new PasswordReset($resetUser));

        return response()->json(array_filter([
            'success' => $status === Password::PASSWORD_RESET,
            'token' => $nativeToken,
            'user' => $nativeUser ? new UserAuthResource($nativeUser) : null,
        ], fn ($value) => $value !== null));
    }

    public function update(UpdatePasswordRequest $request): JsonResponse
    {
        $user = $request->user();

        $user->forceFill([
            'password' => Hash::make($request->password),
        ])->save();

        $currentToken = $user->currentAccessToken();
        $tokens = $user->tokens();
        if ($currentToken instanceof PersonalAccessToken) {
            $tokens->where('id', '!=', $currentToken->getKey());
        }
        $tokens->delete();

        event(new PasswordReset($user));

        return response()->json([
            'success' => true
        ]);
    }
}
