<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\StorePasswordRequest;
use App\Http\Requests\Auth\UpdatePasswordRequest;
use App\Http\Resources\UserAuthResource;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;

class NewPasswordController extends Controller
{
    public function store(StorePasswordRequest $request): JsonResponse
    {
        $nativeToken = null;
        $nativeUser = null;

        $status = Password::reset(
            $request->only('email', 'token') + ['password' => $request->password],
            function ($user) use ($request, &$nativeToken, &$nativeUser) {
                $user->forceFill([
                    'password' => Hash::make($request->password),
                    'remember_token' => Str::random(60),
                ])->save();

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
            'password' => Hash::make($request->password_new),
        ])->save();

        event(new PasswordReset($user));

        return response()->json([
            'success' => true
        ]);
    }
}
