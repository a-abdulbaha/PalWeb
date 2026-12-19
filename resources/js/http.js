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
let nativeSessionVersion = 0;
let nativeTokenReady = Promise.resolve();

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
            nativeSessionVersion++;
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
        nativeTokenReady = readNativeAuthToken().then((token) => {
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

export function storeNativeAuthToken(token, expectedVersion) {
    return updateNativeToken(async () => {
        // A different sign-in or explicit sign-out supersedes a pending OAuth return.
        if (expectedVersion !== undefined && expectedVersion !== nativeSessionVersion) return false;

        await saveNativeAuthToken(token);
        nativeAuthToken = token;
        nativeSessionVersion++;
        return true;
    });
}

export function clearNativeAuthToken() {
    return updateNativeToken(async () => {
        nativeSessionVersion++;
        nativeAuthToken = null;
        await removeNativeAuthToken();
    });
}

export {nativeAuthExpiredEvent};
