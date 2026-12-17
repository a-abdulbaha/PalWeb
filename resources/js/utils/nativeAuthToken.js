import {Capacitor} from '@capacitor/core';
import {SecureStorage} from '@capgo/capacitor-secure-storage';

const tokenKey = 'palweb_api_token';

export function isNativeApp() {
    return Capacitor.isNativePlatform();
}

export async function readNativeAuthToken() {
    if (!isNativeApp()) {
        return null;
    }

    const {value} = await SecureStorage.get({key: tokenKey});

    return value;
}

export async function saveNativeAuthToken(token) {
    if (!isNativeApp()) {
        throw new Error('Native authentication tokens can only be stored in a native app.');
    }

    await SecureStorage.set({key: tokenKey, value: token});
}

export async function removeNativeAuthToken() {
    if (!isNativeApp()) {
        return;
    }

    await SecureStorage.remove({key: tokenKey});
}
