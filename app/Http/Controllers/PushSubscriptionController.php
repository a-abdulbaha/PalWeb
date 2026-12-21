<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use App\Models\NativePushDevice;

class PushSubscriptionController extends Controller
{
    public function registerNative(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'token' => ['required', 'string', 'max:512'],
            'platform' => ['required', 'in:android,ios'],
            'locale' => ['nullable', 'in:en,es,ar'],
        ]);

        // A token belongs to one installation. Moving it here detaches it from
        // whichever account last used the device.
        NativePushDevice::query()->updateOrCreate(
            ['token' => $validated['token']],
            [
                'user_id' => $request->user()->id,
                'platform' => $validated['platform'],
                'locale' => $validated['locale'] ?? $request->getPreferredLanguage(['en', 'es', 'ar']) ?? 'en',
            ],
        );

        return response()->json(['message' => 'Native push device saved.']);
    }

    public function unregisterNative(Request $request): JsonResponse
    {
        $validated = $request->validate(['token' => ['required', 'string', 'max:512']]);
        NativePushDevice::query()
            ->where('user_id', $request->user()->id)
            ->where('token', $validated['token'])
            ->delete();

        return response()->json(['message' => 'Native push device removed.']);
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'endpoint' => ['required', 'string'],
            'keys.p256dh' => ['required', 'string'],
            'keys.auth' => ['required', 'string'],
            'locale' => ['nullable', 'in:en,es,ar'],
        ]);

        $subscription = $request->user()->updatePushSubscription(
            $validated['endpoint'],
            $validated['keys']['p256dh'],
            $validated['keys']['auth'],
        );
        $subscription->locale = $validated['locale'] ?? $request->getPreferredLanguage(['en', 'es', 'ar']) ?? 'en';
        $subscription->save();

        return response()->json([
            'message' => 'Push subscription saved.',
        ]);
    }

    public function destroy(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'endpoint' => ['required', 'string'],
        ]);

        $request->user()
            ->pushSubscriptions()
            ->where('endpoint', $validated['endpoint'])
            ->delete();

        return response()->json([
            'message' => 'Push subscription deleted.',
        ]);
    }
}
