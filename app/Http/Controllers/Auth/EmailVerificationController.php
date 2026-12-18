<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Auth\Events\Verified;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

class EmailVerificationController extends Controller
{
    /**
     * Mark the user's email address as verified.
     */
    public function verify(Request $request, int $id, string $hash): JsonResponse|RedirectResponse
    {
        $user = User::findOrFail($id);

        abort_unless(hash_equals(sha1($user->getEmailForVerification()), $hash), 403);
        abort_if($request->user() && $request->user()->isNot($user), 403);

        $alreadyVerified = $user->hasVerifiedEmail();

        if (! $alreadyVerified && $user->markEmailAsVerified()) {
            event(new Verified($user));
        }

        if ($request->header('X-Native-App') === '1' && $request->expectsJson()) {
            return response()->json([
                'success' => true,
                'outcome' => $alreadyVerified ? 'already_verified' : 'verified',
            ]);
        }

        return redirect()->intended(AppServiceProvider::HOME.'?verified=1');
    }

    /**
     * Sends a new verification link to the user's email.
     */
    public function link(Request $request): JsonResponse
    {
        if ($request->user()->hasVerifiedEmail()) {
            return response()->json([
                'outcome' => 'already_verified',
            ]);
        }

        $request->user()->sendEmailVerificationNotification();

        return response()->json([
            'outcome' => 'sent',
        ]);
    }
}
