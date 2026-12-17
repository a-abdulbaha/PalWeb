<?php

use App\Http\Controllers\DiscordController;
use App\Http\Controllers\Auth\NativeTokenSessionController;
use Illuminate\Support\Facades\Route;

Route::post('/auth/native/signin', [NativeTokenSessionController::class, 'store']);

Route::post('/api/discord/joined', [DiscordController::class, 'joined']);
Route::post('/auth/discord/joined', [DiscordController::class, 'joined']);
