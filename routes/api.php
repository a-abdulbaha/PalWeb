<?php

use App\Http\Controllers\DiscordController;
use App\Http\Controllers\Auth\NativeTokenSessionController;
use App\Http\Controllers\Auth\OAuthController;
use Illuminate\Broadcasting\BroadcastController;
use Illuminate\Support\Facades\Route;

Route::post('/broadcasting/auth', [BroadcastController::class, 'authenticate'])
    ->middleware('auth:sanctum');

Route::post('/auth/native/signin', [NativeTokenSessionController::class, 'store']);

Route::get('/auth/discord/native', [OAuthController::class, 'nativeRedirect'])
    ->middleware('sanctum.optional');
Route::get('/auth/discord/native/callback', [OAuthController::class, 'nativeCallback']);
Route::post('/auth/discord/native/complete', [OAuthController::class, 'completeNative']);

Route::post('/api/discord/joined', [DiscordController::class, 'joined']);
Route::post('/auth/discord/joined', [DiscordController::class, 'joined']);
