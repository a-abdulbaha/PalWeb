import axios from 'axios';
import {syncCsrfToken} from './utils/csrfToken.js';
import {
    isNativeApp,
    readNativeAuthToken,
    removeNativeAuthToken,
    saveNativeAuthToken,
} from './utils/nativeAuthToken.js';

const csrfTokenEndpoint = '/api/csrf-token';
const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? import.meta.env.VITE_WEB_APP_URL ?? null;
const nativeAuthExpiredEvent = 'palweb:native-auth-expired';

let nativeAuthToken = null;
const nativeSessionVersionKey = 'palweb.native.session-version';
const nativeDiscordContextsKey = 'palweb.native.discord-contexts';
const readNativeSessionVersion = () => {
    if (!isNativeApp()) return 0;
    try {
        const value = Number(localStorage.getItem(nativeSessionVersionKey));
        return Number.isSafeInteger(value) && value >= 0 ? value : 0;
    } catch {
        return 0;
    }
};
let nativeSessionVersion = readNativeSessionVersion();
let nativeTokenReady = Promise.resolve();
let nativeTokenReadUnavailable = false;

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function readNativeTokenRecoverably() {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const token = await readNativeAuthToken();
            nativeTokenReadUnavailable = false;
            return token;
        } catch (error) {
            lastError = error;
            if (attempt < 2) await wait(100 * (2 ** attempt));
        }
    }

    // Keep the existing secure value intact. Treat this launch as a guest and
    // allow a later resume/recovery to try secure storage again.
    nativeTokenReadUnavailable = true;
    console.error('Unable to read the native authentication token; continuing as a guest:', lastError?.message);
    return null;
}

function advanceNativeSessionVersion() {
    nativeSessionVersion++;
    if (!isNativeApp()) return;
    try {
        localStorage.setItem(nativeSessionVersionKey, String(nativeSessionVersion));
    } catch (error) {
        console.warn('Unable to persist native session version:', error?.message);
    }
}

function isNativeWebViewOrigin() {
    return isNativeApp();
}

async function fetchCsrfToken() {
    const response = await fetch(csrfTokenEndpoint, {
        headers: {
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'same-origin',
    });

    if (!response.ok) {
        throw new Error(`CSRF token bootstrap failed with status ${response.status}.`);
    }

    const data = await response.json();

    return data.csrfToken || null;
}

async function resolveCsrfToken() {
    if (isNativeWebViewOrigin()) {
        return null;
    }

    const bladeToken = document.querySelector('meta[name="csrf-token"]')?.content || null;

    if (bladeToken) {
        return bladeToken;
    }

    try {
        return await fetchCsrfToken();

    } catch (error) {
        console.error('Failed to fetch CSRF token:', error);

        return null;
    }
}

async function expireNativeAuth(config) {
    if (!isNativeApp()) return;

    const authorization = config?.headers?.get('Authorization');
    if (!authorization) return;

    try {
        await updateNativeToken(async () => {
            // Compare inside the queue so concurrent failures expire a token only once.
            if (!nativeAuthToken || authorization !== `Bearer ${nativeAuthToken}`) return;

            nativeAuthToken = null;
            advanceNativeSessionVersion();
            window.dispatchEvent(new Event(nativeAuthExpiredEvent));
            await removeNativeAuthToken();
        });
    } catch (error) {
        console.error('Failed to remove expired native auth token:', error);
    }
}

function bootstrapAxios() {
    window.axios = axios;

    if (isNativeWebViewOrigin() && apiBaseUrl) {
        axios.defaults.baseURL = apiBaseUrl;
    }

    axios.defaults.headers.common['Accept'] = 'application/json';
    axios.defaults.headers.common['X-Requested-With'] = 'XMLHttpRequest';
    axios.defaults.withCredentials = !isNativeWebViewOrigin();

    axios.interceptors.request.use(async (config) => {
        const appLocale = document.documentElement.lang;
        if (appLocale) config.headers.set('Accept-Language', appLocale);

        if (!isNativeWebViewOrigin()) {
            return config;
        }

        await nativeTokenReady;

        if (config.nativeSessionVersion !== undefined && config.nativeSessionVersion !== nativeSessionVersion) {
            throw new axios.CanceledError('Session changed before preference sync');
        }

        config.withCredentials = false;
        config.withXSRFToken = false;
        config.headers.delete('X-CSRF-TOKEN');
        config.headers.delete('X-XSRF-TOKEN');
        config.headers.set('X-Native-App', '1');

        if (config.url !== '/api/auth/native/signin' && nativeAuthToken) {
            config.headers.set('Authorization', `Bearer ${nativeAuthToken}`);
        } else {
            config.headers.delete('Authorization');
        }

        return config;
    });

    axios.interceptors.response.use(async (response) => {
        // Optional authentication reports expired credentials as a guest.
        if (response.config.url === '/api/auth/user' && response.data?.user === null) {
            await expireNativeAuth(response.config);
        }

        const csrfToken = response?.data?.csrf_token;

        if (csrfToken) {
            syncCsrfToken(csrfToken);
        }

        return response;
    }, async (error) => {
        if (error.response?.status === 401) {
            await expireNativeAuth(error.config);
        }

        return Promise.reject(error);
    });
}

export async function bootstrapHttp() {
    bootstrapAxios();

    if (isNativeWebViewOrigin()) {
        nativeTokenReady = readNativeTokenRecoverably().then((token) => {
            nativeAuthToken = token;
        });
        await nativeTokenReady;

        return null;
    }

    const csrfToken = await resolveCsrfToken();

    syncCsrfToken(csrfToken);

    return csrfToken;
}

// Serialize secure-storage writes so a late removal cannot erase a new token.
function updateNativeToken(operation) {
    const update = nativeTokenReady.then(operation);
    nativeTokenReady = update.catch(() => {});
    return update;
}

export function getNativeSessionVersion() {
    return nativeSessionVersion;
}

export function retryNativeAuthStorage() {
    if (!isNativeApp() || !nativeTokenReadUnavailable) return nativeTokenReady;

    const retry = nativeTokenReady.then(async () => {
        if (!nativeTokenReadUnavailable) return nativeAuthToken;
        const token = await readNativeTokenRecoverably();
        if (!nativeTokenReadUnavailable) {
            nativeAuthToken = token;
            if (token) advanceNativeSessionVersion();
        }
        return token;
    });
    nativeTokenReady = retry.catch(error => {
        console.error('Failed to retry native token storage:', error?.message);
        return null;
    });
    return nativeTokenReady;
}

export function saveNativeDiscordContext(state, intent, sessionVersion) {
    if (!isNativeApp() || !/^[a-f0-9]{64}$/.test(state) || !['sign-in', 'link'].includes(intent)) return false;
    try {
        const contexts = JSON.parse(localStorage.getItem(nativeDiscordContextsKey) || '{}');
        const now = Date.now();
        for (const [key, value] of Object.entries(contexts)) {
            if (!value || value.expiresAt <= now) delete contexts[key];
        }
        contexts[state] = {intent, sessionVersion, expiresAt: now + 10 * 60_000};
        localStorage.setItem(nativeDiscordContextsKey, JSON.stringify(contexts));
        return true;
    } catch (error) {
        console.warn('Unable to persist native Discord sign-in context:', error?.message);
        return false;
    }
}

export function getNativeDiscordContext(state) {
    if (!isNativeApp() || !/^[a-f0-9]{64}$/.test(state)) return null;
    try {
        const contexts = JSON.parse(localStorage.getItem(nativeDiscordContextsKey) || '{}');
        const context = contexts[state];
        return context && context.expiresAt > Date.now() ? context : null;
    } catch {
        return null;
    }
}

export function clearNativeDiscordContext(state) {
    if (!isNativeApp() || !/^[a-f0-9]{64}$/.test(state)) return;
    try {
        const contexts = JSON.parse(localStorage.getItem(nativeDiscordContextsKey) || '{}');
        delete contexts[state];
        localStorage.setItem(nativeDiscordContextsKey, JSON.stringify(contexts));
    } catch {
        // Expired contexts are also removed when a later OAuth attempt starts.
    }
}

export function storeNativeAuthToken(token, expectedVersion) {
    return updateNativeToken(async () => {
        // A different sign-in or explicit sign-out supersedes a pending OAuth return.
        if (expectedVersion !== undefined && expectedVersion !== nativeSessionVersion) return false;

        await saveNativeAuthToken(token);
        nativeTokenReadUnavailable = false;
        nativeAuthToken = token;
        advanceNativeSessionVersion();
        return true;
    });
}

export function clearNativeAuthToken() {
    return updateNativeToken(async () => {
        advanceNativeSessionVersion();
        nativeAuthToken = null;
        await removeNativeAuthToken();
    });
}

export {nativeAuthExpiredEvent};
